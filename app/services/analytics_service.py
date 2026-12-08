from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.local import (
    AccountMeta,
    AssetCategory,
    ControllerConfig,
    FundUnderlyingHolding,
    HoldingCategoryMapping,
)
from app.models.mirror import GfAccount, GfActivity, GfDailySeries, GfHolding
from app.schemas.analytics import (
    AttributionItemOut,
    AttributionOut,
    DailyPnlTreemapGroupOut,
    DailyPnlTreemapLeafOut,
    DailyPnlTreemapOut,
    HoldingActivityItemOut,
    MarketDailyPnlSummaryOut,
    MaxDrawdownInfo,
    MonthlyCellOut,
    MonthlyMatrixOut,
    OverviewKpiOut,
    PerformancePointOut,
    PerformanceSeriesOut,
    SankeyLinkOut,
    SankeyNodeOut,
    SankeyOut,
    StockExposureItemOut,
    StockExposureSourceOut,
    StockLookthroughOut,
    TreemapGroupOut,
    TreemapLeafOut,
    TreemapOut,
    UnpenetratedFundOut,
    YearlyReturnRowOut,
)
from app.services.fuyao_client import clean_symbol_code, fuyao_client
from app.services.ghostfolio_db import (
    fetch_latest_two_quotes_from_db,
    fetch_market_history_from_db,
    fetch_monthly_symbol_changes_from_db,
)
from app.services.lookthrough_service import (
    build_alias_lookup,
    is_fund_or_etf_holding,
    resolve_company_identity,
)

BENCHMARK_NAMES = {
    "000300.SH": "沪深300",
    "510300.SH": "沪深300 ETF",
    "513650.SH": "标普500 ETF",
    "513100.SH": "纳指100 ETF",
    "SPY": "S&P 500 (SPY)",
    "QQQ": "Nasdaq 100 (QQQ)",
}

QDII_NAME_KEYWORDS = (
    "标普",
    "纳斯达克",
    "纳指",
    "道琼斯",
    "海外",
    "全球",
    "美国",
    "美股",
    "富时",
    "日经",
    "恒生",
    "港股",
    "德国",
    "法国",
    "印度",
    "越南",
    "QDII",
    "摩根",
    "美元",
)


def _subtract_weekdays(iso_date_str: str, business_days: int = 1) -> str:
    """Subtract N Monday-Friday weekdays from YYYY-MM-DD."""
    if not iso_date_str or business_days <= 0:
        return iso_date_str
    try:
        cur = date.fromisoformat(iso_date_str[:10])
    except ValueError:
        return iso_date_str
    remaining = business_days
    while remaining > 0:
        cur -= timedelta(days=1)
        if cur.weekday() < 5:  # 0=Mon .. 4=Fri
            remaining -= 1
    return cur.isoformat()


def _is_t1_lagged_mutual_fund(
    symbol: str,
    clean_sym: str,
    name: str,
    currency: str,
    asset_sub_class: str,
    root_cat_name: str = "",
    leaf_cat_name: str = "",
) -> bool:
    """
    Identify QDII / overseas off-exchange mutual funds whose latest published NAV on trading day T
    is naturally T-1 due to cross-timezone market close & custodian valuation delay.
    Exchange-traded ETFs (.SS, .SZ, US tickers like QQQ/VOO/NVDA) remain T+0.
    """
    u_sym = (symbol or "").strip().upper()
    sub = (asset_sub_class or "").strip().upper()

    # Exchange-traded CN stocks/ETFs (.SS, .SZ, .SH) and US exchange ETFs/stocks are T+0
    if u_sym.endswith((".SS", ".SZ", ".SH", ".BJ")):
        return False

    # Off-exchange HK/Global mutual funds (e.g., Yahoo 0P000... mutual funds)
    if u_sym.startswith("0P000") or (sub == "MUTUALFUND" and (currency or "").upper() != "CNY"):
        return True

    # Domestic off-exchange mutual funds (GF_xxxxxx or 6-digit .OF) investing overseas (QDII)
    is_off_exchange_cn = u_sym.startswith("GF_") or u_sym.endswith(".OF") or (
        clean_sym.isdigit()
        and len(clean_sym) == 6
        and not clean_sym.startswith(("15", "16", "50", "51", "52", "56", "58", "60", "68", "00", "30"))
    )
    if u_sym.startswith("GF_") or u_sym.endswith(".OF") or is_off_exchange_cn:
        combined_text = f"{name} {root_cat_name} {leaf_cat_name}".upper()
        if any(kw in combined_text for kw in QDII_NAME_KEYWORDS):
            return True
    return False


def _clamp_to_weekday(iso_date_str: str) -> str:
    """If a date falls on Saturday/Sunday, roll back to the latest Friday."""
    if not iso_date_str:
        return ""
    try:
        cur = date.fromisoformat(iso_date_str[:10])
    except ValueError:
        return iso_date_str
    while cur.weekday() >= 5:
        cur -= timedelta(days=1)
    return cur.isoformat()


def _now_in_beijing_and_us_eastern() -> tuple[datetime, datetime]:
    """Return (now_beijing, now_us_eastern) with DST support and Windows fallback when tzdata is absent."""
    utc_now = datetime.now(timezone.utc)
    try:
        now_cn = utc_now.astimezone(ZoneInfo("Asia/Shanghai"))
    except ZoneInfoNotFoundError:
        now_cn = utc_now.astimezone(timezone(timedelta(hours=8)))

    try:
        now_us = utc_now.astimezone(ZoneInfo("America/New_York"))
    except ZoneInfoNotFoundError:
        # US DST: 2nd Sunday in March (07:00 UTC) -> 1st Sunday in November (06:00 UTC)
        y = utc_now.year
        mar1 = date(y, 3, 1)
        dst_start_day = 8 + (6 - mar1.weekday()) % 7
        nov1 = date(y, 11, 1)
        dst_end_day = 1 + (6 - nov1.weekday()) % 7
        dst_start = datetime(y, 3, dst_start_day, 7, 0, tzinfo=timezone.utc)
        dst_end = datetime(y, 11, dst_end_day, 6, 0, tzinfo=timezone.utc)
        offset_hours = -4 if dst_start <= utc_now < dst_end else -5
        now_us = utc_now.astimezone(timezone(timedelta(hours=offset_hours)))
    return now_cn, now_us


def _compute_realtime_market_expected_dates() -> dict[str, str]:
    """
    Compute each market's expected latest settled trading date:
    - CN (Asia/Shanghai): weekday >= 20:00 expects today (off-exchange NAV published);
      weekday < 20:00 expects previous weekday; weekend rolls back to Friday.
    - US (America/New_York): weekday >= 16:30 expects today's close;
      weekday < 16:30 (pre-market / intraday) expects previous weekday; weekend rolls back to Friday.
    """
    now_cn, now_us = _now_in_beijing_and_us_eastern()

    cn_today = now_cn.date()
    if cn_today.weekday() >= 5:
        cn_expected = _clamp_to_weekday(cn_today.isoformat())
    elif now_cn.hour >= 20:
        cn_expected = cn_today.isoformat()
    else:
        cn_expected = _subtract_weekdays(cn_today.isoformat(), 1)

    us_today = now_us.date()
    if us_today.weekday() >= 5:
        us_expected = _clamp_to_weekday(us_today.isoformat())
    elif (now_us.hour, now_us.minute) >= (16, 30):
        us_expected = us_today.isoformat()
    else:
        us_expected = _subtract_weekdays(us_today.isoformat(), 1)

    return {"cn": cn_expected, "us": us_expected}


