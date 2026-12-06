import { useEffect, useMemo, useState } from "react";
import type * as echarts from "echarts";
import { RotateCcw } from "lucide-react";
import { analyticsApi } from "@/lib/api";
import { useAppPreferences } from "@/contexts/AppPreferencesContext";
import { EChartBox } from "@/components/charts/EChartBox";
import {
  EDITORIAL_TOKENS,
  getReturnStepColor,
  MORANDI_PALETTE,
} from "@/lib/echartsTheme";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn, formatMoney, formatPct } from "@/lib/utils";
import type { TreemapData, TreemapGroup, TreemapLeaf } from "@/types/api";

type TreemapColorMode = "category" | "return";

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

export function AssetTreemapCard() {
  const {
    controllerId,
    privacyMode,
    colorHabit,
    semanticColors,
    dataVersion,
  } = useAppPreferences();

  const [colorMode, setColorMode] = useState<TreemapColorMode>("category");
  const [focusedGroupName, setFocusedGroupName] = useState<string | null>(null);
  const [treeData, setTreeData] = useState<TreemapData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    analyticsApi
      .getTreemap(controllerId)
      .then((res) => {
        if (!cancelled) {
          setTreeData(res);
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

  const allGroups = treeData?.groups || [];

  const visibleGroups = useMemo<TreemapGroup[]>(() => {
    if (!focusedGroupName) return allGroups;
    const matched = allGroups.filter((g) => g.name === focusedGroupName);
    return matched.length ? matched : allGroups;
  }, [allGroups, focusedGroupName]);

  const option = useMemo<echarts.EChartsCoreOption>(() => {
    const visibleSum = Math.max(
      1,
      visibleGroups.reduce((s, g) => s + g.value, 0)
    );

    const seriesTree = visibleGroups.map((g, gIdx) => {
      const baseGroupColor =
        g.category_id === null
          ? EDITORIAL_TOKENS.unmappedMuted
          : g.color || MORANDI_PALETTE[gIdx % MORANDI_PALETTE.length];

      const groupColor =
        colorMode === "category"
          ? baseGroupColor
          : getReturnStepColor(g.net_performance_pct, colorHabit).bg;

      return {
        name: g.name,
        value: g.value,
        isGroup: true,
        rawGroup: g,
        itemStyle: {
          color: groupColor,
        },
        children: g.children.map((leaf: TreemapLeaf) => {
          const step = getReturnStepColor(leaf.net_performance_pct, colorHabit);
          const leafFill =
            colorMode === "category" ? leaf.color || baseGroupColor : step.bg;
          const textFill =
            colorMode === "category" ? "#FFFFFF" : step.text;

          const visibleSharePct = (leaf.value / visibleSum) * 100;
          const isLarge = visibleSharePct >= 5.0;
          const isMedium = visibleSharePct >= 1.2;

          return {
            name: leaf.name,
            value: leaf.value,
            isGroup: false,
            rawLeaf: leaf,
            parentGroupName: g.name,
            itemStyle: {
              color: leafFill,
            },
            label: {
              show: visibleSharePct >= 0.12,
              color: textFill,
              overflow: "truncate",
              ellipsis: "…",
              padding: [3, 5],
              formatter: () => {
                const pctStr = formatPct(leaf.weight_pct, {
                  signed: false,
                  decimals: 1,
                });
                if (isLarge) {
                  const valStr = formatMoney(leaf.value, {
                    privacy: privacyMode,
                    decimals: 0,
                  });
                  return `{nameLg|${compactTileTitle(leaf.name, 18)}}\n{subLg|${pctStr} · ${valStr}}`;
                }
                if (isMedium) {
                  return `{nameSm|${compactTileTitle(leaf.name, 12)}}\n{subSm|${pctStr}}`;
                }
                return `{nameXs|${compactTileTitle(leaf.name, 9)}}`;
              },
              rich: {
                nameLg: {
                  fontSize: 12,
                  fontWeight: 600,
                  lineHeight: 17,
                  color: textFill,
                },
                subLg: {
                  fontSize: 11,
                  lineHeight: 15,
                  color: textFill,
                  opacity: 0.9,
                },
                nameSm: {
                  fontSize: 11,
                  fontWeight: 500,
                  lineHeight: 14,
                  color: textFill,
                },
                subSm: {
                  fontSize: 10,
                  lineHeight: 13,
                  color: textFill,
                  opacity: 0.88,
                },
                nameXs: {
                  fontSize: 10,
                  fontWeight: 500,
                  lineHeight: 12,
                  color: textFill,
                },
              },
            },
          };
        }),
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
            const g: TreemapGroup = d.rawGroup;
            const pnlColor =
              g.net_performance >= 0
                ? semanticColors.profit
                : semanticColors.loss;
            return `
              <div style="min-width:200px;">
                <div style="font-size:11px;color:${EDITORIAL_TOKENS.textSecondary};margin-bottom:3px;">一级底层资产大类（点击类目栏可单独聚焦）</div>
                <div style="font-weight:600;font-size:13px;color:${EDITORIAL_TOKENS.textPrimary};margin-bottom:8px;">
                  ${escapeHtml(g.name)}
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:3px;">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">合计市值</span>
                  <strong style="color:${EDITORIAL_TOKENS.textPrimary};">${escapeHtml(formatMoney(g.value, { privacy: privacyMode }))}</strong>
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:3px;">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">实际占比 / 目标占比</span>
                  <span style="color:${EDITORIAL_TOKENS.textPrimary};">${formatPct(g.weight_pct, { signed: false })} / ${formatPct(g.target_weight, { signed: false, decimals: 0 })}</span>
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">累计收益</span>
                  <strong style="color:${pnlColor};">${escapeHtml(formatMoney(g.net_performance, { privacy: privacyMode, signed: true }))} (${formatPct(g.net_performance_pct)})</strong>
                </div>
              </div>
            `;
          }

          if (d.rawLeaf) {
            const lf: TreemapLeaf = d.rawLeaf;
            const pnlColor =
              lf.net_performance >= 0
                ? semanticColors.profit
                : semanticColors.loss;
            return `
              <div style="min-width:206px;">
                <div style="font-size:11px;color:${EDITORIAL_TOKENS.textSecondary};margin-bottom:2px;">
                  ${escapeHtml(d.parentGroupName || "")} · ${escapeHtml(lf.symbol)}
                </div>
                <div style="font-weight:600;font-size:13px;color:${EDITORIAL_TOKENS.textPrimary};margin-bottom:8px;">
                  ${escapeHtml(lf.name)}
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:3px;">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">当前市值</span>
                  <strong style="color:${EDITORIAL_TOKENS.textPrimary};">${escapeHtml(formatMoney(lf.value, { privacy: privacyMode }))}</strong>
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:3px;">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">占总资产比例</span>
                  <span style="color:${EDITORIAL_TOKENS.textPrimary};">${formatPct(lf.weight_pct, { signed: false })}</span>
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:3px;">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">累计盈亏</span>
                  <strong style="color:${pnlColor};">${escapeHtml(formatMoney(lf.net_performance, { privacy: privacyMode, signed: true }))} (${formatPct(lf.net_performance_pct)})</strong>
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:11px;margin-top:4px;padding-top:4px;border-top:1px dashed ${EDITORIAL_TOKENS.borderWarm};">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">所属账户</span>
                  <span style="color:${EDITORIAL_TOKENS.textPrimary};">${escapeHtml(lf.accounts.join("、"))}</span>
                </div>
              </div>
            `;
          }
          return "";
        },
      },
      series: [
        {
          name: "家庭资产全景",
          type: "treemap",
          left: 0,
          right: 0,
          top: 4,
          bottom: 4,
          roam: false,
          // 禁用单击单个叶子区块锁死放大，改为顶部胶囊与一级标题栏可控聚焦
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
                  const g: TreemapGroup | undefined = p.data?.rawGroup;
                  if (!g) return p.name;
                  return `${g.name}  ${g.weight_pct.toFixed(1)}%`;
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
  }, [visibleGroups, colorMode, colorHabit, privacyMode, semanticColors]);

  const handleChartEvents = useMemo(
    () => ({
      click: (params: any) => {
        const d = params.data;
        if (d?.isGroup && d.rawGroup) {
          setFocusedGroupName((prev) =>
            prev === d.rawGroup.name ? null : d.rawGroup.name
          );
        }
      },
    }),
    []
  );

  return (
    <Card className="flex flex-col justify-between">
      <div>
        <CardHeader>
          <div>
            <CardTitle>家庭资产穿透矩形树图</CardTitle>
            <CardDescription>
              面积严格对应市值占比 · 支持按大类胶囊聚焦放大并一键返回全景
            </CardDescription>
          </div>

          <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F5F2EB] border border-[#E6E2D8]">
            <button
              type="button"
              onClick={() => setColorMode("category")}
              className={cn(
                "px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer border-0 transition-colors",
                colorMode === "category"
                  ? "bg-[#FFFFFF] text-[#1C1917]"
                  : "bg-transparent text-[#78716C] hover:text-[#1C1917]"
              )}
            >
              按资产类别着色
            </button>
            <button
              type="button"
              onClick={() => setColorMode("return")}
              className={cn(
                "px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer border-0 transition-colors",
                colorMode === "return"
                  ? "bg-[#FFFFFF] text-[#1C1917]"
                  : "bg-transparent text-[#78716C] hover:text-[#1C1917]"
              )}
            >
              按累计收益率着色
            </button>
          </div>
        </CardHeader>

        {allGroups.length > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex flex-wrap items-center gap-1.5">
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
                全部全景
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
                  <span className="opacity-75">{g.weight_pct.toFixed(0)}%</span>
                </button>
              ))}
            </div>

            {focusedGroupName && (
              <Button
                variant="subtle"
                size="xs"
                onClick={() => setFocusedGroupName(null)}
              >
                <RotateCcw className="w-3 h-3" />
                返回全景
              </Button>
            )}
          </div>
        )}

        {loading && !treeData ? (
          <div className="h-[380px] flex items-center justify-center text-xs text-[#78716C]">
            正在构建两层穿透矩形树图...
          </div>
        ) : allGroups.length === 0 ? (
          <div className="h-[300px] flex items-center justify-center text-xs text-[#78716C]">
            当前视角下暂无资产分布数据
          </div>
        ) : (
          <EChartBox
            option={option}
            height={400}
            onEvents={handleChartEvents}
          />
        )}
      </div>
    </Card>
  );
}
