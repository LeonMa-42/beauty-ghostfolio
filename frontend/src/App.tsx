import { useCallback, useEffect, useState } from "react";
import {
  AppPreferencesProvider,
  useAppPreferences,
} from "@/contexts/AppPreferencesContext";
import { useIsMobile } from "@/hooks/useIsMobile";
import {
  TopNavBar,
  type ActiveWorkspaceView,
} from "@/components/layout/TopNavBar";
import {
  BottomTabBar,
  type MobileTabKey,
} from "@/components/layout/BottomTabBar";
import { OverviewHero } from "@/components/dashboard/OverviewHero";
import { DailyPnlTreemapCard } from "@/components/dashboard/DailyPnlTreemapCard";
import { PortfolioReviewChartCard } from "@/components/dashboard/PortfolioReviewChartCard";
import { MonthlyReturnMatrixCard } from "@/components/dashboard/MonthlyReturnMatrixCard";
import { HoldingAttributionCard } from "@/components/dashboard/HoldingAttributionCard";
import { AssetTreemapCard } from "@/components/dashboard/AssetTreemapCard";
import { StockLookthroughCard } from "@/components/dashboard/StockLookthroughCard";
import {
  HouseholdSankeyCard,
  type SankeyDrillFilter,
} from "@/components/dashboard/HouseholdSankeyCard";
import { LinkedHoldingsDetailCard } from "@/components/dashboard/LinkedHoldingsDetailCard";
import {
  CategoryMappingWorkbench,
  MappingWorkbenchDrawer,
} from "@/components/workbench/CategoryMappingWorkbench";
import { AccountsControllerPanel } from "@/components/accounts/AccountsControllerPanel";

function WorkspaceShell() {
  const isMobile = useIsMobile();
  const [activeView, setActiveView] = useState<ActiveWorkspaceView>("dashboard");
  const [mobileTab, setMobileTab] = useState<MobileTabKey>("overview");
  const [drillFilter, setDrillFilter] = useState<SankeyDrillFilter | null>(null);

  // 侧滑抽屉 / 移动端底部 Drawer 映射台状态
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerCategoryId, setDrawerCategoryId] = useState<
    number | "unmapped" | null
  >(null);

  const { controllerId, syncError } = useAppPreferences();

  useEffect(() => {
    setDrillFilter(null);
  }, [controllerId]);

  const handleSelectDrillFilter = useCallback((filter: SankeyDrillFilter) => {
    setDrillFilter((prev) =>
      prev && prev.type === filter.type && prev.rawId === filter.rawId
        ? null
        : filter
    );
    window.setTimeout(() => {
      document
        .getElementById("linked-holdings-table")
        ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 60);
  }, []);

  const openMappingDrawer = useCallback(
    (categoryId: number | "unmapped" | null = null) => {
      if (isMobile) {
        setMobileTab("categories");
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      setDrawerCategoryId(categoryId);
      setDrawerOpen(true);
    },
    [isMobile]
  );

  return (
    <div className="min-h-screen flex flex-col bg-[#FBF9F5] text-[#1C1917]">
      <TopNavBar activeView={activeView} onChangeView={setActiveView} />

      <main
        className="flex-1 max-w-[1400px] w-full mx-auto px-3.5 md:px-8 py-4 md:py-7 space-y-4 md:space-y-6"
        style={
          isMobile
            ? { paddingBottom: "calc(4.75rem + env(safe-area-inset-bottom))" }
            : undefined
        }
      >
        {syncError && (
          <div className="rounded-xl border border-[#EED3CA] bg-[#F9ECE8] px-4 py-3 text-xs text-[#C26D5A]">
            数据通信提示：{syncError}
          </div>
        )}

        {isMobile ? (
          <>
            {/* 移动端 Tab 1: 总览 */}
            {mobileTab === "overview" && (
              <div className="space-y-4">
                <OverviewHero
                  onOpenMappingWorkbench={() => openMappingDrawer("unmapped")}
                />
                <DailyPnlTreemapCard />
                <HouseholdSankeyCard
                  activeDrillFilter={drillFilter}
                  onSelectDrillFilter={handleSelectDrillFilter}
                  onOpenMappingDrawer={openMappingDrawer}
                />
                <LinkedHoldingsDetailCard
                  drillFilter={drillFilter}
                  onClearDrillFilter={() => setDrillFilter(null)}
                  onOpenMappingDrawer={openMappingDrawer}
                  onJumpToAccounts={() => setMobileTab("lookthrough")}
                />
              </div>
            )}

            {/* 移动端 Tab 2: 复盘 */}
            {mobileTab === "review" && (
              <div className="space-y-4">
                <PortfolioReviewChartCard />
                <MonthlyReturnMatrixCard />
                <HoldingAttributionCard />
              </div>
            )}

            {/* 移动端 Tab 3: 穿透 */}
            {mobileTab === "lookthrough" && (
              <div className="space-y-4">
                <StockLookthroughCard />
                <AssetTreemapCard />
                <AccountsControllerPanel />
              </div>
            )}

            {/* 移动端 Tab 4: 分类 */}
            {mobileTab === "categories" && <CategoryMappingWorkbench />}
          </>
        ) : (
          <>
            {activeView === "dashboard" && (
              <div className="space-y-6">
                {/* 1. 核心净值与总览 KPI */}
                <OverviewHero
                  onOpenMappingWorkbench={() => openMappingDrawer("unmapped")}
                />

                {/* 2. 每日盈亏与净值状态矩形树图 */}
                <DailyPnlTreemapCard />

                {/* 3. 上下联动组合复盘图（累计收益率 vs 基准 + 水下回撤） */}
                <PortfolioReviewChartCard />

                {/* 4. 月度收益热力矩阵（含右侧复盘手账抽屉） */}
                <MonthlyReturnMatrixCard />

                {/* 5. 双栏并列：持仓盈亏归因双向条形图 & 两层家庭资产穿透矩形树图 */}
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
                  <div className="xl:col-span-6">
                    <HoldingAttributionCard />
                  </div>
                  <div className="xl:col-span-6">
                    <AssetTreemapCard />
                  </div>
                </div>

                {/* 6. 底层资产持仓穿透分析（跨直接持股与各基金合并暴露 + 成分管理抽屉） */}
                <StockLookthroughCard />

                {/* 7. 三层级家庭资金流向桑基图 */}
                <HouseholdSankeyCard
                  activeDrillFilter={drillFilter}
                  onSelectDrillFilter={handleSelectDrillFilter}
                  onOpenMappingDrawer={openMappingDrawer}
                />

                {/* 8. 桑基图点击联动的持仓与现金穿透式明细表 */}
                <LinkedHoldingsDetailCard
                  drillFilter={drillFilter}
                  onClearDrillFilter={() => setDrillFilter(null)}
                  onOpenMappingDrawer={openMappingDrawer}
                  onJumpToAccounts={() => setActiveView("accounts")}
                />
              </div>
            )}

            {activeView === "workbench" && <CategoryMappingWorkbench />}

            {activeView === "accounts" && <AccountsControllerPanel />}
          </>
        )}
      </main>

      <BottomTabBar activeTab={mobileTab} onChangeTab={setMobileTab} />

      <MappingWorkbenchDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        initialCategoryFilterId={drawerCategoryId}
      />
    </div>
  );
}

export default function App() {
  return (
    <AppPreferencesProvider>
      <WorkspaceShell />
    </AppPreferencesProvider>
  );
}
