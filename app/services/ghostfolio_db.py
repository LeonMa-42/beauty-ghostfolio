import logging
from typing import Any

import pg8000.dbapi

from app.config import settings

logger = logging.getLogger(__name__)


def _get_pg_conn():
    return pg8000.dbapi.connect(
        host=settings.db_host,
        port=settings.db_port,
        database=settings.db_name,
        user=settings.db_user,
        password=settings.db_password,
        timeout=8,
    )


def _fetchall_dicts(cur) -> list[dict[str, Any]]:
    columns = [desc[0] for desc in (cur.description or [])]
    return [dict(zip(columns, row)) for row in cur.fetchall()]


def fetch_accounts_from_db() -> list[dict[str, Any]]:
    """Read accounts joined with Platform from Ghostfolio PostgreSQL (read-only)."""
    sql = """
        SELECT
            a.id,
            a.name,
            a.currency,
            a."platformId" AS platform_id,
            COALESCE(p.name, '') AS platform_name,
            a."userId" AS user_id,
            COALESCE(a.comment, '') AS comment
        FROM "Account" a
        LEFT JOIN "Platform" p ON a."platformId" = p.id
        ORDER BY a.name ASC
    """
    try:
        with _get_pg_conn() as conn:
            cur = conn.cursor()
            cur.execute(sql)
            return _fetchall_dicts(cur)
    except Exception as exc:
        logger.warning("Failed to fetch accounts from PostgreSQL: %s", exc)
        return []


def fetch_orders_from_db() -> list[dict[str, Any]]:
    """Read activities/orders joined with SymbolProfile from PostgreSQL."""
    sql = """
        SELECT
            o.id,
            o."accountId" AS account_id,
            o.type::text AS type,
            o.date,
            o.quantity,
            o."unitPrice" AS unit_price,
            o.fee,
            o.currency,
            COALESCE(o.comment, '') AS comment,
            COALESCE(sp.symbol, '') AS symbol,
            COALESCE(sp."dataSource"::text, '') AS data_source,
            COALESCE(sp.name, '') AS symbol_name,
            COALESCE(sp."assetClass"::text, '') AS asset_class,
            COALESCE(sp."assetSubClass"::text, '') AS asset_sub_class
        FROM "Order" o
        LEFT JOIN "SymbolProfile" sp ON o."symbolProfileId" = sp.id
        ORDER BY o.date ASC
    """
    try:
        with _get_pg_conn() as conn:
            cur = conn.cursor()
            cur.execute(sql)
            rows = []
            for d in _fetchall_dicts(cur):
                if d.get("date") is not None:
                    d["date"] = d["date"].isoformat()[:10]
                rows.append(d)
            return rows
    except Exception as exc:
        logger.warning("Failed to fetch orders from PostgreSQL: %s", exc)
        return []


def fetch_symbol_profiles_from_db() -> dict[str, dict[str, Any]]:
    """Read SymbolProfile metadata from PostgreSQL."""
    sql = """
        SELECT id, symbol, "dataSource" AS data_source, name, currency,
               "assetClass" AS asset_class, "assetSubClass" AS asset_sub_class,
               countries, sectors, holdings
        FROM "SymbolProfile"
    """
    try:
        with _get_pg_conn() as conn:
            cur = conn.cursor()
            cur.execute(sql)
            result: dict[str, dict[str, Any]] = {}
            for d in _fetchall_dicts(cur):
                sym = d.get("symbol")
                if sym:
                    result[sym] = d
            return result
    except Exception as exc:
        logger.warning("Failed to fetch SymbolProfile from PostgreSQL: %s", exc)
        return {}


def fetch_latest_market_dates_from_db() -> dict[str, str]:
    """Read latest non-carried-forward MarketData date (YYYY-MM-DD) per symbol from PostgreSQL."""
    sql = """
        SELECT symbol, MAX(date) AS latest_date
        FROM "MarketData"
        WHERE COALESCE("isCarriedForward", false) = false
          AND "marketPrice" > 0
        GROUP BY symbol
    """
    try:
        with _get_pg_conn() as conn:
            cur = conn.cursor()
            cur.execute(sql)
            out: dict[str, str] = {}
            for d in _fetchall_dicts(cur):
                sym = d.get("symbol")
                dt = d.get("latest_date")
                if sym and dt is not None:
                    out[str(sym)] = dt.isoformat()[:10]
            return out
    except Exception as exc:
        logger.warning("Failed to fetch latest market dates from PostgreSQL: %s", exc)
        return {}


def fetch_market_history_from_db(symbol: str, start_date: str | None = None) -> list[dict[str, Any]]:
    """Read historical MarketData series for a symbol (useful as local benchmark curve)."""
    try:
        with _get_pg_conn() as conn:
            cur = conn.cursor()
            if start_date:
                cur.execute(
                    """
                    SELECT date, "marketPrice" AS close
                    FROM "MarketData"
                    WHERE symbol = %s AND date >= %s
                    ORDER BY date ASC
                    """,
                    (symbol, start_date),
                )
            else:
                cur.execute(
                    """
                    SELECT date, "marketPrice" AS close
                    FROM "MarketData"
                    WHERE symbol = %s
                    ORDER BY date ASC
                    """,
                    (symbol,),
                )
            rows = []
            for d in _fetchall_dicts(cur):
                if d.get("date") is not None and d.get("close") is not None:
                    rows.append({"date": d["date"].isoformat()[:10], "close": float(d["close"])})
            return rows
    except Exception as exc:
        logger.warning("Failed to fetch MarketData for %s: %s", symbol, exc)
        return []


