from datetime import datetime
from pydantic import BaseModel, ConfigDict, Field


class UnderlyingStockInput(BaseModel):
    stock_symbol: str = Field(..., description="底层股票代码，如 NVDA、600519、0700.HK")
    stock_name: str = Field(default="", description="公司名称，如 英伟达、贵州茅台")
    weight: float = Field(..., gt=0, le=100, description="占该基金净值比例（0~100 百分比数值，如 8.5 代表 8.5%）")
    report_date: str = Field(default="", description="持仓披露日期，如 2026-09-30")


class LookthroughImportPayload(BaseModel):
    fund_symbol: str = Field(..., description="目标基金/ETF代码，如 050025、GF_050025、QQQ、513100")
    report_date: str = Field(default="", description="默认披露日期（若单行未指定则使用此日期）")
    mode: str = Field(default="replace", pattern="^(replace|merge)$", description="replace: 覆盖该基金原有成分, merge: 按股票代码增量更新")
    items: list[UnderlyingStockInput] = Field(default_factory=list, description="JSON 格式底层持仓数组")
    csv_text: str = Field(
        default="",
        description="CSV 文本（每行格式：stock_symbol,stock_name,weight[,report_date]，支持带表头或省略表头）",
    )


class LookthroughSyncPayload(BaseModel):
    fund_symbols: list[str] = Field(
        default_factory=list,
        description="指定要同步的基金代码列表；留空则自动扫描当前持仓中的全部基金/ETF",
    )
    overwrite_manual: bool = Field(
        default=False,
        description="是否允许覆盖已由用户手动导入（source=manual）的基金持仓",
    )


class FundSyncDetailOut(BaseModel):
    fund_symbol: str
    fund_name: str
    status: str  # 'synced' | 'skipped_manual' | 'empty'
    provider: str
    stocks_count: int
    total_weight: float
    report_date: str = ""
    note: str = ""


class LookthroughSyncResultOut(BaseModel):
    synced_funds: int
    skipped_manual_funds: int
    empty_funds: int
    details: list[FundSyncDetailOut]


class FundUnderlyingItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    fund_symbol: str
    stock_symbol: str
    stock_name: str
    weight: float
    report_date: str
    source: str
    updated_at: datetime


class FundLookthroughSummaryOut(BaseModel):
    fund_symbol: str
    clean_symbol: str
    fund_name: str
    market_value: float
    is_fund: bool
    stocks_count: int
    covered_weight_pct: float
    report_date: str
    source: str


class StockAliasCreate(BaseModel):
    alias_key: str = Field(..., min_length=1, max_length=128, description="待匹配的原始代码或名称，如 NVIDIA CORP、00700")
    canonical_symbol: str = Field(..., min_length=1, max_length=64, description="归一化目标代码，如 NVDA、0700.HK")
    canonical_name: str = Field(..., min_length=1, max_length=128, description="归一化标准公司名称，如 英伟达、腾讯控股")


class StockAliasOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    alias_key: str
    canonical_symbol: str
    canonical_name: str
    created_at: datetime
