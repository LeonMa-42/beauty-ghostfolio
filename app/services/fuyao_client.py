import json
import logging
import re
from datetime import datetime, timezone
from typing import Any

import httpx
from sqlalchemy.orm import Session

from app.config import settings
from app.models.local import LocalApiCache

logger = logging.getLogger(__name__)


def clean_symbol_code(symbol: str) -> str:
    """Normalize Ghostfolio symbol (e.g. GF_050025 -> 050025, 513100.SS -> 513100)."""
    s = (symbol or "").strip()
    if s.upper().startswith("GF_"):
        s = s[3:]
    for suffix in (".SS", ".SH", ".SZ", ".OF", ".BJ"):
        if s.upper().endswith(suffix) and s[:-3].isdigit():
            return s[:-3]
    return s


def infer_thscode(symbol: str) -> str:
    """Infer Tonghuashun thscode (e.g. 050025.OF, 510300.SH, 161725.SZ) from a symbol."""
    s = (symbol or "").strip().upper()
    if not s:
        return ""
    if s.startswith("GF_"):
        s = s[3:]
    if s.endswith((".OF", ".SH", ".SZ", ".BJ")):
        return s
    if s.endswith(".SS"):
        return s[:-3] + ".SH"
    m = re.match(r"^(\d{6})$", s)
    if m:
        code = m.group(1)
        if code.startswith(("50", "51", "52", "56", "58")):
            return f"{code}.SH"
        if code.startswith(("15", "16", "18")):
            return f"{code}.SZ"
        return f"{code}.OF"
    return ""


def _get_cached_json(db: Session, cache_key: str, max_age_hours: int) -> Any | None:
    row = db.get(LocalApiCache, cache_key)
    if not row:
        return None
    updated = row.updated_at
    if updated.tzinfo is None:
        updated = updated.replace(tzinfo=timezone.utc)
    age_hours = (datetime.now(timezone.utc) - updated).total_seconds() / 3600.0
    if age_hours > max_age_hours:
        return None
    try:
        return json.loads(row.payload_json)
    except Exception:
        return None


def _set_cached_json(db: Session, cache_key: str, payload: Any) -> None:
    now = datetime.now(timezone.utc)
    text = json.dumps(payload, ensure_ascii=False)
    existing = db.get(LocalApiCache, cache_key)
    if existing:
        existing.payload_json = text
        existing.updated_at = now
    else:
        db.add(LocalApiCache(cache_key=cache_key, payload_json=text, updated_at=now))
    db.commit()


class FuyaoClient:
    """Client for Tonghuashun Fuyao financial data API (benchmark & fund holdings)."""

    def __init__(self) -> None:
        self.base_url = settings.fuyao_base_url.rstrip("/")
        self.api_key = settings.fuyao_api_key

    async def fetch_fund_portfolio_holdings(
        self, db: Session, thscode: str, use_cache: bool = True
    ) -> list[dict[str, Any]]:
        """
        Query Fuyao /api/fund/portfolio/holdings?thscode=...
        Returns list of {thscode, ticker, name, weight (0~100), asset_type, report_date}.
        """
        code = thscode.strip().upper()
        if not code or not self.api_key:
            return []

        cache_key = f"fuyao:fund_holdings:{code}"
        if use_cache:
            cached = _get_cached_json(db, cache_key, max_age_hours=settings.fuyao_cache_ttl_hours)
            if cached is not None:
                return cached

        headers = {"X-api-key": self.api_key}
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                resp = await client.get(
                    f"{self.base_url}/api/fund/portfolio/holdings",
                    headers=headers,
                    params={"thscode": code},
                )
                if resp.status_code != 200:
                    return []
                body = resp.json()
                if body.get("code") not in (0, "0", None):
                    return []
                data = body.get("data")
                records: list[dict[str, Any]] = []
                if isinstance(data, list):
                    records = [r for r in data if isinstance(r, dict)]
                elif isinstance(data, dict):
                    for k in ("item", "holdings", "items", "list", "stocks"):
                        if isinstance(data.get(k), list):
                            records = [r for r in data[k] if isinstance(r, dict)]
                            break

                out: list[dict[str, Any]] = []
                for row in records:
                    raw_ratio = (
                        row.get("hold_ratio")
                        or row.get("ratio")
                        or row.get("proportion")
                        or row.get("weight")
                    )
                    if raw_ratio is None:
                        continue
                    w = float(str(raw_ratio).rstrip("%"))
                    if w <= 0:
                        continue
                    end_ms = row.get("end_date_ms") or row.get("publish_date_ms")
                    rep_date = ""
                    if isinstance(end_ms, (int, float)) and end_ms > 0:
                        rep_date = datetime.fromtimestamp(end_ms / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d")
                    elif row.get("report_date"):
                        rep_date = str(row["report_date"])[:10]

                    out.append(
                        {
                            "thscode": str(row.get("thscode") or row.get("code") or "").strip(),
                            "ticker": str(row.get("ticker") or "").strip(),
                            "name": str(row.get("stock_name") or row.get("name") or "").strip(),
                            "weight": round(w, 4),
                            "asset_type": str(row.get("asset_type") or "stock").strip().lower(),
                            "report_date": rep_date,
                        }
                    )
                _set_cached_json(db, cache_key, out)
                return out
        except Exception as exc:
            logger.warning("Fuyao fund holdings request failed for %s: %s", code, exc)
            return []

    async def fetch_benchmark_series(
        self,
        db: Session,
        thscode: str,
        start_date: str,
        end_date: str,
    ) -> list[dict[str, Any]]:
        """Fetch daily index/ETF K-line from Fuyao if available, cached for 12 hours."""
        code = thscode.strip().upper()
        if not code or not self.api_key:
            return []

        cache_key = f"fuyao:kline:{code}:{start_date}:{end_date}"
        cached = _get_cached_json(db, cache_key, max_age_hours=12)
        if cached is not None:
            return cached

        headers = {"X-api-key": self.api_key}
        endpoints = [
            ("/api/index/quote/kline", {"thscode": code, "start_date": start_date, "end_date": end_date}),
            ("/api/stock/quote/kline", {"thscode": code, "start_date": start_date, "end_date": end_date}),
        ]
        for path, params in endpoints:
            try:
                async with httpx.AsyncClient(timeout=12.0) as client:
                    resp = await client.get(f"{self.base_url}{path}", headers=headers, params=params)
                    if resp.status_code != 200:
                        continue
                    body = resp.json()
                    if body.get("code") not in (0, "0", None):
                        continue
                    data = body.get("data")
                    rows = []
                    items = []
                    if isinstance(data, list):
                        items = data
                    elif isinstance(data, dict):
                        for k in ("item", "items", "list", "kline", "rows"):
                            if isinstance(data.get(k), list):
                                items = data[k]
                                break
                    for r in items:
                        if not isinstance(r, dict):
                            continue
                        dt = str(r.get("date") or r.get("trade_date") or r.get("time") or "")[:10]
                        close = r.get("close") or r.get("close_price")
                        if dt and close is not None:
                            rows.append({"date": dt, "close": float(close)})
                    if rows:
                        rows.sort(key=lambda x: x["date"])
                        _set_cached_json(db, cache_key, rows)
                        return rows
            except Exception as exc:
                logger.debug("Fuyao kline probe %s failed for %s: %s", path, code, exc)
        return []


fuyao_client = FuyaoClient()
