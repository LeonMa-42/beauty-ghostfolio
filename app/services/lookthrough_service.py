import csv
import io
import logging
import re
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any

import httpx
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.models.local import FundUnderlyingHolding, StockAlias
from app.models.mirror import GfHolding
from app.schemas.lookthrough import (
    FundLookthroughSummaryOut,
    FundSyncDetailOut,
    FundUnderlyingItemOut,
    LookthroughImportPayload,
    LookthroughSyncPayload,
    LookthroughSyncResultOut,
    StockAliasCreate,
)
from app.services.fuyao_client import clean_symbol_code, fuyao_client, infer_thscode
from app.services.ghostfolio_db import fetch_symbol_profiles_from_db

logger = logging.getLogger(__name__)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def normalize_stock_ticker(raw_symbol: str) -> str:
    """Normalize stock ticker across US/HK/CN data providers (e.g. NVDA.O -> NVDA, 600150.SH -> 600150)."""
    s = (raw_symbol or "").strip().upper()
    if not s:
        return ""
    # US suffixes from Wind/Tonghuashun/Eastmoney
    for us_sfx in (".O", ".N", ".OQ", ".K", ".AM", ".US"):
        if s.endswith(us_sfx):
            s = s[: -len(us_sfx)]
            break
    s = s.replace("_", ".")
    # CN 6-digit stock codes
    for cn_sfx in (".SS", ".SH", ".SZ", ".BJ"):
        if s.endswith(cn_sfx) and s[:-3].isdigit() and len(s[:-3]) == 6:
            return s[:-3]
    # HK numeric stock codes (e.g. 00700.HK / 00700 -> 0700.HK)
    m_hk = re.match(r"^0*(\d{1,4})(?:\.HK)?$", s)
    if m_hk and (s.endswith(".HK") or len(s) == 5):
        return f"{int(m_hk.group(1)):04d}.HK"
    return s


def is_fund_or_etf_holding(symbol: str, clean_sym: str, name: str, asset_sub_class: str) -> bool:
    """Determine whether a Ghostfolio holding is a Fund/ETF rather than an individual stock."""
    sub = (asset_sub_class or "").upper()
    if sub in ("ETF", "MUTUALFUND"):
        return True
    u_sym = (symbol or "").upper()
    if u_sym.startswith("GF_"):
        return True
    if clean_sym.isdigit() and len(clean_sym) == 6:
        if clean_sym.startswith(("15", "16", "50", "51", "52", "56", "58")):
            return True
    u_name = (name or "").upper()
    if "ETF" in u_name or "INDEX FUND" in u_name or "联接" in u_name or "指数" in u_name:
        return True
    return False


def build_alias_lookup(db: Session) -> dict[str, tuple[str, str]]:
    """Return {UPPER_ALIAS_KEY: (canonical_symbol, canonical_name)}."""
    rows = db.scalars(select(StockAlias)).all()
    lookup: dict[str, tuple[str, str]] = {}
    for r in rows:
        lookup[r.alias_key.strip().upper()] = (r.canonical_symbol, r.canonical_name)
    return lookup


def resolve_company_identity(
    raw_symbol: str,
    raw_name: str,
    alias_lookup: dict[str, tuple[str, str]],
) -> tuple[str, str]:
    """Resolve raw stock symbol & name into normalized (canonical_symbol, canonical_name)."""
    norm_sym = normalize_stock_ticker(raw_symbol)
    clean_name = re.sub(r"\s+", " ", (raw_name or "").strip())
    upper_name = clean_name.upper()

    if norm_sym and norm_sym in alias_lookup:
        return alias_lookup[norm_sym]
    if upper_name and upper_name in alias_lookup:
        return alias_lookup[upper_name]

    # Strip common corporate suffixes (INC., CORP., LTD, CO.) and retry name lookup
    stripped_name = re.sub(
        r"\b(INCORPORATED|INC\.?|CORPORATION|CORP\.?|COMPANY|CO\.?|LIMITED|LTD\.?|PLC|HOLDINGS?)\b",
        "",
        upper_name,
    ).strip(" ,.-")
    stripped_name = re.sub(r"\s+", " ", stripped_name)
    if stripped_name and stripped_name in alias_lookup:
        return alias_lookup[stripped_name]

    final_sym = norm_sym or clean_name or "UNKNOWN"
    final_name = clean_name or final_sym
    return final_sym, final_name


