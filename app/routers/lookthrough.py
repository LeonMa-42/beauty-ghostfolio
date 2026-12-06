from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.local import FundUnderlyingHolding, StockAlias
from app.schemas.lookthrough import (
    FundLookthroughSummaryOut,
    FundUnderlyingItemOut,
    LookthroughImportPayload,
    LookthroughSyncPayload,
    LookthroughSyncResultOut,
    StockAliasCreate,
    StockAliasOut,
)
from app.services.fuyao_client import clean_symbol_code
from app.services.lookthrough_service import (
    import_fund_underlying_holdings,
    list_funds_lookthrough_summary,
    sync_fund_underlying_holdings,
    upsert_stock_alias,
)

router = APIRouter(prefix="/api/lookthrough", tags=["6. 底层持仓股票穿透维护 (Look-Through)"])


@router.post(
    "/sync",
    response_model=LookthroughSyncResultOut,
    summary="自动拉取基金/ETF 底层重仓股（支持 Fuyao/联接二阶穿透/天天基金/akshare/yfinance/Ghostfolio）",
)
async def trigger_lookthrough_sync(
    payload: LookthroughSyncPayload = LookthroughSyncPayload(),
    db: Session = Depends(get_db),
) -> LookthroughSyncResultOut:
    try:
        return await sync_fund_underlying_holdings(db, payload)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"同步基金底层持仓失败: {exc}") from exc


@router.post(
    "/import",
    response_model=list[FundUnderlyingItemOut],
    summary="通过 JSON 或 CSV 手动导入自定义基金底层成分股比例（标记为 source=manual，防自动覆盖）",
)
def import_underlying_holdings(
    payload: LookthroughImportPayload,
    db: Session = Depends(get_db),
) -> list[FundUnderlyingItemOut]:
    try:
        return import_fund_underlying_holdings(db, payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get(
    "/funds",
    response_model=list[FundLookthroughSummaryOut],
    summary="获取所有持仓基金/ETF 的底层成分股覆盖概况",
)
def read_funds_summary(db: Session = Depends(get_db)) -> list[FundLookthroughSummaryOut]:
    return list_funds_lookthrough_summary(db)


@router.get(
    "/funds/{fund_symbol:path}",
    response_model=list[FundUnderlyingItemOut],
    summary="查看指定基金当前的底层成分股明细",
)
def read_fund_underlying(
    fund_symbol: str, db: Session = Depends(get_db)
) -> list[FundUnderlyingItemOut]:
    c_sym = clean_symbol_code(fund_symbol)
    rows = list(
        db.scalars(
            select(FundUnderlyingHolding)
            .where(FundUnderlyingHolding.fund_symbol.in_([fund_symbol, c_sym]))
            .order_by(FundUnderlyingHolding.weight.desc())
        ).all()
    )
    return [FundUnderlyingItemOut.model_validate(r) for r in rows]


@router.delete(
    "/funds/{fund_symbol:path}",
    summary="清空指定基金的底层成分股记录",
)
def clear_fund_underlying(
    fund_symbol: str, db: Session = Depends(get_db)
) -> dict[str, bool]:
    c_sym = clean_symbol_code(fund_symbol)
    db.execute(
        delete(FundUnderlyingHolding).where(
            FundUnderlyingHolding.fund_symbol.in_([fund_symbol, c_sym])
        )
    )
    db.commit()
    return {"ok": True}


@router.get(
    "/aliases",
    response_model=list[StockAliasOut],
    summary="获取跨市场公司代码/名称归一化映射列表",
)
def read_stock_aliases(db: Session = Depends(get_db)) -> list[StockAliasOut]:
    rows = list(
        db.scalars(
            select(StockAlias).order_by(StockAlias.canonical_symbol.asc(), StockAlias.alias_key.asc())
        ).all()
    )
    return [StockAliasOut.model_validate(r) for r in rows]


@router.post(
    "/aliases",
    response_model=StockAliasOut,
    summary="新增或更新公司代码/名称归一化别名（如 NVDA 与 英伟达 合并）",
)
def create_or_update_stock_alias(
    payload: StockAliasCreate, db: Session = Depends(get_db)
) -> StockAliasOut:
    row = upsert_stock_alias(db, payload)
    return StockAliasOut.model_validate(row)


@router.delete(
    "/aliases/{alias_id}",
    summary="删除单条公司归一化别名",
)
def remove_stock_alias(alias_id: int, db: Session = Depends(get_db)) -> dict[str, bool]:
    row = db.get(StockAlias, alias_id)
    if not row:
        raise HTTPException(status_code=404, detail="别名不存在")
    db.delete(row)
    db.commit()
    return {"ok": True}
