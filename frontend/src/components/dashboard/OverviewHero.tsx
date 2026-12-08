import { useEffect, useState } from "react";
import { analyticsApi } from "@/lib/api";
import { useAppPreferences } from "@/contexts/AppPreferencesContext";
import { AnimatedMoney } from "@/components/ui/AnimatedMoney";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { formatMoney, formatPct } from "@/lib/utils";
import type { OverviewKpi } from "@/types/api";

function shortMd(isoDate: string): string {
  return isoDate && isoDate.length >= 10 ? isoDate.slice(5, 10) : isoDate || "--";
}

interface OverviewHeroProps {
  onOpenMappingWorkbench?: () => void;
}

export function OverviewHero({ onOpenMappingWorkbench }: OverviewHeroProps) {
  const { controllerId, privacyMode, semanticColors, dataVersion } = useAppPreferences();
  const [kpi, setKpi] = useState<OverviewKpi | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    analyticsApi
      .getOverview(controllerId)
      .then((res) => {
        if (!cancelled) setKpi(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [controllerId, dataVersion]);

  const netWorth = kpi?.total_net_worth ?? 0;
  const cumPnl = kpi?.cumulative_pnl ?? 0;
  const cumPct = kpi?.cumulative_return_pct ?? 0;
  const dailyPnl = kpi?.latest_daily_pnl ?? 0;
  const dailyPct = kpi?.latest_daily_return_pct ?? 0;

  const cumColor = cumPnl >= 0 ? semanticColors.profit : semanticColors.loss;
  const cumBg = cumPnl >= 0 ? semanticColors.profitSoft : semanticColors.lossSoft;
  const dailyColor = dailyPnl >= 0 ? semanticColors.profit : semanticColors.loss;
  const dailyBg = dailyPnl >= 0 ? semanticColors.profitSoft : semanticColors.lossSoft;

  return (
    <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* 左侧核心净值大卡片 */}
      <Card className="lg:col-span-6 flex flex-col justify-between">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <span className="text-xs font-medium tracking-wide uppercase text-[#78716C]">
              {kpi?.controller_name || "家庭全景"} · 净资产总览
            </span>
            <div className="flex items-center gap-2">
              {kpi && (
                <Badge variant="neutral" title="最新交易日已更新行情的持仓数 / 总持仓标的数">
                  净值更新 {kpi.nav_freshness_label}
                </Badge>
              )}
              {kpi && kpi.unmapped_symbol_count > 0 && (
                <button
                  type="button"
                  onClick={onOpenMappingWorkbench}
                  className="cursor-pointer bg-transparent border-0 p-0"
                >
                  <Badge variant="amber">
                    {kpi.unmapped_symbol_count} 只待归类 →
                  </Badge>
                </button>
              )}
            </div>
          </div>

          {/* 衬线体大号总资产金额 + 平滑滚动动画 */}
          <div className="font-editorial text-4xl sm:text-[42px] font-medium tracking-tight text-[#1C1917] leading-tight my-1">
            <AnimatedMoney value={netWorth} privacy={privacyMode} />
          </div>
        </div>

        <div className="mt-6 pt-4 border-t border-[#E6E2D8] flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[#78716C]">
          <div>
            <span>累计投入本金：</span>
            <AnimatedMoney
              value={kpi?.total_investment ?? 0}
              privacy={privacyMode}
              className="font-medium text-[#1C1917]"
            />
          </div>
          <div>
            <span>纳入账户：</span>
            <span className="tabular-nums font-medium text-[#1C1917]">
              {kpi?.account_count ?? 0} 个
            </span>
          </div>
          {kpi?.market_breakdown && kpi.market_breakdown.length > 0 ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {kpi.market_breakdown.map((m) => (
                <span key={m.market} title={m.schedule_hint} className="tabular-nums">
                  {m.short_label}{" "}
                  <span className="text-[#1C1917] font-medium">
                    {shortMd(m.latest_date)}
                    {m.market === "us" ? "收盘" : ""}
                  </span>{" "}
                  <span className="text-[11px]">
                    ({m.updated_count}/{m.total_count})
                  </span>
                </span>
              ))}
            </div>
          ) : kpi?.latest_date ? (
            <div>
              <span>最新行情日：</span>
              <span className="tabular-nums text-[#1C1917]">{kpi.latest_date}</span>
            </div>
          ) : null}
        </div>
      </Card>

      {/* 右侧三枚克制指标卡 */}
      <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-3 gap-5">
        <Card subtle className="flex flex-col justify-between">
          <span className="text-xs text-[#78716C]">累计净收益</span>
          <div className="my-3">
            <div
              className="text-2xl font-semibold tracking-tight"
              style={{ color: cumColor }}
            >
              <AnimatedMoney value={cumPnl} privacy={privacyMode} signed />
            </div>
          </div>
          <div>
            <span
              className="inline-block rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums"
              style={{ backgroundColor: cumBg, color: cumColor }}
            >
              {formatPct(cumPct)}
            </span>
          </div>
        </Card>

        <Card subtle className="flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[#78716C]">最新日度盈亏</span>
            <span
              className="inline-block rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums"
              style={{ backgroundColor: dailyBg, color: dailyColor }}
            >
              {formatPct(dailyPct)}
            </span>
          </div>
          <div className="my-2.5">
            <div
              className="text-2xl font-semibold tracking-tight"
              style={{ color: dailyColor }}
            >
              <AnimatedMoney value={dailyPnl} privacy={privacyMode} signed />
            </div>
          </div>
          {kpi?.market_breakdown && kpi.market_breakdown.length > 0 ? (
            <div className="pt-2 border-t border-[#E6E2D8]/80 space-y-1">
              {kpi.market_breakdown.map((m) => {
                const mColor =
                  m.daily_pnl > 0
                    ? semanticColors.profit
                    : m.daily_pnl < 0
                      ? semanticColors.loss
                      : "#78716C";
                return (
                  <div
                    key={m.market}
                    title={m.schedule_hint}
                    className="flex items-center justify-between gap-2 text-[11px] tabular-nums"
                  >
                    <span className="text-[#78716C] truncate">
                      {m.short_label} {shortMd(m.latest_date)}
                      {m.market === "us" ? "收" : ""}
                    </span>
                    <span className="font-medium shrink-0" style={{ color: mColor }}>
                      {formatMoney(m.daily_pnl, {
                        privacy: privacyMode,
                        signed: true,
                        decimals: 0,
                      })}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-[11px] text-[#78716C]">
              按各市场最新已结算净值汇总
            </div>
          )}
        </Card>

        <Card subtle className="flex flex-col justify-between">
          <span className="text-xs text-[#78716C]">现金与流动性储备</span>
          <div className="my-3">
            <div className="text-2xl font-semibold tracking-tight text-[#1C1917]">
              <AnimatedMoney
                value={kpi?.total_cash_value ?? 0}
                privacy={privacyMode}
              />
            </div>
          </div>
          <div className="text-xs text-[#78716C] tabular-nums">
            占总净值{" "}
            <span className="font-medium text-[#1C1917]">
              {loading && !kpi ? "--" : formatPct(kpi?.cash_ratio_pct ?? 0, { signed: false })}
            </span>
          </div>
        </Card>
      </div>
    </section>
  );
}
