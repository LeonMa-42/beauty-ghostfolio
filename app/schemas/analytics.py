from datetime import datetime
from pydantic import BaseModel, Field


class SyncResultOut(BaseModel):
    synced_at: datetime
    duration_ms: int
    accounts_synced: int
    holdings_synced: int
    activities_synced: int
    daily_points_synced: int
    unassigned_account_count: int
    unmapped_symbol_count: int


class SyncStatusOut(BaseModel):
    has_synced_data: bool
    last_synced_at: datetime | None
    accounts_count: int
    holdings_count: int
    activities_count: int
    daily_points_count: int
    unassigned_account_count: int
    unmapped_symbol_count: int
    auto_sync_enabled: bool = True
    auto_sync_interval_minutes: int = 30
    next_auto_sync_at: datetime | None = None
    last_auto_sync_error: str | None = None


class MarketDailyPnlSummaryOut(BaseModel):
    market: str  # 'cn' | 'us'
    label: str  # '中国市场' | '美股市场'
    short_label: str  # '国内' | '美股'
    latest_date: str = ""
    expected_date: str = ""
    daily_pnl: float = 0.0
    daily_pnl_pct: float = 0.0
    market_value: float = 0.0
    updated_count: int = 0
    total_count: int = 0
    schedule_hint: str = ""


class OverviewKpiOut(BaseModel):
    controller_id: str
    controller_name: str
    total_net_worth: float
    total_holdings_value: float
    total_cash_value: float
    cash_ratio_pct: float
    total_investment: float
    cumulative_pnl: float
    cumulative_return_pct: float
    latest_daily_pnl: float
    latest_daily_return_pct: float
    latest_date: str
    nav_updated_count: int
    total_symbol_count: int
    nav_freshness_label: str
    unmapped_symbol_count: int
    account_count: int
    market_breakdown: list[MarketDailyPnlSummaryOut] = Field(default_factory=list)


class PerformancePointOut(BaseModel):
    date: str
    portfolio_value: float
    investment: float
    daily_pnl: float
    cumulative_return_pct: float
    benchmark_return_pct: float | None = None
    alpha_pct: float | None = None
    drawdown_pct: float


class MaxDrawdownInfo(BaseModel):
    peak_date: str = ""
    trough_date: str = ""
    recovery_date: str | None = None
    max_drawdown_pct: float = 0.0


class PerformanceSeriesOut(BaseModel):
    controller_id: str
    range: str
    benchmark: str
    benchmark_name: str
    latest_return_pct: float
    benchmark_latest_return_pct: float | None = None
    alpha_pct: float | None = None
    max_drawdown: MaxDrawdownInfo
    series: list[PerformancePointOut]


class MonthlyCellOut(BaseModel):
    month: int
    return_pct: float | None = None
    pnl_amount: float | None = None
    top_winner: str | None = None
    top_loser: str | None = None


class YearlyReturnRowOut(BaseModel):
    year: int
    months: list[MonthlyCellOut]
    yearly_return_pct: float
    yearly_pnl_amount: float


class MonthlyMatrixOut(BaseModel):
    controller_id: str
    rows: list[YearlyReturnRowOut]


class AttributionItemOut(BaseModel):
    symbol: str
    clean_symbol: str
    name: str
    currency: str
    quantity: float
    avg_cost_in_base: float
    market_price: float
    value_in_base: float
    weight_pct: float
    investment_in_base: float
    net_performance: float
    net_performance_pct: float
    category_name: str
    category_color: str


class AttributionOut(BaseModel):
    controller_id: str
    sort_by: str
    winners: list[AttributionItemOut]
    losers: list[AttributionItemOut]
    all_items: list[AttributionItemOut]


class HoldingActivityItemOut(BaseModel):
    id: str
    account_id: str
    account_name: str
    activity_type: str
    activity_date: str
    quantity: float
    unit_price: float
    fee: float
    currency: str
    comment: str


class TreemapLeafOut(BaseModel):
    name: str
    symbol: str
    value: float
    weight_pct: float
    net_performance: float
    net_performance_pct: float
    color: str
    accounts: list[str] = Field(default_factory=list)


class TreemapGroupOut(BaseModel):
    category_id: int | None
    name: str
    color: str
    value: float
    weight_pct: float
    target_weight: float
    net_performance: float
    net_performance_pct: float
    children: list[TreemapLeafOut]


class TreemapOut(BaseModel):
    controller_id: str
    total_value: float
    groups: list[TreemapGroupOut]


class SankeyNodeOut(BaseModel):
    id: str
    name: str
    layer: int  # 0: controller, 1: account, 2: category
    raw_id: str
    color: str
    value: float
    total_ratio_pct: float
    layer_ratio_pct: float


class SankeyLinkOut(BaseModel):
    source: str
    target: str
    value: float
    total_ratio_pct: float


class SankeyOut(BaseModel):
    controller_id: str
    category_level: int
    total_value: float
    nodes: list[SankeyNodeOut]
    links: list[SankeyLinkOut]


# --- Daily PnL Status Treemap ---

class DailyPnlTreemapLeafOut(BaseModel):
    symbol: str
    clean_symbol: str
    name: str
    market: str = "cn"  # 'cn' | 'us'
    market_label: str = "中国场外基金"
    market_value: float
    weight_pct: float
    daily_pnl_amount: float
    daily_pnl_pct: float
    nav_date: str
    expected_nav_date: str = ""
    is_t1_qdii: bool = False
    nav_status: str  # 'updated' | 'pending'
    accounts: list[str] = Field(default_factory=list)


class DailyPnlTreemapGroupOut(BaseModel):
    category_id: int | None
    name: str
    color: str
    market_value: float
    weight_pct: float
    daily_pnl_amount: float
    daily_pnl_pct: float
    updated_count: int
    total_count: int
    children: list[DailyPnlTreemapLeafOut]


class DailyPnlTreemapOut(BaseModel):
    controller_id: str
    reference_date: str
    total_market_value: float
    total_daily_pnl_amount: float
    updated_symbol_count: int
    total_symbol_count: int
    freshness_label: str
    market_breakdown: list[MarketDailyPnlSummaryOut] = Field(default_factory=list)
    groups: list[DailyPnlTreemapGroupOut]


# --- Underlying Stock Look-Through ---

class StockExposureSourceOut(BaseModel):
    source_type: str  # 'direct' | 'fund'
    symbol: str
    name: str
    holding_market_value: float
    weight_in_source_pct: float
    contributed_value: float
    share_of_company_pct: float


class StockExposureItemOut(BaseModel):
    stock_symbol: str
    stock_name: str
    total_exposure_value: float
    portfolio_pct: float
    equity_pct: float
    sources: list[StockExposureSourceOut]


class UnpenetratedFundOut(BaseModel):
    symbol: str
    name: str
    market_value: float
    covered_weight_pct: float
    unpenetrated_value: float


class StockLookthroughOut(BaseModel):
    controller_id: str
    total_portfolio_value: float
    total_equity_value: float
    penetrated_equity_value: float
    penetration_rate: float
    top10_concentration: float
    top10_equity_concentration: float
    total_companies_count: int
    items: list[StockExposureItemOut]
    unpenetrated_funds: list[UnpenetratedFundOut] = Field(default_factory=list)