def _classify_holding_market(
    symbol: str,
    clean_sym: str,
    currency: str,
    is_t1_qdii: bool,
) -> tuple[str, str]:
    """
    Classify holding into ('cn', label) or ('us', label).
    Per user preference, QDII off-exchange funds are grouped into 'cn' (中国场外基金).
    """
    u_sym = (symbol or "").strip().upper()
    ccy = (currency or "").strip().upper()
    if is_t1_qdii:
        return "cn", "中国场外基金 (QDII)"
    if u_sym.startswith("GF_") or u_sym.endswith(".OF"):
        return "cn", "中国场外基金"
    if u_sym.endswith((".SS", ".SZ", ".SH", ".BJ", ".HK")) or ccy in ("CNY", "HKD"):
        return "cn", "中国市场"
    if clean_sym.isdigit() and len(clean_sym) == 6:
        return "cn", "中国市场"
    return "us", "美股市场"


def _evaluate_holding_nav_status(
    reference_date: str,
    nav_date: str,
    is_t1_qdii: bool,
) -> tuple[bool, str]:
    """Return (is_updated, expected_nav_date), clamping weekend/holiday ref dates to last weekday."""
    if not reference_date:
        return False, ""
    trading_ref = _clamp_to_weekday(reference_date)
    expected_dt = _subtract_weekdays(trading_ref, 1) if is_t1_qdii else trading_ref
    is_updated = bool(nav_date and nav_date >= expected_dt)
    return is_updated, expected_dt


def _build_holding_daily_pnl_snapshot(
    db: Session,
    holdings: list[GfHolding],
    acc_map: dict[str, GfAccount],
    resolver: dict[str, Any],
) -> dict[str, Any]:
    """
    Unified holding-level daily P&L & market-separated NAV freshness engine
    shared by get_overview_kpi and get_daily_pnl_treemap.
    """
    merged_holdings: dict[str, dict[str, Any]] = {}
    for h in holdings:
        if h.value_in_base <= 0:
            continue
        if h.symbol not in merged_holdings:
            merged_holdings[h.symbol] = {
                "symbol": h.symbol,
                "clean_symbol": h.clean_symbol,
                "name": h.name,
                "currency": h.currency,
                "asset_sub_class": h.asset_sub_class,
                "market_value": 0.0,
                "latest_price_date": h.latest_price_date,
                "accounts": set(),
            }
        m = merged_holdings[h.symbol]
        m["market_value"] += h.value_in_base
        if h.latest_price_date > m["latest_price_date"]:
            m["latest_price_date"] = h.latest_price_date
        if h.account_id in acc_map:
            m["accounts"].add(acc_map[h.account_id].name)

    quotes_map = fetch_latest_two_quotes_from_db(list(merged_holdings.keys()))

    # Enrich with category, QDII flag, market bucket, and nav_date
    enriched: list[dict[str, Any]] = []
    all_nav_dates: list[str] = []
    market_nav_dates: dict[str, list[str]] = {"cn": [], "us": []}

    for sym, m in merged_holdings.items():
        q = quotes_map.get(sym)
        nav_date = (q["latest_date"] if q and q.get("latest_date") else "") or m["latest_price_date"]
        root_cat, leaf_cat = resolver["resolve_holding"](sym, m["clean_symbol"])
        is_t1_qdii = _is_t1_lagged_mutual_fund(
            sym,
            m["clean_symbol"],
            m["name"],
            m["currency"],
            m["asset_sub_class"],
            root_cat.name if root_cat else "",
            leaf_cat.name if leaf_cat else "",
        )
        market_key, market_label = _classify_holding_market(
            sym, m["clean_symbol"], m["currency"], is_t1_qdii
        )
        if nav_date:
            all_nav_dates.append(nav_date)
            market_nav_dates[market_key].append(nav_date)
        enriched.append(
            {
                **m,
                "quote": q,
                "nav_date": nav_date,
                "root_cat": root_cat,
                "leaf_cat": leaf_cat,
                "is_t1_qdii": is_t1_qdii,
                "market": market_key,
                "market_label": market_label,
            }
        )

    observed_global_ref = _clamp_to_weekday(max(all_nav_dates, default=""))
    realtime_expected = _compute_realtime_market_expected_dates()

    # If the DB snapshot has reached at least one market's current settled date,
    # evaluate each market against its own realtime timezone clock (CN vs US);
    # otherwise (e.g. historical snapshot or test fixtures), evaluate relative to observed_global_ref.
    use_realtime_clock = False
    if observed_global_ref:
        min_clock = min(realtime_expected["cn"], realtime_expected["us"])
        if observed_global_ref >= min_clock:
            use_realtime_clock = True

    market_ref_dates = {
        "cn": realtime_expected["cn"] if use_realtime_clock else observed_global_ref,
        "us": realtime_expected["us"] if use_realtime_clock else observed_global_ref,
    }

    market_stats: dict[str, dict[str, Any]] = {
        "cn": {
            "market": "cn",
            "label": "中国市场",
            "short_label": "国内",
            "expected_date": market_ref_dates["cn"],
            "latest_date": _clamp_to_weekday(max(market_nav_dates["cn"], default="")),
            "daily_pnl": 0.0,
            "market_value": 0.0,
            "updated_count": 0,
            "total_count": 0,
            "schedule_hint": "国内 15:00 收盘 · 场外净值约 20:00 后更新（QDII 按 T-1）",
        },
        "us": {
            "market": "us",
            "label": "美股市场",
            "short_label": "美股",
            "expected_date": market_ref_dates["us"],
            "latest_date": _clamp_to_weekday(max(market_nav_dates["us"], default="")),
            "daily_pnl": 0.0,
            "market_value": 0.0,
            "updated_count": 0,
            "total_count": 0,
            "schedule_hint": "美东 16:00 收盘 · 北京次日凌晨 04:00/05:00 更新",
        },
    }

    total_market_val = sum(e["market_value"] for e in enriched)
    total_daily_pnl = 0.0
    updated_sym_cnt = 0

    for item in enriched:
        mkt = item["market"]
        m_ref = market_ref_dates[mkt] or observed_global_ref
        is_updated, expected_dt = _evaluate_holding_nav_status(
            m_ref, item["nav_date"], item["is_t1_qdii"]
        )
        item["is_updated"] = is_updated
        item["expected_nav_date"] = expected_dt
        item["nav_status"] = "updated" if is_updated else "pending"

        daily_pnl_amt = 0.0
        daily_pnl_pct = 0.0
        q = item["quote"]
        if is_updated:
            updated_sym_cnt += 1
            if q and q["latest_price"] > 0 and q["prev_price"] > 0:
                p1 = q["latest_price"]
                p0 = q["prev_price"]
                daily_pnl_pct = (p1 / p0 - 1.0) * 100.0
                daily_pnl_amt = item["market_value"] * (p1 - p0) / p1

        item["daily_pnl_amount"] = daily_pnl_amt
        item["daily_pnl_pct"] = daily_pnl_pct
        total_daily_pnl += daily_pnl_amt

        ms = market_stats[mkt]
        ms["market_value"] += item["market_value"]
        ms["daily_pnl"] += daily_pnl_amt
        ms["total_count"] += 1
        if is_updated:
            ms["updated_count"] += 1

    market_breakdown: list[MarketDailyPnlSummaryOut] = []
    for key in ("cn", "us"):
        ms = market_stats[key]
        if ms["total_count"] == 0:
            continue
        prev_val = ms["market_value"] - ms["daily_pnl"]
        mkt_pct = (ms["daily_pnl"] / prev_val * 100.0) if prev_val > 0 else 0.0
        market_breakdown.append(
            MarketDailyPnlSummaryOut(
                market=ms["market"],
                label=ms["label"],
                short_label=ms["short_label"],
                latest_date=ms["latest_date"] or ms["expected_date"],
                expected_date=ms["expected_date"],
                daily_pnl=round(ms["daily_pnl"], 2),
                daily_pnl_pct=round(mkt_pct, 2),
                market_value=round(ms["market_value"], 2),
                updated_count=ms["updated_count"],
                total_count=ms["total_count"],
                schedule_hint=ms["schedule_hint"],
            )
        )

    return {
        "enriched": enriched,
        "reference_date": observed_global_ref,
        "total_market_value": total_market_val,
        "total_daily_pnl": total_daily_pnl,
        "updated_symbol_count": updated_sym_cnt,
        "total_symbol_count": len(enriched),
        "market_breakdown": market_breakdown,
    }


