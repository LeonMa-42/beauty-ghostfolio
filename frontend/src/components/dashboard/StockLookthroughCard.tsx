import { useEffect, useMemo, useState } from "react";
import type * as echarts from "echarts";
import { ChevronDown, ChevronUp, Layers, Settings2 } from "lucide-react";
import { analyticsApi } from "@/lib/api";
import { useAppPreferences } from "@/contexts/AppPreferencesContext";
import { useIsMobile } from "@/hooks/useIsMobile";
import { EChartBox } from "@/components/charts/EChartBox";
import { FundHoldingsManagerDrawer } from "@/components/dashboard/FundHoldingsManagerDrawer";
import { EDITORIAL_TOKENS } from "@/lib/echartsTheme";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn, formatMoney, formatPct } from "@/lib/utils";
import type { StockExposureItem, StockLookthroughData } from "@/types/api";

type TopLimitOption = 15 | 30 | 0; // 0 represents All

const DIRECT_COLOR = "#5B7A68"; // 莫兰迪鼠尾草绿（直接持股）
const INDIRECT_COLOR = "#4A5D6E"; // 莫兰迪深海岩灰（基金/ETF 间接穿透）

function escapeHtml(raw: string): string {
  return String(raw ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function truncateLabel(text: string, maxLen = 13): string {
  return text.length > maxLen ? `${text.slice(0, maxLen)}…` : text;
}

export function StockLookthroughCard() {
  const { controllerId, privacyMode, dataVersion } = useAppPreferences();
  const isMobile = useIsMobile();

  const [limitMode, setLimitMode] = useState<TopLimitOption>(15);
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [ltData, setLtData] = useState<StockLookthroughData | null>(null);
  const [loading, setLoading] = useState(true);

  const [focusedSymbol, setFocusedSymbol] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showUnpenetratedList, setShowUnpenetratedList] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    analyticsApi
      .getStockLookthrough(controllerId)
      .then((res) => {
        if (!cancelled) {
          setLtData(res);
          setFocusedSymbol((prev) => {
            if (prev && res.items.some((i) => i.stock_symbol === prev)) {
              return prev;
            }
            return res.items[0]?.stock_symbol || null;
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [controllerId, dataVersion]);

  const displayedItems = useMemo<StockExposureItem[]>(() => {
    const all = ltData?.items || [];
    if (isMobile) {
      return mobileExpanded ? all : all.slice(0, 8);
    }
    if (limitMode === 0) return all;
    return all.slice(0, limitMode);
  }, [ltData, limitMode, isMobile, mobileExpanded]);

  const focusedCompany = useMemo<StockExposureItem | null>(() => {
    const all = ltData?.items || [];
    if (!all.length) return null;
    return (
      all.find((i) => i.stock_symbol === focusedSymbol) || all[0] || null
    );
  }, [ltData, focusedSymbol]);

  const totalPortfolioVal = ltData?.total_portfolio_value ?? 0;

  const option = useMemo<echarts.EChartsCoreOption>(() => {
    const maxPct = Math.max(
      1,
      ...displayedItems.map((i) => i.portfolio_pct)
    );
    // 桌面端右侧留足空间用于展示外侧标签；移动端采用名称居上、条形占满全宽
    const xMax = isMobile ? maxPct * 1.06 : maxPct * 1.44;

    const directSeriesData: any[] = [];
    const indirectSeriesData: any[] = [];
    const mobileRightLabels: string[] = [];

    displayedItems.forEach((item) => {
      const directVal = item.sources
        .filter((s) => s.source_type === "direct")
        .reduce((acc, s) => acc + s.contributed_value, 0);

      const directPct =
        totalPortfolioVal > 0 ? (directVal / totalPortfolioVal) * 100 : 0;
      const indirectPct = Math.max(0, item.portfolio_pct - directPct);

      const hasBoth = directPct > 0.001 && indirectPct > 0.001;
      const onlyDirect = directPct > 0.001 && indirectPct <= 0.001;

      const summaryLabel = `${formatPct(item.portfolio_pct, {
        signed: false,
        decimals: 2,
      })} · ${formatMoney(item.total_exposure_value, {
        privacy: privacyMode,
        decimals: 0,
      })}`;
      mobileRightLabels.push(summaryLabel);

      directSeriesData.push({
        value: Number(directPct.toFixed(4)),
        rawCompany: item,
        itemStyle: {
          color: DIRECT_COLOR,
          borderRadius: onlyDirect ? [0, 4, 4, 0] : [0, 0, 0, 0],
        },
        label:
          !isMobile && onlyDirect
            ? {
                show: true,
                position: "right",
                distance: 8,
                formatter: summaryLabel,
                fontSize: 11,
                fontWeight: 500,
                color: EDITORIAL_TOKENS.textPrimary,
              }
            : { show: false },
      });

      indirectSeriesData.push({
        value: Number(indirectPct.toFixed(4)),
        rawCompany: item,
        itemStyle: {
          color: INDIRECT_COLOR,
          borderRadius: indirectPct > 0.001 ? [0, 4, 4, 0] : [0, 0, 0, 0],
          borderColor: hasBoth ? EDITORIAL_TOKENS.bgCard : "transparent",
          borderWidth: hasBoth ? 1 : 0,
        },
        label:
          !isMobile && indirectPct > 0.001
            ? {
                show: true,
                position: "right",
                distance: 8,
                formatter: summaryLabel,
                fontSize: 11,
                fontWeight: 500,
                color: EDITORIAL_TOKENS.textPrimary,
              }
            : { show: false },
      });
    });

    return {
      tooltip: {
        trigger: "axis",
        axisPointer: {
          type: "shadow",
          shadowStyle: { color: "rgba(28, 25, 23, 0.04)" },
        },
        backgroundColor: EDITORIAL_TOKENS.bgCard,
        borderColor: EDITORIAL_TOKENS.borderWarm,
        borderWidth: 1,
        padding: [12, 16],
        extraCssText:
          "box-shadow: none; border-radius: 12px; font-variant-numeric: tabular-nums;",
        formatter: (params: any) => {
          const arr = Array.isArray(params) ? params : [params];
          const company: StockExposureItem | undefined =
            arr[0]?.data?.rawCompany;
          if (!company) return "";

          const topSources = company.sources.slice(0, 6);
          const moreCount = Math.max(0, company.sources.length - 6);

          const srcRowsHtml = topSources
            .map((s) => {
              const sPortPct =
                totalPortfolioVal > 0
                  ? (s.contributed_value / totalPortfolioVal) * 100
                  : 0;
              const badgeColor =
                s.source_type === "direct" ? DIRECT_COLOR : INDIRECT_COLOR;
              const srcTitle =
                s.source_type === "direct" ? "直接持股" : s.name;
              return `
                <div style="display:flex;justify-content:space-between;align-items:center;gap:14px;font-size:11px;margin-top:4px;">
                  <span style="display:inline-flex;align-items:center;gap:5px;color:${EDITORIAL_TOKENS.textSecondary};max-width:165px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                    <span style="width:6px;height:6px;border-radius:999px;background:${badgeColor};flex-shrink:0;"></span>
                    ${escapeHtml(srcTitle)}
                  </span>
                  <span style="color:${EDITORIAL_TOKENS.textPrimary};font-weight:500;">
                    ${formatPct(sPortPct, { signed: false })} (${escapeHtml(formatMoney(s.contributed_value, { privacy: privacyMode, decimals: 0 }))})
                  </span>
                </div>
              `;
            })
            .join("");

          return `
            <div style="min-width:236px;">
              <div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:6px;padding-bottom:6px;border-bottom:1px solid ${EDITORIAL_TOKENS.borderWarm};">
                <div>
                  <strong style="font-size:13px;color:${EDITORIAL_TOKENS.textPrimary};">${escapeHtml(company.stock_name)}</strong>
                  <span style="font-size:11px;color:${EDITORIAL_TOKENS.textSecondary};margin-left:5px;">${escapeHtml(company.stock_symbol)}</span>
                </div>
                <strong style="font-size:12px;color:${DIRECT_COLOR};">${formatPct(company.portfolio_pct, { signed: false })}</strong>
              </div>
              <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:6px;">
                <span style="color:${EDITORIAL_TOKENS.textSecondary};">穿透暴露总市值</span>
                <strong style="color:${EDITORIAL_TOKENS.textPrimary};">${escapeHtml(formatMoney(company.total_exposure_value, { privacy: privacyMode }))}</strong>
              </div>
              <div style="font-size:11px;color:${EDITORIAL_TOKENS.textMuted};margin-bottom:2px;">资金来源拆解（共 ${company.sources.length} 处）：</div>
              ${srcRowsHtml}
              ${moreCount > 0 ? `<div style="font-size:10px;color:${EDITORIAL_TOKENS.textMuted};margin-top:4px;">…其余 ${moreCount} 只基金详见右侧拆解卡</div>` : ""}
            </div>
          `;
        },
      },
      legend: {
        top: 0,
        left: 0,
        itemWidth: 12,
        itemHeight: 8,
        data: ["直接持股贡献", "通过基金/ETF 间接持有"],
      },
      grid: isMobile
        ? {
            left: 4,
            right: 4,
            top: 30,
            bottom: 8,
          }
        : {
            left: 118,
            right: 22,
            top: 30,
            bottom: 10,
          },
      xAxis: {
        type: "value",
        max: xMax,
        axisLabel: {
          show: !isMobile,
          formatter: "{value}%",
          color: EDITORIAL_TOKENS.textSecondary,
          fontSize: 10,
        },
        splitLine: {
          lineStyle: { color: EDITORIAL_TOKENS.borderWarm, type: "dashed" },
        },
      },
      yAxis: isMobile
        ? [
            {
              type: "category",
              inverse: true,
              data: displayedItems.map((i) =>
                truncateLabel(`${i.stock_name}`, 12)
              ),
              axisLine: { show: false },
              axisTick: { show: false },
              axisLabel: {
                inside: true,
                align: "left",
                verticalAlign: "bottom",
                padding: [0, 0, 11, 2],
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
              axisLine: { show: false },
              axisTick: { show: false },
              axisLabel: {
                inside: true,
                align: "right",
                verticalAlign: "bottom",
                padding: [0, 2, 11, 0],
                color: EDITORIAL_TOKENS.textSecondary,
                fontSize: 11,
                fontWeight: 500,
              },
            },
          ]
        : {
            type: "category",
            inverse: true,
            data: displayedItems.map((i) =>
              truncateLabel(`${i.stock_name}`, 11)
            ),
            axisLine: { lineStyle: { color: EDITORIAL_TOKENS.borderWarm } },
            axisTick: { show: false },
            axisLabel: {
              color: EDITORIAL_TOKENS.textPrimary,
              fontSize: 12,
            },
          },
      series: [
        {
          name: "直接持股贡献",
          type: "bar",
          stack: "company_exposure",
          barWidth: isMobile ? 10 : 15,
          data: directSeriesData,
        },
        {
          name: "通过基金/ETF 间接持有",
          type: "bar",
          stack: "company_exposure",
          barWidth: isMobile ? 10 : 15,
          data: indirectSeriesData,
        },
      ],
    };
  }, [displayedItems, privacyMode, totalPortfolioVal, isMobile]);

  const chartEvents = useMemo(
    () => ({
      click: (params: any) => {
        const company: StockExposureItem | undefined = params.data?.rawCompany;
        if (company) {
          setFocusedSymbol(company.stock_symbol);
        }
      },
      mouseover: (params: any) => {
        const company: StockExposureItem | undefined = params.data?.rawCompany;
        if (company) {
          setFocusedSymbol(company.stock_symbol);
        }
      },
    }),
    []
  );

  // 底部未穿透与非股票资产透明拆解计算
  const penetratedVal = ltData?.penetrated_equity_value ?? 0;
  const totalEqVal = ltData?.total_equity_value ?? 0;
  const unpenetratedEqVal = Math.max(0, totalEqVal - penetratedVal);

  const penetratedPortPct =
    totalPortfolioVal > 0 ? (penetratedVal / totalPortfolioVal) * 100 : 0;
  const unpenetratedPortPct =
    totalPortfolioVal > 0 ? (unpenetratedEqVal / totalPortfolioVal) * 100 : 0;
  const nonEqPortPct = Math.max(
    0,
    100 - penetratedPortPct - unpenetratedPortPct
  );

  const totalCompaniesCount = ltData?.items?.length ?? 0;
  const chartHeight = isMobile
    ? Math.max(260, displayedItems.length * 46 + 40)
    : Math.max(360, displayedItems.length * 31 + 48);

  return (
    <>
      <Card className="space-y-5">
        {/* 顶部标题 + 3 个极简 KPI 徽章与管理入口 */}
        <CardHeader className="mb-0">
          <div>
            <CardTitle>底层资产股票穿透分析（Look-Through Exposure）</CardTitle>
            <CardDescription>
              跨直接持股、A股公募/联接基金与海外 ETF 穿透合并同一公司，识别隐性重叠重仓暴露
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Badge
              variant="sage"
              className="px-3 py-1 text-xs"
              title="已穿透至具体股票的权益市值 / 权益类总市值"
            >
              权益穿透覆盖率{" "}
              <strong className="ml-0.5 font-semibold">
                {formatPct(ltData?.penetration_rate ?? 0, {
                  signed: false,
                  decimals: 1,
                })}
              </strong>
            </Badge>

            <Badge
              variant="neutral"
              className="px-3 py-1 text-xs"
              title="前十大穿透重仓股合计占总净值比例"
            >
              Top 10 公司集中度{" "}
              <strong className="ml-0.5 font-semibold text-[#1C1917]">
                {formatPct(ltData?.top10_concentration ?? 0, {
                  signed: false,
                  decimals: 1,
                })}
              </strong>
            </Badge>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setDrawerOpen(true)}
            >
              <Settings2 className="w-3.5 h-3.5" />
              管理基金成分
            </Button>
          </div>
        </CardHeader>

        {/* 主可视化区：左图（堆叠横向条形图）+ 右卡（单公司跨基金来源拆解） */}
        {loading && !ltData ? (
          <div className="h-[380px] flex items-center justify-center text-xs text-[#78716C]">
            正在跨基金穿透聚合底层股票仓位...
          </div>
        ) : displayedItems.length === 0 ? (
          <div className="h-[260px] flex flex-col items-center justify-center gap-3 text-xs text-[#78716C]">
            <span>当前尚未加载到基金重仓股或直接持股数据</span>
            <Button size="sm" onClick={() => setDrawerOpen(true)}>
              打开「管理基金成分」一键拉取重仓股
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* 左侧：堆叠横向条形图 */}
            <div className="lg:col-span-7 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[#78716C] tabular-nums">
                  共穿透识别{" "}
                  <strong className="text-[#1C1917]">
                    {ltData?.total_companies_count ?? 0}
                  </strong>{" "}
                  家独立上市公司
                </span>

                {!isMobile && (
                  <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F5F2EB] border border-[#E6E2D8]">
                    {(
                      [
                        { val: 15, label: "Top 15" },
                        { val: 30, label: "Top 30" },
                        { val: 0, label: "全部" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.val}
                        type="button"
                        onClick={() => setLimitMode(opt.val)}
                        className={cn(
                          "px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer border-0 transition-colors",
                          limitMode === opt.val
                            ? "bg-[#FFFFFF] text-[#1C1917]"
                            : "bg-transparent text-[#78716C] hover:text-[#1C1917]"
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <EChartBox
                option={option}
                height={chartHeight}
                onEvents={chartEvents}
              />

              {isMobile && totalCompaniesCount > 8 && (
                <div className="pt-2 border-t border-[#E6E2D8] flex justify-center">
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => setMobileExpanded((prev) => !prev)}
                  >
                    {mobileExpanded ? (
                      <>
                        <ChevronUp className="w-3.5 h-3.5" />
                        收起为 Top 8
                      </>
                    ) : (
                      <>
                        <ChevronDown className="w-3.5 h-3.5" />
                        展开全部（共 {totalCompaniesCount} 家）
                      </>
                    )}
                  </Button>
                </div>
              )}
            </div>

            {/* 右侧：当前聚焦公司的跨基金资金来源拆解卡 */}
            <div className="lg:col-span-5 rounded-2xl border border-[#E6E2D8] bg-[#F5F2EB] p-5 space-y-4 lg:sticky lg:top-24">
              {focusedCompany ? (
                <>
                  <div className="pb-3 border-b border-[#E6E2D8] flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <Layers className="w-4 h-4 text-[#5B7A68]" />
                        <h3 className="font-editorial text-lg font-medium text-[#1C1917] m-0">
                          {focusedCompany.stock_name}
                        </h3>
                        <span className="text-xs text-[#78716C] tabular-nums">
                          {focusedCompany.stock_symbol}
                        </span>
                      </div>
                      <p className="text-xs text-[#78716C] mt-1 mb-0">
                        跨 {focusedCompany.sources.length} 个持仓渠道汇总拆解（悬停或点击左侧条形切换）
                      </p>
                    </div>

                    <div className="text-right tabular-nums shrink-0">
                      <div className="text-base font-semibold text-[#1C1917]">
                        {formatPct(focusedCompany.portfolio_pct, {
                          signed: false,
                        })}
                      </div>
                      <div className="text-xs text-[#78716C]">
                        {formatMoney(focusedCompany.total_exposure_value, {
                          privacy: privacyMode,
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
                    {focusedCompany.sources.map((src, idx) => {
                      const srcPortPct =
                        totalPortfolioVal > 0
                          ? (src.contributed_value / totalPortfolioVal) * 100
                          : 0;
                      const barColor =
                        src.source_type === "direct"
                          ? DIRECT_COLOR
                          : INDIRECT_COLOR;

                      return (
                        <div
                          key={`${src.symbol}-${idx}`}
                          className="rounded-xl bg-[#FFFFFF] border border-[#E6E2D8] p-3 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: barColor }}
                              />
                              <span className="font-medium text-[#1C1917] truncate">
                                {src.source_type === "direct"
                                  ? `直接持股 (${src.symbol})`
                                  : src.name}
                              </span>
                            </div>
                            <span className="font-semibold text-[#1C1917] tabular-nums shrink-0">
                              {formatPct(srcPortPct, { signed: false })}
                            </span>
                          </div>

                          <div className="w-full h-1.5 rounded-full bg-[#F5F2EB] overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all"
                              style={{
                                width: `${Math.min(100, Math.max(3, src.share_of_company_pct))}%`,
                                backgroundColor: barColor,
                              }}
                            />
                          </div>

                          <div className="flex items-center justify-between text-[11px] text-[#78716C] tabular-nums">
                            <span>
                              {src.source_type === "direct"
                                ? "个股 100% 计入"
                                : `占该基金净值 ${formatPct(src.weight_in_source_pct, { signed: false })}`}
                            </span>
                            <span>
                              贡献{" "}
                              {formatMoney(src.contributed_value, {
                                privacy: privacyMode,
                              })}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : null}
            </div>
          </div>
        )}

        {/* 底部未穿透部分与非股票资产口径透明说明条 */}
        {totalPortfolioVal > 0 && (
          <div className="pt-4 border-t border-[#E6E2D8] space-y-2.5">
            <div className="w-full h-2.5 rounded-full bg-[#EFECE3] overflow-hidden flex">
              <div
                style={{
                  width: `${penetratedPortPct}%`,
                  backgroundColor: DIRECT_COLOR,
                }}
                title={`已穿透底层股票：${formatPct(penetratedPortPct, { signed: false })}`}
              />
              <div
                style={{
                  width: `${unpenetratedPortPct}%`,
                  backgroundColor: "#D4B483",
                }}
                title={`权益基金未披露其余成分：${formatPct(unpenetratedPortPct, { signed: false })}`}
              />
              <div
                style={{
                  width: `${nonEqPortPct}%`,
                  backgroundColor: "#D5CFC2",
                }}
                title={`非股票资产及现金储备：${formatPct(nonEqPortPct, { signed: false })}`}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#78716C] tabular-nums">
              <div className="flex flex-wrap items-center gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2 h-2 rounded-full inline-block"
                    style={{ backgroundColor: DIRECT_COLOR }}
                  />
                  已穿透股票暴露{" "}
                  <strong className="text-[#1C1917] font-medium">
                    {formatPct(penetratedPortPct, { signed: false, decimals: 1 })}
                  </strong>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2 h-2 rounded-full inline-block"
                    style={{ backgroundColor: "#D4B483" }}
                  />
                  其余未披露基金成分{" "}
                  <strong className="text-[#1C1917] font-medium">
                    {formatPct(unpenetratedPortPct, {
                      signed: false,
                      decimals: 1,
                    })}
                  </strong>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2 h-2 rounded-full inline-block"
                    style={{ backgroundColor: "#D5CFC2" }}
                  />
                  非股票资产与现金{" "}
                  <strong className="text-[#1C1917] font-medium">
                    {formatPct(nonEqPortPct, { signed: false, decimals: 1 })}
                  </strong>
                </span>
              </div>

              {(ltData?.unpenetrated_funds?.length ?? 0) > 0 && (
                <button
                  type="button"
                  onClick={() => setShowUnpenetratedList((p) => !p)}
                  className="inline-flex items-center gap-1 text-xs text-[#78716C] hover:text-[#1C1917] cursor-pointer bg-transparent border-0 p-0"
                >
                  <span>
                    {showUnpenetratedList ? "收起未披露说明" : "查看公募季报未披露余量明细"}
                  </span>
                  {showUnpenetratedList ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
            </div>

            {showUnpenetratedList && (ltData?.unpenetrated_funds?.length ?? 0) > 0 && (
              <div className="rounded-xl bg-[#F5F2EB] border border-[#E6E2D8] p-3.5 text-xs text-[#78716C] space-y-2">
                <div>
                  注：公开季报与 ETF 摘要通常仅披露前十大重仓股（约占基金净值 35%–55%），其余分散长尾成分计入“未披露基金成分”，可在「管理基金成分」中手动补齐：
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {ltData?.unpenetrated_funds.map((uf) => (
                    <div
                      key={uf.symbol}
                      className="rounded-lg bg-[#FFFFFF] border border-[#E6E2D8] px-3 py-2 flex items-center justify-between gap-2 tabular-nums"
                    >
                      <span className="text-[#1C1917] truncate">{uf.name}</span>
                      <span className="shrink-0 text-[11px]">
                        已披露{" "}
                        {formatPct(uf.covered_weight_pct, {
                          signed: false,
                          decimals: 1,
                        })}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Card>

      <FundHoldingsManagerDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
      />
    </>
  );
}
