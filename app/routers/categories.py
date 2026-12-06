from collections import defaultdict
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.local import AssetCategory, HoldingCategoryMapping
from app.models.mirror import GfHolding
from app.schemas.local import (
    CategoryCreate,
    CategoryNodeOut,
    CategoryReorderPayload,
    CategoryUpdate,
)
from app.services.analytics_service import build_category_resolver, resolve_perspective

router = APIRouter(prefix="/api/categories", tags=["3. 两级底层资产分类树 (Asset Categories)"])


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


@router.get(
    "/tree",
    response_model=list[CategoryNodeOut],
    summary="获取完整两级分类树及当前视角下的市值/目标偏离度",
)
def get_category_tree(
    controller_id: str = Query(default="all", description="传 all 代表家庭全景，或传具体控制人 ID"),
    db: Session = Depends(get_db),
) -> list[CategoryNodeOut]:
    _, _, accounts = resolve_perspective(db, controller_id)
    acc_ids = [a.id for a in accounts]
    holdings = (
        list(db.scalars(select(GfHolding).where(GfHolding.account_id.in_(acc_ids))).all())
        if acc_ids
        else []
    )
    resolver = build_category_resolver(db)
    cats: list[AssetCategory] = resolver["cats"]
    cash_leaf: AssetCategory | None = resolver["cash_leaf"]
    cash_root: AssetCategory | None = resolver["cash_root"]

    val_by_cat: dict[int, float] = defaultdict(float)
    mapped_count_by_cat: dict[int, int] = defaultdict(int)
    for m in db.scalars(select(HoldingCategoryMapping)).all():
        if m.category_id is not None:
            mapped_count_by_cat[m.category_id] += 1

    for h in holdings:
        if h.value_in_base <= 0:
            continue
        root_cat, leaf_cat = resolver["resolve_holding"](h.symbol, h.clean_symbol)
        if leaf_cat is not None:
            val_by_cat[leaf_cat.id] += h.value_in_base
            if root_cat is not None and root_cat.id != leaf_cat.id:
                val_by_cat[root_cat.id] += h.value_in_base

    total_cash = sum(max(0.0, a.cash_in_base) for a in accounts)
    if total_cash > 0:
        if cash_leaf is not None:
            val_by_cat[cash_leaf.id] += total_cash
        if cash_root is not None and (cash_leaf is None or cash_root.id != cash_leaf.id):
            val_by_cat[cash_root.id] += total_cash

    total_portfolio_val = sum(h.value_in_base for h in holdings) + total_cash

    roots = [c for c in cats if c.parent_id is None]
    children_by_parent: dict[int, list[AssetCategory]] = defaultdict(list)
    for c in cats:
        if c.parent_id is not None:
            children_by_parent[c.parent_id].append(c)

    tree: list[CategoryNodeOut] = []
    for r in roots:
        child_nodes: list[CategoryNodeOut] = []
        child_mapped_sum = 0
        for ch in children_by_parent.get(r.id, []):
            ch_val = val_by_cat.get(ch.id, 0.0)
            ch_w = (ch_val / total_portfolio_val * 100.0) if total_portfolio_val > 0 else 0.0
            ch_cnt = mapped_count_by_cat.get(ch.id, 0)
            child_mapped_sum += ch_cnt
            child_nodes.append(
                CategoryNodeOut(
                    id=ch.id,
                    parent_id=ch.parent_id,
                    level=2,
                    name=ch.name,
                    color=ch.color,
                    target_weight=ch.target_weight,
                    sort_order=ch.sort_order,
                    is_cash_bucket=ch.is_cash_bucket,
                    actual_value=round(ch_val, 2),
                    actual_weight=round(ch_w, 2),
                    deviation_weight=round(ch_w - ch.target_weight, 2),
                    mapped_symbol_count=ch_cnt,
                    children=[],
                )
            )
        r_val = val_by_cat.get(r.id, 0.0)
        r_w = (r_val / total_portfolio_val * 100.0) if total_portfolio_val > 0 else 0.0
        tree.append(
            CategoryNodeOut(
                id=r.id,
                parent_id=None,
                level=1,
                name=r.name,
                color=r.color,
                target_weight=r.target_weight,
                sort_order=r.sort_order,
                is_cash_bucket=r.is_cash_bucket,
                actual_value=round(r_val, 2),
                actual_weight=round(r_w, 2),
                deviation_weight=round(r_w - r.target_weight, 2),
                mapped_symbol_count=mapped_count_by_cat.get(r.id, 0) + child_mapped_sum,
                children=child_nodes,
            )
        )
    return tree