def _try_fetch_via_akshare(code_6: str) -> tuple[list[dict[str, Any]], str]:
    """Optional akshare provider if akshare is installed in the runtime environment."""
    try:
        import akshare as ak  # type: ignore
    except ImportError:
        return [], ""

    current_year = datetime.now().year
    for yr in (str(current_year), str(current_year - 1)):
        try:
            df = ak.fund_portfolio_hold_em(symbol=code_6, date=yr)
            if df is None or df.empty:
                continue
            latest_quarter = str(df.iloc[0].get("季度", ""))
            sub_df = df[df["季度"] == latest_quarter] if latest_quarter else df.head(10)
            out: list[dict[str, Any]] = []
            for _, row in sub_df.iterrows():
                w = float(row.get("占净值比例", 0) or 0)
                if w <= 0:
                    continue
                out.append(
                    {
                        "stock_symbol": normalize_stock_ticker(str(row.get("股票代码", ""))),
                        "stock_name": str(row.get("股票简称", "")).strip(),
                        "weight": round(w, 4),
                        "report_date": latest_quarter[:10],
                    }
                )
            if out:
                return out, "akshare"
        except Exception as exc:
            logger.debug("akshare fetch failed for %s (%s): %s", code_6, yr, exc)
    return [], ""


async def _try_fetch_via_eastmoney_http(code_6: str) -> tuple[list[dict[str, Any]], str]:
    """Pure-HTTP parser for Eastmoney public quarterly top-10 holdings (works without pandas/akshare)."""
    if not (code_6.isdigit() and len(code_6) == 6):
        return [], ""
    url = f"https://fundf10.eastmoney.com/FundArchivesDatas.aspx?type=jjcc&code={code_6}&topline=10"
    try:
        async with httpx.AsyncClient(timeout=12.0, headers={"Referer": "https://fundf10.eastmoney.com/"}) as client:
            resp = await client.get(url)
            if resp.status_code != 200 or "<tbody>" not in resp.text:
                return [], ""
            text = resp.text
            m_date = re.search(r"截止至：<font[^>]*>(\d{4}-\d{2}-\d{2})</font>", text)
            rep_date = m_date.group(1) if m_date else ""
            first_tbody = text.split("<tbody>", 1)[1].split("</tbody>", 1)[0]
            rows_html = re.findall(r"<tr>(.*?)</tr>", first_tbody, flags=re.S)
            out: list[dict[str, Any]] = []
            for tr in rows_html:
                tds = [re.sub(r"<[^>]+>", "", td).strip() for td in re.findall(r"<td[^>]*>(.*?)</td>", tr, flags=re.S)]
                # Eastmoney columns: [序号, 股票代码, 股票名称, ..., 占净值比例, 持股数, 持仓市值]
                pct_idx = next((i for i, v in enumerate(tds) if v.endswith("%") and i >= 3), -1)
                if len(tds) >= 4 and pct_idx != -1:
                    raw_sym = tds[1]
                    raw_name = tds[2]
                    w = float(tds[pct_idx].rstrip("%").replace(",", ""))
                    if w > 0:
                        out.append(
                            {
                                "stock_symbol": normalize_stock_ticker(raw_sym),
                                "stock_name": raw_name,
                                "weight": round(w, 4),
                                "report_date": rep_date,
                            }
                        )
            if out:
                return out, "eastmoney"
    except Exception as exc:
        logger.debug("Eastmoney HTTP holdings fetch failed for %s: %s", code_6, exc)
    return [], ""


def _try_fetch_via_yfinance(symbol: str) -> tuple[list[dict[str, Any]], str]:
    """Optional yfinance provider for overseas ETFs if yfinance is installed."""
    try:
        import yfinance as yf  # type: ignore
    except ImportError:
        return [], ""

    try:
        ticker = yf.Ticker(symbol)
        fd = getattr(ticker, "funds_data", None)
        top_df = getattr(fd, "top_holdings", None) if fd is not None else None
        if top_df is None or top_df.empty:
            return [], ""
        out: list[dict[str, Any]] = []
        for idx_sym, row in top_df.iterrows():
            raw_w = float(row.get("Holding Percent", 0) or 0)
            w_pct = raw_w * 100.0 if raw_w <= 1.0 else raw_w
            if w_pct <= 0:
                continue
            out.append(
                {
                    "stock_symbol": normalize_stock_ticker(str(idx_sym)),
                    "stock_name": str(row.get("Name", idx_sym)).strip(),
                    "weight": round(w_pct, 4),
                    "report_date": "",
                }
            )
        if out:
            return out, "yfinance"
    except Exception as exc:
        logger.debug("yfinance top_holdings failed for %s: %s", symbol, exc)
    return [], ""


