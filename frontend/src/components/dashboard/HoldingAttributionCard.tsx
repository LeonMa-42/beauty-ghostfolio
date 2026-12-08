import { useEffect, useMemo, useState } from "react";
import type * as echarts from "echarts";
import { ChevronDown, ChevronUp, History, X } from "lucide-react";
import { analyticsApi } from "@/lib/api";
import { useAppPreferences } from "@/contexts/AppPreferencesContext";
import { useIsMobile } from "@/hooks/useIsMobile";
import { EChartBox } from "@/components/charts/EChartBox";
import { EDITORIAL_TOKENS } from "@/lib/echartsTheme";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ResponsiveDrawer } from "@/components/ui/drawer";
import { cn, formatMoney, formatPct } from "@/lib/utils";
import type {
  AttributionData,
  AttributionItem,
  HoldingActivityItem,
} from "@/types/api";

function escapeHtml(raw: string): string {
  return String(raw ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function truncateName(name: string, maxLen = 14): string {
  return name.length > maxLen ? `${name.slice(0, maxLen)}…` : name;
}

export function HoldingAttributionCard() {
  const { controllerId, privacyMode, semanticColors, dataVersion } =
    useAppPreferences();
  const isMobile = useIsMobile();

  const [sortBy, setSortBy] = useState<"amount" | "rate">("amount");
  const [expanded, setExpanded] = useState(false);
  const [attrData, setAttrData] = useState<AttributionData | null>(null);
  const [loading, setLoading] = useState(true);

  // 点击条目下钻买卖点抽屉状态
  const [selectedHolding, setSelectedHolding] =
    useState<AttributionItem | null>(null);
  const [activities, setActivities] = useState<HoldingActivityItem[]>([]);
  const [loadingActs, setLoadingActs] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    analyticsApi
      .getAttribution(controllerId, sortBy, 5)
      .then((res) => {
        if (!cancelled) setAttrData(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [controllerId, sortBy, dataVersion]);

  useEffect(() => {
    if (!selectedHolding) return;
    let cancelled = false;
    setLoadingActs(true);
    analyticsApi
      .getHoldingActivities(selectedHolding.symbol, controllerId)
      .then((res) => {
        if (!cancelled) setActivities(res);
      })
      .catch(() => {
        if (!cancelled) setActivities([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingActs(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedHolding, controllerId]);

  // 组装 Top 5 盈利 + Top 5 亏损（或展开全部），按数值从高到低排列（ECharts Y轴 inverse: true 使最大值居顶）
  const displayItems = useMemo<AttributionItem[]>(() => {
    if (!attrData) return [];
    const metricVal = (item: AttributionItem) =>
      sortBy === "rate" ? item.net_performance_pct : item.net_performance;

    if (expanded) {
      return [...attrData.all_items]
        .filter((i) => Math.abs(metricVal(i)) > 0.001)
        .sort((a, b) => metricVal(b) - metricVal(a));
    }

    const winners = [...attrData.winners].sort(
      (a, b) => metricVal(b) - metricVal(a)
    );
    const losersAsc = [...attrData.losers].sort(
      (a, b) => metricVal(b) - metricVal(a)
    );
    // 去重合并，顶部最大盈利 -> 底部最大亏损（移动端默认展示 Top 8）
    const seen = new Set<string>();
    const combined: AttributionItem[] = [];
    [...winners, ...losersAsc].forEach((item) => {
      if (!seen.has(item.symbol)) {
        seen.add(item.symbol);
        combined.push(item);
      }
    });
    if (isMobile && combined.length > 8) {
      return [...combined.slice(0, 4), ...combined.slice(-4)];
    }
    return combined;
  }, [attrData, expanded, sortBy, isMobile]);

  const option = useMemo<echarts.EChartsCoreOption>(() => {
    const metricOf = (item: AttributionItem) =>
      sortBy === "rate" ? item.net_performance_pct : item.net_performance;

    const values = displayItems.map(metricOf);
    const maxPos = Math.max(0, ...values);
    const minNeg = Math.min(0, ...values);
    const span = Math.max(maxPos, Math.abs(minNeg), 1);

    // 桌面端为左右外侧金额+收益率标签预留空间；移动端采用名称居上、条形占满全宽
    const xMax = isMobile
      ? Math.max(maxPos, Math.abs(minNeg), 1) * 1.06
      : maxPos > 0
        ? maxPos + span * 0.48
        : span * 0.2;
    const xMin = isMobile
      ? -Math.max(maxPos, Math.abs(minNeg), 1) * 1.06
      : minNeg < 0
        ? minNeg - span * 0.48
        : -span * 0.2;

    const mobileRightLabels = displayItems.map((item) => {
      const val = metricOf(item);
      const isPositive = val >= 0;
      const amtLabel = formatMoney(item.net_performance, {
        privacy: privacyMode,
        signed: true,
        decimals: 0,
      });
      const pctLabel = formatPct(item.net_performance_pct, { decimals: 1 });
      const text =
        sortBy === "amount"
          ? `${amtLabel} (${pctLabel})`
          : `${pctLabel} (${amtLabel})`;
      return {
        value: text,
        textStyle: {
          color: isPositive ? semanticColors.profit : semanticColors.loss,
          fontSize: 11,
          fontWeight: 600,
        },
      };
    });

    const barSeriesData = displayItems.map((item) => {
      const val = metricOf(item);
      const isPositive = val >= 0;
      const barColor = isPositive
        ? semanticColors.profit
        : semanticColors.loss;

      const amtLabel = formatMoney(item.net_performance, {
        privacy: privacyMode,
        signed: true,
        decimals: 0,
      });
      const pctLabel = formatPct(item.net_performance_pct, { decimals: 1 });
      const labelText =
        sortBy === "amount"
          ? `${amtLabel} (${pctLabel})`
          : `${pctLabel} (${amtLabel})`;

      return {
        value: val,
        rawItem: item,
        itemStyle: {
          color: barColor,
          borderRadius: isPositive ? [0, 4, 4, 0] : [4, 0, 0, 4],
        },
        label: isMobile
          ? { show: false }
          : {
              show: true,
              position: isPositive ? "right" : "left",
              distance: 8,
              formatter: labelText,
              fontSize: 11,
              fontWeight: 500,
              color: barColor,
            },
      };
    });

    return {
      tooltip: {
        trigger: "axis",
        appendToBody: true,
        confine: true,
        axisPointer: {
          type: "shadow",
          shadowStyle: { color: "rgba(28, 25, 23, 0.05)" },
        },
        backgroundColor: EDITORIAL_TOKENS.bgCard,
        borderColor: EDITORIAL_TOKENS.borderWarm,
        borderWidth: 1,
        padding: [12, 16],
        extraCssText:
          "box-shadow: none; border-radius: 12px; font-variant-numeric: tabular-nums; pointer-events: none;",
        formatter: (params: any) => {
          const first = Array.isArray(params) ? params[0] : params;
          const item: AttributionItem | undefined = first?.data?.rawItem;
          if (!item) return "";

          const pnlColor =
            item.net_performance >= 0
              ? semanticColors.profit
              : semanticColors.loss;
          const pnlText = formatMoney(item.net_performance, {
            privacy: privacyMode,
            signed: true,
          });
          const valText = formatMoney(item.value_in_base, {
            privacy: privacyMode,
          });
          const costText = privacyMode
            ? "••••••"
            : item.avg_cost_in_base.toLocaleString("zh-CN", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 4,
              });
          const priceText = `${item.market_price.toLocaleString("zh-CN", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 4,
          })} ${item.currency}`;

          return `
            <div style="min-width:216px;">
              <div style="font-weight:600;font-size:13px;color:${EDITORIAL_TOKENS.textPrimary};margin-bottom:2px;">
                ${escapeHtml(item.name)}
              </div>
              <div style="font-size:11px;color:${EDITORIAL_TOKENS.textSecondary};margin-bottom:8px;">
                ${escapeHtml(item.clean_symbol)} · ${escapeHtml(item.category_name)}
              </div>
              <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:3px;">
                <span style="color:${EDITORIAL_TOKENS.textSecondary};">累计盈亏</span>
                <strong style="color:${pnlColor};">${escapeHtml(pnlText)} (${formatPct(item.net_performance_pct)})</strong>
              </div>
              <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:3px;">
                <span style="color:${EDITORIAL_TOKENS.textSecondary};">当前市值 / 仓位占比</span>
                <span style="color:${EDITORIAL_TOKENS.textPrimary};">${escapeHtml(valText)} · ${formatPct(item.weight_pct, { signed: false })}</span>
              </div>
              <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:3px;">
                <span style="color:${EDITORIAL_TOKENS.textSecondary};">持仓成本基准</span>
                <span style="color:${EDITORIAL_TOKENS.textPrimary};">${escapeHtml(costText)}</span>
              </div>
              <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;">
                <span style="color:${EDITORIAL_TOKENS.textSecondary};">最新现价</span>
                <span style="color:${EDITORIAL_TOKENS.textPrimary};">${escapeHtml(priceText)}</span>
              </div>
              <div style="margin-top:8px;padding-top:6px;border-top:1px dashed ${EDITORIAL_TOKENS.borderWarm};font-size:10px;color:${EDITORIAL_TOKENS.textMuted};">
                点击条目下钻查看历史买卖点记录
              </div>
            </div>
          `;
        },
      },
      grid: isMobile
        ? {
            left: 4,
            right: 4,
            top: 8,
            bottom: 10,
          }
        : {
            left: 125,
            right: 26,
            top: 12,
            bottom: 16,
          },
      xAxis: {
        type: "value",
        min: xMin,
        max: xMax,
        axisLabel: { show: false },
        splitLine: {
          lineStyle: { color: EDITORIAL_TOKENS.borderWarm, type: "dashed" },
        },
      },
      yAxis: isMobile
        ? [
            {
              type: "category",
              inverse: true,
              data: displayItems.map((i) => truncateName(i.name, 14)),
              axisTick: { show: false },
              axisLine: { show: false },
              axisLabel: {
                inside: true,
                align: "left",
                verticalAlign: "bottom",
                padding: [0, 0, 12, 2],
                color: EDITORIAL_TOKENS.textPrimary,
                fontSize: 11,
                fontWeight: 500,
              },
            },
            {
              type: "category",
              inverse: true,
              position: "right",
              data: mobileRightLabels,
              axisTick: { show: false },
              axisLine: { show: false },
              axisLabel: {
                inside: true,
                align: "right",
                verticalAlign: "bottom",
                padding: [0, 2, 12, 0],
              },
            },
          ]
        : {
            type: "category",
            inverse: true,
            data: displayItems.map((i) => truncateName(i.name, 13)),
            axisTick: { show: false },
            axisLine: {
              show: true,
              onZero: true,
              lineStyle: { color: EDITORIAL_TOKENS.borderWarm },
            },
            axisLabel: {
              color: EDITORIAL_TOKENS.textPrimary,
              fontSize: 12,
            },
          },
      series: [
        {
          name: "收益归因",
          type: "bar",
          barWidth: isMobile ? 10 : 16,
          data: barSeriesData,
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: {
              color: EDITORIAL_TOKENS.textSecondary,
              type: "solid",
              width: 1,
            },
            label: { show: false },
            data: [{ xAxis: 0 }],
          },
          emphasis: {
            focus: "none",
          },
        },
      ],
    };
  }, [displayItems, sortBy, privacyMode, semanticColors, isMobile]);

  const handleBarClick = useMemo(
    () => ({
      click: (params: any) => {
        const raw: AttributionItem | undefined = params.data?.rawItem;
        if (raw) {
          setSelectedHolding(raw);
        }
      },
    }),
    []
  );

  const totalCount = attrData?.all_items.length ?? 0;
  const collapseThreshold = isMobile ? 8 : 10;
  const chartHeight = isMobile
    ? Math.max(240, displayItems.length * 48 + 20)
    : Math.max(260, displayItems.length * 36 + 34);

  return (
    <>
      <Card className="flex flex-col justify-between">
        <div>
          <CardHeader>
            <div>
              <CardTitle>持仓收益归因双向条形图</CardTitle>
              <CardDescription>
                以 0 轴为界呈现盈利贡献与亏损拖累 · 点击任一标的下钻买卖点流水
              </CardDescription>
            </div>

            {/* 顶部切换 Tab：按绝对金额 / 按收益率 */}
            <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F5F2EB] border border-[#E6E2D8]">
              <button
                type="button"
                onClick={() => setSortBy("amount")}
                className={cn(
                  "px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer border-0 transition-colors",
                  sortBy === "amount"
                    ? "bg-[#FFFFFF] text-[#1C1917]"
                    : "bg-transparent text-[#78716C] hover:text-[#1C1917]"
                )}
              >
                按绝对金额
              </button>
              <button
                type="button"
                onClick={() => setSortBy("rate")}
                className={cn(
                  "px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer border-0 transition-colors",
                  sortBy === "rate"
                    ? "bg-[#FFFFFF] text-[#1C1917]"
                    : "bg-transparent text-[#78716C] hover:text-[#1C1917]"
                )}
              >
                按收益率
              </button>
            </div>
          </CardHeader>

          {loading && !attrData ? (
            <div className="h-[300px] flex items-center justify-center text-xs text-[#78716C]">
              正在计算持仓盈亏归因...
            </div>
          ) : displayItems.length === 0 ? (
            <div className="h-[260px] flex items-center justify-center text-xs text-[#78716C]">
              当前视角下暂无持仓盈亏数据
            </div>
          ) : (
            <EChartBox
              option={option}
              height={chartHeight}
              onEvents={handleBarClick}
            />
          )}
        </div>

        {totalCount > collapseThreshold && (
          <div className="pt-3 mt-2 border-t border-[#E6E2D8] flex justify-center">
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  {isMobile ? "收起为 Top 8" : "收起为 Top 5 盈利与亏损"}
                </>
              ) : (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  展开全部（共 {totalCount} 只持仓）
                </>
              )}
            </Button>
          </div>
        )}
      </Card>

      {/* 单只标的买卖点记录下钻抽屉（桌面右侧滑出 / 移动底部 Drawer） */}
      <ResponsiveDrawer
        open={!!selectedHolding}
        onOpenChange={(open) => {
          if (!open) setSelectedHolding(null);
        }}
        desktopMaxWidthClass="max-w-[560px]"
      >
        {selectedHolding && (
          <>
            <div className="px-4 md:px-6 py-3.5 md:py-4 bg-[#FFFFFF] border-b border-[#E6E2D8] flex items-center justify-between gap-4 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-[#5B7A68] shrink-0" />
                  <h3 className="font-editorial text-lg md:text-xl font-medium text-[#1C1917] m-0 truncate">
                    {selectedHolding.name}
                  </h3>
                </div>
                <p className="text-xs text-[#78716C] tabular-nums mt-0.5 mb-0 truncate">
                  {selectedHolding.clean_symbol} · 仓位占比{" "}
                  {formatPct(selectedHolding.weight_pct, { signed: false })} ·{" "}
                  {selectedHolding.category_name}
                </p>
              </div>
              <Button
                variant="outline"
                size="xs"
                onClick={() => setSelectedHolding(null)}
              >
                <X className="w-3.5 h-3.5" />
                关闭
              </Button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4 md:space-y-5">
              {/* 持仓指标摘要 */}
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-xl border border-[#E6E2D8] bg-[#FFFFFF] p-3.5">
                  <div className="text-[11px] text-[#78716C]">当前市值</div>
                  <div className="text-base font-semibold tabular-nums text-[#1C1917] mt-1">
                    {formatMoney(selectedHolding.value_in_base, {
                      privacy: privacyMode,
                    })}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E6E2D8] bg-[#FFFFFF] p-3.5">
                  <div className="text-[11px] text-[#78716C]">累计净盈亏</div>
                  <div
                    className="text-base font-semibold tabular-nums mt-1"
                    style={{
                      color:
                        selectedHolding.net_performance >= 0
                          ? semanticColors.profit
                          : semanticColors.loss,
                    }}
                  >
                    {formatMoney(selectedHolding.net_performance, {
                      privacy: privacyMode,
                      signed: true,
                    })}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E6E2D8] bg-[#FFFFFF] p-3.5">
                  <div className="text-[11px] text-[#78716C]">累计收益率</div>
                  <div
                    className="text-base font-semibold tabular-nums mt-1"
                    style={{
                      color:
                        selectedHolding.net_performance_pct >= 0
                          ? semanticColors.profit
                          : semanticColors.loss,
                    }}
                  >
                    {formatPct(selectedHolding.net_performance_pct)}
                  </div>
                </div>
              </div>

              {/* 历史买卖与分红点位记录 */}
              <div className="rounded-xl border border-[#E6E2D8] bg-[#FFFFFF] p-4 space-y-3">
                <div className="text-xs font-semibold text-[#1C1917]">
                  历史买卖与分红记录（{activities.length} 笔）
                </div>
                {loadingActs ? (
                  <div className="py-8 text-center text-xs text-[#78716C]">
                    正在查询交易流水...
                  </div>
                ) : activities.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[#78716C]">
                    未找到该标的的历史交易流水
                  </div>
                ) : (
                  <div className="space-y-2">
                    {activities.map((act) => (
                      <div
                        key={act.id}
                        className="rounded-lg bg-[#FBF9F5] border border-[#E6E2D8] px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <Badge
                              variant={
                                act.activity_type === "BUY"
                                  ? "sage"
                                  : act.activity_type === "SELL"
                                    ? "terracotta"
                                    : "amber"
                              }
                            >
                              {act.activity_type}
                            </Badge>
                            <span className="font-medium text-[#1C1917] tabular-nums">
                              {act.activity_date}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#78716C] mt-1">
                            账户：{act.account_name}
                            {act.comment ? ` · ${act.comment}` : ""}
                          </div>
                        </div>

                        <div className="text-right tabular-nums">
                          <div className="font-medium text-[#1C1917]">
                            {privacyMode
                              ? "••••••"
                              : `${act.quantity.toLocaleString("zh-CN")} 份`}
                          </div>
                          <div className="text-[11px] text-[#78716C] mt-0.5">
                            成交价 {act.unit_price.toLocaleString("zh-CN")}{" "}
                            {act.currency}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </ResponsiveDrawer>
    </>
  );
}
