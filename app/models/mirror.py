from datetime import datetime
from sqlalchemy import Boolean, DateTime, Float, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class GfAccount(Base):
    """Ghostfolio 账户只读镜像表（每次按需同步时允许全量覆盖刷新）"""

    __tablename__ = "gf_accounts"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    platform_name: Mapped[str] = mapped_column(String(128), default="")
    currency: Mapped[str] = mapped_column(String(16), default="")
    cash_balance: Mapped[float] = mapped_column(Float, default=0.0)
    cash_in_base: Mapped[float] = mapped_column(Float, default=0.0)
    value_in_base: Mapped[float] = mapped_column(Float, default=0.0)
    total_investment: Mapped[float] = mapped_column(Float, default=0.0)
    net_performance: Mapped[float] = mapped_column(Float, default=0.0)
    is_excluded: Mapped[bool] = mapped_column(Boolean, default=False)
    comment: Mapped[str] = mapped_column(Text, default="")
    synced_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class GfHolding(Base):
    """Ghostfolio 账户级持仓只读镜像表（粒度：account_id + symbol）"""

    __tablename__ = "gf_holdings"
    __table_args__ = (UniqueConstraint("account_id", "symbol", name="uq_gf_holding_acc_sym"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    account_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    symbol: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    clean_symbol: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(256), default="")
    data_source: Mapped[str] = mapped_column(String(64), default="")
    currency: Mapped[str] = mapped_column(String(16), default="")
    asset_class: Mapped[str] = mapped_column(String(64), default="")
    asset_sub_class: Mapped[str] = mapped_column(String(64), default="")
    quantity: Mapped[float] = mapped_column(Float, default=0.0)
    market_price: Mapped[float] = mapped_column(Float, default=0.0)
    latest_price_date: Mapped[str] = mapped_column(String(16), default="")
    value_in_base: Mapped[float] = mapped_column(Float, default=0.0)
    investment_in_base: Mapped[float] = mapped_column(Float, default=0.0)
    net_performance: Mapped[float] = mapped_column(Float, default=0.0)
    net_performance_pct: Mapped[float] = mapped_column(Float, default=0.0)
    dividend_in_base: Mapped[float] = mapped_column(Float, default=0.0)
    sectors_json: Mapped[str] = mapped_column(Text, default="[]")
    countries_json: Mapped[str] = mapped_column(Text, default="[]")
    synced_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class GfActivity(Base):
    """Ghostfolio 交易流水只读镜像表"""

    __tablename__ = "gf_activities"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    account_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    symbol: Mapped[str] = mapped_column(String(64), index=True, default="")
    clean_symbol: Mapped[str] = mapped_column(String(64), index=True, default="")
    symbol_name: Mapped[str] = mapped_column(String(256), default="")
    activity_type: Mapped[str] = mapped_column(String(32), nullable=False)
    activity_date: Mapped[str] = mapped_column(String(16), index=True, nullable=False)
    quantity: Mapped[float] = mapped_column(Float, default=0.0)
    unit_price: Mapped[float] = mapped_column(Float, default=0.0)
    fee: Mapped[float] = mapped_column(Float, default=0.0)
    currency: Mapped[str] = mapped_column(String(16), default="")
    comment: Mapped[str] = mapped_column(Text, default="")
    synced_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class GfDailySeries(Base):
    """Ghostfolio 历史净值序列只读镜像表（scope_key='all' 或具体 account_id）"""

    __tablename__ = "gf_daily_series"
    __table_args__ = (UniqueConstraint("scope_key", "date", name="uq_gf_series_scope_date"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    scope_key: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    date: Mapped[str] = mapped_column(String(16), index=True, nullable=False)
    total_value: Mapped[float] = mapped_column(Float, default=0.0)
    total_investment: Mapped[float] = mapped_column(Float, default=0.0)
    net_performance: Mapped[float] = mapped_column(Float, default=0.0)
    net_performance_pct: Mapped[float] = mapped_column(Float, default=0.0)
    synced_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