async def _resolve_single_fund_auto(
    db: Session,
    symbol: str,
    clean_sym: str,
    pg_profiles: dict[str, dict[str, Any]],
    alias_lookup: dict[str, tuple[str, str]],
) -> tuple[list[dict[str, Any]], str]:
    """Try multi-source providers (including 2-hop ETF feeder look-through) for a single fund."""
    thscode = infer_thscode(symbol) or infer_thscode(clean_sym)

    # 1. Domestic CN Mutual Funds / ETFs
    if thscode:
        # 1a. Optional akshare if installed
        if clean_sym.isdigit() and len(clean_sym) == 6:
            ak_rows, ak_prov = _try_fetch_via_akshare(clean_sym)
            if ak_rows:
                return ak_rows, ak_prov

        # 1b. Tonghuashun Fuyao API (supports both stock holdings & 2-hop ETF feeder funds!)
        fy_items = await fuyao_client.fetch_fund_portfolio_holdings(db, thscode, use_cache=False)
        if fy_items:
            expanded: dict[str, dict[str, Any]] = {}
            used_feeder = False
            for item in fy_items:
                if item["asset_type"] == "fund" and item["thscode"]:
                    sub_items = await fuyao_client.fetch_fund_portfolio_holdings(
                        db, item["thscode"], use_cache=True
                    )
                    if sub_items:
                        used_feeder = True
                        feeder_scale = item["weight"] / 100.0
                        for sub in sub_items:
                            if sub["asset_type"] == "fund":
                                continue
                            c_sym, c_name = resolve_company_identity(
                                sub["thscode"] or sub["ticker"], sub["name"], alias_lookup
                            )
                            eff_w = feeder_scale * sub["weight"]
                            if c_sym not in expanded:
                                expanded[c_sym] = {
                                    "stock_symbol": c_sym,
                                    "stock_name": c_name,
                                    "weight": 0.0,
                                    "report_date": sub["report_date"] or item["report_date"],
                                }
                            expanded[c_sym]["weight"] = round(expanded[c_sym]["weight"] + eff_w, 4)
                        continue

                c_sym, c_name = resolve_company_identity(
                    item["thscode"] or item["ticker"], item["name"], alias_lookup
                )
                if c_sym not in expanded:
                    expanded[c_sym] = {
                        "stock_symbol": c_sym,
                        "stock_name": c_name,
                        "weight": 0.0,
                        "report_date": item["report_date"],
                    }
                expanded[c_sym]["weight"] = round(expanded[c_sym]["weight"] + item["weight"], 4)

            if expanded:
                return list(expanded.values()), ("fuyao+feeder" if used_feeder else "fuyao")

        # 1c. Eastmoney public quarterly holdings fallback (especially useful for CN QDII funds)
        if clean_sym.isdigit() and len(clean_sym) == 6:
            em_rows, em_prov = await _try_fetch_via_eastmoney_http(clean_sym)
            if em_rows:
                dedup: dict[str, dict[str, Any]] = {}
                for r in em_rows:
                    c_sym, c_name = resolve_company_identity(r["stock_symbol"], r["stock_name"], alias_lookup)
                    if c_sym not in dedup:
                        dedup[c_sym] = {
                            "stock_symbol": c_sym,
                            "stock_name": c_name,
                            "weight": 0.0,
                            "report_date": r["report_date"],
                        }
                    dedup[c_sym]["weight"] = round(dedup[c_sym]["weight"] + r["weight"], 4)
                return list(dedup.values()), em_prov

    # 2. Overseas ETFs / Global Funds
    yf_rows, yf_prov = _try_fetch_via_yfinance(symbol)
    if yf_rows:
        return yf_rows, yf_prov

    prof = pg_profiles.get(symbol) or {}
    gh_holdings = prof.get("holdings") or []
    if isinstance(gh_holdings, list) and gh_holdings:
        dedup_gh: dict[str, dict[str, Any]] = {}
        for item in gh_holdings:
            if not isinstance(item, dict):
                continue
            raw_w = float(item.get("weight") or 0.0)
            w_pct = raw_w * 100.0 if raw_w <= 1.0 else raw_w
            if w_pct <= 0:
                continue
            c_sym, c_name = resolve_company_identity(
                str(item.get("symbol") or ""),
                str(item.get("name") or ""),
                alias_lookup,
            )
            if c_sym not in dedup_gh:
                dedup_gh[c_sym] = {
                    "stock_symbol": c_sym,
                    "stock_name": c_name,
                    "weight": 0.0,
                    "report_date": str(prof.get("updatedAt") or "")[:10],
                }
            dedup_gh[c_sym]["weight"] = round(dedup_gh[c_sym]["weight"] + w_pct, 4)
        if dedup_gh:
            return list(dedup_gh.values()), "ghostfolio_profile"

    return [], "none"


