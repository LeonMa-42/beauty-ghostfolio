from datetime import datetime
from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class ControllerConfig(Base):
    """实际控制人配置表（本地扩展表，严禁同步覆盖；默认预置：本人、配偶、家庭共有）"""

    __tablename__ = "local_controllers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    color: Mapped[str] = mapped_column(String(16), default="#5B7A68")
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    is_builtin: Mapped[bool] = mapped_column(Boolean, default=False)
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)

    accounts: Mapped[list["AccountMeta"]] = relationship(back_populates="controller")


class AccountMeta(Base):
    """账户扩展表（通过 account_id 弱关联 gf_accounts.id，严禁同步覆盖）"""

    __tablename__ = "local_account_meta"

    account_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    controller_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("local_controllers.id", ondelete="SET NULL"), nullable=True, index=True
    )
    alias_name: Mapped[str] = mapped_column(String(128), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)

    controller: Mapped["ControllerConfig | None"] = relationship(back_populates="accounts")


class AssetCategory(Base):
    """自定义底层资产两级分类树表（严禁同步覆盖）"""

    __tablename__ = "local_asset_categories"
    __table_args__ = (UniqueConstraint("parent_id", "name", name="uq_category_parent_name"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    parent_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("local_asset_categories.id", ondelete="CASCADE"), nullable=True, index=True
    )
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    color: Mapped[str] = mapped_column(String(16), default="#5B7A68")
    target_weight: Mapped[float] = mapped_column(Float, default=0.0)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    is_cash_bucket: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)

    parent: Mapped["AssetCategory | None"] = relationship(
        "AssetCategory", remote_side=[id], back_populates="children"
    )
    children: Mapped[list["AssetCategory"]] = relationship(
        "AssetCategory",
        back_populates="parent",
        cascade="all, delete-orphan",
        order_by="AssetCategory.sort_order",
    )
    mappings: Mapped[list["HoldingCategoryMapping"]] = relationship(back_populates="category")


class HoldingCategoryMapping(Base):
    """标的映射表（通过 symbol 弱关联 gf_holdings.symbol / clean_symbol，严禁同步覆盖）"""

    __tablename__ = "local_holding_mappings"

    symbol: Mapped[str] = mapped_column(String(64), primary_key=True)
    category_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("local_asset_categories.id", ondelete="SET NULL"), nullable=True, index=True
    )
    notes: Mapped[str] = mapped_column(Text, default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)

    category: Mapped["AssetCategory | None"] = relationship(back_populates="mappings")


class LocalApiCache(Base):
    """外部行情/基准接口缓存表"""

    __tablename__ = "local_api_cache"

    cache_key: Mapped[str] = mapped_column(String(128), primary_key=True)
    payload_json: Mapped[str] = mapped_column(Text, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class FundUnderlyingHolding(Base):
    """基金/ETF 底层成分股本地扩展表（严禁在 Ghostfolio 同步时被覆盖）"""

    __tablename__ = "local_fund_underlying_holdings"
    __table_args__ = (
        UniqueConstraint("fund_symbol", "stock_symbol", name="uq_fund_underlying_sym"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    fund_symbol: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    stock_symbol: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    stock_name: Mapped[str] = mapped_column(String(128), nullable=False, default="")
    weight: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)  # 0 ~ 100 百分比数值
    report_date: Mapped[str] = mapped_column(String(32), default="")
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="auto")  # 'auto' | 'manual'
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class StockAlias(Base):
    """底层公司跨市场代码/中英文名归一化映射表（严禁在 Ghostfolio 同步时被覆盖）"""

    __tablename__ = "local_stock_aliases"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    alias_key: Mapped[str] = mapped_column(String(128), unique=True, index=True, nullable=False)
    canonical_symbol: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    canonical_name: Mapped[str] = mapped_column(String(128), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
