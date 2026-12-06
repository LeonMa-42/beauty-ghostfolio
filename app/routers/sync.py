from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas.analytics import SyncResultOut, SyncStatusOut
from app.services.sync_service import get_sync_status, sync_ghostfolio_to_sqlite

router = APIRouter(prefix="/api/sync", tags=["1. 数据同步 (Sync)"])


@router.post(
    "/ghostfolio",
    response_model=SyncResultOut,
    summary="按需同步 Ghostfolio 账户、持仓、流水与净值序列",
)
async def trigger_ghostfolio_sync(db: Session = Depends(get_db)) -> SyncResultOut:
    """
    从 Ghostfolio API 与 PostgreSQL 按需同步最新数据到 `gf_*` 只读镜像表。
    严格遵守防覆盖红线：绝不修改、清空或覆盖任何 `local_*` 本地扩展表。
    """
    try:
        return await sync_ghostfolio_to_sqlite(db)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"同步 Ghostfolio 数据失败: {exc}") from exc


@router.get(
    "/status",
    response_model=SyncStatusOut,
    summary="查询最近同步状态及待归类/待分配统计",
)
def read_sync_status(db: Session = Depends(get_db)) -> SyncStatusOut:
    return get_sync_status(db)