def resolve_perspective(
    db: Session, controller_id: str = "all"
) -> tuple[str, str, list[GfAccount]]:
    """Resolve controller_id ('all' or integer ID) into matching non-excluded GfAccounts."""
    ctrl_str = (controller_id or "all").strip().lower()
    all_accounts = list(
        db.scalars(select(GfAccount).where(GfAccount.is_excluded.is_(False))).all()
    )
    if ctrl_str == "all":
        return "all", "家庭全景", all_accounts

    try:
        cid = int(ctrl_str)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="controller_id 必须为 'all' 或整数 ID") from exc

    ctrl = db.get(ControllerConfig, cid)
    if not ctrl:
        raise HTTPException(status_code=404, detail=f"未找到控制人 ID={cid}")

    assigned_ids = set(
        db.scalars(
            select(AccountMeta.account_id).where(AccountMeta.controller_id == cid)
        ).all()
    )
    filtered = [a for a in all_accounts if a.id in assigned_ids]
    return str(cid), ctrl.name, filtered


def build_category_resolver(db: Session) -> dict[str, Any]:
    """Load AssetCategory tree and HoldingCategoryMapping for fast symbol -> category resolution."""
    cats = list(db.scalars(select(AssetCategory).order_by(AssetCategory.sort_order, AssetCategory.id)).all())
    cat_by_id = {c.id: c for c in cats}

    cash_root: AssetCategory | None = None
    cash_leaf: AssetCategory | None = None
    for c in cats:
        if c.is_cash_bucket or c.name == "现金":
            if c.parent_id is None and cash_root is None:
                cash_root = c
            elif c.parent_id is not None and cash_leaf is None:
                cash_leaf = c
    if cash_root is None and cash_leaf is not None:
        cash_root = cat_by_id.get(cash_leaf.parent_id)

    mappings = list(db.scalars(select(HoldingCategoryMapping)).all())
    sym_to_cat_id: dict[str, int] = {}
    for m in mappings:
        if m.category_id is not None and m.category_id in cat_by_id:
            sym_to_cat_id[m.symbol] = m.category_id
            sym_to_cat_id[clean_symbol_code(m.symbol)] = m.category_id

    def resolve_holding(symbol: str, clean_sym: str) -> tuple[AssetCategory | None, AssetCategory | None]:
        """Return (root_category, assigned_category) or (None, None) if unmapped."""
        cid = sym_to_cat_id.get(symbol) or sym_to_cat_id.get(clean_sym)
        if cid is None:
            return None, None
        cat = cat_by_id.get(cid)
        if not cat:
            return None, None
        root = cat if cat.parent_id is None else cat_by_id.get(cat.parent_id, cat)
        return root, cat

    return {
        "cats": cats,
        "cat_by_id": cat_by_id,
        "cash_root": cash_root,
        "cash_leaf": cash_leaf or cash_root,
        "resolve_holding": resolve_holding,
    }


def _load_daily_series_for_accounts(
    db: Session, ctrl_key: str, account_ids: list[str]
) -> list[dict[str, float | str]]:
    """Load daily series ('all' directly, or summed across selected accounts)."""
    if ctrl_key == "all":
        rows = list(
            db.scalars(
                select(GfDailySeries)
                .where(GfDailySeries.scope_key == "all")
                .order_by(GfDailySeries.date.asc())
            ).all()
        )
        return [
            {
                "date": r.date,
                "total_value": r.total_value,
                "total_investment": r.total_investment,
                "net_performance": r.net_performance,
            }
            for r in rows
        ]

    if not account_ids:
        return []

    rows = list(
        db.scalars(
            select(GfDailySeries)
            .where(GfDailySeries.scope_key.in_(account_ids))
            .order_by(GfDailySeries.date.asc())
        ).all()
    )
    by_date: dict[str, dict[str, float]] = defaultdict(
        lambda: {"total_value": 0.0, "total_investment": 0.0, "net_performance": 0.0}
    )
    for r in rows:
        b = by_date[r.date]
        b["total_value"] += r.total_value
        b["total_investment"] += r.total_investment
        b["net_performance"] += r.net_performance

    return [
        {
            "date": dt,
            "total_value": vals["total_value"],
            "total_investment": vals["total_investment"],
            "net_performance": vals["net_performance"],
        }
        for dt, vals in sorted(by_date.items(), key=lambda x: x[0])
    ]


def get_overview_kpi(db: Session, controller_id: str = "all") -> OverviewKpiOut:
    ctrl_key, ctrl_name, accounts = resolve_perspective(db, controller_id)
    acc_ids = [a.id for a in accounts]

    holdings = (
        list(db.scalars(select(GfHolding).where(GfHolding.account_id.in_(acc_ids))).all())
        if acc_ids
        else []
    )

    total_holdings_val = sum(h.value_in_base for h in holdings)
    total_cash_val = sum(a.cash_in_base for a in accounts)
    total_net_worth = total_holdings_val + total_cash_val
    total_investment = sum(a.total_investment for a in accounts)
    if total_investment == 0.0:
        total_investment = sum(h.investment_in_base for h in holdings) + total_cash_val

    cumulative_pnl = sum(a.net_performance for a in accounts)
    if cumulative_pnl == 0.0 and holdings:
        cumulative_pnl = sum(h.net_performance for h in holdings)
    cumulative_return_pct = (cumulative_pnl / total_investment * 100.0) if total_investment > 0 else 0.0

    series = _load_daily_series_for_accounts(db, ctrl_key, acc_ids)
    latest_daily_pnl = 0.0
    latest_daily_return_pct = 0.0
    latest_date = ""
    if len(series) >= 2:
        last_pt = series[-1]
        prev_pt = series[-2]
        latest_date = str(last_pt["date"])
        latest_daily_pnl = float(last_pt["net_performance"]) - float(prev_pt["net_performance"])
        prev_val = float(prev_pt["total_value"])
        if prev_val > 0:
            latest_daily_return_pct = latest_daily_pnl / prev_val * 100.0
    elif len(series) == 1:
        latest_date = str(series[0]["date"])

    # Unified holding-level daily P&L & market-separated NAV freshness (CN vs US)
    resolver = build_category_resolver(db)
    acc_map = {a.id: a for a in accounts}
    snapshot = _build_holding_daily_pnl_snapshot(db, holdings, acc_map, resolver)

    unmapped_symbols: set[str] = {
        e["symbol"] for e in snapshot["enriched"] if e["root_cat"] is None
    }
    total_symbol_count = snapshot["total_symbol_count"]
    nav_updated_count = snapshot["updated_symbol_count"]
    ref_date = snapshot["reference_date"]

    # Prefer holding-level daily P&L when quotes exist so Overview matches Daily PnL Treemap
    if snapshot["updated_symbol_count"] > 0 and snapshot["total_market_value"] > 0:
        holding_daily_pnl = snapshot["total_daily_pnl"]
        prev_net_worth = total_net_worth - holding_daily_pnl
        latest_daily_pnl = holding_daily_pnl
        latest_daily_return_pct = (
            (holding_daily_pnl / prev_net_worth * 100.0) if prev_net_worth > 0 else 0.0
        )

    return OverviewKpiOut(
        controller_id=ctrl_key,
        controller_name=ctrl_name,
        total_net_worth=round(total_net_worth, 2),
        total_holdings_value=round(total_holdings_val, 2),
        total_cash_value=round(total_cash_val, 2),
        cash_ratio_pct=round((total_cash_val / total_net_worth * 100.0) if total_net_worth > 0 else 0.0, 2),
        total_investment=round(total_investment, 2),
        cumulative_pnl=round(cumulative_pnl, 2),
        cumulative_return_pct=round(cumulative_return_pct, 2),
        latest_daily_pnl=round(latest_daily_pnl, 2),
        latest_daily_return_pct=round(latest_daily_return_pct, 2),
        latest_date=ref_date or latest_date,
        nav_updated_count=nav_updated_count,
        total_symbol_count=total_symbol_count,
        nav_freshness_label=f"{nav_updated_count}/{total_symbol_count}",
        unmapped_symbol_count=len(unmapped_symbols),
        account_count=len(accounts),
        market_breakdown=snapshot["market_breakdown"],
    )


