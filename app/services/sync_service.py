import asyncio
import json
import logging
import time
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import SessionLocal
from app.models.local import AccountMeta, HoldingCategoryMapping
from app.models.mirror import GfAccount, GfActivity, GfDailySeries, GfHolding
from app.schemas.analytics import SyncResultOut, SyncStatusOut
from app.services.fuyao_client import clean_symbol_code
from app.services.ghostfolio_client import ghostfolio_client
from app.services.ghostfolio_db import (
    fetch_accounts_from_db,
    fetch_latest_market_dates_from_db,
    fetch_orders_from_db,
    fetch_symbol_profiles_from_db,
)

CURRENCY_CODES = {"CNY", "USD", "HKD", "EUR", "GBP", "JPY", "SGD", "AUD", "CAD", "CHF"}

logger = logging.getLogger(__name__)

_sync_locks: dict[int, asyncio.Lock] = {}
_auto_sync_state: dict[str, Any] = {
    "next_run_at": None,
    "last_error": None,
}


def _get_loop_sync_lock() -> asyncio.Lock:
    loop_id = id(asyncio.get_running_loop())
    lock = _sync_locks.get(loop_id)
    if lock is None:
        lock = asyncio.Lock()
        _sync_locks[loop_id] = lock
    return lock


def _to_float(val: Any, default: float = 0.0) -> float:
    if val is None:
        return default
    try:
        return float(val)
    except (TypeError, ValueError):
        return default


def _normalize_list_or_dict(raw: Any, key_field: str) -> list[dict[str, Any]]:
    if isinstance(raw, dict):
        out = []
        for k, v in raw.items():
            if isinstance(v, dict):
                item = dict(v)
                item.setdefault(key_field, k)
                out.append(item)
        return out
    if isinstance(raw, list):
        return [dict(x) for x in raw if isinstance(x, dict)]
    return []


def _is_synthetic_cash_holding(sym: str, asset_class: str, asset_sub_class: str) -> bool:
    u_sym = sym.strip().upper()
    if u_sym in CURRENCY_CODES and asset_class.upper() in ("LIQUIDITY", "CASH", "UNKNOWN", ""):
        return True
    if asset_sub_class.upper() == "CASH" and u_sym in CURRENCY_CODES:
        return True
    return False


def _extract_series_rows(scope_key: str, perf_payload: dict[str, Any], synced_at: datetime) -> list[GfDailySeries]:
    chart = perf_payload.get("chart") or []
    rows: list[GfDailySeries] = []
    seen_dates: set[str] = set()
    for pt in chart:
        if not isinstance(pt, dict):
            continue
        dt = str(pt.get("date") or "")[:10]
        if not dt or dt in seen_dates:
            continue
        seen_dates.add(dt)
        val = _to_float(
            pt.get(
                "totalInvestmentValueWithCurrencyEffect",
                pt.get("value", pt.get("netWorth", pt.get("marketPrice"))),
            )
        )
        inv = _to_float(pt.get("totalInvestment"))
        net_perf = (
            _to_float(pt.get("netPerformanceWithCurrencyEffect", pt.get("netPerformance")))
            if (pt.get("netPerformance") is not None or pt.get("netPerformanceWithCurrencyEffect") is not None)
            else (val - inv)
        )
        raw_pct = _to_float(
            pt.get("netPerformanceInPercentageWithCurrencyEffect", pt.get("netPerformanceInPercentage"))
        )
        pct = raw_pct * 100.0 if abs(raw_pct) <= 5.0 and raw_pct != 0.0 else raw_pct
        rows.append(
            GfDailySeries(
                scope_key=scope_key,
                date=dt,
                total_value=val,
                total_investment=inv,
                net_performance=net_perf,
                net_performance_pct=pct,
                synced_at=synced_at,
            )
        )
    return rows


