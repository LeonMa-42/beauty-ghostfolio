import { useEffect, useMemo, useState } from "react";
import type * as echarts from "echarts";
import { BookOpen, Sparkles, X } from "lucide-react";
import { analyticsApi } from "@/lib/api";
import { useAppPreferences } from "@/contexts/AppPreferencesContext";
import { useIsMobile } from "@/hooks/useIsMobile";
import { EChartBox } from "@/components/charts/EChartBox";
import { EDITORIAL_TOKENS, getReturnStepColor } from "@/lib/echartsTheme";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ResponsiveDrawer } from "@/components/ui/drawer";
import { formatMoney, formatPct } from "@/lib/utils";
import type {
  HoldingActivityItem,
  MonthlyCell,
  MonthlyMatrix,
  YearlyReturnRow,
} from "@/types/api";

const X_COLUMNS = [
  "1月",
  "2月",
  "3月",
  "4月",
  "5月",
  "6月",
  "7月",
  "8月",
  "9月",
  "10月",
  "11月",
  "12月",
  "年度总收益",
];

interface SelectedReviewPeriod {
  year: number;
  month: number | null; // null represents full year summary cell
  returnPct: number | null;
  pnlAmount: number | null;
  topWinner: string | null;
  topLoser: string | null;
}

function escapeHtml(raw: string): string {
  return String(raw ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function MonthlyReturnMatrixCard() {
  const {
    controllerId,
    privacyMode,
    colorHabit,
    semanticColors,
    dataVersion,
  } = useAppPreferences();
  const isMobile = useIsMobile();

  const [matrix, setMatrix] = useState<MonthlyMatrix | null>(null);
  const [loading, setLoading] = useState(true);

  // 点击单元格触发的右侧复盘抽屉状态
  const [reviewPeriod, setReviewPeriod] = useState<SelectedReviewPeriod | null>(
    null
  );
  const [periodActivities, setPeriodActivities] = useState<
    HoldingActivityItem[]
  >([]);
  const [loadingActivities, setLoadingActivities] = useState(false);
  const [reviewNote, setReviewNote] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    analyticsApi
      .getMonthlyMatrix(controllerId)
      .then((res) => {
        if (!cancelled) setMatrix(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [controllerId, dataVersion]);

  useEffect(() => {
    if (!reviewPeriod) return;
    const noteKey = `bg_review_note_${controllerId}_${reviewPeriod.year}_${reviewPeriod.month ?? "year"}`;
    setReviewNote(localStorage.getItem(noteKey) || "");

    let cancelled = false;
    setLoadingActivities(true);
    analyticsApi
      .getMonthlyActivities(
        reviewPeriod.year,
        reviewPeriod.month,
        controllerId
      )
      .then((res) => {
        if (!cancelled) setPeriodActivities(res);
      })
      .catch(() => {
        if (!cancelled) setPeriodActivities([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingActivities(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reviewPeriod, controllerId]);

  const handleSaveReviewNote = (val: string) => {
    setReviewNote(val);
    if (!reviewPeriod) return;
    const noteKey = `bg_review_note_${controllerId}_${reviewPeriod.year}_${reviewPeriod.month ?? "year"}`;
    localStorage.setItem(noteKey, val);
  };

  const rows: YearlyReturnRow[] = matrix?.rows || [];

  const option = useMemo<echarts.EChartsCoreOption>(() => {
    const years = rows.map((r) => String(r.year));
    const heatData: any[] = [];

    rows.forEach((yrRow, yIdx) => {
      yrRow.months.forEach((cell: MonthlyCell, mIdx: number) => {
        const hasVal = cell.return_pct !== null && cell.return_pct !== undefined;
        const step = hasVal
          ? getReturnStepColor(cell.return_pct, colorHabit)
          : { bg: "#F5F2EB", text: "#A8A29E" };

        heatData.push({
          value: [mIdx, yIdx, hasVal ? cell.return_pct : "-"],
          cellMeta: {
            year: yrRow.year,
            month: cell.month,
            returnPct: cell.return_pct,
            pnlAmount: cell.pnl_amount,
            topWinner: cell.top_winner,
            topLoser: cell.top_loser,
            isYearly: false,
          },
          itemStyle: {
            color: step.bg,
            borderColor: EDITORIAL_TOKENS.bgCard,
            borderWidth: 3,
            borderRadius: 6,
          },
          label: {
            show: true,
            color: step.text,
            fontSize: 11,
            fontWeight: 500,
            formatter: () =>
              hasVal ? formatPct(cell.return_pct, { decimals: 1 }) : "—",
          },
        });
      });

      // 第 13 列：年度总收益（加粗展示）
      const yrStep = getReturnStepColor(yrRow.yearly_return_pct, colorHabit);
      heatData.push({
        value: [12, yIdx, yrRow.yearly_return_pct],
        cellMeta: {
          year: yrRow.year,
          month: null,
          returnPct: yrRow.yearly_return_pct,
          pnlAmount: yrRow.yearly_pnl_amount,
          topWinner: null,
          topLoser: null,
          isYearly: true,
        },
        itemStyle: {
          color: yrStep.bg,
          borderColor: EDITORIAL_TOKENS.bgCard,
          borderWidth: 3,
          borderRadius: 6,
        },
        label: {
          show: true,
          color: yrStep.text,
          fontSize: 12,
          fontWeight: 700,
          formatter: () => formatPct(yrRow.yearly_return_pct, { decimals: 1 }),
        },
      });
    });

    return {
      tooltip: {
        appendToBody: true,
        confine: true,
        backgroundColor: EDITORIAL_TOKENS.bgCard,
        borderColor: EDITORIAL_TOKENS.borderWarm,
        borderWidth: 1,
        padding: [12, 16],
        extraCssText:
          "box-shadow: none; border-radius: 12px; font-variant-numeric: tabular-nums; pointer-events: none;",
        formatter: (params: any) => {
          const meta = params.data?.cellMeta;
          if (!meta || meta.returnPct === null || meta.returnPct === undefined) {
            return `<div style="font-size:12px;color:${EDITORIAL_TOKENS.textSecondary};">${meta?.year ?? ""}年${meta?.month ?? ""}月 · 暂无净值记录</div>`;
          }
          const title = meta.isYearly
            ? `${meta.year} 年度总收益`
            : `${meta.year}年 ${meta.month}月`;
          const pnlText = formatMoney(meta.pnlAmount, {
            privacy: privacyMode,
            signed: true,
          });
          const retColor =
            meta.returnPct >= 0 ? semanticColors.profit : semanticColors.loss;

          const winnerHtml = !meta.isYearly
            ? `
              <div style="display:flex;justify-content:space-between;gap:14px;font-size:11px;margin-top:6px;padding-top:6px;border-top:1px dashed ${EDITORIAL_TOKENS.borderWarm};">
                <span style="color:${EDITORIAL_TOKENS.textSecondary};">最大正贡献</span>
                <span style="color:${EDITORIAL_TOKENS.textPrimary};">${escapeHtml(meta.topWinner || "—")}</span>
              </div>
              <div style="display:flex;justify-content:space-between;gap:14px;font-size:11px;margin-top:3px;">
                <span style="color:${EDITORIAL_TOKENS.textSecondary};">最大拖累项</span>
                <span style="color:${EDITORIAL_TOKENS.textPrimary};">${escapeHtml(meta.topLoser || "—")}</span>
              </div>
            `
            : "";

          return `
            <div style="min-width:210px;">
              <div style="font-weight:600;font-size:12px;color:${EDITORIAL_TOKENS.textPrimary};margin-bottom:6px;">
                ${escapeHtml(title)}
              </div>
              <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:3px;">
                <span style="color:${EDITORIAL_TOKENS.textSecondary};">区间收益率</span>
                <strong style="color:${retColor};">${formatPct(meta.returnPct)}</strong>
              </div>
              <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;">
                <span style="color:${EDITORIAL_TOKENS.textSecondary};">盈亏金额</span>
                <strong style="color:${retColor};">${escapeHtml(pnlText)}</strong>
              </div>
              ${winnerHtml}
              <div style="margin-top:7px;font-size:10px;color:${EDITORIAL_TOKENS.textMuted};">
                点击单元格打开复盘总结抽屉
              </div>
            </div>
          `;
        },
      },
      grid: {
        left: isMobile ? 4 : 52,
        right: isMobile ? 8 : 12,
        top: 34,
        bottom: isMobile ? 8 : 12,
      },
      xAxis: {
        type: "category",
        position: "top",
        data: X_COLUMNS,
        splitArea: { show: false },
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: EDITORIAL_TOKENS.textSecondary,
          fontSize: 11,
          formatter: (val: string) =>
            val === "年度总收益" ? `{bold|${val}}` : val,
          rich: {
            bold: {
              fontWeight: 700,
              color: EDITORIAL_TOKENS.textPrimary,
              fontSize: 11,
            },
          },
        },
        axisPointer: {
          show: true,
          type: "shadow",
          shadowStyle: { color: "rgba(28, 25, 23, 0.04)" },
        },
      },
      yAxis: {
        type: "category",
        inverse: true,
        data: years,
        splitArea: { show: false },
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          show: !isMobile,
          color: EDITORIAL_TOKENS.textPrimary,
          fontWeight: 600,
          fontSize: 12,
        },
        axisPointer: {
          show: true,
          type: "shadow",
          shadowStyle: { color: "rgba(28, 25, 23, 0.04)" },
        },
      },
      series: [
        {
          name: "月度收益率",
          type: "heatmap",
          data: heatData,
          emphasis: {
            itemStyle: {
              borderColor: EDITORIAL_TOKENS.textPrimary,
              borderWidth: 1.5,
            },
          },
        },
      ],
    };
  }, [rows, colorHabit, privacyMode, semanticColors, isMobile]);

  const handleCellClick = useMemo(
    () => ({
      click: (params: any) => {
        const meta = params.data?.cellMeta;
        if (!meta || meta.returnPct === null || meta.returnPct === undefined) {
          return;
        }
        setReviewPeriod({
          year: meta.year,
          month: meta.month,
          returnPct: meta.returnPct,
          pnlAmount: meta.pnlAmount,
          topWinner: meta.topWinner,
          topLoser: meta.topLoser,
        });
      },
    }),
    []
  );

  const chartHeight = isMobile
    ? rows.length * 48 + 42
    : Math.max(150, rows.length * 48 + 52);

  return (
    <>
      <Card>
        <CardHeader>
          <div>
            <CardTitle>月度收益热力矩阵</CardTitle>
            <CardDescription>
              按 4 阶柔和莫兰迪色阶映射各月与年度累计表现 · 悬停高亮行列，点击单元格打开月度交易复盘手账
            </CardDescription>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-[#78716C]">
            <span className="inline-flex items-center gap-1">
              <span
                className="w-3 h-3 rounded-sm inline-block"
                style={{ backgroundColor: semanticColors.profitScale[2] }}
              />
              盈利色阶
            </span>
            <span className="inline-flex items-center gap-1">
              <span
                className="w-3 h-3 rounded-sm inline-block"
                style={{ backgroundColor: semanticColors.lossScale[2] }}
              />
              亏损色阶
            </span>
          </div>
        </CardHeader>

        {loading && rows.length === 0 ? (
          <div className="h-[160px] flex items-center justify-center text-xs text-[#78716C]">
            正在构建月度收益矩阵...
          </div>
        ) : rows.length === 0 ? (
          <div className="h-[160px] flex items-center justify-center text-xs text-[#78716C]">
            当前视角下暂无月度收益记录
          </div>
        ) : isMobile ? (
          <div className="overflow-x-auto -mx-1 px-1">
            <div className="relative flex min-w-[740px]">
              {/* 移动端固定年份列：横向滑动时始终可见 */}
              <div className="sticky left-0 z-10 w-[50px] shrink-0 bg-[#FFFFFF]/95 backdrop-blur-xs border-r border-[#E6E2D8]">
                <div className="h-[34px] flex items-center justify-center text-[11px] font-medium text-[#78716C]">
                  年份
                </div>
                {rows.map((r) => (
                  <div
                    key={r.year}
                    className="h-[48px] flex items-center justify-center text-xs font-semibold text-[#1C1917] tabular-nums"
                  >
                    {r.year}
                  </div>
                ))}
              </div>

              <div className="flex-1 min-w-[690px]">
                <EChartBox
                  option={option}
                  height={chartHeight}
                  onEvents={handleCellClick}
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <div className="min-w-[740px]">
              <EChartBox
                option={option}
                height={chartHeight}
                onEvents={handleCellClick}
              />
            </div>
          </div>
        )}
      </Card>

      {/* 月度交易复盘抽屉面板（桌面右侧滑出 / 移动底部 Drawer） */}
      <ResponsiveDrawer
        open={!!reviewPeriod}
        onOpenChange={(open) => {
          if (!open) setReviewPeriod(null);
        }}
        desktopMaxWidthClass="max-w-[560px]"
      >
        {reviewPeriod && (
          <>
            <div className="px-4 md:px-6 py-3.5 md:py-4 bg-[#FFFFFF] border-b border-[#E6E2D8] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <BookOpen className="w-4 h-4 text-[#5B7A68] shrink-0" />
                <h3 className="font-editorial text-lg md:text-xl font-medium text-[#1C1917] m-0 truncate">
                  {reviewPeriod.month
                    ? `${reviewPeriod.year}年 ${reviewPeriod.month}月 · 复盘手账`
                    : `${reviewPeriod.year} 年度 · 复盘手账`}
                </h3>
              </div>
              <Button
                variant="outline"
                size="xs"
                onClick={() => setReviewPeriod(null)}
              >
                <X className="w-3.5 h-3.5" />
                关闭
              </Button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4 md:space-y-5">
              {/* 当期表现概览卡 */}
              <div className="grid grid-cols-2 gap-4">
                <div className="rounded-xl border border-[#E6E2D8] bg-[#FFFFFF] p-4">
                  <div className="text-xs text-[#78716C]">区间收益率</div>
                  <div
                    className="text-2xl font-semibold tabular-nums mt-1"
                    style={{
                      color:
                        (reviewPeriod.returnPct ?? 0) >= 0
                          ? semanticColors.profit
                          : semanticColors.loss,
                    }}
                  >
                    {formatPct(reviewPeriod.returnPct)}
                  </div>
                </div>

                <div className="rounded-xl border border-[#E6E2D8] bg-[#FFFFFF] p-4">
                  <div className="text-xs text-[#78716C]">区间净盈亏</div>
                  <div
                    className="text-2xl font-semibold tabular-nums mt-1"
                    style={{
                      color:
                        (reviewPeriod.pnlAmount ?? 0) >= 0
                          ? semanticColors.profit
                          : semanticColors.loss,
                    }}
                  >
                    {formatMoney(reviewPeriod.pnlAmount, {
                      privacy: privacyMode,
                      signed: true,
                    })}
                  </div>
                </div>
              </div>

              {(reviewPeriod.topWinner || reviewPeriod.topLoser) && (
                <div className="rounded-xl border border-[#E6E2D8] bg-[#F5F2EB] p-4 space-y-2 text-xs">
                  <div className="flex justify-between gap-4">
                    <span className="text-[#78716C]">当月最大正贡献标的</span>
                    <span className="font-medium text-[#1C1917] tabular-nums">
                      {reviewPeriod.topWinner || "—"}
                    </span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span className="text-[#78716C]">当月最大拖累标的</span>
                    <span className="font-medium text-[#1C1917] tabular-nums">
                      {reviewPeriod.topLoser || "—"}
                    </span>
                  </div>
                </div>
              )}

              {/* 预留 AI / 手账复盘总结展示与记录区 */}
              <div className="rounded-xl border border-[#E6E2D8] bg-[#FFFFFF] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1C1917]">
                    <Sparkles className="w-3.5 h-3.5 text-[#C27D60]" />
                    <span>月度交易复盘总结区</span>
                  </div>
                  <Badge variant="neutral">支持 AI 摘要接入 / 本地手账</Badge>
                </div>
                <textarea
                  rows={4}
                  value={reviewNote}
                  onChange={(e) => handleSaveReviewNote(e.target.value)}
                  placeholder="在此记录本阶段操作得失、定投执行情况或市场观察（自动保存在本地，后续也可直接挂载 AI 自动复盘总结）..."
                  className="w-full rounded-lg bg-[#FBF9F5] border border-[#E6E2D8] p-3 text-xs text-[#1C1917] leading-relaxed outline-none focus:border-[#5B7A68]"
                />
              </div>

              {/* 当期交易流水明细 */}
              <div className="rounded-xl border border-[#E6E2D8] bg-[#FFFFFF] p-4 space-y-3">
                <div className="text-xs font-semibold text-[#1C1917]">
                  当期操作与分红流水（{periodActivities.length} 笔）
                </div>
                {loadingActivities ? (
                  <div className="py-6 text-center text-xs text-[#78716C]">
                    正在加载交易流水...
                  </div>
                ) : periodActivities.length === 0 ? (
                  <div className="py-6 text-center text-xs text-[#78716C]">
                    该时间段内无买入、卖出或分红操作
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                    {periodActivities.map((act) => (
                      <div
                        key={act.id}
                        className="rounded-lg bg-[#FBF9F5] border border-[#E6E2D8] px-3 py-2 flex items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="font-medium text-[#1C1917]">
                            {act.currency}
                          </div>
                          <div className="text-[11px] text-[#78716C] tabular-nums mt-0.5">
                            {act.activity_date} · {act.account_name}
                          </div>
                        </div>
                        <div className="text-right tabular-nums">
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
                          <div className="text-[11px] text-[#78716C] mt-1">
                            {privacyMode
                              ? "••••••"
                              : `${act.quantity} 份 @ ${act.unit_price}`}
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