async def get_performance_and_drawdown(
    db: Session,
    controller_id: str = "all",
    range_str: str = "1y",
    benchmark: str = "000300.SH",
) -> PerformanceSeriesOut:
    ctrl_key, _, accounts = resolve_perspective(db, controller_id)
    acc_ids = [a.id for a in accounts]
    raw_series = _load_daily_series_for_accounts(db, ctrl_key, acc_ids)

    slice_days = {"1m": 30, "3m": 90, "6m": 180, "1y": 365, "5y": 1825}
    today_iso = date.today().isoformat()
    if range_str == "ytd":
        cutoff = f"{date.today().year}-01-01"
    elif range_str in slice_days:
        cutoff = (date.today() - timedelta(days=slice_days[range_str])).isoformat()
    else:
        cutoff = ""

    window = [pt for pt in raw_series if not cutoff or str(pt["date"]) >= cutoff]
    if not window and raw_series:
        window = raw_series

    # Fetch benchmark curve (Fuyao first, fallback to Ghostfolio PG MarketData)
    bm_code = (benchmark or "").strip().upper()
    bm_rows: list[dict[str, Any]] = []
    if bm_code and window:
        start_dt = str(window[0]["date"])
        end_dt = str(window[-1]["date"]) or today_iso
        bm_rows = await fuyao_client.fetch_benchmark_series(db, bm_code, start_dt, end_dt)
        if not bm_rows:
            alt_sym = bm_code[:-3] + ".SS" if bm_code.endswith(".SH") else bm_code
            bm_rows = fetch_market_history_from_db(alt_sym, start_dt) or fetch_market_history_from_db(bm_code, start_dt)

    bm_by_date = {r["date"]: float(r["close"]) for r in bm_rows}
    bm_sorted_dates = sorted(bm_by_date.keys())

    # Chain cash-flow-adjusted daily returns so deposits don't distort return % or drawdown
    nav_index = 1.0
    peak_index = 1.0
    peak_date = str(window[0]["date"]) if window else ""
    max_dd = 0.0
    max_dd_peak_date = peak_date
    max_dd_trough_date = peak_date
    max_dd_recovery_date: str | None = None
    in_max_dd = False

    prev_val: float | None = None
    prev_inv: float | None = None
    prev_perf: float | None = None
    bm_base_close: float | None = None
    last_bm_close: float | None = None
    bm_idx = 0

    points: list[PerformancePointOut] = []
    for pt in window:
        dt = str(pt["date"])
        val = float(pt["total_value"])
        inv = float(pt["total_investment"])
        perf = float(pt["net_performance"])

        if prev_perf is None:
            daily_pnl = 0.0
            daily_r = 0.0
        else:
            daily_pnl = perf - prev_perf
            cf = max(0.0, inv - (prev_inv or 0.0))
            denom = (prev_val or 0.0) + cf
            if denom <= 0:
                denom = max(inv, val, 1.0)
            daily_r = daily_pnl / denom if denom > 0 else 0.0
            daily_r = max(-0.5, min(0.5, daily_r))
            nav_index *= 1.0 + daily_r

        if nav_index >= peak_index:
            peak_index = nav_index
            peak_date = dt
            if in_max_dd and max_dd_recovery_date is None:
                max_dd_recovery_date = dt
                in_max_dd = False

        dd_pct = (nav_index / peak_index - 1.0) * 100.0 if peak_index > 0 else 0.0
        if dd_pct < max_dd:
            max_dd = dd_pct
            max_dd_peak_date = peak_date
            max_dd_trough_date = dt
            max_dd_recovery_date = None
            in_max_dd = True

        cum_ret_pct = (nav_index - 1.0) * 100.0

        while bm_idx < len(bm_sorted_dates) and bm_sorted_dates[bm_idx] <= dt:
            last_bm_close = bm_by_date[bm_sorted_dates[bm_idx]]
            if bm_base_close is None and last_bm_close > 0:
                bm_base_close = last_bm_close
            bm_idx += 1

        bm_ret_pct: float | None = None
        alpha_pct: float | None = None
        if bm_base_close and last_bm_close:
            bm_ret_pct = round((last_bm_close / bm_base_close - 1.0) * 100.0, 2)
            alpha_pct = round(cum_ret_pct - bm_ret_pct, 2)

        points.append(
            PerformancePointOut(
                date=dt,
                portfolio_value=round(val, 2),
                investment=round(inv, 2),
                daily_pnl=round(daily_pnl, 2),
                cumulative_return_pct=round(cum_ret_pct, 2),
                benchmark_return_pct=bm_ret_pct,
                alpha_pct=alpha_pct,
                drawdown_pct=round(dd_pct, 2),
            )
        )
        prev_val = val
        prev_inv = inv
        prev_perf = perf

    latest_ret = points[-1].cumulative_return_pct if points else 0.0
    latest_bm = points[-1].benchmark_return_pct if points else None
    latest_alpha = points[-1].alpha_pct if points else None

    return PerformanceSeriesOut(
        controller_id=ctrl_key,
        range=range_str,
        benchmark=bm_code,
        benchmark_name=BENCHMARK_NAMES.get(bm_code, bm_code or "无基准"),
        latest_return_pct=latest_ret,
        benchmark_latest_return_pct=latest_bm,
        alpha_pct=latest_alpha,
        max_drawdown=MaxDrawdownInfo(
            peak_date=max_dd_peak_date,
            trough_date=max_dd_trough_date,
            recovery_date=max_dd_recovery_date,
            max_drawdown_pct=round(max_dd, 2),
        ),
        series=points,
    )