def count_unassigned_and_unmapped(db: Session) -> tuple[int, int]:
    """Return (unassigned_account_count, unmapped_symbol_count) without modifying any table."""
    acc_ids = list(db.scalars(select(GfAccount.id).where(GfAccount.is_excluded.is_(False))).all())
    assigned_acc_ids = set(
        db.scalars(
            select(AccountMeta.account_id).where(AccountMeta.controller_id.is_not(None))
        ).all()
    )
    unassigned_acc = sum(1 for aid in acc_ids if aid not in assigned_acc_ids)

    holding_rows = db.execute(select(GfHolding.symbol, GfHolding.clean_symbol).distinct()).all()
    mapped_keys = set(
        db.scalars(
            select(HoldingCategoryMapping.symbol).where(HoldingCategoryMapping.category_id.is_not(None))
        ).all()
    )
    unique_syms: dict[str, str] = {}
    for sym, c_sym in holding_rows:
        unique_syms[sym] = c_sym
    unmapped_sym = sum(
        1 for sym, c_sym in unique_syms.items() if sym not in mapped_keys and c_sym not in mapped_keys
    )
    return unassigned_acc, unmapped_sym


async def sync_ghostfolio_to_sqlite(db: Session) -> SyncResultOut:
    """
    On-demand sync from Ghostfolio API + PostgreSQL into read-only mirror tables (gf_*).
    REDLINE: Strictly NEVER modifies, clears, or overwrites local_* tables.
    """
    t0 = time.perf_counter()
    synced_at = datetime.now(timezone.utc)

    # 1. Fetch global details + global max performance + PG metadata first (outside SQLite write tx)
    global_details, global_perf = await asyncio.gather(
        ghostfolio_client.get_details(),
        ghostfolio_client.get_performance(range_str="max"),
    )
    pg_accounts = {r["id"]: r for r in fetch_accounts_from_db()}
    pg_orders = fetch_orders_from_db()
    pg_profiles = fetch_symbol_profiles_from_db()
    latest_dates = fetch_latest_market_dates_from_db()

    raw_accounts = _normalize_list_or_dict(global_details.get("accounts"), "id")
    if not raw_accounts and pg_accounts:
        raw_accounts = list(pg_accounts.values())

    account_ids = [str(a.get("id")) for a in raw_accounts if a.get("id")]

    async def _fetch_per_account(acc_id: str) -> tuple[str, dict[str, Any], dict[str, Any]]:
        d_res, p_res = await asyncio.gather(
            ghostfolio_client.get_details(accounts=acc_id),
            ghostfolio_client.get_performance(range_str="max", accounts=acc_id),
        )
        return acc_id, d_res, p_res

    per_account_results = await asyncio.gather(*[_fetch_per_account(aid) for aid in account_ids])
    per_acc_map = {aid: (d_res, p_res) for aid, d_res, p_res in per_account_results}

    # 2. Build mirror ORM objects in memory
    gf_account_objs: list[GfAccount] = []
    gf_holding_objs: list[GfHolding] = []
    gf_series_objs: list[GfDailySeries] = _extract_series_rows("all", global_perf, synced_at)

    for acc in raw_accounts:
        acc_id = str(acc.get("id") or "")
        if not acc_id:
            continue
        pg_acc = pg_accounts.get(acc_id, {})
        acc_details, acc_perf = per_acc_map.get(acc_id, ({}, {}))
        acc_summary = acc_details.get("summary") or {}

        gf_series_objs.extend(_extract_series_rows(acc_id, acc_perf, synced_at))

        raw_acc_holdings = _normalize_list_or_dict(acc_details.get("holdings"), "symbol")
        securities_value_sum = 0.0
        synthetic_cash_in_base = 0.0

        for h in raw_acc_holdings:
            ap = h.get("assetProfile") if isinstance(h.get("assetProfile"), dict) else {}
            sym = str(h.get("symbol") or ap.get("symbol") or "").strip()
            if not sym:
                continue
            profile = pg_profiles.get(sym, {})
            asset_class = str(h.get("assetClass") or ap.get("assetClass") or profile.get("asset_class") or "")
            asset_sub_class = str(
                h.get("assetSubClass") or ap.get("assetSubClass") or profile.get("asset_sub_class") or ""
            )
            val_in_base = _to_float(h.get("valueInBaseCurrency", h.get("value")))

            if _is_synthetic_cash_holding(sym, asset_class, asset_sub_class):
                synthetic_cash_in_base += val_in_base
                continue

            securities_value_sum += val_in_base
            inv_in_base = _to_float(h.get("investment"))
            net_perf = _to_float(
                h.get("netPerformanceWithCurrencyEffect", h.get("netPerformance"))
            )
            raw_pct = _to_float(
                h.get("netPerformancePercentWithCurrencyEffect", h.get("netPerformancePercent"))
            )
            if abs(raw_pct) <= 5.0 and raw_pct != 0.0 and inv_in_base > 0:
                if abs((net_perf / inv_in_base) - raw_pct) < 0.08:
                    raw_pct = raw_pct * 100.0
            if net_perf == 0.0 and inv_in_base > 0 and val_in_base > 0:
                net_perf = val_in_base - inv_in_base

            c_sym = clean_symbol_code(sym)
            sectors = h.get("sectors") or ap.get("sectors") or profile.get("sectors") or []
            countries = h.get("countries") or ap.get("countries") or profile.get("countries") or []

            gf_holding_objs.append(
                GfHolding(
                    account_id=acc_id,
                    symbol=sym,
                    clean_symbol=c_sym,
                    name=str(h.get("name") or ap.get("name") or profile.get("name") or sym),
                    data_source=str(ap.get("dataSource") or profile.get("data_source") or ""),
                    currency=str(h.get("currency") or ap.get("currency") or profile.get("currency") or ""),
                    asset_class=asset_class or "UNKNOWN",
                    asset_sub_class=asset_sub_class or "UNKNOWN",
                    quantity=_to_float(h.get("quantity")),
                    market_price=_to_float(h.get("marketPrice")),
                    latest_price_date=latest_dates.get(sym, ""),
                    value_in_base=val_in_base,
                    investment_in_base=inv_in_base,
                    net_performance=net_perf,
                    net_performance_pct=raw_pct,
                    dividend_in_base=_to_float(h.get("dividend")),
                    sectors_json=json.dumps(sectors, ensure_ascii=False),
                    countries_json=json.dumps(countries, ensure_ascii=False),
                    synced_at=synced_at,
                )
            )

        acc_total_val = _to_float(
            acc.get(
                "valueInBaseCurrency",
                acc_summary.get("totalValueInBaseCurrency", acc_summary.get("currentValueInBaseCurrency")),
            )
        )
        cash_in_base = _to_float(acc_summary.get("totalCashInBaseCurrency", acc_summary.get("cash")))
        if cash_in_base == 0.0 and synthetic_cash_in_base > 0.0:
            cash_in_base = synthetic_cash_in_base
        elif cash_in_base == 0.0 and acc_total_val > securities_value_sum:
            cash_in_base = max(0.0, acc_total_val - securities_value_sum)

        if acc_total_val == 0.0:
            acc_total_val = securities_value_sum + cash_in_base

        gf_account_objs.append(
            GfAccount(
                id=acc_id,
                name=str(acc.get("name") or pg_acc.get("name") or acc_id),
                platform_name=str(pg_acc.get("platform_name") or ""),
                currency=str(acc.get("currency") or pg_acc.get("currency") or ""),
                cash_balance=_to_float(acc.get("balance")),
                cash_in_base=cash_in_base,
                value_in_base=acc_total_val,
                total_investment=_to_float(acc_summary.get("totalInvestment")),
                net_performance=_to_float(
                    acc_summary.get("netPerformanceWithCurrencyEffect", acc_summary.get("netPerformance"))
                ),
                is_excluded=bool(acc.get("isExcluded", False)),
                comment=str(pg_acc.get("comment") or ""),
                synced_at=synced_at,
            )
        )

    gf_activity_objs: list[GfActivity] = []
    for o in pg_orders:
        oid = str(o.get("id") or "")
        acc_id = str(o.get("account_id") or "")
        if not oid or not acc_id:
            continue
        sym = str(o.get("symbol") or "")
        gf_activity_objs.append(
            GfActivity(
                id=oid,
                account_id=acc_id,
                symbol=sym,
                clean_symbol=clean_symbol_code(sym) if sym else "",
                symbol_name=str(o.get("symbol_name") or sym),
                activity_type=str(o.get("type") or "UNKNOWN").upper(),
                activity_date=str(o.get("date") or "")[:10],
                quantity=_to_float(o.get("quantity")),
                unit_price=_to_float(o.get("unit_price")),
                fee=_to_float(o.get("fee")),
                currency=str(o.get("currency") or ""),
                comment=str(o.get("comment") or ""),
                synced_at=synced_at,
            )
        )

    # 3. Refresh ONLY gf_* mirror tables inside a single transaction
    db.execute(delete(GfHolding))
    db.execute(delete(GfActivity))
    db.execute(delete(GfDailySeries))
    db.execute(delete(GfAccount))

    db.add_all(gf_account_objs)
    db.add_all(gf_holding_objs)
    db.add_all(gf_activity_objs)
    db.add_all(gf_series_objs)
    db.commit()

    unassigned_acc, unmapped_sym = count_unassigned_and_unmapped(db)
    duration_ms = int((time.perf_counter() - t0) * 1000)

    return SyncResultOut(
        synced_at=synced_at,
        duration_ms=duration_ms,
        accounts_synced=len(gf_account_objs),
        holdings_synced=len(gf_holding_objs),
        activities_synced=len(gf_activity_objs),
        daily_points_synced=len(gf_series_objs),
        unassigned_account_count=unassigned_acc,
        unmapped_symbol_count=unmapped_sym,
    )