def fetch_monthly_symbol_changes_from_db(symbols: list[str]) -> dict[tuple[int, int], dict[str, float]]:
    """Return {(year, month): {symbol: pct_change}} from PostgreSQL MarketData."""
    if not symbols:
        return {}
    placeholders = ", ".join(["%s"] * len(symbols))
    sql = f"""
        WITH ranked AS (
            SELECT
                symbol,
                EXTRACT(YEAR FROM date)::int AS yr,
                EXTRACT(MONTH FROM date)::int AS mo,
                "marketPrice" AS price,
                ROW_NUMBER() OVER (PARTITION BY symbol, EXTRACT(YEAR FROM date), EXTRACT(MONTH FROM date) ORDER BY date ASC) AS rn_first,
                ROW_NUMBER() OVER (PARTITION BY symbol, EXTRACT(YEAR FROM date), EXTRACT(MONTH FROM date) ORDER BY date DESC) AS rn_last
            FROM "MarketData"
            WHERE symbol IN ({placeholders}) AND "marketPrice" > 0
        )
        SELECT
            symbol,
            yr,
            mo,
            MAX(CASE WHEN rn_first = 1 THEN price END) AS first_price,
            MAX(CASE WHEN rn_last = 1 THEN price END) AS last_price
        FROM ranked
        WHERE rn_first = 1 OR rn_last = 1
        GROUP BY symbol, yr, mo
    """
    try:
        with _get_pg_conn() as conn:
            cur = conn.cursor()
            cur.execute(sql, tuple(symbols))
            out: dict[tuple[int, int], dict[str, float]] = {}
            for d in _fetchall_dicts(cur):
                p0 = float(d.get("first_price") or 0)
                p1 = float(d.get("last_price") or 0)
                if p0 > 0 and p1 > 0:
                    pct = (p1 / p0 - 1.0) * 100.0
                    out.setdefault((int(d["yr"]), int(d["mo"])), {})[str(d["symbol"])] = pct
            return out
    except Exception as exc:
        logger.warning("Failed to fetch monthly symbol changes from MarketData: %s", exc)
        return {}


def fetch_latest_two_quotes_from_db(symbols: list[str]) -> dict[str, dict[str, Any]]:
    """
    Return {symbol: {latest_date, latest_price, prev_date, prev_price}} from MarketData.
    Skips Ghostfolio pre-market INTRADAY placeholder rows whose price is merely a flat copy
    of the previous CLOSE (which otherwise makes US daily P&L appear as 0.00).
    """
    if not symbols:
        return {}
    placeholders = ", ".join(["%s"] * len(symbols))
    sql = f"""
        SELECT symbol, date, "marketPrice" AS price, state::text AS state, rn
        FROM (
            SELECT
                symbol,
                date,
                "marketPrice",
                state,
                ROW_NUMBER() OVER (PARTITION BY symbol ORDER BY date DESC) AS rn
            FROM "MarketData"
            WHERE symbol IN ({placeholders})
              AND "marketPrice" > 0
              AND COALESCE("isCarriedForward", false) = false
        ) t
        WHERE rn <= 3
        ORDER BY symbol, rn ASC
    """
    try:
        with _get_pg_conn() as conn:
            cur = conn.cursor()
            cur.execute(sql, tuple(symbols))
            grouped: dict[str, list[dict[str, Any]]] = {}
            for d in _fetchall_dicts(cur):
                sym = str(d["symbol"])
                dt = d["date"].isoformat()[:10] if d.get("date") is not None else ""
                price = float(d.get("price") or 0.0)
                state = str(d.get("state") or "").upper()
                grouped.setdefault(sym, []).append(
                    {"date": dt, "price": price, "state": state}
                )

            out: dict[str, dict[str, Any]] = {}
            for sym, rows in grouped.items():
                # If the newest row is a pre-market INTRADAY placeholder copying yesterday's CLOSE,
                # drop it so we compare the actual latest CLOSE against the prior trading day's CLOSE.
                if (
                    len(rows) >= 3
                    and rows[0]["state"] == "INTRADAY"
                    and rows[1]["price"] > 0
                    and abs(rows[0]["price"] - rows[1]["price"]) / rows[1]["price"] < 0.0001
                ):
                    rows = rows[1:]

                latest = rows[0] if len(rows) >= 1 else None
                prev = rows[1] if len(rows) >= 2 else None
                out[sym] = {
                    "latest_date": latest["date"] if latest else "",
                    "latest_price": latest["price"] if latest else 0.0,
                    "prev_date": prev["date"] if prev else "",
                    "prev_price": prev["price"] if prev else 0.0,
                }
            return out
    except Exception as exc:
        logger.warning("Failed to fetch latest two quotes from MarketData: %s", exc)
        return {}