async def sync_fund_underlying_holdings(
    db: Session, payload: LookthroughSyncPayload
) -> LookthroughSyncResultOut:
    """Sync underlying stock holdings for funds/ETFs into local FundUnderlyingHolding table."""
    pg_profiles = fetch_symbol_profiles_from_db()
    alias_lookup = build_alias_lookup(db)

    all_gf_holdings = list(db.scalars(select(GfHolding)).all())
    by_sym: dict[str, GfHolding] = {}
    for h in all_gf_holdings:
        if h.symbol not in by_sym:
            by_sym[h.symbol] = h

    target_symbols: list[tuple[str, str, str]] = []
    if payload.fund_symbols:
        for req_sym in payload.fund_symbols:
            s = req_sym.strip()
            if not s:
                continue
            matched = by_sym.get(s) or next(
                (v for v in by_sym.values() if v.clean_symbol == clean_symbol_code(s)), None
            )
            if matched:
                target_symbols.append((matched.symbol, matched.clean_symbol, matched.name))
            else:
                target_symbols.append((s, clean_symbol_code(s), s))
    else:
        for h in by_sym.values():
            if h.asset_class.upper() == "COMMODITY":
                continue
            if is_fund_or_etf_holding(h.symbol, h.clean_symbol, h.name, h.asset_sub_class):
                target_symbols.append((h.symbol, h.clean_symbol, h.name))

    manual_protected_funds = set(
        db.scalars(
            select(FundUnderlyingHolding.fund_symbol)
            .where(FundUnderlyingHolding.source == "manual")
            .distinct()
        ).all()
    )

    synced_cnt = 0
    skipped_cnt = 0
    empty_cnt = 0
    details: list[FundSyncDetailOut] = []
    now = _utcnow()

    for sym, c_sym, f_name in target_symbols:
        if not payload.overwrite_manual and (
            sym in manual_protected_funds or c_sym in manual_protected_funds
        ):
            skipped_cnt += 1
            existing_rows = list(
                db.scalars(
                    select(FundUnderlyingHolding).where(
                        FundUnderlyingHolding.fund_symbol.in_([sym, c_sym])
                    )
                ).all()
            )
            details.append(
                FundSyncDetailOut(
                    fund_symbol=sym,
                    fund_name=f_name,
                    status="skipped_manual",
                    provider="manual",
                    stocks_count=len(existing_rows),
                    total_weight=round(sum(r.weight for r in existing_rows), 2),
                    report_date=existing_rows[0].report_date if existing_rows else "",
                    note="已存在手动维护持仓，跳过覆盖",
                )
            )
            continue

        stocks, provider = await _resolve_single_fund_auto(
            db, sym, c_sym, pg_profiles, alias_lookup
        )
        if not stocks:
            empty_cnt += 1
            details.append(
                FundSyncDetailOut(
                    fund_symbol=sym,
                    fund_name=f_name,
                    status="empty",
                    provider=provider,
                    stocks_count=0,
                    total_weight=0.0,
                    note="未获取到公开重仓股，可通过 /api/lookthrough/import 手动补充",
                )
            )
            continue

        db.execute(
            delete(FundUnderlyingHolding).where(
                FundUnderlyingHolding.fund_symbol.in_([sym, c_sym])
            )
        )
        rep_date = ""
        total_w = 0.0
        for st in stocks:
            rep_date = rep_date or st.get("report_date", "")
            total_w += st["weight"]
            db.add(
                FundUnderlyingHolding(
                    fund_symbol=sym,
                    stock_symbol=st["stock_symbol"],
                    stock_name=st["stock_name"],
                    weight=round(float(st["weight"]), 4),
                    report_date=st.get("report_date", ""),
                    source="auto",
                    updated_at=now,
                )
            )
        db.commit()
        synced_cnt += 1
        details.append(
            FundSyncDetailOut(
                fund_symbol=sym,
                fund_name=f_name,
                status="synced",
                provider=provider,
                stocks_count=len(stocks),
                total_weight=round(total_w, 2),
                report_date=rep_date,
            )
        )

    return LookthroughSyncResultOut(
        synced_funds=synced_cnt,
        skipped_manual_funds=skipped_cnt,
        empty_funds=empty_cnt,
        details=details,
    )