def get_sync_status(db: Session) -> SyncStatusOut:
    last_synced = db.scalar(select(func.max(GfAccount.synced_at)))
    acc_cnt = db.scalar(select(func.count()).select_from(GfAccount)) or 0
    hold_cnt = db.scalar(select(func.count()).select_from(GfHolding)) or 0
    act_cnt = db.scalar(select(func.count()).select_from(GfActivity)) or 0
    pts_cnt = db.scalar(select(func.count()).select_from(GfDailySeries)) or 0
    unassigned_acc, unmapped_sym = count_unassigned_and_unmapped(db)
    interval_min = max(5, int(settings.auto_sync_interval_minutes or 30))
    return SyncStatusOut(
        has_synced_data=acc_cnt > 0,
        last_synced_at=last_synced,
        accounts_count=acc_cnt,
        holdings_count=hold_cnt,
        activities_count=act_cnt,
        daily_points_count=pts_cnt,
        unassigned_account_count=unassigned_acc,
        unmapped_symbol_count=unmapped_sym,
        auto_sync_enabled=bool(settings.auto_sync_enabled),
        auto_sync_interval_minutes=interval_min,
        next_auto_sync_at=_auto_sync_state.get("next_run_at"),
        last_auto_sync_error=_auto_sync_state.get("last_error"),
    )