def get_monthly_matrix(db: Session, controller_id: str = "all") -> MonthlyMatrixOut:
    ctrl_key, _, accounts = resolve_perspective(db, controller_id)
    acc_ids = [a.id for a in accounts]
    raw_series = _load_daily_series_for_accounts(db, ctrl_key, acc_ids)

    if not raw_series:
        return MonthlyMatrixOut(controller_id=ctrl_key, rows=[])

    # Load symbol names & weights in this perspective for top_winner / top_loser estimation
    holdings = (
        list(db.scalars(select(GfHolding).where(GfHolding.account_id.in_(acc_ids))).all())
        if acc_ids
        else []
    )
    sym_name_map: dict[str, str] = {}
    sym_val_map: dict[str, float] = defaultdict(float)
    for h in holdings:
        sym_name_map[h.symbol] = h.name
        sym_val_map[h.symbol] += h.value_in_base

    monthly_sym_pct = fetch_monthly_symbol_changes_from_db(list(sym_name_map.keys()))

    # Compute daily PnL & daily return per date, then bucket into (year, month)
    ym_buckets: dict[tuple[int, int], dict[str, Any]] = defaultdict(
        lambda: {"nav_factor": 1.0, "pnl": 0.0}
    )
    years_seen: set[int] = set()

    prev_val: float | None = None
    prev_inv: float | None = None
    prev_perf: float | None = None

    for pt in raw_series:
        dt = str(pt["date"])
        val = float(pt["total_value"])
        inv = float(pt["total_investment"])
        perf = float(pt["net_performance"])
        yr = int(dt[:4])
        mo = int(dt[5:7])
        years_seen.add(yr)

        if prev_perf is not None:
            daily_pnl = perf - prev_perf
            cf = max(0.0, inv - (prev_inv or 0.0))
            denom = (prev_val or 0.0) + cf
            if denom <= 0:
                denom = max(inv, val, 1.0)
            daily_r = max(-0.5, min(0.5, daily_pnl / denom)) if denom > 0 else 0.0
            b = ym_buckets[(yr, mo)]
            b["nav_factor"] *= 1.0 + daily_r
            b["pnl"] += daily_pnl

        prev_val = val
        prev_inv = inv
        prev_perf = perf

    rows: list[YearlyReturnRowOut] = []
    for yr in sorted(years_seen, reverse=True):
        yr_factor = 1.0
        yr_pnl = 0.0
        cells: list[MonthlyCellOut] = []
        for mo in range(1, 13):
            if (yr, mo) in ym_buckets:
                b = ym_buckets[(yr, mo)]
                m_ret = (b["nav_factor"] - 1.0) * 100.0
                m_pnl = b["pnl"]
                yr_factor *= b["nav_factor"]
                yr_pnl += m_pnl

                sym_changes = monthly_sym_pct.get((yr, mo), {})
                scored = [
                    (sym, pct * max(sym_val_map.get(sym, 1.0), 1.0), pct)
                    for sym, pct in sym_changes.items()
                ]
                scored.sort(key=lambda x: x[1], reverse=True)
                top_w = None
                top_l = None
                if scored and scored[0][2] > 0.01:
                    top_w = f"{sym_name_map.get(scored[0][0], scored[0][0])} ({scored[0][2]:+.1f}%)"
                if scored and scored[-1][2] < -0.01:
                    top_l = f"{sym_name_map.get(scored[-1][0], scored[-1][0])} ({scored[-1][2]:+.1f}%)"

                cells.append(
                    MonthlyCellOut(
                        month=mo,
                        return_pct=round(m_ret, 2),
                        pnl_amount=round(m_pnl, 2),
                        top_winner=top_w,
                        top_loser=top_l,
                    )
                )
            else:
                cells.append(MonthlyCellOut(month=mo))

        rows.append(
            YearlyReturnRowOut(
                year=yr,
                months=cells,
                yearly_return_pct=round((yr_factor - 1.0) * 100.0, 2),
                yearly_pnl_amount=round(yr_pnl, 2),
            )
        )

    return MonthlyMatrixOut(controller_id=ctrl_key, rows=rows)


def get_attribution(
    db: Session,
    controller_id: str = "all",
    sort_by: str = "amount",
    limit: int = 5,
) -> AttributionOut:
    ctrl_key, _, accounts = resolve_perspective(db, controller_id)
    acc_ids = [a.id for a in accounts]
    holdings = (
        list(db.scalars(select(GfHolding).where(GfHolding.account_id.in_(acc_ids))).all())
        if acc_ids
        else []
    )
    total_portfolio_val = sum(h.value_in_base for h in holdings) + sum(a.cash_in_base for a in accounts)
    resolver = build_category_resolver(db)

    merged: dict[str, dict[str, Any]] = {}
    for h in holdings:
        if h.symbol not in merged:
            root_cat, leaf_cat = resolver["resolve_holding"](h.symbol, h.clean_symbol)
            chosen_cat = leaf_cat or root_cat
            merged[h.symbol] = {
                "symbol": h.symbol,
                "clean_symbol": h.clean_symbol,
                "name": h.name,
                "currency": h.currency,
                "quantity": 0.0,
                "market_price": h.market_price,
                "value_in_base": 0.0,
                "investment_in_base": 0.0,
                "net_performance": 0.0,
                "category_name": chosen_cat.name if chosen_cat else "待归类",
                "category_color": chosen_cat.color if chosen_cat else "#D4B483",
            }
        m = merged[h.symbol]
        m["quantity"] += h.quantity
        m["value_in_base"] += h.value_in_base
        m["investment_in_base"] += h.investment_in_base
        m["net_performance"] += h.net_performance

    all_items: list[AttributionItemOut] = []
    for m in merged.values():
        qty = m["quantity"]
        inv = m["investment_in_base"]
        val = m["value_in_base"]
        pnl = m["net_performance"]
        pct = (pnl / inv * 100.0) if inv > 0 else 0.0
        avg_cost = (inv / qty) if qty > 0 else 0.0
        w_pct = (val / total_portfolio_val * 100.0) if total_portfolio_val > 0 else 0.0
        all_items.append(
            AttributionItemOut(
                symbol=m["symbol"],
                clean_symbol=m["clean_symbol"],
                name=m["name"],
                currency=m["currency"],
                quantity=round(qty, 4),
                avg_cost_in_base=round(avg_cost, 4),
                market_price=round(m["market_price"], 4),
                value_in_base=round(val, 2),
                weight_pct=round(w_pct, 2),
                investment_in_base=round(inv, 2),
                net_performance=round(pnl, 2),
                net_performance_pct=round(pct, 2),
                category_name=m["category_name"],
                category_color=m["category_color"],
            )
        )

    key_fn = (
        (lambda x: x.net_performance_pct)
        if sort_by == "rate"
        else (lambda x: x.net_performance)
    )
    winners = sorted([i for i in all_items if key_fn(i) > 0], key=key_fn, reverse=True)
    losers = sorted([i for i in all_items if key_fn(i) < 0], key=key_fn)

    if limit > 0:
        winners = winners[:limit]
        losers = losers[:limit]

    all_items.sort(key=key_fn, reverse=True)
    return AttributionOut(
        controller_id=ctrl_key,
        sort_by=sort_by,
        winners=winners,
        losers=losers,
        all_items=all_items,
    )


def get_holding_activities(
    db: Session, symbol: str, controller_id: str = "all"
) -> list[HoldingActivityItemOut]:
    _, _, accounts = resolve_perspective(db, controller_id)
    acc_map = {a.id: a.name for a in accounts}
    if not acc_map:
        return []

    c_sym = clean_symbol_code(symbol)
    rows = list(
        db.scalars(
            select(GfActivity)
            .where(
                GfActivity.account_id.in_(list(acc_map.keys())),
                (GfActivity.symbol == symbol) | (GfActivity.clean_symbol == c_sym),
            )
            .order_by(GfActivity.activity_date.desc())
        ).all()
    )
    return [
        HoldingActivityItemOut(
            id=r.id,
            account_id=r.account_id,
            account_name=acc_map.get(r.account_id, r.account_id),
            activity_type=r.activity_type,
            activity_date=r.activity_date,
            quantity=r.quantity,
            unit_price=r.unit_price,
            fee=r.fee,
            currency=r.currency,
            comment=r.comment,
        )
        for r in rows
    ]


def get_monthly_activities(
    db: Session, year: int, month: int | None = None, controller_id: str = "all"
) -> list[HoldingActivityItemOut]:
    _, _, accounts = resolve_perspective(db, controller_id)
    acc_map = {a.id: a.name for a in accounts}
    if not acc_map:
        return []

    prefix = f"{year:04d}-{month:02d}" if month else f"{year:04d}-"
    rows = list(
        db.scalars(
            select(GfActivity)
            .where(
                GfActivity.account_id.in_(list(acc_map.keys())),
                GfActivity.activity_date.like(f"{prefix}%"),
            )
            .order_by(GfActivity.activity_date.desc())
        ).all()
    )
    return [
        HoldingActivityItemOut(
            id=r.id,
            account_id=r.account_id,
            account_name=acc_map.get(r.account_id, r.account_id),
            activity_type=r.activity_type,
            activity_date=r.activity_date,
            quantity=r.quantity,
            unit_price=r.unit_price,
            fee=r.fee,
            currency=f"{r.symbol_name or r.symbol} ({r.currency})".strip(),
            comment=r.comment,
        )
        for r in rows
    ]


