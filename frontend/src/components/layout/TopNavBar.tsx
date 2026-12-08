import {
  ArrowUpDown,
  ChevronDown,
  Eye,
  EyeOff,
  Layers,
  RefreshCw,
  Users,
} from "lucide-react";
import { useAppPreferences } from "@/contexts/AppPreferencesContext";
import { useIsMobile } from "@/hooks/useIsMobile";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type ActiveWorkspaceView = "dashboard" | "workbench" | "accounts";

interface TopNavBarProps {
  activeView: ActiveWorkspaceView;
  onChangeView: (view: ActiveWorkspaceView) => void;
}

export function TopNavBar({ activeView, onChangeView }: TopNavBarProps) {
  const isMobile = useIsMobile();
  const {
    controllerId,
    setControllerId,
    controllers,
    privacyMode,
    togglePrivacyMode,
    colorHabit,
    toggleColorHabit,
    semanticColors,
    isSyncing,
    syncStatus,
    triggerManualSync,
  } = useAppPreferences();

  const perspectiveOptions = [
    { id: "all", name: "家庭全景", color: "#1C1917" },
    ...controllers.map((c) => ({
      id: String(c.id),
      name: c.name,
      color: c.color,
    })),
  ];

  const activePerspective =
    perspectiveOptions.find((p) => p.id === controllerId) ||
    perspectiveOptions[0];
  const unmappedCount = syncStatus?.unmapped_symbol_count ?? 0;

  // 移动端精简顶栏：左侧紧凑型控制人下拉切换器 + 右侧“隐私模式”与“手动同步”图标按钮
  if (isMobile) {
    return (
      <header
        className="sticky top-0 z-40 bg-[#FBF9F5]/95 backdrop-blur-md border-b border-[#E6E2D8]"
        style={{ paddingTop: "env(safe-area-inset-top)" }}
      >
        <div className="px-4 h-13 flex items-center justify-between gap-3">
          {/* 左侧：紧凑型控制人下拉切换器 */}
          <div className="relative inline-flex items-center min-w-0">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0 absolute left-3 pointer-events-none"
              style={{ backgroundColor: activePerspective?.color || "#1C1917" }}
            />
            <select
              value={controllerId}
              onChange={(e) => setControllerId(e.target.value)}
              aria-label="切换全局控制人视角"
              className="appearance-none h-9 pl-7 pr-8 rounded-full bg-[#FFFFFF] border border-[#E6E2D8] text-xs font-medium text-[#1C1917] outline-none focus:border-[#5B7A68] max-w-[180px] truncate"
            >
              {perspectiveOptions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-[#78716C] absolute right-2.5 pointer-events-none" />
          </div>

          {/* 右侧：隐私模式 & 手动同步图标按钮 */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={togglePrivacyMode}
              title={privacyMode ? "关闭隐私模式" : "开启隐私模式"}
              aria-label="切换隐私模式"
              className={cn(
                "w-9 h-9 rounded-full border flex items-center justify-center cursor-pointer transition-colors",
                privacyMode
                  ? "bg-[#F9ECE8] border-[#EED3CA] text-[#C27D60]"
                  : "bg-[#FFFFFF] border-[#E6E2D8] text-[#78716C]"
              )}
            >
              {privacyMode ? (
                <EyeOff className="w-4 h-4" />
              ) : (
                <Eye className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              disabled={isSyncing}
              onClick={() => {
                triggerManualSync().catch(() => {});
              }}
              title="手动同步 Ghostfolio 数据"
              aria-label="手动同步数据"
              className="w-9 h-9 rounded-full bg-[#1C1917] text-[#FBF9F5] border border-[#1C1917] flex items-center justify-center cursor-pointer disabled:opacity-60"
            >
              <RefreshCw
                className={cn("w-4 h-4", isSyncing && "animate-spin")}
              />
            </button>
          </div>
        </div>
      </header>
    );
  }

  return (
    <header className="sticky top-0 z-40 bg-[#FBF9F5]/92 backdrop-blur-md border-b border-[#E6E2D8]">
      <div className="max-w-[1400px] mx-auto px-5 md:px-8 py-3.5 flex flex-wrap items-center justify-between gap-4">
        {/* 左侧：杂志感品牌标题与副导航 */}
        <div className="flex items-center gap-6">
          <button
            type="button"
            onClick={() => onChangeView("dashboard")}
            className="text-left group cursor-pointer bg-transparent border-0 p-0"
          >
            <div className="flex items-baseline gap-2">
              <span className="font-editorial text-xl font-semibold tracking-tight text-[#1C1917]">
                Beauty Ghostfolio
              </span>
              <span className="hidden sm:inline text-[11px] uppercase tracking-[0.14em] text-[#78716C]">
                Family Office
              </span>
            </div>
          </button>

          {/* 模块视图导航 */}
          <nav className="hidden md:flex items-center gap-1">
            <button
              type="button"
              onClick={() => onChangeView("dashboard")}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer border-0",
                activeView === "dashboard"
                  ? "bg-[#F5F2EB] text-[#1C1917]"
                  : "bg-transparent text-[#78716C] hover:text-[#1C1917]"
              )}
            >
              全景看板
            </button>
            <button
              type="button"
              onClick={() => onChangeView("workbench")}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer border-0 inline-flex items-center gap-1.5",
                activeView === "workbench"
                  ? "bg-[#F5F2EB] text-[#1C1917]"
                  : "bg-transparent text-[#78716C] hover:text-[#1C1917]"
              )}
            >
              <Layers className="w-3.5 h-3.5" />
              分类映射台
              {unmappedCount > 0 && (
                <span className="inline-flex items-center justify-center rounded-full bg-[#F7EFE1] border border-[#E5D3B3] text-[#8E6B32] px-1.5 text-[10px] tabular-nums">
                  {unmappedCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => onChangeView("accounts")}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer border-0 inline-flex items-center gap-1.5",
                activeView === "accounts"
                  ? "bg-[#F5F2EB] text-[#1C1917]"
                  : "bg-transparent text-[#78716C] hover:text-[#1C1917]"
              )}
            >
              <Users className="w-3.5 h-3.5" />
              账户归属
            </button>
          </nav>
        </div>

        {/* 正中显眼位置：苹果风格分段视角切换器（Global Perspective Switcher） */}
        <div
          role="tablist"
          aria-label="全局控制人视角切换"
          className="order-3 md:order-2 w-full md:w-auto overflow-x-auto flex items-center gap-1 p-1 rounded-full bg-[#F5F2EB] border border-[#E6E2D8]"
        >
          {perspectiveOptions.map((item) => {
            const active = controllerId === item.id;
            return (
              <button
                key={item.id}
                role="tab"
                aria-selected={active}
                type="button"
                onClick={() => setControllerId(item.id)}
                className={cn(
                  "flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-all cursor-pointer border",
                  active
                    ? "bg-[#FFFFFF] text-[#1C1917] border-[#E6E2D8]"
                    : "bg-transparent text-[#78716C] border-transparent hover:text-[#1C1917]"
                )}
              >
                {item.id !== "all" && (
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: item.color }}
                  />
                )}
                <span>{item.name}</span>
              </button>
            );
          })}
        </div>

        {/* 右侧工具组：隐私模式、涨跌色切换、手动同步 */}
        <div className="order-2 md:order-3 flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={togglePrivacyMode}
            title={
              privacyMode
                ? "关闭隐私模式（显示金额）"
                : "开启隐私模式（隐藏金额）"
            }
            aria-label="切换隐私模式"
          >
            {privacyMode ? (
              <EyeOff className="w-3.5 h-3.5 text-[#C27D60]" />
            ) : (
              <Eye className="w-3.5 h-3.5 text-[#78716C]" />
            )}
            <span className="hidden sm:inline">
              {privacyMode ? "已脱敏" : "隐私"}
            </span>
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={toggleColorHabit}
            title="切换市场涨跌配色习惯"
          >
            <span className="inline-flex items-center gap-1">
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: semanticColors.profit }}
              />
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: semanticColors.loss }}
              />
            </span>
            <ArrowUpDown className="w-3 h-3 text-[#78716C]" />
            <span className="hidden xl:inline">
              {colorHabit === "cn" ? "红涨绿跌" : "绿涨红跌"}
            </span>
          </Button>

          <Button
            variant="default"
            size="sm"
            disabled={isSyncing}
            onClick={() => {
              triggerManualSync().catch(() => {});
            }}
          >
            <RefreshCw
              className={cn("w-3.5 h-3.5", isSyncing && "animate-spin")}
            />
            <span>{isSyncing ? "同步中..." : "同步数据"}</span>
          </Button>
        </div>
      </div>
    </header>
  );
}
