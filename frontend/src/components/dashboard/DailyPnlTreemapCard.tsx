import { useEffect, useMemo, useState } from "react";
import type * as echarts from "echarts";
import { RotateCcw } from "lucide-react";
import { analyticsApi } from "@/lib/api";
import { useAppPreferences } from "@/contexts/AppPreferencesContext";
import { EChartBox } from "@/components/charts/EChartBox";
import { EDITORIAL_TOKENS } from "@/lib/echartsTheme";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn, formatMoney, formatPct } from "@/lib/utils";
import type {
  DailyPnlTreemapData,
  DailyPnlTreemapGroup,
  DailyPnlTreemapLeaf,
} from "@/types/api";

type AreaSizingMode = "market_value" | "daily_pnl";
type MarketFilter = "all" | "cn" | "us";

function shortMd(isoDate: string): string {
  return isoDate && isoDate.length >= 10 ? isoDate.slice(5, 10) : isoDate || "--";
}

/**
 * 莫兰迪红亏绿盈 + 暖灰待更新色板：
 * - 盈利 4 阶鼠尾草绿：#ECF2EE → #A3BFA8 → #769882 → #5B7A68
 * - 亏损 4 阶陶土砖红：#F9ECE8 → #E5B3A6 → #D48A77 → #C26D5A
 * - 待更新：#E6E2D8（文字 #78716C）
 */
const GAIN_SAGE_SCALE = ["#ECF2EE", "#A3BFA8", "#769882", "#5B7A68"] as const;
const LOSS_BRICK_SCALE = ["#F9ECE8", "#E5B3A6", "#D48A77", "#C26D5A"] as const;
const PENDING_FILL = "#E6E2D8";
const PENDING_TEXT = "#78716C";

function resolveDailyTileStyle(
  navStatus: "updated" | "pending",
  dailyPct: number
): { bg: string; text: string } {
  if (navStatus === "pending") {
    return { bg: PENDING_FILL, text: PENDING_TEXT };
  }
  if (Math.abs(dailyPct) < 0.005) {
    return { bg: EDITORIAL_TOKENS.bgSubtle, text: EDITORIAL_TOKENS.textPrimary };
  }

  const abs = Math.abs(dailyPct);
  let stepIdx = 0;
  if (abs >= 2.8) stepIdx = 3;
  else if (abs >= 1.4) stepIdx = 2;
  else if (abs >= 0.5) stepIdx = 1;
  else stepIdx = 0;

  if (dailyPct > 0) {
    return {
      bg: GAIN_SAGE_SCALE[stepIdx],
      text: stepIdx >= 2 ? "#FFFFFF" : EDITORIAL_TOKENS.textPrimary,
    };
  }
  return {
    bg: LOSS_BRICK_SCALE[stepIdx],
    text: stepIdx >= 2 ? "#FFFFFF" : EDITORIAL_TOKENS.textPrimary,
  };
}

/**
 * 压缩超长英文机构前缀，确保中小面积矩形内也能清晰显示核心标的名称（完整原名在 Tooltip 展示）
 */