def _parse_csv_underlying(csv_text: str, default_report_date: str) -> list[dict[str, Any]]:
    text = (csv_text or "").strip()
    if not text:
        return []
    reader = csv.reader(io.StringIO(text))
    parsed: list[dict[str, Any]] = []
    for row_idx, cols in enumerate(reader):
        cells = [c.strip() for c in cols if c is not None]
        if not any(cells):
            continue
        # Skip header row if first weight column isn't numeric
        if row_idx == 0 and any(
            h in cells[0].lower() for h in ("symbol", "code", "ticker", "代码", "股票")
        ):
            continue
        if len(cells) == 2:
            s_sym, raw_w = cells[0], cells[1]
            s_name, rep_dt = cells[0], default_report_date
        elif len(cells) >= 3:
            s_sym, s_name, raw_w = cells[0], cells[1], cells[2]
            rep_dt = cells[3] if len(cells) >= 4 and cells[3] else default_report_date
        else:
            continue

        clean_w_str = raw_w.rstrip("%").strip()
        try:
            w = float(clean_w_str)
        except ValueError:
            continue
        if w <= 0 or w > 100:
            continue
        parsed.append(
            {
                "stock_symbol": s_sym,
                "stock_name": s_name or s_sym,
                "weight": w,
                "report_date": rep_dt,
            }
        )
    return parsed


def import_fund_underlying_holdings(
    db: Session, payload: LookthroughImportPayload
) -> list[FundUnderlyingItemOut]:
    """Import custom JSON or CSV underlying stock holdings for a fund (marked as source='manual')."""
    fund_sym = payload.fund_symbol.strip()
    if not fund_sym:
        raise ValueError("fund_symbol 不能为空")

    alias_lookup = build_alias_lookup(db)
    merged_inputs: dict[str, dict[str, Any]] = {}

    raw_rows: list[dict[str, Any]] = [item.model_dump() for item in payload.items]
    if payload.csv_text.strip():
        raw_rows.extend(_parse_csv_underlying(payload.csv_text, payload.report_date))

    if not raw_rows:
        raise ValueError("请提供非空的 items 数组或 csv_text 文本")

    for r in raw_rows:
        c_sym, c_name = resolve_company_identity(
            str(r.get("stock_symbol") or ""),
            str(r.get("stock_name") or ""),
            alias_lookup,
        )
        w = float(r["weight"])
        rep_dt = str(r.get("report_date") or payload.report_date or "").strip()
        if c_sym not in merged_inputs:
            merged_inputs[c_sym] = {
                "stock_symbol": c_sym,
                "stock_name": c_name,
                "weight": w,
                "report_date": rep_dt,
            }
        else:
            merged_inputs[c_sym]["weight"] = round(merged_inputs[c_sym]["weight"] + w, 4)

    now = _utcnow()
    clean_fund = clean_symbol_code(fund_sym)

    # Match canonical fund_symbol in GfHolding if present
    gf_match = db.scalar(
        select(GfHolding.symbol)
        .where((GfHolding.symbol == fund_sym) | (GfHolding.clean_symbol == clean_fund))
        .limit(1)
    )
    canonical_fund_sym = gf_match or fund_sym

    if payload.mode == "replace":
        db.execute(
            delete(FundUnderlyingHolding).where(
                FundUnderlyingHolding.fund_symbol.in_([canonical_fund_sym, fund_sym, clean_fund])
            )
        )
        for st in merged_inputs.values():
            db.add(
                FundUnderlyingHolding(
                    fund_symbol=canonical_fund_sym,
                    stock_symbol=st["stock_symbol"],
                    stock_name=st["stock_name"],
                    weight=round(st["weight"], 4),
                    report_date=st["report_date"],
                    source="manual",
                    updated_at=now,
                )
            )
    else:
        for st in merged_inputs.values():
            existing = db.scalar(
                select(FundUnderlyingHolding).where(
                    FundUnderlyingHolding.fund_symbol == canonical_fund_sym,
                    FundUnderlyingHolding.stock_symbol == st["stock_symbol"],
                )
            )
            if existing:
                existing.stock_name = st["stock_name"]
                existing.weight = round(st["weight"], 4)
                existing.report_date = st["report_date"] or existing.report_date
                existing.source = "manual"
                existing.updated_at = now
            else:
                db.add(
                    FundUnderlyingHolding(
                        fund_symbol=canonical_fund_sym,
                        stock_symbol=st["stock_symbol"],
                        stock_name=st["stock_name"],
                        weight=round(st["weight"], 4),
                        report_date=st["report_date"],
                        source="manual",
                        updated_at=now,
                    )
                )

    db.commit()
    rows = list(
        db.scalars(
            select(FundUnderlyingHolding)
            .where(FundUnderlyingHolding.fund_symbol == canonical_fund_sym)
            .order_by(FundUnderlyingHolding.weight.desc())
        ).all()
    )
    return [FundUnderlyingItemOut.model_validate(r) for r in rows]