@router.post(
    "",
    response_model=CategoryNodeOut,
    summary="新增一级或二级资产分类",
)
def create_category(payload: CategoryCreate, db: Session = Depends(get_db)) -> CategoryNodeOut:
    level = 1
    if payload.parent_id is not None:
        parent = db.get(AssetCategory, payload.parent_id)
        if not parent:
            raise HTTPException(status_code=404, detail="父级分类不存在")
        if parent.parent_id is not None:
            raise HTTPException(status_code=400, detail="仅支持两级分类树（不可在二级分类下继续建子级）")
        level = 2

    now = _utcnow()
    cat = AssetCategory(
        parent_id=payload.parent_id,
        name=payload.name.strip(),
        color=payload.color.strip() or "#5B7A68",
        target_weight=payload.target_weight,
        sort_order=payload.sort_order,
        is_cash_bucket=payload.is_cash_bucket,
        created_at=now,
        updated_at=now,
    )
    db.add(cat)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail="同级下已存在同名资产分类") from exc
    db.refresh(cat)
    return CategoryNodeOut(
        id=cat.id,
        parent_id=cat.parent_id,
        level=level,
        name=cat.name,
        color=cat.color,
        target_weight=cat.target_weight,
        sort_order=cat.sort_order,
        is_cash_bucket=cat.is_cash_bucket,
    )


@router.put(
    "/reorder",
    summary="批量更新分类排序及父级结构",
)
def reorder_categories(payload: CategoryReorderPayload, db: Session = Depends(get_db)) -> dict[str, int]:
    now = _utcnow()
    for item in payload.items:
        cat = db.get(AssetCategory, item.id)
        if not cat:
            continue
        if item.parent_id is not None:
            parent = db.get(AssetCategory, item.parent_id)
            if not parent or parent.parent_id is not None or parent.id == cat.id:
                raise HTTPException(status_code=400, detail=f"无效的父级分类 ID={item.parent_id}")
        cat.parent_id = item.parent_id
        cat.sort_order = item.sort_order
        cat.updated_at = now
    db.commit()
    return {"updated": len(payload.items)}


@router.put(
    "/{category_id}",
    response_model=CategoryNodeOut,
    summary="修改资产分类名称、颜色、目标比例或现金桶属性",
)
def update_category(
    category_id: int, payload: CategoryUpdate, db: Session = Depends(get_db)
) -> CategoryNodeOut:
    cat = db.get(AssetCategory, category_id)
    if not cat:
        raise HTTPException(status_code=404, detail="分类不存在")

    if payload.name is not None:
        clean_name = payload.name.strip()
        if not clean_name:
            raise HTTPException(status_code=400, detail="分类名称不能为空")
        cat.name = clean_name
    if payload.color is not None:
        cat.color = payload.color.strip() or cat.color
    if payload.target_weight is not None:
        cat.target_weight = payload.target_weight
    if payload.sort_order is not None:
        cat.sort_order = payload.sort_order
    if payload.is_cash_bucket is not None:
        cat.is_cash_bucket = payload.is_cash_bucket
    cat.updated_at = _utcnow()

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail="同级下已存在同名分类") from exc
    db.refresh(cat)
    return CategoryNodeOut(
        id=cat.id,
        parent_id=cat.parent_id,
        level=1 if cat.parent_id is None else 2,
        name=cat.name,
        color=cat.color,
        target_weight=cat.target_weight,
        sort_order=cat.sort_order,
        is_cash_bucket=cat.is_cash_bucket,
    )


@router.delete(
    "/{category_id}",
    summary="删除资产分类（子分类级联删除，已映射标的自动回退为待归类）",
)
def delete_category(category_id: int, db: Session = Depends(get_db)) -> dict[str, bool]:
    cat = db.get(AssetCategory, category_id)
    if not cat:
        raise HTTPException(status_code=404, detail="分类不存在")
    db.delete(cat)
    db.commit()
    return {"ok": True}
