import { useEffect, useMemo, useState } from "react";
import { Filter, Layers, Search, Users, X } from "lucide-react";
import { controllersApi, mappingsApi } from "@/lib/api";
import { useAppPreferences } from "@/contexts/AppPreferencesContext";
import type { SankeyDrillFilter } from "@/components/dashboard/HouseholdSankeyCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMoney, formatPct } from "@/lib/utils";
import type { AccountMerged, HoldingMappingItem } from "@/types/api";

interface LinkedHoldingsDetailCardProps {
  drillFilter: SankeyDrillFilter | null;
  onClearDrillFilter: () => void;
  onOpenMappingDrawer: (categoryId: number | "unmapped" | null) => void;
  onJumpToAccounts: () => void;
}

export function LinkedHoldingsDetailCard({
  drillFilter,
  onClearDrillFilter,
  onOpenMappingDrawer,
  onJumpToAccounts,
}: LinkedHoldingsDetailCardProps) {
  const { controllerId, setControllerId, privacyMode, dataVersion } =
    useAppPreferences();

  const [holdings, setHoldings] = useState<HoldingMappingItem[]>([]);
  const [accounts, setAccounts] = useState<AccountMerged[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);

  // 如果桑基图点击了某个具体的控制人（非 unassigned），拉取该控制人视角下的持仓；否则拉取当前全局视角
  const effectiveControllerQuery = useMemo(() => {
    if (
      drillFilter?.type === "controller" &&
      drillFilter.rawId !== "unassigned"
    ) {
      return drillFilter.rawId;
    }
    return controllerId;
  }, [drillFilter, controllerId]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      mappingsApi.listHoldings(false, effectiveControllerQuery),
      controllersApi.listAccounts(effectiveControllerQuery),
    ])
      .then(([hRes, accRes]) => {
        if (!cancelled) {
          setHoldings(hRes.items);
          setAccounts(accRes);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveControllerQuery, dataVersion]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    // 未分配控制人账户集合
    const unassignedAccountNames = new Set(
      accounts.filter((a) => a.controller_id === null).map((a) => a.name)
    );
    // 特定单账户名称查找
    const clickedAccountName =
      drillFilter?.type === "account"
        ? accounts.find((a) => a.account_id === drillFilter.rawId)?.name ||
          drillFilter.label
        : null;

    return holdings.filter((item) => {
      if (drillFilter?.type === "controller" && drillFilter.rawId === "unassigned") {
        if (!item.accounts.some((a) => unassignedAccountNames.has(a))) {
          return false;
        }
      }
      if (drillFilter?.type === "account" && clickedAccountName) {
        if (!item.accounts.includes(clickedAccountName)) {
          return false;
        }
      }
      if (drillFilter?.type === "category") {
        if (drillFilter.rawId === "unmapped") {
          if (item.is_mapped) return false;
        } else if (drillFilter.rawId === "cash") {
          return false;
        } else {
          const catNum = Number(drillFilter.rawId);
          if (
            !Number.isNaN(catNum) &&
            item.category_id !== catNum &&
            item.parent_category_id !== catNum
          ) {
            return false;
          }
        }
      }

      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.symbol.toLowerCase().includes(q) ||
        item.clean_symbol.toLowerCase().includes(q) ||
        item.category_name.toLowerCase().includes(q) ||
        item.accounts.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [holdings, accounts, drillFilter, searchQuery]);

  // 针对点击“现金”分类或账户时，补充展示关联账户未投资现金行
  const cashRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return accounts.filter((acc) => {
      if (acc.cash_in_base <= 0.01) return false;
      if (drillFilter?.type === "controller" && drillFilter.rawId === "unassigned") {
        if (acc.controller_id !== null) return false;
      }
      if (drillFilter?.type === "account" && acc.account_id !== drillFilter.rawId) {
        return false;
      }
      if (drillFilter?.type === "category") {
        // 仅当筛选现金桶或未筛选特定非现金标的分类时显示现金行
        const isCashNode =
          drillFilter.label.includes("现金") ||
          drillFilter.label.includes("货币") ||
          drillFilter.rawId === "cash";
        if (!isCashNode) return false;
      }
      if (!q) return true;
      return (
        acc.name.toLowerCase().includes(q) ||
        acc.currency.toLowerCase().includes(q) ||
        "现金".includes(q)
      );
    });
  }, [accounts, drillFilter, searchQuery]);

  const totalDisplayedValue = useMemo(() => {
    const secSum = filteredRows.reduce((s, r) => s + r.total_value_in_base, 0);
    const cashSum = cashRows.reduce((s, c) => s + c.cash_in_base, 0);
    return secSum + cashSum;
  }, [filteredRows, cashRows]);

  const handleOpenCategoryInDrawer = () => {
    if (drillFilter?.type === "category") {
      if (drillFilter.rawId === "unmapped") {
        onOpenMappingDrawer("unmapped");
        return;
      }
      const numId = Number(drillFilter.rawId);
      if (!Number.isNaN(numId)) {
        onOpenMappingDrawer(numId);
        return;
      }
    }
    onOpenMappingDrawer(null);
  };

  return (
    <Card id="linked-holdings-table">
      <CardHeader>
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <CardTitle>持仓与现金穿透式明细表</CardTitle>
            {drillFilter ? (
              <Badge variant="amber" className="gap-1.5 py-0.5 px-2.5">
                <Filter className="w-3 h-3" />
                <span>
                  {drillFilter.type === "controller"
                    ? "控制人"
                    : drillFilter.type === "account"
                      ? "账户"
                      : "资产分类"}
                  ：{drillFilter.label}
                </span>
                <button
                  type="button"
                  onClick={onClearDrillFilter}
                  className="ml-0.5 cursor-pointer bg-transparent border-0 p-0 text-[#8E6B32] hover:text-[#1C1917]"
                  title="清除桑基图节点筛选"
                >
                  <X className="w-3 h-3" />
                </button>
              </Badge>
            ) : (
              <Badge variant="neutral">当前视角全部明细</Badge>
            )}
          </div>
          <CardDescription>
            与上方桑基图实时联动；点击桑基图任意「控制人」「账户」或「底层资产」节点可即时过滤本表
          </CardDescription>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {drillFilter?.type === "controller" &&
            drillFilter.rawId !== "unassigned" &&
            controllerId !== drillFilter.rawId && (
              <Button
                variant="subtle"
                size="sm"
                onClick={() => setControllerId(drillFilter.rawId)}
              >
                切换全站视角至「{drillFilter.label}」
              </Button>
            )}

          {drillFilter?.type === "controller" &&
            drillFilter.rawId === "unassigned" && (
              <Button variant="subtle" size="sm" onClick={onJumpToAccounts}>
                <Users className="w-3.5 h-3.5" />
                前往分配账户控制人
              </Button>
            )}

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="筛选标的名称、代码、分类..."
              className="h-8 pl-8 pr-3 w-52 rounded-lg bg-[#FBF9F5] border border-[#E6E2D8] text-xs text-[#1C1917] outline-none focus:border-[#5B7A68]"
            />
          </div>

          <Button variant="outline" size="sm" onClick={handleOpenCategoryInDrawer}>
            <Layers className="w-3.5 h-3.5" />
            在映射台编辑
          </Button>
        </div>
      </CardHeader>

      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="border-b border-[#E6E2D8] text-xs text-[#78716C]">
              <th className="py-2.5 px-3 text-left font-medium">标的 / 现金项</th>
              <th className="py-2.5 px-3 text-left font-medium">底层资产分类</th>
              <th className="py-2.5 px-3 text-left font-medium">分布账户</th>
              <th className="py-2.5 px-3 text-right font-medium">持仓数量 / 现价</th>
              <th className="py-2.5 px-3 text-right font-medium">当前市值</th>
              <th className="py-2.5 px-3 text-right font-medium">占当前筛选比</th>
            </tr>
          </thead>
          <tbody>
            {loading && holdings.length === 0 && cashRows.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-10 text-center text-xs text-[#78716C]">
                  正在加载持仓明细...
                </td>
              </tr>
            ) : filteredRows.length === 0 && cashRows.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-10 text-center text-xs text-[#78716C]">
                  当前筛选条件下暂无持仓记录
                </td>
              </tr>
            ) : (
              <>
                {filteredRows.map((item) => {
                  const sharePct =
                    totalDisplayedValue > 0
                      ? (item.total_value_in_base / totalDisplayedValue) * 100
                      : 0;
                  return (
                    <tr
                      key={item.symbol}
                      className="border-b border-[#E6E2D8]/70 hover:bg-[#F5F2EB]/55 transition-colors"
                    >
                      <td className="py-3 px-3">
                        <div className="font-medium text-[#1C1917]">{item.name}</div>
                        <div className="text-[11px] text-[#78716C] tabular-nums mt-0.5">
                          {item.clean_symbol} · {item.currency}
                        </div>
                      </td>

                      <td className="py-3 px-3">
                        <button
                          type="button"
                          onClick={() =>
                            onOpenMappingDrawer(
                              item.is_mapped ? item.category_id : "unmapped"
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-full border border-[#E6E2D8] bg-[#FBF9F5] hover:bg-[#F5F2EB] px-2.5 py-0.5 text-xs text-[#1C1917] cursor-pointer"
                        >
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{
                              backgroundColor: item.is_mapped
                                ? item.category_color
                                : "#D4B483",
                            }}
                          />
                          <span>
                            {item.is_mapped
                              ? item.parent_category_name !== item.category_name
                                ? `${item.parent_category_name} · ${item.category_name}`
                                : item.category_name
                              : "待归类"}
                          </span>
                        </button>
                      </td>

                      <td className="py-3 px-3">
                        <div className="flex flex-wrap gap-1">
                          {item.accounts.map((acc) => (
                            <span
                              key={acc}
                              className="rounded bg-[#F5F2EB] border border-[#E6E2D8] px-2 py-0.5 text-[11px] text-[#78716C]"
                            >
                              {acc}
                            </span>
                          ))}
                        </div>
                      </td>

                      <td className="py-3 px-3 text-right tabular-nums text-xs text-[#78716C]">
                        <div>{item.total_quantity.toLocaleString("zh-CN")}</div>
                        <div className="text-[11px] text-[#A8A29E]">
                          @{item.market_price.toLocaleString("zh-CN")} {item.currency}
                        </div>
                      </td>

                      <td className="py-3 px-3 text-right tabular-nums font-medium text-[#1C1917]">
                        {formatMoney(item.total_value_in_base, {
                          privacy: privacyMode,
                        })}
                      </td>

                      <td className="py-3 px-3 text-right tabular-nums text-xs text-[#78716C]">
                        {formatPct(sharePct, { signed: false, decimals: 1 })}
                      </td>
                    </tr>
                  );
                })}

                {cashRows.map((acc) => {
                  const sharePct =
                    totalDisplayedValue > 0
                      ? (acc.cash_in_base / totalDisplayedValue) * 100
                      : 0;
                  return (
                    <tr
                      key={`cash-${acc.account_id}`}
                      className="border-b border-[#E6E2D8]/70 bg-[#FBF9F5]/60 hover:bg-[#F5F2EB]/55 transition-colors"
                    >
                      <td className="py-3 px-3">
                        <div className="font-medium text-[#1C1917]">
                          {acc.name} · 账户现金余额
                        </div>
                        <div className="text-[11px] text-[#78716C] tabular-nums mt-0.5">
                          CASH · {acc.currency}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E6E2D8] bg-[#FBF9F5] px-2.5 py-0.5 text-xs text-[#1C1917]">
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: "#C27D60" }}
                          />
                          <span>现金</span>
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <span className="rounded bg-[#F5F2EB] border border-[#E6E2D8] px-2 py-0.5 text-[11px] text-[#78716C]">
                          {acc.name}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums text-xs text-[#78716C]">
                        —
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums font-medium text-[#1C1917]">
                        {formatMoney(acc.cash_in_base, { privacy: privacyMode })}
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums text-xs text-[#78716C]">
                        {formatPct(sharePct, { signed: false, decimals: 1 })}
                      </td>
                    </tr>
                  );
                })}
              </>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