def list_funds_lookthrough_summary(db: Session) -> list[FundLookthroughSummaryOut]:
    holdings = list(db.scalars(select(GfHolding)).all())
    grouped_gf: dict[str, dict[str, Any]] = {}
    for h in holdings:
        if h.symbol not in grouped_gf:
            grouped_gf[h.symbol] = {
                "symbol": h.symbol,
                "clean_symbol": h.clean_symbol,
                "name": h.name,
                "asset_sub_class": h.asset_sub_class,
                "market_value": 0.0,
            }
        grouped_gf[h.symbol]["market_value"] += h.value_in_base

    all_under = list(db.scalars(select(FundUnderlyingHolding)).all())
    under_by_fund: dict[str, list[FundUnderlyingHolding]] = defaultdict(list)
    for u in all_under:
        under_by_fund[u.fund_symbol].append(u)

    out: list[FundLookthroughSummaryOut] = []
    for sym, info in grouped_gf.items():
        is_f = is_fund_or_etf_holding(sym, info["clean_symbol"], info["name"], info["asset_sub_class"])
        u_rows = under_by_fund.get(sym) or under_by_fund.get(info["clean_symbol"]) or []
        out.append(
            FundLookthroughSummaryOut(
                fund_symbol=sym,
                clean_symbol=info["clean_symbol"],
                fund_name=info["name"],
                market_value=round(info["market_value"], 2),
                is_fund=is_f,
                stocks_count=len(u_rows),
                covered_weight_pct=round(sum(r.weight for r in u_rows), 2),
                report_date=u_rows[0].report_date if u_rows else "",
                source=u_rows[0].source if u_rows else ("direct" if not is_f else "none"),
            )
        )
    out.sort(key=lambda x: (-int(x.is_fund), -x.market_value))
    return out


def upsert_stock_alias(db: Session, payload: StockAliasCreate) -> StockAlias:
    key = payload.alias_key.strip().upper()
    existing = db.scalar(select(StockAlias).where(StockAlias.alias_key == key))
    if existing:
        existing.canonical_symbol = payload.canonical_symbol.strip().upper()
        existing.canonical_name = payload.canonical_name.strip()
        db.commit()
        db.refresh(existing)
        return existing
    alias = StockAlias(
        alias_key=key,
        canonical_symbol=payload.canonical_symbol.strip().upper(),
        canonical_name=payload.canonical_name.strip(),
        created_at=_utcnow(),
    )
    db.add(alias)
    db.commit()
    db.refresh(alias)
    return alias
