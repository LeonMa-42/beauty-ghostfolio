import { useEffect, useMemo, useState } from "react";
import type * as echarts from "echarts";
import { Layers } from "lucide-react";
import { analyticsApi } from "@/lib/api";
import { useAppPreferences } from "@/contexts/AppPreferencesContext";
import { useIsMobile } from "@/hooks/useIsMobile";
import { EChartBox } from "@/components/charts/EChartBox";
import { EDITORIAL_TOKENS, MORANDI_PALETTE } from "@/lib/echartsTheme";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn, formatMoney, formatPct } from "@/lib/utils";
import type { SankeyData, SankeyNode } from "@/types/api";

export interface SankeyDrillFilter {
  type: "controller" | "account" | "category";
  rawId: string;
  label: string;
  categoryLevel?: 1 | 2;
}

interface HouseholdSankeyCardProps {
  activeDrillFilter: SankeyDrillFilter | null;
  onSelectDrillFilter: (filter: SankeyDrillFilter) => void;
  onOpenMappingDrawer?: (categoryId: number | "unmapped" | null) => void;
}

const LAYER_TITLES: Record<number, string> = {
  0: "第一层 · 实际控制人",
  1: "第二层 · 资金账户",
  2: "第三层 · 底层资产分类",
};

function escapeHtml(raw: string): string {
  return String(raw ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function HouseholdSankeyCard({
  activeDrillFilter,
  onSelectDrillFilter,
  onOpenMappingDrawer,
}: HouseholdSankeyCardProps) {
  const { controllerId, privacyMode, dataVersion } = useAppPreferences();
  const isMobile = useIsMobile();
  const [categoryLevel, setCategoryLevel] = useState<1 | 2>(1);
  const [data, setData] = useState<SankeyData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    analyticsApi
      .getSankey(controllerId, categoryLevel)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [controllerId, categoryLevel, dataVersion]);

  const nodeMap = useMemo(() => {
    const map = new Map<string, SankeyNode>();
    (data?.nodes || []).forEach((n) => map.set(n.id, n));
    return map;
  }, [data]);

  const option = useMemo<echarts.EChartsCoreOption>(() => {
    const nodes = data?.nodes || [];
    const links = data?.links || [];

    const echartsNodes = nodes.map((n, idx) => {
      const isRightLayer = n.layer === 2;
      const nodeColor =
        n.id === "cat:unmapped"
          ? EDITORIAL_TOKENS.unmappedMuted
          : n.color || MORANDI_PALETTE[idx % MORANDI_PALETTE.length];

      const mobileLabelPos =
        n.layer === 0 ? "top" : n.layer === 2 ? "bottom" : "inside";
      const shortName =
        isMobile && n.name.length > 6 ? `${n.name.slice(0, 5)}…` : n.name;

      return {
        name: n.id,
        displayLabel: n.name,
        rawNode: n,
        depth: n.layer,
        value: n.value,
        itemStyle: {
          color: nodeColor,
          borderRadius: 4,
          borderWidth: 0,
        },
        label: isMobile
          ? {
              position: mobileLabelPos,
              distance: 5,
              color:
                n.layer === 1 ? "#FFFFFF" : EDITORIAL_TOKENS.textPrimary,
              fontSize: 10,
              lineHeight: 13,
              formatter: () =>
                n.total_ratio_pct >= 4
                  ? `${shortName} ${n.total_ratio_pct.toFixed(0)}%`
                  : shortName,
            }
          : {
              position: isRightLayer ? "left" : "right",
              distance: 10,
              color: EDITORIAL_TOKENS.textPrimary,
              fontSize: 12,
              lineHeight: 17,
              formatter: () => {
                const pctStr = `${n.total_ratio_pct.toFixed(1)}%`;
                return `{title|${n.name}}  {pct|${pctStr}}`;
              },
              rich: {
                title: {
                  fontSize: 12,
                  fontWeight: 500,
                  color: EDITORIAL_TOKENS.textPrimary,
                },
                pct: {
                  fontSize: 11,
                  color: EDITORIAL_TOKENS.textSecondary,
                },
              },
            },
      };
    });

    const echartsLinks = links.map((l) => ({
      source: l.source,
      target: l.target,
      value: l.value,
      totalRatioPct: l.total_ratio_pct,
    }));

    return {
      tooltip: {
        trigger: "item",
        triggerOn: isMobile ? "mousemove|click" : "mousemove",
        confine: true,
        backgroundColor: EDITORIAL_TOKENS.bgCard,
        borderColor: EDITORIAL_TOKENS.borderWarm,
        borderWidth: 1,
        padding: [12, 16],
        extraCssText:
          "box-shadow: none; border-radius: 12px; font-variant-numeric: tabular-nums;",
        formatter: (params: any) => {
          if (params.dataType === "node") {
            const raw: SankeyNode | undefined = params.data?.rawNode;
            if (!raw) return "";
            const layerLabel = LAYER_TITLES[raw.layer] || "";
            const valText = formatMoney(raw.value, { privacy: privacyMode });
            const totalPct = formatPct(raw.total_ratio_pct, { signed: false });
            const layerPct = formatPct(raw.layer_ratio_pct, { signed: false });
            const actionHint =
              raw.layer === 0 || raw.layer === 2
                ? `<div style="margin-top:8px;padding-top:6px;border-top:1px solid ${EDITORIAL_TOKENS.borderWarm};font-size:11px;color:${EDITORIAL_TOKENS.textMuted};">点击节点筛选对应持仓明细</div>`
                : "";

            return `
              <div style="min-width:196px;">
                <div style="font-size:11px;color:${EDITORIAL_TOKENS.textSecondary};margin-bottom:4px;">${escapeHtml(layerLabel)}</div>
                <div style="display:flex;align-items:center;gap:6px;font-weight:600;font-size:13px;color:${EDITORIAL_TOKENS.textPrimary};margin-bottom:8px;">
                  <span style="width:8px;height:8px;border-radius:999px;background:${escapeHtml(raw.color)};display:inline-block;"></span>
                  <span>${escapeHtml(raw.name)}</span>
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:3px;">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">分布金额</span>
                  <strong style="color:${EDITORIAL_TOKENS.textPrimary};">${escapeHtml(valText)}</strong>
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:3px;">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">占当前总资产</span>
                  <span style="color:${EDITORIAL_TOKENS.textPrimary};">${escapeHtml(totalPct)}</span>
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">占本层比例</span>
                  <span style="color:${EDITORIAL_TOKENS.textPrimary};">${escapeHtml(layerPct)}</span>
                </div>
                ${actionHint}
              </div>
            `;
          }

          if (params.dataType === "edge") {
            const srcNode = nodeMap.get(params.data?.source);
            const dstNode = nodeMap.get(params.data?.target);
            const valText = formatMoney(params.data?.value, { privacy: privacyMode });
            const ratioText = formatPct(params.data?.totalRatioPct, { signed: false });
            return `
              <div style="min-width:196px;">
                <div style="font-size:11px;color:${EDITORIAL_TOKENS.textSecondary};margin-bottom:4px;">资金流向路径</div>
                <div style="font-weight:600;font-size:13px;color:${EDITORIAL_TOKENS.textPrimary};margin-bottom:8px;">
                  ${escapeHtml(srcNode?.name || params.data?.source)} → ${escapeHtml(dstNode?.name || params.data?.target)}
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;margin-bottom:3px;">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">流向金额</span>
                  <strong style="color:${EDITORIAL_TOKENS.textPrimary};">${escapeHtml(valText)}</strong>
                </div>
                <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;">
                  <span style="color:${EDITORIAL_TOKENS.textSecondary};">占当前总资产</span>
                  <span style="color:${EDITORIAL_TOKENS.textPrimary};">${escapeHtml(ratioText)}</span>
                </div>
              </div>
            `;
          }
          return "";
        },
      },
      series: [
        {
          type: "sankey",
          orient: isMobile ? "vertical" : "horizontal",
          left: isMobile ? 8 : 16,
          right: isMobile ? 8 : 16,
          top: isMobile ? 34 : 18,
          bottom: isMobile ? 36 : 18,
          nodeWidth: isMobile ? 12 : 14,
          nodeGap: isMobile ? 10 : 16,
          draggable: false,
          layoutIterations: 32,
          nodeAlign: "justify",
          labelLayout: isMobile ? { hideOverlap: true } : undefined,
          lineStyle: {
            color: "source",
            opacity: 0.25,
            curveness: 0.5,
          },
          emphasis: {
            focus: "trajectory",
            lineStyle: {
              opacity: 0.48,
            },
          },
          blur: {
            itemStyle: { opacity: 0.18 },
            lineStyle: { opacity: 0.05 },
            label: { opacity: 0.3 },
          },
          data: echartsNodes,
          links: echartsLinks,
        },
      ],
    };
  }, [data, nodeMap, privacyMode, isMobile]);

  const handleChartClick = useMemo(
    () => ({
      click: (params: any) => {
        if (params.dataType !== "node") return;
        const raw: SankeyNode | undefined = params.data?.rawNode;
        if (!raw) return;

        if (raw.layer === 0) {
          onSelectDrillFilter({
            type: "controller",
            rawId: raw.raw_id,
            label: raw.name,
          });
        } else if (raw.layer === 1) {
          onSelectDrillFilter({
            type: "account",
            rawId: raw.raw_id,
            label: raw.name,
          });
        } else if (raw.layer === 2) {
          onSelectDrillFilter({
            type: "category",
            rawId: raw.raw_id,
            label: raw.name,
            categoryLevel,
          });
        }
      },
    }),
    [categoryLevel, onSelectDrillFilter]
  );

  const hasFlowData = (data?.nodes?.length ?? 0) > 0 && (data?.links?.length ?? 0) > 0;
  const chartHeight = isMobile
    ? 540
    : Math.max(
        360,
        Math.min(540, ((data?.nodes?.length ?? 8) / 2.2) * 44)
      );

  return (
    <Card>
      <CardHeader>
        <div>
          <div className="flex items-center gap-2.5">
            <CardTitle>家庭资金流向全景桑基图</CardTitle>
            {activeDrillFilter && (
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-[#F5F2EB] border border-[#E6E2D8] text-[#78716C]">
                已联动筛选：{activeDrillFilter.label}
              </span>
            )}
          </div>
          <CardDescription>
            实际控制人 → 资金账户 → 自定义底层资产分类 · 悬停高亮完整上下游链路，点击控制人或资产节点下钻明细
          </CardDescription>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 右侧分类层级切换胶囊 */}
          <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F5F2EB] border border-[#E6E2D8]">
            <button
              type="button"
              onClick={() => setCategoryLevel(1)}
              className={cn(
                "px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer border-0 transition-colors",
                categoryLevel === 1
                  ? "bg-[#FFFFFF] text-[#1C1917]"
                  : "bg-transparent text-[#78716C] hover:text-[#1C1917]"
              )}
            >
              一级大类
            </button>
            <button
              type="button"
              onClick={() => setCategoryLevel(2)}
              className={cn(
                "px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer border-0 transition-colors",
                categoryLevel === 2
                  ? "bg-[#FFFFFF] text-[#1C1917]"
                  : "bg-transparent text-[#78716C] hover:text-[#1C1917]"
              )}
            >
              二级细分
            </button>
          </div>

          {onOpenMappingDrawer && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onOpenMappingDrawer(null)}
            >
              <Layers className="w-3.5 h-3.5" />
              调整分类映射
            </Button>
          )}
        </div>
      </CardHeader>

      {/* 三层引导标签（桌面横向三列 / 移动纵向流向提示） */}
      {isMobile ? (
        <div className="flex items-center justify-center gap-1.5 text-[11px] text-[#78716C] pb-2 border-b border-[#E6E2D8]/60">
          <span>实际控制人</span>
          <span>↓</span>
          <span>资金账户</span>
          <span>↓</span>
          <span>底层资产（{categoryLevel === 1 ? "一级" : "二级"}）</span>
        </div>
      ) : (
        <div className="grid grid-cols-3 text-[11px] uppercase tracking-wider text-[#78716C] px-4 pb-1 border-b border-[#E6E2D8]/60">
          <div>实际控制人</div>
          <div className="text-center">资金账户</div>
          <div className="text-right">
            底层资产（{categoryLevel === 1 ? "一级大类" : "二级细分"}）
          </div>
        </div>
      )}

      {loading && !data ? (
        <div className="h-[360px] flex items-center justify-center text-xs text-[#78716C]">
          正在绘制三层资金分布流向...
        </div>
      ) : !hasFlowData ? (
        <div className="h-[280px] flex flex-col items-center justify-center gap-2 text-xs text-[#78716C]">
          <span>当前视角下暂无可展示的资金流向数据</span>
          <span>请确认已同步 Ghostfolio 数据并在「账户归属」中分配控制人</span>
        </div>
      ) : (
        <EChartBox
          option={option}
          height={chartHeight}
          onEvents={handleChartClick}
        />
      )}
    </Card>
  );
}
