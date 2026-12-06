import type {
  AccountMerged,
  AttributionData,
  CategoryNode,
  ControllerItem,
  DailyPnlTreemapData,
  FundLookthroughSummary,
  FundUnderlyingItem,
  HoldingActivityItem,
  HoldingMappingWorkbench,
  LookthroughSyncResult,
  MonthlyMatrix,
  OverviewKpi,
  PerformanceSeries,
  SankeyData,
  StockLookthroughData,
  SyncResult,
  SyncStatus,
  TreemapData,
} from "@/types/api";

const API_BASE = import.meta.env.VITE_API_BASE_URL || "";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(`${API_BASE}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
    ...init,
  });

  if (!resp.ok) {
    let detail = `请求失败 (HTTP ${resp.status})`;
    try {
      const errBody = await resp.json();
      if (errBody?.detail) {
        detail = typeof errBody.detail === "string" ? errBody.detail : JSON.stringify(errBody.detail);
      }
    } catch {
      // ignore non-json error body
    }
    throw new Error(detail);
  }
  return resp.json() as Promise<T>;
}

export const syncApi = {
  triggerGhostfolioSync: () =>
    request<SyncResult>("/api/sync/ghostfolio", { method: "POST" }),
  getStatus: () => request<SyncStatus>("/api/sync/status"),
};

export const controllersApi = {
  list: () => request<ControllerItem[]>("/api/controllers"),
  create: (payload: { name: string; color?: string; sort_order?: number; notes?: string }) =>
    request<ControllerItem>("/api/controllers", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  update: (
    id: number,
    payload: { name?: string; color?: string; sort_order?: number; notes?: string }
  ) =>
    request<ControllerItem>(`/api/controllers/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  remove: (id: number) =>
    request<{ ok: boolean }>(`/api/controllers/${id}`, { method: "DELETE" }),

  listAccounts: (controllerId = "all") =>
    request<AccountMerged[]>(
      `/api/accounts?controller_id=${encodeURIComponent(controllerId)}`
    ),
  updateAccountMeta: (
    accountId: string,
    payload: { controller_id: number | null; alias_name?: string; notes?: string }
  ) =>
    request<AccountMerged>(`/api/accounts/${encodeURIComponent(accountId)}/meta`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  bulkUpdateAccountMeta: (accountIds: string[], controllerId: number | null) =>
    request<{ updated: number }>("/api/accounts/meta/bulk", {
      method: "PUT",
      body: JSON.stringify({ account_ids: accountIds, controller_id: controllerId }),
    }),
};

export const categoriesApi = {
  getTree: (controllerId = "all") =>
    request<CategoryNode[]>(
      `/api/categories/tree?controller_id=${encodeURIComponent(controllerId)}`
    ),
  create: (payload: {
    parent_id?: number | null;
    name: string;
    color?: string;
    target_weight?: number;
    sort_order?: number;
    is_cash_bucket?: boolean;
  }) =>
    request<CategoryNode>("/api/categories", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  update: (
    id: number,
    payload: {
      name?: string;
      color?: string;
      target_weight?: number;
      sort_order?: number;
      is_cash_bucket?: boolean;
    }
  ) =>
    request<CategoryNode>(`/api/categories/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  reorder: (items: Array<{ id: number; parent_id: number | null; sort_order: number }>) =>
    request<{ updated: number }>("/api/categories/reorder", {
      method: "PUT",
      body: JSON.stringify({ items }),
    }),
  remove: (id: number) =>
    request<{ ok: boolean }>(`/api/categories/${id}`, { method: "DELETE" }),
};

export const mappingsApi = {
  listHoldings: (unmappedOnly = false, controllerId = "all") =>
    request<HoldingMappingWorkbench>(
      `/api/mappings/holdings?unmapped_only=${String(unmappedOnly)}&controller_id=${encodeURIComponent(controllerId)}`
    ),
  updateHolding: (
    symbol: string,
    payload: { category_id: number | null; notes?: string }
  ) =>
    request<{ symbol: string; category_id: number | null }>(
      `/api/mappings/holdings/${encodeURIComponent(symbol)}`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      }
    ),
  bulkUpdateHoldings: (symbols: string[], categoryId: number | null, notes = "") =>
    request<{ updated: number }>("/api/mappings/holdings/bulk", {
      method: "PUT",
      body: JSON.stringify({ symbols, category_id: categoryId, notes }),
    }),
};

export const analyticsApi = {
  getOverview: (controllerId = "all") =>
    request<OverviewKpi>(
      `/api/analytics/overview?controller_id=${encodeURIComponent(controllerId)}`
    ),
  getPerformance: (controllerId = "all", range = "1y", benchmark = "000300.SH") =>
    request<PerformanceSeries>(
      `/api/analytics/performance?controller_id=${encodeURIComponent(controllerId)}&range=${encodeURIComponent(range)}&benchmark=${encodeURIComponent(benchmark)}`
    ),
  getMonthlyMatrix: (controllerId = "all") =>
    request<MonthlyMatrix>(
      `/api/analytics/monthly-matrix?controller_id=${encodeURIComponent(controllerId)}`
    ),
  getMonthlyActivities: (year: number, month: number | null, controllerId = "all") => {
    const mParam = month ? `&month=${month}` : "";
    return request<HoldingActivityItem[]>(
      `/api/analytics/monthly-activities?year=${year}${mParam}&controller_id=${encodeURIComponent(controllerId)}`
    );
  },
  getAttribution: (controllerId = "all", sortBy: "amount" | "rate" = "amount", limit = 5) =>
    request<AttributionData>(
      `/api/analytics/attribution?controller_id=${encodeURIComponent(controllerId)}&sort_by=${sortBy}&limit=${limit}`
    ),
  getHoldingActivities: (symbol: string, controllerId = "all") =>
    request<HoldingActivityItem[]>(
      `/api/analytics/holdings/${encodeURIComponent(symbol)}/activities?controller_id=${encodeURIComponent(controllerId)}`
    ),
  getTreemap: (controllerId = "all") =>
    request<TreemapData>(
      `/api/analytics/treemap?controller_id=${encodeURIComponent(controllerId)}`
    ),
  getSankey: (controllerId = "all", categoryLevel: 1 | 2 = 1) =>
    request<SankeyData>(
      `/api/analytics/sankey?controller_id=${encodeURIComponent(controllerId)}&category_level=${categoryLevel}`
    ),
  getDailyPnlTreemap: (controllerId = "all") =>
    request<DailyPnlTreemapData>(
      `/api/analytics/daily-pnl-treemap?controller_id=${encodeURIComponent(controllerId)}`
    ),
  getStockLookthrough: (controllerId = "all") =>
    request<StockLookthroughData>(
      `/api/analytics/stock-lookthrough?controller_id=${encodeURIComponent(controllerId)}`
    ),
};

export const lookthroughApi = {
  sync: (fundSymbols: string[] = [], overwriteManual = false) =>
    request<LookthroughSyncResult>("/api/lookthrough/sync", {
      method: "POST",
      body: JSON.stringify({
        fund_symbols: fundSymbols,
        overwrite_manual: overwriteManual,
      }),
    }),
  importHoldings: (payload: {
    fund_symbol: string;
    report_date?: string;
    mode?: "replace" | "merge";
    csv_text?: string;
    items?: Array<{
      stock_symbol: string;
      stock_name?: string;
      weight: number;
      report_date?: string;
    }>;
  }) =>
    request<FundUnderlyingItem[]>("/api/lookthrough/import", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  listFunds: () => request<FundLookthroughSummary[]>("/api/lookthrough/funds"),
  getFundHoldings: (fundSymbol: string) =>
    request<FundUnderlyingItem[]>(
      `/api/lookthrough/funds/${encodeURIComponent(fundSymbol)}`
    ),
  clearFundHoldings: (fundSymbol: string) =>
    request<{ ok: boolean }>(
      `/api/lookthrough/funds/${encodeURIComponent(fundSymbol)}`,
      { method: "DELETE" }
    ),
};
