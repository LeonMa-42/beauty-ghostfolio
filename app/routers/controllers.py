from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.local import AccountMeta, ControllerConfig
from app.models.mirror import GfAccount
from app.schemas.local import (
    AccountMergedOut,
    AccountMetaUpdate,
    BulkAccountMetaUpdate,
    ControllerCreate,
    ControllerOut,
    ControllerUpdate,
)

router = APIRouter(prefix="/api", tags=["2. 控制人与账户归属 (Controllers & Accounts)"])


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


@router.get(
    "/controllers",
    response_model=list[ControllerOut],
    summary="获取实际控制人列表及名下资产汇总",
)
def list_controllers(db: Session = Depends(get_db)) -> list[ControllerOut]:
    controllers = list(
        db.scalars(
            select(ControllerConfig).order_by(ControllerConfig.sort_order.asc(), ControllerConfig.id.asc())
        ).all()
    )
    accounts = {
        a.id: a for a in db.scalars(select(GfAccount).where(GfAccount.is_excluded.is_(False))).all()
    }
    metas = list(db.scalars(select(AccountMeta)).all())

    acc_count_by_ctrl: dict[int, int] = {}
    val_by_ctrl: dict[int, float] = {}
    for m in metas:
        if m.controller_id is not None and m.account_id in accounts:
            acc_count_by_ctrl[m.controller_id] = acc_count_by_ctrl.get(m.controller_id, 0) + 1
            val_by_ctrl[m.controller_id] = val_by_ctrl.get(m.controller_id, 0.0) + accounts[m.account_id].value_in_base

    return [
        ControllerOut(
            id=c.id,
            name=c.name,
            color=c.color,
            sort_order=c.sort_order,
            is_builtin=c.is_builtin,
            notes=c.notes,
            account_count=acc_count_by_ctrl.get(c.id, 0),
            total_value=round(val_by_ctrl.get(c.id, 0.0), 2),
            created_at=c.created_at,
        )
        for c in controllers
    ]


@router.post(
    "/controllers",
    response_model=ControllerOut,
    summary="新增实际控制人",
)
def create_controller(payload: ControllerCreate, db: Session = Depends(get_db)) -> ControllerOut:
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="控制人名称不能为空")
    ctrl = ControllerConfig(
        name=name,
        color=payload.color.strip() or "#5B7A68",
        sort_order=payload.sort_order,
        is_builtin=False,
        notes=payload.notes.strip(),
        created_at=_utcnow(),
    )
    db.add(ctrl)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"已存在同名控制人「{name}」") from exc
    db.refresh(ctrl)
    return ControllerOut(
        id=ctrl.id,
        name=ctrl.name,
        color=ctrl.color,
        sort_order=ctrl.sort_order,
        is_builtin=ctrl.is_builtin,
        notes=ctrl.notes,
        account_count=0,
        total_value=0.0,
        created_at=ctrl.created_at,
    )


@router.put(
    "/controllers/{controller_id}",
    response_model=ControllerOut,
    summary="修改实际控制人信息",
)
def update_controller(
    controller_id: int, payload: ControllerUpdate, db: Session = Depends(get_db)
) -> ControllerOut:
    ctrl = db.get(ControllerConfig, controller_id)
    if not ctrl:
        raise HTTPException(status_code=404, detail="控制人不存在")
    if payload.name is not None:
        clean_name = payload.name.strip()
        if not clean_name:
            raise HTTPException(status_code=400, detail="控制人名称不能为空")
        ctrl.name = clean_name
    if payload.color is not None:
        ctrl.color = payload.color.strip() or ctrl.color
    if payload.sort_order is not None:
        ctrl.sort_order = payload.sort_order
    if payload.notes is not None:
        ctrl.notes = payload.notes.strip()
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail="控制人名称重复") from exc
    db.refresh(ctrl)
    return ControllerOut(
        id=ctrl.id,
        name=ctrl.name,
        color=ctrl.color,
        sort_order=ctrl.sort_order,
        is_builtin=ctrl.is_builtin,
        notes=ctrl.notes,
        created_at=ctrl.created_at,
    )


@router.delete(
    "/controllers/{controller_id}",
    summary="删除实际控制人（名下账户自动置为未分配）",
)
def delete_controller(controller_id: int, db: Session = Depends(get_db)) -> dict[str, bool]:
    ctrl = db.get(ControllerConfig, controller_id)
    if not ctrl:
        raise HTTPException(status_code=404, detail="控制人不存在")
    db.delete(ctrl)
    db.commit()
    return {"ok": True}


