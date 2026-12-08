export interface ControllerItem {
  id: number;
  name: string;
  color: string;
  sort_order: number;
  is_builtin: boolean;
  notes: string;
  account_count: number;
  total_value: number;
  created_at: string;
}

export interface AccountMerged {
  account_id: string;
  name: string;
  alias_name: string;
  platform_name: string;
  currency: string;
  cash_balance: number;
  cash_in_base: number;
  value_in_base: number;
  total_investment: number;
  net_performance: number;
  is_excluded: boolean;
  controller_id: number | null;
  controller_name: string;
  controller_color: string;
  notes: string;
  synced_at: string | null;
}

export interface CategoryNode {
  id: number;
  parent_id: number | null;
  level: number;
  name: string;
  color: string;
  target_weight: number;
  sort_order: number;
  is_cash_bucket: boolean;
  actual_value: number;
  actual_weight: number;
  deviation_weight: number;
  mapped_symbol_count: number;
  children: CategoryNode[];
}

export interface HoldingMappingItem {
  symbol: string;
  clean_symbol: string;
  name: string;
  currency: string;
  asset_class: string;
  asset_sub_class: string;
  accounts: string[];
  platforms: string[];
  total_quantity: number;
  market_price: number;
  total_value_in_base: number;
  category_id: number | null;
  category_name: string;
  parent_category_id: number | null;
  parent_category_name: string;
  category_color: string;
  is_mapped: boolean;
  notes: string;
}

export interface HoldingMappingWorkbench {
  total_symbols: number;
  unmapped_count: number;
  items: HoldingMappingItem[];
}

export interface SyncResult {
  synced_at: string;
  duration_ms: number;
  accounts_synced: number;
  holdings_synced: number;
  activities_synced: number;
  daily_points_synced: number;
  unassigned_account_count: number;
  unmapped_symbol_count: number;
}

export interface SyncStatus {
  has_synced_data: boolean;
  last_synced_at: string | null;
  accounts_count: number;
  holdings_count: number;
  activities_count: number;
  daily_points_count: number;
  unassigned_account_count: number;
  unmapped_symbol_count: number;
  auto_sync_enabled?: boolean;
  auto_sync_interval_minutes?: number;
  next_auto_sync_at?: string | null;
  last_auto_sync_error?: string | null;
}

export interface MarketDailyPnlSummary {
  market: "cn" | "us";
  label: string;
  short_label: string;
  latest_date: string;
  expected_date: string;
  daily_pnl: number;
  daily_pnl_pct: number;
  market_value: number;
  updated_count: number;
  total_count: number;
  schedule_hint: string;
}

export interface OverviewKpi {
  controller_id: string;
  controller_name: string;
  total_net_worth: number;
  total_holdings_value: number;
  total_cash_value: number;
  cash_ratio_pct: number;
  total_investment: number;
  cumulative_pnl: number;
  cumulative_return_pct: number;
  latest_daily_pnl: number;
  latest_daily_return_pct: number;
  latest_date: string;
  nav_updated_count: number;
  total_symbol_count: number;
  nav_freshness_label: string;
  unmapped_symbol_count: number;
  account_count: number;
  market_breakdown?: MarketDailyPnlSummary[];
}

export interface PerformancePoint {
  date: string;
  portfolio_value: number;
  investment: number;
  daily_pnl: number;
  cumulative_return_pct: number;
  benchmark_return_pct: number | null;
  alpha_pct: number | null;
  drawdown_pct: number;
}

export interface MaxDrawdownInfo {
  peak_date: string;
  trough_date: string;
  recovery_date: string | null;
  max_drawdown_pct: number;
}

export interface PerformanceSeries {
  controller_id: string;
  range: string;
  benchmark: string;
  benchmark_name: string;
  latest_return_pct: number;
  benchmark_latest_return_pct: number | null;
  alpha_pct: number | null;
  max_drawdown: MaxDrawdownInfo;
  series: PerformancePoint[];
}

export interface MonthlyCell {
  month: number;
  return_pct: number | null;
  pnl_amount: number | null;
  top_winner: string | null;
  top_loser: string | null;
}

export interface YearlyReturnRow {
  year: number;
  months: MonthlyCell[];
  yearly_return_pct: number;
  yearly_pnl_amount: number;
}

export interface MonthlyMatrix {
  controller_id: string;
  rows: YearlyReturnRow[];
}