def get_treemap(db: Session, controller_id: str = "all") -> TreemapOut:
    ctrl_key, _, accounts = resolve_perspective(db, controller_id)
    acc_map = {a.id: a for a in accounts}
    acc_ids = list(acc_map.keys())
    holdings = (
        list(db.scalars(select(GfHolding).where(GfHolding.account_id.in_(acc_ids))).all())
        if acc_ids
        else []
    )

    resolver = build_category_resolver(db)
    cash_root: AssetCategory | None = resolver["cash_root"]

    # Group Key -> {meta, leaves_by_symbol}
    groups_data: dict[str, dict[str, Any]] = {}

    def _ensure_group(gid: int | None, name: str, color: str, target_w: float) -> dict[str, Any]:
        gkey = f"cat:{gid}" if gid is not None else "unmapped"
        if gkey not in groups_data:
            groups_data[gkey] = {
                "category_id": gid,
                "name": name,
                "color": color,
                "target_weight": target_w,
                "leaves": {},
            }
        return groups_data[gkey]

    for h in holdings:
        if h.value_in_base <= 0:
            continue
        root_cat, leaf_cat = resolver["resolve_holding"](h.symbol, h.clean_symbol)
        if root_cat is not None:
            g = _ensure_group(root_cat.id, root_cat.name, root_cat.color, root_cat.target_weight)
            leaf_color = (leaf_cat or root_cat).color
        else:
            g = _ensure_group(None, "待归类", "#A8A29E", 0.0)
            leaf_color = "#A8A29E"

        if h.symbol not in g["leaves"]:
            g["leaves"][h.symbol] = {
                "name": h.name,
                "symbol": h.symbol,
                "value": 0.0,
                "investment": 0.0,
                "net_performance": 0.0,
                "color": leaf_color,
                "accounts": set(),
            }
        lf = g["leaves"][h.symbol]
        lf["value"] += h.value_in_base
        lf["investment"] += h.investment_in_base
        lf["net_performance"] += h.net_performance
        lf["accounts"].add(acc_map[h.account_id].name)

    # Route uninvested account cash balances into the Cash bucket by default
    for acc in accounts:
        if acc.cash_in_base <= 0.01:
            continue
        if cash_root is not None:
            g = _ensure_group(cash_root.id, cash_root.name, cash_root.color, cash_root.target_weight)
            c_color = cash_root.color
        else:
            g = _ensure_group(-1, "现金", "#C27D60", 0.0)
            c_color = "#C27D60"

        leaf_key = f"CASH:{acc.id}"
        g["leaves"][leaf_key] = {
            "name": f"{acc.name} · 现金",
            "symbol": acc.currency or "CASH",
            "value": acc.cash_in_base,
            "investment": acc.cash_in_base,
            "net_performance": 0.0,
            "color": c_color,
            "accounts": {acc.name},
        }

    total_value = sum(
        lf["value"] for g in groups_data.values() for lf in g["leaves"].values()
    )

    groups_out: list[TreemapGroupOut] = []
    for g in groups_data.values():
        children: list[TreemapLeafOut] = []
        g_val = 0.0
        g_inv = 0.0
        g_pnl = 0.0
        for lf in g["leaves"].values():
            val = lf["value"]
            inv = lf["investment"]
            pnl = lf["net_performance"]
            pct = (pnl / inv * 100.0) if inv > 0 else 0.0
            g_val += val
            g_inv += inv
            g_pnl += pnl
            children.append(
                TreemapLeafOut(
                    name=lf["name"],
                    symbol=lf["symbol"],
                    value=round(val, 2),
                    weight_pct=round((val / total_value * 100.0) if total_value > 0 else 0.0, 2),
                    net_performance=round(pnl, 2),
                    net_performance_pct=round(pct, 2),
                    color=lf["color"],
                    accounts=sorted(lf["accounts"]),
                )
            )
        children.sort(key=lambda c: c.value, reverse=True)
        g_pct = (g_pnl / g_inv * 100.0) if g_inv > 0 else 0.0
        groups_out.append(
            TreemapGroupOut(
                category_id=g["category_id"],
                name=g["name"],
                color=g["color"],
                value=round(g_val, 2),
                weight_pct=round((g_val / total_value * 100.0) if total_value > 0 else 0.0, 2),
                target_weight=g["target_weight"],
                net_performance=round(g_pnl, 2),
                net_performance_pct=round(g_pct, 2),
                children=children,
            )
        )

    groups_out.sort(key=lambda g: g.value, reverse=True)
    return TreemapOut(
        controller_id=ctrl_key,
        total_value=round(total_value, 2),
        groups=groups_out,
    )


def get_sankey(
    db: Session, controller_id: str = "all", category_level: int = 1
) -> SankeyOut:
    """Build 3-layer Sankey: Layer 0 (Controller) -> Layer 1 (Account) -> Layer 2 (AssetCategory)."""
    ctrl_key, _, accounts = resolve_perspective(db, controller_id)
    acc_ids = [a.id for a in accounts]
    holdings = (
        list(db.scalars(select(GfHolding).where(GfHolding.account_id.in_(acc_ids))).all())
        if acc_ids
        else []
    )

    controllers = {
        c.id: c for c in db.scalars(select(ControllerConfig)).all()
    }
    acc_meta = {
        m.account_id: m for m in db.scalars(select(AccountMeta)).all()
    }
    resolver = build_category_resolver(db)
    cash_cat = resolver["cash_leaf"] if category_level == 2 else resolver["cash_root"]

    holdings_by_acc: dict[str, list[GfHolding]] = defaultdict(list)
    for h in holdings:
        if h.value_in_base > 0:
            holdings_by_acc[h.account_id].append(h)

    node_meta: dict[str, dict[str, Any]] = {}
    link_values: dict[tuple[str, str], float] = defaultdict(float)

    def _add_node(nid: str, name: str, layer: int, raw_id: str, color: str, delta_val: float) -> None:
        if nid not in node_meta:
            node_meta[nid] = {
                "id": nid,
                "name": name,
                "layer": layer,
                "raw_id": raw_id,
                "color": color,
                "value": 0.0,
            }
        node_meta[nid]["value"] += delta_val

    for acc in accounts:
        acc_holdings = holdings_by_acc.get(acc.id, [])
        acc_sec_val = sum(h.value_in_base for h in acc_holdings)
        acc_cash_val = max(0.0, acc.cash_in_base)
        acc_total = acc_sec_val + acc_cash_val
        if acc_total <= 0.01:
            continue

        meta = acc_meta.get(acc.id)
        ctrl = controllers.get(meta.controller_id) if (meta and meta.controller_id) else None
        ctrl_nid = f"ctrl:{ctrl.id}" if ctrl else "ctrl:unassigned"
        ctrl_name = ctrl.name if ctrl else "未分配控制人"
        ctrl_color = ctrl.color if ctrl else "#78716C"
        ctrl_raw = str(ctrl.id) if ctrl else "unassigned"

        acc_nid = f"acc:{acc.id}"
        acc_display = (meta.alias_name if (meta and meta.alias_name) else acc.name)

        _add_node(ctrl_nid, ctrl_name, 0, ctrl_raw, ctrl_color, acc_total)
        _add_node(acc_nid, acc_display, 1, acc.id, ctrl_color, acc_total)
        link_values[(ctrl_nid, acc_nid)] += acc_total

        # Account -> AssetCategory links for holdings
        for h in acc_holdings:
            root_cat, leaf_cat = resolver["resolve_holding"](h.symbol, h.clean_symbol)
            chosen = (leaf_cat or root_cat) if category_level == 2 else root_cat
            if chosen is not None:
                cat_nid = f"cat:{chosen.id}"
                _add_node(cat_nid, chosen.name, 2, str(chosen.id), chosen.color, h.value_in_base)
            else:
                cat_nid = "cat:unmapped"
                _add_node(cat_nid, "待归类", 2, "unmapped", "#A8A29E", h.value_in_base)
            link_values[(acc_nid, cat_nid)] += h.value_in_base

        # Account -> Cash category link for uninvested cash
        if acc_cash_val > 0.01:
            if cash_cat is not None:
                cat_nid = f"cat:{cash_cat.id}"
                _add_node(cat_nid, cash_cat.name, 2, str(cash_cat.id), cash_cat.color, acc_cash_val)
            else:
                cat_nid = "cat:cash"
                _add_node(cat_nid, "现金", 2, "cash", "#C27D60", acc_cash_val)
            link_values[(acc_nid, cat_nid)] += acc_cash_val

    layer_totals: dict[int, float] = defaultdict(float)
    for n in node_meta.values():
        layer_totals[n["layer"]] += n["value"]
    total_val = layer_totals.get(1, 0.0)

    nodes_out = [
        SankeyNodeOut(
            id=n["id"],
            name=n["name"],
            layer=n["layer"],
            raw_id=n["raw_id"],
            color=n["color"],
            value=round(n["value"], 2),
            total_ratio_pct=round((n["value"] / total_val * 100.0) if total_val > 0 else 0.0, 2),
            layer_ratio_pct=round(
                (n["value"] / layer_totals[n["layer"]] * 100.0) if layer_totals[n["layer"]] > 0 else 0.0,
                2,
            ),
        )
        for n in sorted(node_meta.values(), key=lambda x: (x["layer"], -x["value"]))
    ]

    links_out = [
        SankeyLinkOut(
            source=src,
            target=dst,
            value=round(val, 2),
            total_ratio_pct=round((val / total_val * 100.0) if total_val > 0 else 0.0, 2),
        )
        for (src, dst), val in sorted(link_values.items(), key=lambda x: -x[1])
        if val > 0.01
    ]

    return SankeyOut(
        controller_id=ctrl_key,
        category_level=category_level,
        total_value=round(total_val, 2),
        nodes=nodes_out,
        links=links_out,
    )