@router.get(
    "/accounts",
    response_model=list[AccountMergedOut],
    summary="获取合并归属信息的账户列表",
)
def list_merged_accounts(
    controller_id: str = Query(default="all", description="传 all 查看全部，或传控制人整数 ID"),
    db: Session = Depends(get_db),
) -> list[AccountMergedOut]:
    gf_accounts = list(db.scalars(select(GfAccount).order_by(GfAccount.value_in_base.desc())).all())
    metas = {m.account_id: m for m in db.scalars(select(AccountMeta)).all()}
    controllers = {c.id: c for c in db.scalars(select(ControllerConfig)).all()}

    filter_cid: int | None = None
    if controller_id.strip().lower() != "all":
        try:
            filter_cid = int(controller_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="controller_id 必须为 all 或整数") from exc

    out: list[AccountMergedOut] = []
    for a in gf_accounts:
        meta = metas.get(a.id)
        cid = meta.controller_id if meta else None
        if filter_cid is not None and cid != filter_cid:
            continue
        ctrl = controllers.get(cid) if cid is not None else None
        out.append(
            AccountMergedOut(
                account_id=a.id,
                name=a.name,
                alias_name=meta.alias_name if meta else "",
                platform_name=a.platform_name,
                currency=a.currency,
                cash_balance=round(a.cash_balance, 2),
                cash_in_base=round(a.cash_in_base, 2),
                value_in_base=round(a.value_in_base, 2),
                total_investment=round(a.total_investment, 2),
                net_performance=round(a.net_performance, 2),
                is_excluded=a.is_excluded,
                controller_id=ctrl.id if ctrl else None,
                controller_name=ctrl.name if ctrl else "未分配",
                controller_color=ctrl.color if ctrl else "#78716C",
                notes=meta.notes if meta else a.comment,
                synced_at=a.synced_at,
            )
        )
    return out


@router.put(
    "/accounts/{account_id}/meta",
    response_model=AccountMergedOut,
    summary="设置单个账户的实际控制人及备注别名",
)
def upsert_account_meta(
    account_id: str, payload: AccountMetaUpdate, db: Session = Depends(get_db)
) -> AccountMergedOut:
    if payload.controller_id is not None and not db.get(ControllerConfig, payload.controller_id):
        raise HTTPException(status_code=404, detail=f"控制人 ID={payload.controller_id} 不存在")

    meta = db.get(AccountMeta, account_id)
    now = _utcnow()
    if not meta:
        meta = AccountMeta(
            account_id=account_id,
            controller_id=payload.controller_id,
            alias_name=(payload.alias_name or "").strip(),
            notes=(payload.notes or "").strip(),
            updated_at=now,
        )
        db.add(meta)
    else:
        meta.controller_id = payload.controller_id
        if payload.alias_name is not None:
            meta.alias_name = payload.alias_name.strip()
        if payload.notes is not None:
            meta.notes = payload.notes.strip()
        meta.updated_at = now
    db.commit()

    gf_acc = db.get(GfAccount, account_id)
    ctrl = db.get(ControllerConfig, meta.controller_id) if meta.controller_id else None
    return AccountMergedOut(
        account_id=account_id,
        name=gf_acc.name if gf_acc else account_id,
        alias_name=meta.alias_name,
        platform_name=gf_acc.platform_name if gf_acc else "",
        currency=gf_acc.currency if gf_acc else "",
        cash_balance=round(gf_acc.cash_balance, 2) if gf_acc else 0.0,
        cash_in_base=round(gf_acc.cash_in_base, 2) if gf_acc else 0.0,
        value_in_base=round(gf_acc.value_in_base, 2) if gf_acc else 0.0,
        total_investment=round(gf_acc.total_investment, 2) if gf_acc else 0.0,
        net_performance=round(gf_acc.net_performance, 2) if gf_acc else 0.0,
        is_excluded=gf_acc.is_excluded if gf_acc else False,
        controller_id=ctrl.id if ctrl else None,
        controller_name=ctrl.name if ctrl else "未分配",
        controller_color=ctrl.color if ctrl else "#78716C",
        notes=meta.notes,
        synced_at=gf_acc.synced_at if gf_acc else None,
    )


@router.put(
    "/accounts/meta/bulk",
    summary="批量分配账户的实际控制人",
)
def bulk_upsert_account_meta(
    payload: BulkAccountMetaUpdate, db: Session = Depends(get_db)
) -> dict[str, int]:
    if payload.controller_id is not None and not db.get(ControllerConfig, payload.controller_id):
        raise HTTPException(status_code=404, detail=f"控制人 ID={payload.controller_id} 不存在")

    now = _utcnow()
    for acc_id in payload.account_ids:
        meta = db.get(AccountMeta, acc_id)
        if not meta:
            db.add(
                AccountMeta(
                    account_id=acc_id,
                    controller_id=payload.controller_id,
                    updated_at=now,
                )
            )
        else:
            meta.controller_id = payload.controller_id
            meta.updated_at = now
    db.commit()
    return {"updated": len(payload.account_ids)}