function compactTileTitle(rawName: string, maxChars: number): string {
  let s = (rawName || "").trim();
  s = s
    .replace(/^China Asset Management Co\.,?\s*Ltd\.?\s*-\s*/i, "")
    .replace(/Standard and Poor's/gi, "S&P")
    .replace(/\bCorporation\b/gi, "")
    .replace(/\bCompany Limited\b/gi, "")
    .replace(/\bIncorporated\b/gi, "")
    .replace(/\bInc\.?\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (s.length > maxChars) {
    return `${s.slice(0, maxChars - 1)}…`;
  }
  return s;
}

function escapeHtml(raw: string): string {
  return String(raw ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function DailyPnlTreemapCard() {
  const { controllerId, privacyMode, dataVersion } = useAppPreferences();

  const [areaMode, setAreaMode] = useState<AreaSizingMode>("market_value");
  const [marketFilter, setMarketFilter] = useState<MarketFilter>("all");
  const [focusedGroupName, setFocusedGroupName] = useState<string | null>(null);
  const [data, setData] = useState<DailyPnlTreemapData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    analyticsApi
      .getDailyPnlTreemap(controllerId)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setFocusedGroupName((prev) =>
            prev && res.groups.some((g) => g.name === prev) ? prev : null
          );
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

  const updatedCount = data?.updated_symbol_count ?? 0;
  const totalCount = data?.total_symbol_count ?? 0;
  const pendingCount = Math.max(0, totalCount - updatedCount);

  const marketFilteredGroups = useMemo<DailyPnlTreemapGroup[]>(() => {
    const rawGroups = data?.groups || [];
    if (marketFilter === "all") return rawGroups;
    const out: DailyPnlTreemapGroup[] = [];
    for (const g of rawGroups) {
      const filteredChildren = g.children.filter(
        (lf) => (lf.market || "cn") === marketFilter
      );
      if (filteredChildren.length === 0) continue;
      const gVal = filteredChildren.reduce((s, c) => s + c.market_value, 0);
      const gPnl = filteredChildren.reduce((s, c) => s + c.daily_pnl_amount, 0);
      const prevVal = gVal - gPnl;
      const gPct = prevVal > 0 ? (gPnl / prevVal) * 100 : 0;
      out.push({
        ...g,
        market_value: gVal,
        daily_pnl_amount: gPnl,
        daily_pnl_pct: gPct,
        updated_count: filteredChildren.filter((c) => c.nav_status === "updated").length,
        total_count: filteredChildren.length,
        children: filteredChildren,
      });
    }
    return out;
  }, [data, marketFilter]);

  const visibleGroups = useMemo<DailyPnlTreemapGroup[]>(() => {
    if (!focusedGroupName) return marketFilteredGroups;
    const matched = marketFilteredGroups.filter((g) => g.name === focusedGroupName);
    return matched.length ? matched : marketFilteredGroups;
  }, [marketFilteredGroups, focusedGroupName]);

  const option = useMemo<echarts.EChartsCoreOption>(() => {
    const allLeaves = visibleGroups.flatMap((g) => g.children);
    const maxAbsPnl = Math.max(
      100,
      ...allLeaves.map((lf) => Math.abs(lf.daily_pnl_amount))
    );
    const pendingFloorArea = Math.max(10, maxAbsPnl * 0.08);

    const calcLeafArea = (lf: DailyPnlTreemapLeaf) => {
      if (areaMode === "market_value") {
        return Math.max(0.01, lf.market_value);
      }
      if (lf.nav_status === "pending" || Math.abs(lf.daily_pnl_amount) < 0.01) {
        return pendingFloorArea;
      }
      return Math.max(pendingFloorArea * 0.65, Math.abs(lf.daily_pnl_amount));
    };

    const totalAreaSum = Math.max(
      1,
      allLeaves.reduce((s, lf) => s + calcLeafArea(lf), 0)
    );

    const seriesTree = visibleGroups.map((g) => {
      const childrenNodes = g.children.map((lf) => {
        const areaVal = calcLeafArea(lf);
        const areaSharePct = (areaVal / totalAreaSum) * 100;
        const style = resolveDailyTileStyle(lf.nav_status, lf.daily_pnl_pct);

        const isLarge = areaSharePct >= 4.5;
        const isMedium = areaSharePct >= 1.1;

        return {
          name: lf.name,
          value: areaVal,
          isGroup: false,
          rawLeaf: lf,
          parentGroupName: g.name,
          itemStyle: {
            color: style.bg,
          },
          label: {
            show: areaSharePct >= 0.12,
            color: style.text,
            overflow: "truncate",
            ellipsis: "…",
            padding: [3, 5],
            formatter: () => {
              if (lf.nav_status === "pending") {
                if (isLarge) {
                  return `{nameLg|${compactTileTitle(lf.name, 18)}}\n{pendingBadge|待更新}`;
                }
                if (isMedium) {
                  return `{nameSm|${compactTileTitle(lf.name, 12)}}\n{pendingSm|待更新}`;
                }
                return `{nameXs|${compactTileTitle(lf.name, 8)}}`;
              }

              const pctText = formatPct(lf.daily_pnl_pct, { decimals: 2 });
              if (isLarge) {
                const titleStr = compactTileTitle(lf.name, 18);
                if (privacyMode) {
                  return `{nameLg|${titleStr}}\n{subLg|${pctText}}`;
                }
                const amtText = formatMoney(lf.daily_pnl_amount, {
                  privacy: false,
                  signed: true,
                  decimals: 0,
                });
                return `{nameLg|${titleStr}}\n{subLg|${pctText} · ${amtText}}`;
              }
              if (isMedium) {
                return `{nameSm|${compactTileTitle(lf.name, 12)}}\n{subSm|${pctText}}`;
              }
              return `{nameXs|${compactTileTitle(lf.name, 9)}}`;
            },
            rich: {
              nameLg: {
                fontSize: 12,
                fontWeight: 600,
                lineHeight: 17,
                color: style.text,
              },
              subLg: {
                fontSize: 11,
                lineHeight: 15,
                color: style.text,
                opacity: 0.92,
              },
              pendingBadge: {
                fontSize: 10,
                fontWeight: 500,
                lineHeight: 15,
                color: PENDING_TEXT,
              },
              nameSm: {
                fontSize: 11,
                fontWeight: 500,
                lineHeight: 14,
                color: style.text,
              },
              subSm: {
                fontSize: 10,
                lineHeight: 13,
                color: style.text,
                opacity: 0.9,
              },
              pendingSm: {
                fontSize: 9,
                lineHeight: 13,
                color: PENDING_TEXT,
              },
              nameXs: {
                fontSize: 10,
                fontWeight: 500,
                lineHeight: 12,
                color: style.text,
              },
            },
          },
        };
      });

      const groupAreaSum = childrenNodes.reduce((s, c) => s + c.value, 0);
      return {
        name: g.name,
        value: groupAreaSum,
        isGroup: true,
        rawGroup: g,
        children: childrenNodes,
      };
    });

    return {
      tooltip: {
        backgroundColor: EDITORIAL_TOKENS.bgCard,
        borderColor: EDITORIAL_TOKENS.borderWarm,
        borderWidth: 1,
        padding: [12, 16],
        extraCssText:
          "box-shadow: none; border-radius: 12px; font-variant-numeric: tabular-nums;",
        formatter: (params: any) => {
          const d = params.data;
          if (!d) return "";

          if (d.isGroup && d.rawGroup) {
            const g: DailyPnlTreemapGroup = d.rawGroup;
            const pnlColor =
              g.daily_pnl_amount > 0
                ? "#5B7A68"
                : g.daily_pnl_amount < 0
                  ? "#C26D5A"
                  : EDITORIAL_TOKENS.textSecondary;
            return `
              <div style="min-width:206px;">
                <div style="font-size:11px;color:${EDITORIAL_TOKENS.textSecondary};margin-bottom:2px;">底层资产大类（点击类目栏可单独聚焦）</div>
                <div style="font-weight:600;font-size:13px;color:${EDITORIAL_TOKENS.textPrimary};margin-bottom:8px;">
                  ${escapeHtml(g.name)}
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:3px;">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">最新净值已到位</span>
                  <span style="color:${EDITORIAL_TOKENS.textPrimary};">${g.updated_count} / ${g.total_count} 只</span>
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:3px;">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">最新日度盈亏</span>
                  <strong style="color:${pnlColor};">${escapeHtml(formatMoney(g.daily_pnl_amount, { privacy: privacyMode, signed: true }))} (${formatPct(g.daily_pnl_pct)})</strong>
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">分类总市值</span>
                  <span style="color:${EDITORIAL_TOKENS.textPrimary};">${escapeHtml(formatMoney(g.market_value, { privacy: privacyMode }))}</span>
                </div>
              </div>
            `;
          }

          if (d.rawLeaf) {
            const lf: DailyPnlTreemapLeaf = d.rawLeaf;
            const isPending = lf.nav_status === "pending";
            const statusColor = isPending
              ? PENDING_TEXT
              : lf.daily_pnl_pct >= 0
                ? "#5B7A68"
                : "#C26D5A";
            const statusLabel = isPending
              ? `净值待更新（等待 ${lf.expected_nav_date || "最新日"}）`
              : lf.is_t1_qdii
                ? "已更新（中国场外 QDII T-1 最新）"
                : lf.market === "us"
                  ? "已更新（美东最新收盘）"
                  : "当日已更新";
            const mktTag = lf.market_label || (lf.market === "us" ? "美股市场" : "中国市场");

            return `
              <div style="min-width:226px;">
                <div style="font-size:11px;color:${EDITORIAL_TOKENS.textSecondary};margin-bottom:2px;">
                  ${escapeHtml(mktTag)} · ${escapeHtml(d.parentGroupName || "")} · ${escapeHtml(lf.clean_symbol)}
                </div>
                <div style="font-weight:600;font-size:13px;color:${EDITORIAL_TOKENS.textPrimary};margin-bottom:8px;">
                  ${escapeHtml(lf.name)}
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:3px;">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">最新净值日期</span>
                  <span style="color:${EDITORIAL_TOKENS.textPrimary};">${escapeHtml(lf.nav_date || "—")}</span>
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:3px;">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">更新状态</span>
                  <strong style="color:${statusColor};">${escapeHtml(statusLabel)}</strong>
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:3px;">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">最新日涨跌幅</span>
                  <strong style="color:${statusColor};">${isPending ? "待更新" : formatPct(lf.daily_pnl_pct)}</strong>
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:3px;">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">最新日盈亏额</span>
                  <strong style="color:${statusColor};">${isPending ? "—" : escapeHtml(formatMoney(lf.daily_pnl_amount, { privacy: privacyMode, signed: true }))}</strong>
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;padding-top:4px;margin-top:4px;border-top:1px dashed ${EDITORIAL_TOKENS.borderWarm};">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">当前持仓市值</span>
                  <span style="color:${EDITORIAL_TOKENS.textPrimary};">${escapeHtml(formatMoney(lf.market_value, { privacy: privacyMode }))}</span>
                </div>
              </div>
            `;
          }
          return "";
        },
      },
      series: [
        {
          name: "每日盈亏全景",
          type: "treemap",
          left: 0,
          right: 0,
          top: 4,
          bottom: 4,
          roam: false,
          // 禁用 ECharts 内置单击叶子节点锁死放大，改用可控大类聚焦与一键返回全景
          nodeClick: false,
          squareRatio: 0.618,
          breadcrumb: { show: false },
          levels: [
            {
              itemStyle: {
                borderColor: EDITORIAL_TOKENS.bgPaper,
                borderWidth: 0,
                gapWidth: 4,
              },
              upperLabel: { show: false },
            },
            {
              itemStyle: {
                borderColor: EDITORIAL_TOKENS.bgPaper,
                borderWidth: 3,
                gapWidth: 2,
                borderRadius: 8,
              },
              upperLabel: {
                show: true,
                height: 26,
                padding: [0, 8],
                color: EDITORIAL_TOKENS.textPrimary,
                backgroundColor: EDITORIAL_TOKENS.bgSubtle,
                fontSize: 11,
                fontWeight: 600,
                formatter: (p: any) => {
                  const g: DailyPnlTreemapGroup | undefined = p.data?.rawGroup;
                  if (!g) return p.name;
                  const signStr = formatPct(g.daily_pnl_pct, { decimals: 2 });
                  return `${g.name}  (${signStr} · 已更 ${g.updated_count}/${g.total_count})`;
                },
              },
            },
            {
              itemStyle: {
                borderColor: EDITORIAL_TOKENS.bgPaper,
                borderWidth: 1.5,
                gapWidth: 1.5,
                borderRadius: 5,
              },
            },
          ],
          data: seriesTree,
        },
      ],
    };
  }, [visibleGroups, areaMode, privacyMode]);

  const handleChartEvents = useMemo(
    () => ({
      click: (params: any) => {
        const d = params.data;
        if (!d) return;
        // 点击第一层大类标题框可聚焦该大类；若已在单一大类聚焦态，再次点击或点顶部按钮即可返回全景
        if (d.isGroup && d.rawGroup) {
          setFocusedGroupName((prev) =>
            prev === d.rawGroup.name ? null : d.rawGroup.name
          );
        }
      },
    }),
    []
  );

  const allGroups = marketFilteredGroups;
  const marketBreakdown = data?.market_breakdown || [];

  return (
    <Card>
      <CardHeader>
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <CardTitle>每日盈亏与净值状态树图</CardTitle>
            {marketBreakdown.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {marketBreakdown.map((m) => (
                  <span
                    key={m.market}
                    title={m.schedule_hint}
                    className="text-xs px-2.5 py-0.5 rounded-full bg-[#F5F2EB] border border-[#E6E2D8] text-[#78716C] tabular-nums"
                  >
                    {m.short_label} {shortMd(m.latest_date)}
                    {m.market === "us" ? "收盘" : ""} · 已更 {m.updated_count}/{m.total_count}
                  </span>
                ))}
              </div>
            ) : (
              data?.reference_date && (
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-[#F5F2EB] border border-[#E6E2D8] text-[#78716C] tabular-nums">
                  基准日 {data.reference_date} · 已更新 {updatedCount} 只 / 待更新{" "}
                  {pendingCount} 只
                </span>
              )
            )}
          </div>
          <CardDescription>
            中国场外基金（含 QDII T-1）与美股分别按各自时区结算日判定更新状态 · 鼠尾草绿盈利、陶土砖红亏损、暖灰待更新
          </CardDescription>
        </div>

        {/* 卡片顶部右侧：状态图例 + 面积维度切换胶囊 */}
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-3 text-xs text-[#78716C]">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-sm inline-block"
                style={{ backgroundColor: "#5B7A68" }}
              />
              盈利
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-sm inline-block"
                style={{ backgroundColor: "#C26D5A" }}
              />
              亏损
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-sm inline-block border border-[#D5CFC2]"
                style={{ backgroundColor: PENDING_FILL }}
              />
              净值待更新
            </span>
          </div>

          <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F5F2EB] border border-[#E6E2D8]">
            <button
              type="button"
              onClick={() => setAreaMode("market_value")}
              className={cn(
                "px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer border-0 transition-colors",
                areaMode === "market_value"
                  ? "bg-[#FFFFFF] text-[#1C1917]"
                  : "bg-transparent text-[#78716C] hover:text-[#1C1917]"
              )}
            >
              按市值占比
            </button>
            <button
              type="button"
              onClick={() => setAreaMode("daily_pnl")}
              className={cn(
                "px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer border-0 transition-colors",
                areaMode === "daily_pnl"
                  ? "bg-[#FFFFFF] text-[#1C1917]"
                  : "bg-transparent text-[#78716C] hover:text-[#1C1917]"
              )}
            >
              按当日盈亏额
            </button>
          </div>
        </div>
      </CardHeader>

      {/* 市场筛选胶囊（全部 / 中国市场 / 美股市场）+ 大类聚焦胶囊条 */}
      {(marketBreakdown.length > 1 || allGroups.length > 1) && (
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {marketBreakdown.length > 1 && (
              <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F5F2EB] border border-[#E6E2D8] mr-1">
                {(
                  [
                    { key: "all", label: "全部市场" },
                    { key: "cn", label: "中国市场" },
                    { key: "us", label: "美股市场" },
                  ] as const
                ).map((mOpt) => (
                  <button
                    key={mOpt.key}
                    type="button"
                    onClick={() => {
                      setMarketFilter(mOpt.key);
                      setFocusedGroupName(null);
                    }}
                    className={cn(
                      "px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer border-0 transition-colors",
                      marketFilter === mOpt.key
                        ? "bg-[#FFFFFF] text-[#1C1917]"
                        : "bg-transparent text-[#78716C] hover:text-[#1C1917]"
                    )}
                  >
                    {mOpt.label}
                  </button>
                ))}
              </div>
            )}

            {allGroups.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => setFocusedGroupName(null)}
                  className={cn(
                    "px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer border transition-colors",
                    focusedGroupName === null
                      ? "bg-[#1C1917] text-[#FBF9F5] border-[#1C1917]"
                      : "bg-[#F5F2EB] text-[#78716C] border-[#E6E2D8] hover:text-[#1C1917]"
                  )}
                >
                  全部大类全景
                </button>
                {allGroups.map((g) => (
                  <button
                    key={g.name}
                    type="button"
                    onClick={() =>
                      setFocusedGroupName((prev) =>
                        prev === g.name ? null : g.name
                      )
                    }
                    className={cn(
                      "px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer border transition-colors inline-flex items-center gap-1.5 tabular-nums",
                      focusedGroupName === g.name
                        ? "bg-[#1C1917] text-[#FBF9F5] border-[#1C1917]"
                        : "bg-[#FBF9F5] text-[#78716C] border-[#E6E2D8] hover:text-[#1C1917]"
                    )}
                  >
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: g.color }}
                    />
                    <span>{g.name}</span>
                    <span className="opacity-75">
                      ({g.updated_count}/{g.total_count})
                    </span>
                  </button>
                ))}
              </>
            )}
          </div>

          {focusedGroupName && (
            <Button
              variant="subtle"
              size="xs"
              onClick={() => setFocusedGroupName(null)}
            >
              <RotateCcw className="w-3 h-3" />
              返回全部分类全景
            </Button>
          )}
        </div>
      )}

      {loading && !data ? (
        <div className="h-[400px] flex items-center justify-center text-xs text-[#78716C]">
          正在计算当日各标的涨跌与净值更新状态...
        </div>
      ) : allGroups.length === 0 ? (
        <div className="h-[300px] flex items-center justify-center text-xs text-[#78716C]">
          当前视角下暂无持仓标的
        </div>
      ) : (
        <EChartBox
          option={option}
          height={410}
          onEvents={handleChartEvents}
        />
      )}
    </Card>
  );
}