export interface AttributionItem {
  symbol: string;
  clean_symbol: string;
  name: string;
  currency: string;
  quantity: number;
  avg_cost_in_base: number;
  market_price: number;
  value_in_base: number;
  weight_pct: number;
  investment_in_base: number;
  net_performance: number;
  net_performance_pct: number;
  category_name: string;
  category_color: string;
}

export interface AttributionData {
  controller_id: string;
  sort_by: string;
  winners: AttributionItem[];
  losers: AttributionItem[];
  all_items: AttributionItem[];
}

export interface HoldingActivityItem {
  id: string;
  account_id: string;
  account_name: string;
  activity_type: string;
  activity_date: string;
  quantity: number;
  unit_price: number;
  fee: number;
  currency: string;
  comment: string;
}

export interface TreemapLeaf {
  name: string;
  symbol: string;
  value: number;
  weight_pct: number;
  net_performance: number;
  net_performance_pct: number;
  color: string;
  accounts: string[];
}

export interface TreemapGroup {
  category_id: number | null;
  name: string;
  color: string;
  value: number;
  weight_pct: number;
  target_weight: number;
  net_performance: number;
  net_performance_pct: number;
  children: TreemapLeaf[];
}

export interface TreemapData {
  controller_id: string;
  total_value: number;
  groups: TreemapGroup[];
}

export interface SankeyNode {
  id: string;
  name: string;
  layer: number;
  raw_id: string;
  color: string;
  value: number;
  total_ratio_pct: number;
  layer_ratio_pct: number;
}

export interface SankeyLink {
  source: string;
  target: string;
  value: number;
  total_ratio_pct: number;
}

export interface SankeyData {
  controller_id: string;
  category_level: number;
  total_value: number;
  nodes: SankeyNode[];
  links: SankeyLink[];
}

export interface DailyPnlTreemapLeaf {
  symbol: string;
  clean_symbol: string;
  name: string;
  market?: "cn" | "us";
  market_label?: string;
  market_value: number;
  weight_pct: number;
  daily_pnl_amount: number;
  daily_pnl_pct: number;
  nav_date: string;
  expected_nav_date?: string;
  is_t1_qdii?: boolean;
  nav_status: "updated" | "pending";
  accounts: string[];
}

export interface DailyPnlTreemapGroup {
  category_id: number | null;
  name: string;
  color: string;
  market_value: number;
  weight_pct: number;
  daily_pnl_amount: number;
  daily_pnl_pct: number;
  updated_count: number;
  total_count: number;
  children: DailyPnlTreemapLeaf[];
}

export interface DailyPnlTreemapData {
  controller_id: string;
  reference_date: string;
  total_market_value: number;
  total_daily_pnl_amount: number;
  updated_symbol_count: number;
  total_symbol_count: number;
  freshness_label: string;
  market_breakdown?: MarketDailyPnlSummary[];
  groups: DailyPnlTreemapGroup[];
}

export interface StockExposureSource {
  source_type: "direct" | "fund";
  symbol: string;
  name: string;
  holding_market_value: number;
  weight_in_source_pct: number;
  contributed_value: number;
  share_of_company_pct: number;
}

export interface StockExposureItem {
  stock_symbol: string;
  stock_name: string;
  total_exposure_value: number;
  portfolio_pct: number;
  equity_pct: number;
  sources: StockExposureSource[];
}

export interface UnpenetratedFund {
  symbol: string;
  name: string;
  market_value: number;
  covered_weight_pct: number;
  unpenetrated_value: number;
}

export interface StockLookthroughData {
  controller_id: string;
  total_portfolio_value: number;
  total_equity_value: number;
  penetrated_equity_value: number;
  penetration_rate: number;
  top10_concentration: number;
  top10_equity_concentration: number;
  total_companies_count: number;
  items: StockExposureItem[];
  unpenetrated_funds: UnpenetratedFund[];
}

export interface FundLookthroughSummary {
  fund_symbol: string;
  clean_symbol: string;
  fund_name: string;
  market_value: number;
  is_fund: boolean;
  stocks_count: number;
  covered_weight_pct: number;
  report_date: string;
  source: string;
}

export interface FundUnderlyingItem {
  id: number;
  fund_symbol: string;
  stock_symbol: string;
  stock_name: string;
  weight: number;
  report_date: string;
  source: string;
  updated_at: string;
}

export interface LookthroughSyncResult {
  synced_funds: number;
  skipped_manual_funds: number;
  empty_funds: number;
  details: Array<{
    fund_symbol: string;
    fund_name: string;
    status: string;
    provider: string;
    stocks_count: number;
    total_weight: number;
    report_date: string;
    note: string;
  }>;
}