async def _run_single_background_sync() -> None:
    if not settings.ghostfolio_access_token or settings.ghostfolio_access_token == "CHANGE_ME_ACCESS_TOKEN":
        return
    lock = _get_loop_sync_lock()
    if lock.locked():
        return
    async with lock:
        db = SessionLocal()
        try:
            res = await sync_ghostfolio_to_sqlite(db)
            _auto_sync_state["last_error"] = None
            logger.info(
                "Auto-sync completed in %dms (%d accounts, %d holdings)",
                res.duration_ms,
                res.accounts_synced,
                res.holdings_synced,
            )
        except Exception as exc:
            _auto_sync_state["last_error"] = str(exc)
            logger.warning("Auto-sync failed: %s", exc)
        finally:
            db.close()


async def run_auto_sync_loop(stop_event: asyncio.Event) -> None:
    """Background periodic Ghostfolio sync loop managed by FastAPI lifespan."""
    if not settings.auto_sync_enabled:
        _auto_sync_state["next_run_at"] = None
        return

    interval_min = max(5, int(settings.auto_sync_interval_minutes or 30))
    interval_sec = interval_min * 60

    if settings.auto_sync_on_startup:
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=3.0)
            return
        except asyncio.TimeoutError:
            pass

        should_sync_now = True
        db = SessionLocal()
        try:
            last_synced = db.scalar(select(func.max(GfAccount.synced_at)))
            if last_synced is not None:
                if last_synced.tzinfo is None:
                    last_synced = last_synced.replace(tzinfo=timezone.utc)
                age_sec = (datetime.now(timezone.utc) - last_synced).total_seconds()
                if age_sec < min(900, interval_sec):
                    should_sync_now = False
        finally:
            db.close()

        if should_sync_now:
            await _run_single_background_sync()

    while not stop_event.is_set():
        _auto_sync_state["next_run_at"] = datetime.now(timezone.utc) + timedelta(seconds=interval_sec)
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=interval_sec)
            break
        except asyncio.TimeoutError:
            await _run_single_background_sync()

    _auto_sync_state["next_run_at"] = None
