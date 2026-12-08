import { useEffect, useMemo, useState } from "react";
import type * as echarts from "echarts";
import { analyticsApi } from "@/lib/api";
import { useAppPreferences } from "@/contexts/AppPreferencesContext";
import { useIsMobile } from "@/hooks/useIsMobile";
import { EChartBox } from "@/components/charts/EChartBox";
import {
  EDITORIAL_TOKENS,
  flatAreaStyle,
  MORANDI_PALETTE,
} from "@/lib/echartsTheme";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn, formatPct } from "@/lib/utils";
import type { PerformancePoint, PerformanceSeries } from "@/types/api";

const RANGE_OPTIONS = [
  { key: "1m", label: "近1月" },
  { key: "3m", label: "近3月" },
  { key: "ytd", label: "今年以来" },
  { key: "1y", label: "近1年" },
  { key: "max", label: "成立以来" },
] as const;

const BENCHMARK_OPTIONS = [
  { code: "000300.SH", label: "沪深300" },
  { code: "513650.SH", label: "标普500 ETF" },
  { code: "513100.SH", label: "纳指100 ETF" },
  { code: "SPY", label: "S&P 500 (SPY)" },
  { code: "QQQ", label: "Nasdaq 100 (QQQ)" },
] as const;

function escapeHtml(raw: string): string {
  return String(raw ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function PortfolioReviewChartCard() {
  const { controllerId, semanticColors, dataVersion } = useAppPreferences();
  const isMobile = useIsMobile();

  const [range, setRange] = useState<string>("1y");
  const [benchmark, setBenchmark] = useState<string>("000300.SH");
  const [perfData, setPerfData] = useState<PerformanceSeries | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    analyticsApi
      .getPerformance(controllerId, range, benchmark)
      .then((res) => {
        if (!cancelled) setPerfData(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [controllerId, range, benchmark, dataVersion]);

  const option = useMemo<echarts.EChartsCoreOption>(() => {
    const seriesList: PerformancePoint[] = perfData?.series || [];
    const dates = seriesList.map((p) => p.date);
    const portfolioRets = seriesList.map((p) => p.cumulative_return_pct);
    const benchmarkRets = seriesList.map((p) => p.benchmark_return_pct);
    const drawdowns = seriesList.map((p) => p.drawdown_pct);

    const pointByDate = new Map<string, PerformancePoint>();
    seriesList.forEach((p) => pointByDate.set(p.date, p));

    const portfolioMainColor = MORANDI_PALETTE[0]; // 鼠尾草绿 #5B7A68
    const drawdownColor = semanticColors.loss;
    const mdd = perfData?.max_drawdown;

    const markAreaData =
      mdd && mdd.max_drawdown_pct < -0.05 && mdd.peak_date && mdd.trough_date
        ? [
            [
              {
                name: "最大回撤区间",
                xAxis: mdd.peak_date,
                itemStyle: {
                  color: drawdownColor,
                  opacity: 0.08,
                },
                label: {
                  show: true,
                  position: "insideTop",
                  color: EDITORIAL_TOKENS.textSecondary,
                  fontSize: 10,
                },
              },
              {
                xAxis: mdd.trough_date,
              },
            ],
          ]
        : [];

    const markPointData =
      mdd && mdd.max_drawdown_pct < -0.05 && mdd.trough_date
        ? [
            {
              name: "最大回撤",
              coord: [mdd.trough_date, mdd.max_drawdown_pct],
              value: formatPct(mdd.max_drawdown_pct),
              symbol: "circle",
              symbolSize: 7,
              itemStyle: {
                color: drawdownColor,
                borderColor: "#FFFFFF",
                borderWidth: 1.5,
              },
              label: {
                show: true,
                position: "top",
                distance: 6,
                formatter: `最大回撤 ${formatPct(mdd.max_drawdown_pct)}`,
                fontSize: 11,
                fontWeight: 600,
                color: drawdownColor,
                backgroundColor: EDITORIAL_TOKENS.bgCard,
                borderColor: EDITORIAL_TOKENS.borderWarm,
                borderWidth: 1,
                borderRadius: 6,
                padding: [3, 6],
              },
            },
          ]
        : [];

    return {
      axisPointer: {
        link: [{ xAxisIndex: "all" }],
        lineStyle: {
          color: EDITORIAL_TOKENS.textSecondary,
          width: 1,
          type: "dashed",
        },
      },
      tooltip: {
        trigger: "axis",
        backgroundColor: EDITORIAL_TOKENS.bgCard,
        borderColor: EDITORIAL_TOKENS.borderWarm,
        borderWidth: 1,
        padding: [12, 16],
        extraCssText:
          "box-shadow: none; border-radius: 12px; font-variant-numeric: tabular-nums;",
        formatter: (params: any) => {
          const arr = Array.isArray(params) ? params : [params];
          const dt: string = arr[0]?.axisValue || "";
          const pt = pointByDate.get(dt);
          if (!pt) return "";

          const myColor =
            pt.cumulative_return_pct >= 0
              ? semanticColors.profit
              : semanticColors.loss;
          const alphaVal = pt.alpha_pct;
          const alphaColor =
            alphaVal === null
              ? EDITORIAL_TOKENS.textSecondary
              : alphaVal >= 0
                ? semanticColors.profit
                : semanticColors.loss;

          return `
            <div style="min-width:206px;">
              <div style="font-size:11px;color:${EDITORIAL_TOKENS.textSecondary};margin-bottom:8px;padding-bottom:5px;border-bottom:1px solid ${EDITORIAL_TOKENS.borderWarm};">
                ${escapeHtml(dt)}
              </div>
              <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:4px;">
                <span style="display:inline-flex;align-items:center;gap:6px;color:${EDITORIAL_TOKENS.textSecondary};">
                  <span style="width:8px;height:2px;background:${portfolioMainColor};display:inline-block;"></span>
                  我的收益率
                </span>
                <strong style="color:${myColor};">${formatPct(pt.cumulative_return_pct)}</strong>
              </div>
              <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:4px;">
                <span style="display:inline-flex;align-items:center;gap:6px;color:${EDITORIAL_TOKENS.textSecondary};">
                  <span style="width:8px;height:0;border-top:1.5px dashed ${EDITORIAL_TOKENS.textSecondary};display:inline-block;"></span>
                  ${escapeHtml(perfData?.benchmark_name || "对比基准")}
                </span>
                <span style="color:${EDITORIAL_TOKENS.textPrimary};">${formatPct(pt.benchmark_return_pct)}</span>
              </div>
              <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:4px;">
                <span style="color:${EDITORIAL_TOKENS.textSecondary};">超额收益 (Alpha)</span>
                <strong style="color:${alphaColor};">${formatPct(alphaVal)}</strong>
              </div>
              <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;padding-top:4px;margin-top:4px;border-top:1px dashed ${EDITORIAL_TOKENS.borderWarm};">
                <span style="color:${EDITORIAL_TOKENS.textSecondary};">当日水下回撤</span>
                <span style="color:${drawdownColor};">${formatPct(pt.drawdown_pct)}</span>
              </div>
            </div>
          `;
        },
      },
      legend: {
        top: 0,
        left: 0,
        itemWidth: 14,
        itemHeight: 8,
        data: ["我的组合收益率", perfData?.benchmark_name || "对比基准", "水下回撤"],
      },
      // 上方主图约占 70% 视觉高度，下方水下回撤副图约占 30%
      // 手机端 Y 轴刻度内嵌，左右边距缩窄以最大化绘图宽度
      grid: isMobile
        ? [
            { left: 8, right: 8, top: 38, height: "52%" },
            { left: 8, right: 8, top: "71%", height: "21%" },
          ]
        : [
            { left: 48, right: 18, top: 36, height: "53%" },
            { left: 48, right: 18, top: "71%", height: "22%" },
          ],
      xAxis: [
        {
          type: "category",
          gridIndex: 0,
          data: dates,
          boundaryGap: false,
          axisLabel: { show: false },
          axisTick: { show: false },
          axisLine: { lineStyle: { color: EDITORIAL_TOKENS.borderWarm } },
        },
        {
          type: "category",
          gridIndex: 1,
          data: dates,
          boundaryGap: false,
          axisLine: { lineStyle: { color: EDITORIAL_TOKENS.borderWarm } },
          axisLabel: { color: EDITORIAL_TOKENS.textSecondary, fontSize: 11 },
        },
      ],
      yAxis: [
        {
          type: "value",
          gridIndex: 0,
          axisLabel: {
            inside: isMobile,
            margin: isMobile ? 4 : 8,
            formatter: "{value}%",
            color: EDITORIAL_TOKENS.textSecondary,
            fontSize: isMobile ? 10 : 11,
            backgroundColor: isMobile ? "rgba(255,255,255,0.72)" : undefined,
            borderRadius: isMobile ? 3 : undefined,
            padding: isMobile ? [1, 3] : undefined,
          },
          splitLine: {
            lineStyle: { color: EDITORIAL_TOKENS.borderWarm, type: "dashed" },
          },
        },
        {
          type: "value",
          gridIndex: 1,
          max: 0,
          splitNumber: 2,
          axisLabel: {
            inside: isMobile,
            margin: isMobile ? 4 : 8,
            formatter: "{value}%",
            color: EDITORIAL_TOKENS.textSecondary,
            fontSize: 10,
            backgroundColor: isMobile ? "rgba(255,255,255,0.72)" : undefined,
            borderRadius: isMobile ? 3 : undefined,
            padding: isMobile ? [1, 3] : undefined,
          },
          splitLine: {
            lineStyle: { color: EDITORIAL_TOKENS.borderWarm, type: "dashed" },
          },
        },
      ],
      series: [
        {
          name: "我的组合收益率",
          type: "line",
          xAxisIndex: 0,
          yAxisIndex: 0,
          data: portfolioRets,
          showSymbol: false,
          lineStyle: { width: 2, color: portfolioMainColor },
          itemStyle: { color: portfolioMainColor },
          areaStyle: flatAreaStyle(portfolioMainColor, 0.12),
        },
        {
          name: perfData?.benchmark_name || "对比基准",
          type: "line",
          xAxisIndex: 0,
          yAxisIndex: 0,
          data: benchmarkRets,
          showSymbol: false,
          connectNulls: true,
          lineStyle: {
            width: 1.5,
            type: "dashed",
            color: EDITORIAL_TOKENS.textSecondary,
          },
          itemStyle: { color: EDITORIAL_TOKENS.textSecondary },
        },
        {
          name: "水下回撤",
          type: "line",
          xAxisIndex: 1,
          yAxisIndex: 1,
          data: drawdowns,
          showSymbol: false,
          lineStyle: { width: 1.5, color: drawdownColor },
          itemStyle: { color: drawdownColor },
          areaStyle: {
            ...flatAreaStyle(drawdownColor, 0.14),
            origin: "end",
          },
          markArea: {
            silent: true,
            data: markAreaData,
          },
          markPoint: {
            silent: true,
            data: markPointData,
          },
        },
      ],
    };
  }, [perfData, semanticColors, isMobile]);

  const alpha = perfData?.alpha_pct ?? null;

  return (
    <Card>
      <CardHeader>
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <CardTitle>组合累计收益与水下回撤复盘</CardTitle>
            {perfData && (
              <div className="flex items-center gap-2 text-xs tabular-nums">
                <span className="text-[#78716C]">
                  区间收益{" "}
                  <strong
                    style={{
                      color:
                        perfData.latest_return_pct >= 0
                          ? semanticColors.profit
                          : semanticColors.loss,
                    }}
                  >
                    {formatPct(perfData.latest_return_pct)}
                  </strong>
                </span>
                {alpha !== null && (
                  <span className="text-[#78716C]">
                    · Alpha{" "}
                    <strong
                      style={{
                        color:
                          alpha >= 0
                            ? semanticColors.profit
                            : semanticColors.loss,
                      }}
                    >
                      {formatPct(alpha)}
                    </strong>
                  </span>
                )}
              </div>
            )}
          </div>
          <CardDescription>
            主图对比组合与市场基准收益率，副图同步追踪历史峰值回落幅度（共享时间轴准星）
          </CardDescription>
        </div>

        {/* 右上角：基准切换下拉框 + 时间区间胶囊 */}
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={benchmark}
            onChange={(e) => setBenchmark(e.target.value)}
            aria-label="选择对比基准"
            className="h-8 px-2.5 rounded-lg bg-[#FBF9F5] border border-[#E6E2D8] text-xs text-[#1C1917] outline-none focus:border-[#5B7A68]"
          >
            {BENCHMARK_OPTIONS.map((b) => (
              <option key={b.code} value={b.code}>
                基准：{b.label}
              </option>
            ))}
          </select>

          <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F5F2EB] border border-[#E6E2D8]">
            {RANGE_OPTIONS.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => setRange(r.key)}
                className={cn(
                  "px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer border-0 transition-colors",
                  range === r.key
                    ? "bg-[#FFFFFF] text-[#1C1917]"
                    : "bg-transparent text-[#78716C] hover:text-[#1C1917]"
                )}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </CardHeader>

      {loading && !perfData ? (
        <div className="h-[440px] flex items-center justify-center text-xs text-[#78716C]">
          正在计算区间累计收益率与回撤序列...
        </div>
      ) : (perfData?.series?.length ?? 0) === 0 ? (
        <div className="h-[320px] flex items-center justify-center text-xs text-[#78716C]">
          当前视角下暂无历史净值序列数据
        </div>
      ) : (
        <EChartBox option={option} height={isMobile ? 360 : 440} />
      )}
    </Card>
  );
}
