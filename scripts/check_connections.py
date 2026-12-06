"""Local connectivity self-check for Ghostfolio API, PostgreSQL, and Fuyao API."""

import asyncio
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app.config import settings
from app.database import SessionLocal, init_db_and_seed
from app.services.fuyao_client import fuyao_client
from app.services.ghostfolio_client import ghostfolio_client
from app.services.ghostfolio_db import fetch_accounts_from_db


async def main() -> int:
    init_db_and_seed()
    ok = True
    print("=== Beauty Ghostfolio 连通性自检 ===")
    print(f"Ghostfolio URL : {settings.ghostfolio_base_url}")
    print(f"PostgreSQL     : {settings.db_host}:{settings.db_port}/{settings.db_name}")
    print(f"Fuyao URL      : {settings.fuyao_base_url}")
    print()

    try:
        details = await ghostfolio_client.get_details()
        holdings = details.get("holdings") or []
        print(f"[OK] Ghostfolio API 连接成功，持仓标的数量: {len(holdings)}")
    except Exception as exc:
        ok = False
        print(f"[FAIL] Ghostfolio API 连接失败: {exc}")

    accounts = fetch_accounts_from_db()
    if accounts:
        print(f"[OK] PostgreSQL 连接成功，读取到账户数量: {len(accounts)}")
    else:
        print("[WARN] PostgreSQL 未返回账户数据")

    with SessionLocal() as db:
        bm = await fuyao_client.fetch_benchmark_series(db, "000300.SH", "2026-01-01", "2026-12-31")
        print(f"[OK] 同花顺扶摇客户端就绪（基准探测返回点数: {len(bm)}）")

    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
