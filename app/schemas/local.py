from datetime import datetime
from pydantic import BaseModel, ConfigDict, Field


# --- Controllers ---

class ControllerCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=64, description="实际控制人名称，如：本人、配偶、家庭共有")
    color: str = Field(default="#5B7A68", description="莫兰迪显示色值")
    sort_order: int = 0
    notes: str = ""


class ControllerUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=64)
    color: str | None = None
    sort_order: int | None = None
    notes: str | None = None


class ControllerOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    color: str
    sort_order: int
    is_builtin: bool
    notes: str
    account_count: int = 0
    total_value: float = 0.0
    created_at: datetime


# --- Account Meta ---

class AccountMetaUpdate(BaseModel):
    controller_id: int | None = Field(default=None, description="归属实际控制人 ID，传 null 清空")
    alias_name: str | None = None
    notes: str | None = None


class BulkAccountMetaUpdate(BaseModel):
    account_ids: list[str]
    controller_id: int | None = None


class AccountMergedOut(BaseModel):
    account_id: str
    name: str
    alias_name: str = ""
    platform_name: str = ""
    currency: str = ""
    cash_balance: float = 0.0
    cash_in_base: float = 0.0
    value_in_base: float = 0.0
    total_investment: float = 0.0
    net_performance: float = 0.0
    is_excluded: bool = False
    controller_id: int | None = None
    controller_name: str = "未分配"
    controller_color: str = "#78716C"
    notes: str = ""
    synced_at: datetime | None = None


# --- Asset Categories (2-Level Tree) ---

class CategoryCreate(BaseModel):
    parent_id: int | None = Field(default=None, description="一级大类传 null，二级细分传一级大类 ID")
    name: str = Field(..., min_length=1, max_length=64)
    color: str = "#5B7A68"
    target_weight: float = Field(default=0.0, ge=0.0, le=100.0, description="目标配置比例（0~100%）")
    sort_order: int = 0
    is_cash_bucket: bool = False


class CategoryUpdate(BaseModel):
    parent_id: int | None = None
    name: str | None = Field(default=None, min_length=1, max_length=64)
    color: str | None = None
    target_weight: float | None = Field(default=None, ge=0.0, le=100.0)
    sort_order: int | None = None
    is_cash_bucket: bool | None = None


class CategoryReorderItem(BaseModel):
    id: int
    parent_id: int | None = None
    sort_order: int


class CategoryReorderPayload(BaseModel):
    items: list[CategoryReorderItem]


class CategoryNodeOut(BaseModel):
    id: int
    parent_id: int | None
    level: int
    name: str
    color: str
    target_weight: float
    sort_order: int
    is_cash_bucket: bool
    actual_value: float = 0.0
    actual_weight: float = 0.0
    deviation_weight: float = 0.0
    mapped_symbol_count: int = 0
    children: list["CategoryNodeOut"] = Field(default_factory=list)


# --- Holding Category Mapping ---

class HoldingMappingUpdate(BaseModel):
    category_id: int | None = Field(default=None, description="映射到的分类 ID（推荐映射到二级分类，也可映射到一级），传 null 清空")
    notes: str | None = None


class BulkHoldingMappingUpdate(BaseModel):
    symbols: list[str]
    category_id: int | None = None
    notes: str = ""


class HoldingMappingItemOut(BaseModel):
    symbol: str
    clean_symbol: str
    name: str
    currency: str
    asset_class: str
    asset_sub_class: str
    accounts: list[str] = Field(default_factory=list)
    platforms: list[str] = Field(default_factory=list)
    total_quantity: float = 0.0
    market_price: float = 0.0
    total_value_in_base: float = 0.0
    category_id: int | None = None
    category_name: str = "待归类"
    parent_category_id: int | None = None
    parent_category_name: str = "待归类"
    category_color: str = "#D4B483"
    is_mapped: bool = False
    notes: str = ""


class HoldingMappingWorkbenchOut(BaseModel):
    total_symbols: int
    unmapped_count: int
    items: list[HoldingMappingItemOut]