def get_daily_pnl_treemap(
    db: Session, controller_id: str = "all"
) -> DailyPnlTreemapOut:
    """
    Build 2-level Daily PnL & NAV Freshness Treemap with CN/US market breakdown:
    Level 1 (Custom AssetCategory) -> Level 2 (Holding with daily_pnl_amount, daily_pnl_pct, nav_date, nav_status).
    """
    ctrl_key, _, accounts = resolve_perspective(db, controller_id)
    acc_map = {a.id: a for a in accounts}
    acc_ids = list(acc_map.keys())
    holdings = (
        list(db.scalars(select(GfHolding).where(GfHolding.account_id.in_(acc_ids))).all())
        if acc_ids
        else []
    )

    resolver = build_category_resolver(db)
    snapshot = _build_holding_daily_pnl_snapshot(db, holdings, acc_map, resolver)

    groups_bucket: dict[str, dict[str, Any]] = {}
    total_market_val = snapshot["total_market_value"]

    for item in snapshot["enriched"]:
        val = item["market_value"]
        root_cat = item["root_cat"]
        if root_cat is not None:
            gkey = f"cat:{root_cat.id}"
            g_id = root_cat.id
            g_name = root_cat.name
            g_color = root_cat.color
        else:
            gkey = "unmapped"
            g_id = None
            g_name = "待归类"
            g_color = "#A8A29E"

        if gkey not in groups_bucket:
            groups_bucket[gkey] = {
                "category_id": g_id,
                "name": g_name,
                "color": g_color,
                "market_value": 0.0,
                "daily_pnl_amount": 0.0,
                "updated_count": 0,
                "total_count": 0,
                "children": [],
            }
        gb = groups_bucket[gkey]
        gb["market_value"] += val
        gb["daily_pnl_amount"] += item["daily_pnl_amount"]
        gb["total_count"] += 1
        if item["is_updated"]:
            gb["updated_count"] += 1

        gb["children"].append(
            DailyPnlTreemapLeafOut(
                symbol=item["symbol"],
                clean_symbol=item["clean_symbol"],
                name=item["name"],
                market=item["market"],
                market_label=item["market_label"],
                market_value=round(val, 2),
                weight_pct=round((val / total_market_val * 100.0) if total_market_val > 0 else 0.0, 2),
                daily_pnl_amount=round(item["daily_pnl_amount"], 2),
                daily_pnl_pct=round(item["daily_pnl_pct"], 2),
                nav_date=item["nav_date"],
                expected_nav_date=item["expected_nav_date"],
                is_t1_qdii=item["is_t1_qdii"],
                nav_status=item["nav_status"],
                accounts=sorted(item["accounts"]),
            )
        )

    groups_out: list[DailyPnlTreemapGroupOut] = []
    for gb in groups_bucket.values():
        gb["children"].sort(key=lambda c: c.market_value, reverse=True)
        g_val = gb["market_value"]
        g_pnl = gb["daily_pnl_amount"]
        prev_g_val = g_val - g_pnl
        g_pct = (g_pnl / prev_g_val * 100.0) if prev_g_val > 0 else 0.0
        groups_out.append(
            DailyPnlTreemapGroupOut(
                category_id=gb["category_id"],
                name=gb["name"],
                color=gb["color"],
                market_value=round(g_val, 2),
                weight_pct=round((g_val / total_market_val * 100.0) if total_market_val > 0 else 0.0, 2),
                daily_pnl_amount=round(g_pnl, 2),
                daily_pnl_pct=round(g_pct, 2),
                updated_count=gb["updated_count"],
                total_count=gb["total_count"],
                children=gb["children"],
            )
        )
    groups_out.sort(key=lambda g: g.market_value, reverse=True)
    updated_sym_cnt = snapshot["updated_symbol_count"]
    total_sym_cnt = snapshot["total_symbol_count"]

    return DailyPnlTreemapOut(
        controller_id=ctrl_key,
        reference_date=snapshot["reference_date"],
        total_market_value=round(total_market_val, 2),
        total_daily_pnl_amount=round(snapshot["total_daily_pnl"], 2),
        updated_symbol_count=updated_sym_cnt,
        total_symbol_count=total_sym_cnt,
        freshness_label=f"{updated_sym_cnt}/{total_sym_cnt}",
        market_breakdown=snapshot["market_breakdown"],
        groups=groups_out,
    )


def _is_equity_holding(
    h_asset_class: str,
    root_cat: AssetCategory | None,
) -> bool:
    """Determine if a holding belongs to the Equity denominator for penetration_rate."""
    if root_cat is not None:
        r_name = root_cat.name
        if any(k in r_name for k in ("固收", "债", "商品", "另类", "黄金", "现金", "货币")):
            return False
        if any(k in r_name for k in ("权益", "股票", "股")):
            return True
    return (h_asset_class or "").upper() == "EQUITY"


