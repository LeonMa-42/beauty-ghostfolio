from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.local import AssetCategory, HoldingCategoryMapping
from app.models.mirror import GfHolding
from app.schemas.local import (
    BulkHoldingMappingUpdate,
    HoldingMappingItemOut,
    HoldingMappingUpdate,
    HoldingMappingWorkbenchOut,
)
from app.services.analytics_service import build_category_resolver, resolve_perspective
from app.services.fuyao_client import clean_symbol_code

router = APIRouter(prefix="/api/mappings", tags=["4. 标的分类映射台 (Holding Mappings)"])


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


@router.get(
    "/holdings",
    response_model=HoldingMappingWorkbenchOut,
    summary="获取左树右表标的分类映射台数据（支持仅看未归类）",
)
def list_holding_mappings(
    unmapped_only: bool = Query(default=False, description="是否仅返回待归类标的"),
    controller_id: str = Query(default="all", description="传 all 或具体控制人 ID"),
    db: Session = Depends(get_db),
) -> HoldingMappingWorkbenchOut:
    _, _, accounts = resolve_perspective(db, controller_id)
    acc_by_id = {a.id: a for a in accounts}
    acc_ids = list(acc_by_id.keys())

    holdings = (
        list(db.scalars(select(GfHolding).where(GfHolding.account_id.in_(acc_ids))).all())
        if acc_ids
        else []
    )
    resolver = build_category_resolver(db)
    raw_mappings = {m.symbol: m for m in db.scalars(select(HoldingCategoryMapping)).all()}

    grouped: dict[str, dict[str, Any]] = {}
    for h in holdings:
        if h.symbol not in grouped:
            grouped[h.symbol] = {
                "symbol": h.symbol,
                "clean_symbol": h.clean_symbol,
                "name": h.name,
                "currency": h.currency,
                "asset_class": h.asset_class,
                "asset_sub_class": h.asset_sub_class,
                "accounts": set(),
                "platforms": set(),
                "total_quantity": 0.0,
                "market_price": h.market_price,
                "total_value_in_base": 0.0,
            }
        g = grouped[h.symbol]
        acc = acc_by_id.get(h.account_id)
        if acc:
            g["accounts"].add(acc.name)
            if acc.platform_name:
                g["platforms"].add(acc.platform_name)
        g["total_quantity"] += h.quantity
        g["total_value_in_base"] += h.value_in_base

    items_all: list[HoldingMappingItemOut] = []
    unmapped_count = 0

    for sym, g in grouped.items():
        root_cat, leaf_cat = resolver["resolve_holding"](sym, g["clean_symbol"])
        m_row = raw_mappings.get(sym) or raw_mappings.get(g["clean_symbol"])
        is_mapped = leaf_cat is not None
        if not is_mapped:
            unmapped_count += 1

        if unmapped_only and is_mapped:
            continue

        chosen = leaf_cat or root_cat
        items_all.append(
            HoldingMappingItemOut(
                symbol=sym,
                clean_symbol=g["clean_symbol"],
                name=g["name"],
                currency=g["currency"],
                asset_class=g["asset_class"],
                asset_sub_class=g["asset_sub_class"],
                accounts=sorted(g["accounts"]),
                platforms=sorted(g["platforms"]),
                total_quantity=round(g["total_quantity"], 4),
                market_price=round(g["market_price"], 4),
                total_value_in_base=round(g["total_value_in_base"], 2),
                category_id=chosen.id if chosen else None,
                category_name=chosen.name if chosen else "待归类",
                parent_category_id=root_cat.id if root_cat else None,
                parent_category_name=root_cat.name if root_cat else "待归类",
                category_color=chosen.color if chosen else "#D4B483",
                is_mapped=is_mapped,
                notes=m_row.notes if m_row else "",
            )
        )

    items_all.sort(key=lambda x: (x.is_mapped, -x.total_value_in_base))
    return HoldingMappingWorkbenchOut(
        total_symbols=len(grouped),
        unmapped_count=unmapped_count,
        items=items_all,
    )


@router.put(
    "/holdings/bulk",
    summary="批量将多个股票/基金代码映射到指定底层分类",
)
def bulk_upsert_holding_mappings(
    payload: BulkHoldingMappingUpdate, db: Session = Depends(get_db)
) -> dict[str, int]:
    if payload.category_id is not None and not db.get(AssetCategory, payload.category_id):
        raise HTTPException(status_code=404, detail=f"分类 ID={payload.category_id} 不存在")

    now = _utcnow()
    for raw_sym in payload.symbols:
        sym = raw_sym.strip()
        if not sym:
            continue
        existing = db.get(HoldingCategoryMapping, sym)
        if not existing:
            db.add(
                HoldingCategoryMapping(
                    symbol=sym,
                    category_id=payload.category_id,
                    notes=payload.notes.strip(),
                    updated_at=now,
                )
            )
        else:
            existing.category_id = payload.category_id
            if payload.notes:
                existing.notes = payload.notes.strip()
            existing.updated_at = now
    db.commit()
    return {"updated": len(payload.symbols)}


@router.put(
    "/holdings/{symbol:path}",
    summary="设置单个股票/基金代码（支持原始 symbol 或 050025/QQQ）的分类映射",
)
def upsert_holding_mapping(
    symbol: str, payload: HoldingMappingUpdate, db: Session = Depends(get_db)
) -> dict[str, str | int | None]:
    sym = symbol.strip()
    if not sym:
        raise HTTPException(status_code=400, detail="symbol 不能为空")
    if payload.category_id is not None and not db.get(AssetCategory, payload.category_id):
        raise HTTPException(status_code=404, detail=f"分类 ID={payload.category_id} 不存在")

    now = _utcnow()
    # Clean up duplicate clean_symbol entry if both exist so mapping is unambiguous
    c_sym = clean_symbol_code(sym)
    existing = db.get(HoldingCategoryMapping, sym)
    if not existing:
        existing = HoldingCategoryMapping(
            symbol=sym,
            category_id=payload.category_id,
            notes=(payload.notes or "").strip(),
            updated_at=now,
        )
        db.add(existing)
    else:
        existing.category_id = payload.category_id
        if payload.notes is not None:
            existing.notes = payload.notes.strip()
        existing.updated_at = now

    if c_sym != sym:
        alt = db.get(HoldingCategoryMapping, c_sym)
        if alt:
            alt.category_id = payload.category_id
            alt.updated_at = now

    db.commit()
    return {"symbol": sym, "category_id": payload.category_id}
