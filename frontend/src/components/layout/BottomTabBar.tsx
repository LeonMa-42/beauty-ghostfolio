import { BarChart3, Layers, LayoutDashboard, SearchCode } from "lucide-react";
import { useAppPreferences } from "@/contexts/AppPreferencesContext";
import { cn } from "@/lib/utils";

export type MobileTabKey = "overview" | "review" | "lookthrough" | "categories";

interface BottomTabBarProps {
  activeTab: MobileTabKey;
  onChangeTab: (tab: MobileTabKey) => void;
}

const MOBILE_TABS: Array<{
  key: MobileTabKey;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { key: "overview", label: "总览", icon: LayoutDashboard },
  { key: "review", label: "复盘", icon: BarChart3 },
  { key: "lookthrough", label: "穿透", icon: SearchCode },
  { key: "categories", label: "分类", icon: Layers },
];

export function BottomTabBar({ activeTab, onChangeTab }: BottomTabBarProps) {
  const { syncStatus } = useAppPreferences();
  const unmappedCount = syncStatus?.unmapped_symbol_count ?? 0;

  return (
    <nav
      aria-label="移动端底部导航"
      className="md:hidden fixed inset-x-0 bottom-0 z-40 bg-[#FFFFFF]/95 backdrop-blur-md border-t border-[#E6E2D8]"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="grid grid-cols-4 h-14">
        {MOBILE_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => {
                onChangeTab(tab.key);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              className={cn(
                "relative flex flex-col items-center justify-center gap-0.5 bg-transparent border-0 cursor-pointer transition-colors",
                active ? "text-[#1C1917]" : "text-[#78716C]"
              )}
            >
              {active && (
                <span className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-[#5B7A68]" />
              )}
              <span className="relative inline-flex">
                <Icon
                  className={cn(
                    "w-5 h-5 transition-transform",
                    active ? "text-[#5B7A68]" : "text-[#78716C]"
                  )}
                />
                {tab.key === "categories" && unmappedCount > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#C27D60] text-[#FFFFFF] text-[10px] font-semibold flex items-center justify-center tabular-nums">
                    {unmappedCount > 99 ? "99+" : unmappedCount}
                  </span>
                )}
              </span>
              <span
                className={cn(
                  "text-[11px] leading-tight",
                  active ? "font-semibold text-[#1C1917]" : "font-normal text-[#78716C]"
                )}
              >
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