def get_stock_lookthrough(
    db: Session, controller_id: str = "all"
) -> StockLookthroughOut:
    """
    Compute underlying company-level stock exposure across direct stocks and funds/ETFs:
    - Direct Stock: exposure = market_value * 100%
    - Fund / ETF: exposure = fund_market_value * (weight / 100%)
    Merges identical companies via StockAlias and computes penetration_rate & top10_concentration.
    """
    ctrl_key, _, accounts = resolve_perspective(db, controller_id)
    acc_ids = [a.id for a in accounts]
    holdings = (
        list(db.scalars(select(GfHolding).where(GfHolding.account_id.in_(acc_ids))).all())
        if acc_ids
        else []
    )

    total_cash_val = sum(max(0.0, a.cash_in_base) for a in accounts)
    merged_holdings: dict[str, dict[str, Any]] = {}
    for h in holdings:
        if h.value_in_base <= 0:
            continue
        if h.symbol not in merged_holdings:
            merged_holdings[h.symbol] = {
                "symbol": h.symbol,
                "clean_symbol": h.clean_symbol,
                "name": h.name,
                "asset_class": h.asset_class,
                "asset_sub_class": h.asset_sub_class,
                "market_value": 0.0,
            }
        merged_holdings[h.symbol]["market_value"] += h.value_in_base

    total_holdings_val = sum(m["market_value"] for m in merged_holdings.values())
    total_portfolio_val = total_holdings_val + total_cash_val

    resolver = build_category_resolver(db)
    alias_lookup = build_alias_lookup(db)

    all_under = list(db.scalars(select(FundUnderlyingHolding)).all())
    under_map: dict[str, list[FundUnderlyingHolding]] = defaultdict(list)
    for u in all_under:
        under_map[u.fund_symbol].append(u)
        c_key = clean_symbol_code(u.fund_symbol)
        if c_key != u.fund_symbol:
            under_map[c_key].append(u)

    def _expand_constituents(
        f_sym: str, c_sym: str, depth: int = 0, visited: set[str] | None = None
    ) -> list[tuple[str, str, float]]:
        """Recursively expand feeder funds if a constituent itself is in FundUnderlyingHolding."""
        if depth > 2:
            return []
        seen = set(visited or set())
        seen.add(f_sym)
        seen.add(c_sym)

        rows = under_map.get(f_sym) or under_map.get(c_sym) or []
        # Deduplicate in case both f_sym and c_sym were indexed to same rows
        unique_rows = {r.id: r for r in rows}.values()
        expanded: list[tuple[str, str, float]] = []
        for r in unique_rows:
            sub_clean = clean_symbol_code(r.stock_symbol)
            if (
                r.stock_symbol not in seen
                and sub_clean not in seen
                and (r.stock_symbol in under_map or sub_clean in under_map)
            ):
                sub_items = _expand_constituents(r.stock_symbol, sub_clean, depth + 1, seen)
                if sub_items:
                    scale = r.weight / 100.0
                    for s_sym, s_name, s_w in sub_items:
                        expanded.append((s_sym, s_name, scale * s_w))
                    continue
            canon_sym, canon_name = resolve_company_identity(
                r.stock_symbol, r.stock_name, alias_lookup
            )
            expanded.append((canon_sym, canon_name, r.weight))
        return expanded

    company_buckets: dict[str, dict[str, Any]] = {}
    total_equity_val = 0.0
    penetrated_equity_val = 0.0
    unpenetrated_funds: list[UnpenetratedFundOut] = []

    for sym, m in merged_holdings.items():
        val = m["market_value"]
        root_cat, _ = resolver["resolve_holding"](sym, m["clean_symbol"])
        is_eq = _is_equity_holding(m["asset_class"], root_cat)
        if is_eq:
            total_equity_val += val

        is_fund = is_fund_or_etf_holding(sym, m["clean_symbol"], m["name"], m["asset_sub_class"])
        constituents = _expand_constituents(sym, m["clean_symbol"])

        if constituents:
            # Merge duplicate canonical symbols within the same fund
            per_fund_company: dict[str, tuple[str, float]] = {}
            for c_sym, c_name, w_pct in constituents:
                prev_name, prev_w = per_fund_company.get(c_sym, (c_name, 0.0))
                per_fund_company[c_sym] = (prev_name or c_name, prev_w + w_pct)

            covered_w = min(100.0, sum(w for _, w in per_fund_company.values()))
            if is_eq:
                penetrated_equity_val += val * (covered_w / 100.0)
                if covered_w < 99.5:
                    unpenetrated_funds.append(
                        UnpenetratedFundOut(
                            symbol=sym,
                            name=m["name"],
                            market_value=round(val, 2),
                            covered_weight_pct=round(covered_w, 2),
                            unpenetrated_value=round(val * (1.0 - covered_w / 100.0), 2),
                        )
                    )

            for c_sym, (c_name, w_pct) in per_fund_company.items():
                contrib = val * (w_pct / 100.0)
                if contrib <= 0:
                    continue
                bucket = company_buckets.setdefault(
                    c_sym,
                    {"stock_symbol": c_sym, "stock_name": c_name, "total": 0.0, "sources": []},
                )
                bucket["total"] += contrib
                bucket["sources"].append(
                    {
                        "source_type": "fund",
                        "symbol": sym,
                        "name": m["name"],
                        "holding_market_value": round(val, 2),
                        "weight_in_source_pct": round(w_pct, 2),
                        "contributed_value": contrib,
                    }
                )
        elif not is_fund and is_eq:
            # Direct individual stock -> 100% penetrated
            c_sym, c_name = resolve_company_identity(sym, m["name"], alias_lookup)
            penetrated_equity_val += val
            bucket = company_buckets.setdefault(
                c_sym,
                {"stock_symbol": c_sym, "stock_name": c_name, "total": 0.0, "sources": []},
            )
            bucket["total"] += val
            bucket["sources"].append(
                {
                    "source_type": "direct",
                    "symbol": sym,
                    "name": m["name"],
                    "holding_market_value": round(val, 2),
                    "weight_in_source_pct": 100.0,
                    "contributed_value": val,
                }
            )
        elif is_fund and is_eq:
            unpenetrated_funds.append(
                UnpenetratedFundOut(
                    symbol=sym,
                    name=m["name"],
                    market_value=round(val, 2),
                    covered_weight_pct=0.0,
                    unpenetrated_value=round(val, 2),
                )
            )

    items_out: list[StockExposureItemOut] = []
    for b in company_buckets.values():
        comp_total = b["total"]
        b["sources"].sort(key=lambda s: s["contributed_value"], reverse=True)
        sources_out = [
            StockExposureSourceOut(
                source_type=s["source_type"],
                symbol=s["symbol"],
                name=s["name"],
                holding_market_value=s["holding_market_value"],
                weight_in_source_pct=s["weight_in_source_pct"],
                contributed_value=round(s["contributed_value"], 2),
                share_of_company_pct=round(
                    (s["contributed_value"] / comp_total * 100.0) if comp_total > 0 else 0.0,
                    2,
                ),
            )
            for s in b["sources"]
        ]
        items_out.append(
            StockExposureItemOut(
                stock_symbol=b["stock_symbol"],
                stock_name=b["stock_name"],
                total_exposure_value=round(comp_total, 2),
                portfolio_pct=round(
                    (comp_total / total_portfolio_val * 100.0) if total_portfolio_val > 0 else 0.0,
                    2,
                ),
                equity_pct=round(
                    (comp_total / total_equity_val * 100.0) if total_equity_val > 0 else 0.0,
                    2,
                ),
                sources=sources_out,
            )
        )

    items_out.sort(key=lambda x: x.total_exposure_value, reverse=True)
    unpenetrated_funds.sort(key=lambda f: f.unpenetrated_value, reverse=True)

    penetration_rate = (
        (penetrated_equity_val / total_equity_val * 100.0) if total_equity_val > 0 else 0.0
    )
    top10_port_conc = sum(i.portfolio_pct for i in items_out[:10])
    top10_eq_conc = sum(i.equity_pct for i in items_out[:10])

    return StockLookthroughOut(
        controller_id=ctrl_key,
        total_portfolio_value=round(total_portfolio_val, 2),
        total_equity_value=round(total_equity_val, 2),
        penetrated_equity_value=round(penetrated_equity_val, 2),
        penetration_rate=round(min(100.0, penetration_rate), 2),
        top10_concentration=round(top10_port_conc, 2),
        top10_equity_concentration=round(top10_eq_conc, 2),
        total_companies_count=len(items_out),
        items=items_out,
        unpenetrated_funds=unpenetrated_funds,
    )
