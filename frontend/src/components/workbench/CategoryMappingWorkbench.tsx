import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  GripVertical,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { categoriesApi, mappingsApi } from "@/lib/api";
import { useAppPreferences } from "@/contexts/AppPreferencesContext";
import { useIsMobile } from "@/hooks/useIsMobile";
import { MORANDI_PALETTE } from "@/lib/echartsTheme";
import { Badge, Switch } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  ResponsiveDrawer,
} from "@/components/ui/drawer";
import { cn, formatMoney, formatPct } from "@/lib/utils";
import type { CategoryNode, HoldingMappingItem } from "@/types/api";

interface CategoryMappingWorkbenchProps {
  initialCategoryFilterId?: number | "unmapped" | null;
  compactDrawerMode?: boolean;
}

export function CategoryMappingWorkbench({
  initialCategoryFilterId = null,
  compactDrawerMode = false,
}: CategoryMappingWorkbenchProps) {
  const { controllerId, privacyMode, dataVersion, bumpDataVersion, reloadControllers } =
    useAppPreferences();
  const isMobile = useIsMobile();

  // 移动端点击持仓卡片弹出底部 Drawer 快速归类
  const [mobileEditingHolding, setMobileEditingHolding] =
    useState<HoldingMappingItem | null>(null);

  const [tree, setTree] = useState<CategoryNode[]>([]);
  const [holdings, setHoldings] = useState<HoldingMappingItem[]>([]);
  const [unmappedCount, setUnmappedCount] = useState(0);
  const [totalSymbols, setTotalSymbols] = useState(0);
  const [loading, setLoading] = useState(true);

  // 顶部与树筛选状态
  const [unmappedOnly, setUnmappedOnly] = useState(false);
  const [selectedCatFilter, setSelectedCatFilter] = useState<number | "unmapped" | null>(
    initialCategoryFilterId
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [collapsedIds, setCollapsedIds] = useState<Record<number, boolean>>({});

  // 新建与编辑分类状态
  const [addingParentId, setAddingParentId] = useState<number | "root" | null>(null);
  const [newCatName, setNewCatName] = useState("");
  const [newCatColor, setNewCatColor] = useState<string>(MORANDI_PALETTE[0]);
  const [newCatTarget, setNewCatTarget] = useState<string>("0");

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState("");
  const [editTarget, setEditTarget] = useState("0");

  // 拖拽排序状态
  const [draggingNode, setDraggingNode] = useState<{
    id: number;
    parentId: number | null;
  } | null>(null);
  const [dragOverId, setDragOverId] = useState<number | null>(null);

  // 单行保存反馈状态
  const [savingMap, setSavingMap] = useState<Record<string, "saving" | "saved">>({});

  useEffect(() => {
    if (initialCategoryFilterId !== undefined) {
      setSelectedCatFilter(initialCategoryFilterId);
      if (initialCategoryFilterId === "unmapped") {
        setUnmappedOnly(true);
      }
    }
  }, [initialCategoryFilterId]);

  const loadWorkbenchData = useCallback(async () => {
    setLoading(true);
    try {
      const [treeData, mappingData] = await Promise.all([
        categoriesApi.getTree(controllerId),
        mappingsApi.listHoldings(false, controllerId),
      ]);
      setTree(treeData);
      setHoldings(mappingData.items);
      setUnmappedCount(mappingData.unmapped_count);
      setTotalSymbols(mappingData.total_symbols);
    } finally {
      setLoading(false);
    }
  }, [controllerId]);

  useEffect(() => {
    loadWorkbenchData().catch(() => {});
  }, [loadWorkbenchData, dataVersion]);

  const toggleCollapse = (id: number) => {
    setCollapsedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const totalRootTargetWeight = useMemo(
    () => tree.reduce((acc, r) => acc + (r.target_weight || 0), 0),
    [tree]
  );

  // 右侧持仓过滤
  const filteredHoldings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return holdings.filter((item) => {
      if (unmappedOnly && item.is_mapped) return false;
      if (selectedCatFilter === "unmapped" && item.is_mapped) return false;
      if (
        typeof selectedCatFilter === "number" &&
        item.category_id !== selectedCatFilter &&
        item.parent_category_id !== selectedCatFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.symbol.toLowerCase().includes(q) ||
        item.clean_symbol.toLowerCase().includes(q) ||
        item.accounts.some((a) => a.toLowerCase().includes(q)) ||
        item.platforms.some((p) => p.toLowerCase().includes(q))
      );
    });
  }, [holdings, unmappedOnly, selectedCatFilter, searchQuery]);

  // --- 分类树增删改与拖拽排序 ---
  const openCreateForm = (parentId: number | "root") => {
    setAddingParentId(parentId);
    setNewCatName("");
    const parentNode =
      parentId === "root" ? null : tree.find((r) => r.id === parentId) || null;
    setNewCatColor(
      parentNode
        ? parentNode.color
        : MORANDI_PALETTE[tree.length % MORANDI_PALETTE.length]
    );
    setNewCatTarget("0");
    if (typeof parentId === "number") {
      setCollapsedIds((prev) => ({ ...prev, [parentId]: false }));
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCatName.trim();
    if (!trimmed || addingParentId === null) return;
    const parentId = addingParentId === "root" ? null : addingParentId;
    const siblingsCount =
      parentId === null
        ? tree.length
        : tree.find((r) => r.id === parentId)?.children.length ?? 0;

    await categoriesApi.create({
      parent_id: parentId,
      name: trimmed,
      color: newCatColor,
      target_weight: Math.max(0, Math.min(100, Number(newCatTarget) || 0)),
      sort_order: siblingsCount + 1,
    });
    setAddingParentId(null);
    await loadWorkbenchData();
    bumpDataVersion();
  };

  const startEditCategory = (node: CategoryNode) => {
    setEditingId(node.id);
    setEditName(node.name);
    setEditColor(node.color);
    setEditTarget(String(node.target_weight ?? 0));
  };

  const handleSaveEditCategory = async (nodeId: number) => {
    const trimmed = editName.trim();
    if (!trimmed) return;
    await categoriesApi.update(nodeId, {
      name: trimmed,
      color: editColor,
      target_weight: Math.max(0, Math.min(100, Number(editTarget) || 0)),
    });
    setEditingId(null);
    await loadWorkbenchData();
    bumpDataVersion();
  };

  const handleDeleteCategory = async (node: CategoryNode) => {
    const msg =
      node.level === 1
        ? `确认删除一级大类「${node.name}」及其所有二级细分？已映射的持仓将回到“待归类”状态。`
        : `确认删除二级分类「${node.name}」？已映射的持仓将回到“待归类”状态。`;
    if (!window.confirm(msg)) return;
    await categoriesApi.remove(node.id);
    if (selectedCatFilter === node.id) setSelectedCatFilter(null);
    await Promise.all([loadWorkbenchData(), reloadControllers()]);
    bumpDataVersion();
  };

  const handleDropReorder = async (targetNode: CategoryNode) => {
    setDragOverId(null);
    if (!draggingNode || draggingNode.id === targetNode.id) return;

    // 仅允许同层级排序（一级对一级，或二级在同父级/跨一级父级间移动）
    if (draggingNode.parentId === null && targetNode.parent_id === null) {
      const nextRoots = [...tree];
      const fromIdx = nextRoots.findIndex((r) => r.id === draggingNode.id);
      const toIdx = nextRoots.findIndex((r) => r.id === targetNode.id);
      if (fromIdx < 0 || toIdx < 0) return;
      const [moved] = nextRoots.splice(fromIdx, 1);
      nextRoots.splice(toIdx, 0, moved);
      setTree(nextRoots);
      await categoriesApi.reorder(
        nextRoots.map((r, idx) => ({ id: r.id, parent_id: null, sort_order: idx + 1 }))
      );
      bumpDataVersion();
    } else if (draggingNode.parentId !== null) {
      // 二级分类拖到另一个二级分类位置，或直接拖到某个一级分类头下
      const targetParentId =
        targetNode.parent_id === null ? targetNode.id : targetNode.parent_id;
      const sourceRoot = tree.find((r) => r.id === draggingNode.parentId);
      const destRoot = tree.find((r) => r.id === targetParentId);
      if (!sourceRoot || !destRoot) return;

      const movingItem = sourceRoot.children.find((c) => c.id === draggingNode.id);
      if (!movingItem) return;

      const reorderPayload: Array<{ id: number; parent_id: number | null; sort_order: number }> =
        [];

      if (sourceRoot.id === destRoot.id) {
        const nextChildren = [...destRoot.children];
        const fromIdx = nextChildren.findIndex((c) => c.id === draggingNode.id);
        const toIdx = nextChildren.findIndex((c) => c.id === targetNode.id);
        if (fromIdx < 0) return;
        const [removed] = nextChildren.splice(fromIdx, 1);
        nextChildren.splice(toIdx >= 0 ? toIdx : nextChildren.length, 0, removed);
        nextChildren.forEach((c, idx) => {
          reorderPayload.push({ id: c.id, parent_id: destRoot.id, sort_order: idx + 1 });
        });
      } else {
        const nextSource = sourceRoot.children.filter((c) => c.id !== draggingNode.id);
        const nextDest = [...destRoot.children];
        const toIdx = nextDest.findIndex((c) => c.id === targetNode.id);
        nextDest.splice(toIdx >= 0 ? toIdx : nextDest.length, 0, {
          ...movingItem,
          parent_id: destRoot.id,
        });
        nextSource.forEach((c, idx) => {
          reorderPayload.push({ id: c.id, parent_id: sourceRoot.id, sort_order: idx + 1 });
        });
        nextDest.forEach((c, idx) => {
          reorderPayload.push({ id: c.id, parent_id: destRoot.id, sort_order: idx + 1 });
        });
      }

      await categoriesApi.reorder(reorderPayload);
      await loadWorkbenchData();
      bumpDataVersion();
    }
    setDraggingNode(null);
  };

  // --- 右侧单行实时指定分类 ---
  const handleSelectHoldingCategory = async (symbol: string, rawCatId: string) => {
    const categoryId = rawCatId ? Number(rawCatId) : null;
    setSavingMap((prev) => ({ ...prev, [symbol]: "saving" }));
    try {
      await mappingsApi.updateHolding(symbol, { category_id: categoryId });
      await reloadControllers();
      bumpDataVersion();
      setSavingMap((prev) => ({ ...prev, [symbol]: "saved" }));
      window.setTimeout(() => {
        setSavingMap((prev) => {
          const copy = { ...prev };
          delete copy[symbol];
          return copy;
        });
      }, 1500);
    } catch {
      setSavingMap((prev) => {
        const copy = { ...prev };
        delete copy[symbol];
        return copy;
      });
    }
  };

  const selectedCategoryName = useMemo(() => {
    if (selectedCatFilter === "unmapped") return "待归类标的";
    if (typeof selectedCatFilter === "number") {
      for (const r of tree) {
        if (r.id === selectedCatFilter) return r.name;
        const ch = r.children.find((c) => c.id === selectedCatFilter);
        if (ch) return `${r.name} / ${ch.name}`;
      }
    }
    return null;
  }, [selectedCatFilter, tree]);

  return (
    <div className="space-y-5">
      {/* 顶部状态栏：柔和暖沙黄/琥珀色待归类提示 + 仅看未归类开关 */}
      <Card
        subtle
        className={cn(
          "flex flex-wrap items-center justify-between gap-4",
          compactDrawerMode && "py-4 px-5"
        )}
      >
        <div className="flex flex-wrap items-center gap-3">
          {unmappedCount > 0 ? (
            <Badge variant="amber" className="px-3 py-1 text-xs">
              <Sparkles className="w-3.5 h-3.5" />
              当前有 <strong className="font-semibold">{unmappedCount}</strong> / {totalSymbols}{" "}
              只持仓处于「待归类」状态
            </Badge>
          ) : (
            <Badge variant="sage" className="px-3 py-1 text-xs">
              <Check className="w-3.5 h-3.5" />
              全部 {totalSymbols} 只持仓标的已完成底层分类映射
            </Badge>
          )}

          <span className="text-xs text-[#78716C] tabular-nums">
            一级大类目标配比合计：
            <strong
              className={cn(
                "ml-1 font-medium",
                Math.abs(totalRootTargetWeight - 100) < 0.05
                  ? "text-[#5B7A68]"
                  : "text-[#C27D60]"
              )}
            >
              {formatPct(totalRootTargetWeight, { signed: false, decimals: 1 })}
            </strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1C1917] cursor-pointer select-none">
            <Switch
              checked={unmappedOnly}
              onCheckedChange={(checked) => {
                setUnmappedOnly(checked);
                if (checked && selectedCatFilter !== null) {
                  setSelectedCatFilter(null);
                }
              }}
            />
            <span>仅看未归类</span>
          </label>
        </div>
      </Card>

      {/* 核心工作区：移动端为“顶部横向分类胶囊 + 持仓卡片列表 + 底部快速归类 Drawer”；桌面端保持左树右表 */}
      {isMobile ? (
        <div className="space-y-3.5">
          {/* 顶部横向滚动分类胶囊 */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5 -mx-0.5 px-0.5">
            <button
              type="button"
              onClick={() => {
                setUnmappedOnly(false);
                setSelectedCatFilter(null);
              }}
              className={cn(
                "shrink-0 px-3 py-1.5 rounded-full text-xs font-medium border cursor-pointer transition-colors",
                !unmappedOnly && selectedCatFilter === null
                  ? "bg-[#1C1917] text-[#FBF9F5] border-[#1C1917]"
                  : "bg-[#FFFFFF] text-[#78716C] border-[#E6E2D8]"
              )}
            >
              全部 ({totalSymbols})
            </button>

            {unmappedCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setUnmappedOnly(false);
                  setSelectedCatFilter("unmapped");
                }}
                className={cn(
                  "shrink-0 px-3 py-1.5 rounded-full text-xs font-medium border cursor-pointer transition-colors tabular-nums",
                  selectedCatFilter === "unmapped" || unmappedOnly
                    ? "bg-[#C27D60] text-[#FFFFFF] border-[#C27D60]"
                    : "bg-[#F7EFE1] text-[#8E6B32] border-[#E5D3B3]"
                )}
              >
                待归类 ({unmappedCount})
              </button>
            )}

            {tree.map((root) => {
              const active =
                !unmappedOnly &&
                (selectedCatFilter === root.id ||
                  root.children.some((c) => c.id === selectedCatFilter));
              return (
                <button
                  key={root.id}
                  type="button"
                  onClick={() => {
                    setUnmappedOnly(false);
                    setSelectedCatFilter(
                      selectedCatFilter === root.id ? null : root.id
                    );
                  }}
                  className={cn(
                    "shrink-0 px-3 py-1.5 rounded-full text-xs font-medium border cursor-pointer transition-colors inline-flex items-center gap-1.5 tabular-nums",
                    active
                      ? "bg-[#1C1917] text-[#FBF9F5] border-[#1C1917]"
                      : "bg-[#FFFFFF] text-[#1C1917] border-[#E6E2D8]"
                  )}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: root.color }}
                  />
                  <span>{root.name}</span>
                  <span className="opacity-70 text-[11px]">
                    {root.actual_weight.toFixed(0)}%
                  </span>
                </button>
              );
            })}
          </div>

          {/* 移动端搜索框 */}
          <div className="relative">
            <Search className="w-4 h-4 text-[#78716C] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索基金/股票名称、代码、账户..."
              className="h-10 pl-9 pr-3 w-full rounded-xl bg-[#FFFFFF] border border-[#E6E2D8] text-xs text-[#1C1917] outline-none focus:border-[#5B7A68]"
            />
          </div>

          {/* 移动端持仓卡片列表 */}
          {loading && holdings.length === 0 ? (
            <Card className="py-10 text-center text-xs text-[#78716C]">
              正在加载持仓标的列表...
            </Card>
          ) : filteredHoldings.length === 0 ? (
            <Card className="py-10 text-center text-xs text-[#78716C]">
              {unmappedOnly
                ? "当前视角下没有未归类的持仓标的"
                : "未找到匹配的持仓标的"}
            </Card>
          ) : (
            <div className="space-y-2.5">
              {filteredHoldings.map((item) => {
                const saveState = savingMap[item.symbol];
                return (
                  <button
                    key={item.symbol}
                    type="button"
                    onClick={() => setMobileEditingHolding(item)}
                    className="w-full text-left rounded-2xl border border-[#E6E2D8] bg-[#FFFFFF] p-4 space-y-2.5 active:bg-[#F5F2EB] transition-colors cursor-pointer block"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-medium text-sm text-[#1C1917] leading-snug truncate">
                          {item.name}
                        </div>
                        <div className="text-[11px] text-[#78716C] tabular-nums mt-0.5">
                          {item.clean_symbol} · {item.currency}
                        </div>
                      </div>
                      <div className="text-right tabular-nums shrink-0">
                        <div className="text-sm font-semibold text-[#1C1917]">
                          {formatMoney(item.total_value_in_base, {
                            privacy: privacyMode,
                          })}
                        </div>
                        {saveState === "saved" && (
                          <div className="text-[10px] text-[#5B7A68] inline-flex items-center gap-0.5 mt-0.5">
                            <Check className="w-3 h-3" />
                            已保存
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E6E2D8]/60">
                      <div className="flex flex-wrap gap-1 min-w-0">
                        {item.accounts.slice(0, 2).map((accName) => (
                          <span
                            key={accName}
                            className="inline-block rounded-md bg-[#F5F2EB] border border-[#E6E2D8] px-2 py-0.5 text-[10px] text-[#78716C] truncate max-w-[110px]"
                          >
                            {accName}
                          </span>
                        ))}
                        {item.accounts.length > 2 && (
                          <span className="text-[10px] text-[#A8A29E] self-center">
                            +{item.accounts.length - 2}
                          </span>
                        )}
                      </div>

                      <span
                        className={cn(
                          "shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border",
                          item.is_mapped
                            ? "bg-[#FBF9F5] border-[#E6E2D8] text-[#1C1917]"
                            : "bg-[#F7EFE1] border-[#E5D3B3] text-[#8E6B32]"
                        )}
                      >
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{
                            backgroundColor: item.is_mapped
                              ? item.category_color
                              : "#D4B483",
                          }}
                        />
                        <span>
                          {item.is_mapped ? item.category_name : "点击归类"}
                        </span>
                        <ChevronRight className="w-3 h-3 text-[#A8A29E]" />
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* 移动端底部 Drawer 快速归类面板 */}
          <Drawer
            open={!!mobileEditingHolding}
            onOpenChange={(open) => {
              if (!open) setMobileEditingHolding(null);
            }}
          >
            <DrawerContent>
              {mobileEditingHolding && (
                <>
                  <DrawerHeader>
                    <div className="min-w-0 text-left">
                      <DrawerTitle className="truncate">
                        {mobileEditingHolding.name}
                      </DrawerTitle>
                      <DrawerDescription className="tabular-nums">
                        {mobileEditingHolding.clean_symbol} · 市值{" "}
                        {formatMoney(mobileEditingHolding.total_value_in_base, {
                          privacy: privacyMode,
                        })}
                      </DrawerDescription>
                    </div>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => setMobileEditingHolding(null)}
                    >
                      <X className="w-3.5 h-3.5" />
                      关闭
                    </Button>
                  </DrawerHeader>

                  <div className="flex-1 overflow-y-auto p-4 space-y-3">
                    <button
                      type="button"
                      onClick={() => {
                        const sym = mobileEditingHolding.symbol;
                        setMobileEditingHolding(null);
                        handleSelectHoldingCategory(sym, "");
                      }}
                      className={cn(
                        "w-full px-3.5 py-2.5 rounded-xl border text-left text-xs font-medium flex items-center justify-between cursor-pointer transition-colors",
                        !mobileEditingHolding.is_mapped
                          ? "bg-[#F7EFE1] border-[#E5D3B3] text-[#8E6B32]"
                          : "bg-[#FFFFFF] border-[#E6E2D8] text-[#78716C]"
                      )}
                    >
                      <span>— 设为待归类 —</span>
                      {!mobileEditingHolding.is_mapped && (
                        <Check className="w-4 h-4 text-[#8E6B32]" />
                      )}
                    </button>

                    {tree.map((root) => (
                      <div
                        key={root.id}
                        className="rounded-xl border border-[#E6E2D8] bg-[#FFFFFF] overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            const sym = mobileEditingHolding.symbol;
                            setMobileEditingHolding(null);
                            handleSelectHoldingCategory(sym, String(root.id));
                          }}
                          className={cn(
                            "w-full px-3.5 py-2.5 text-left text-xs font-semibold flex items-center justify-between cursor-pointer border-0 transition-colors",
                            mobileEditingHolding.category_id === root.id
                              ? "bg-[#ECF2EE] text-[#1C1917]"
                              : "bg-[#F5F2EB] text-[#1C1917]"
                          )}
                        >
                          <span className="inline-flex items-center gap-2">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: root.color }}
                            />
                            {root.name}（直接归入大类）
                          </span>
                          {mobileEditingHolding.category_id === root.id && (
                            <Check className="w-4 h-4 text-[#5B7A68]" />
                          )}
                        </button>

                        {root.children.length > 0 && (
                          <div className="divide-y divide-[#E6E2D8]/60">
                            {root.children.map((ch) => {
                              const isCurrent =
                                mobileEditingHolding.category_id === ch.id;
                              return (
                                <button
                                  key={ch.id}
                                  type="button"
                                  onClick={() => {
                                    const sym = mobileEditingHolding.symbol;
                                    setMobileEditingHolding(null);
                                    handleSelectHoldingCategory(
                                      sym,
                                      String(ch.id)
                                    );
                                  }}
                                  className={cn(
                                    "w-full pl-7 pr-3.5 py-2.5 text-left text-xs flex items-center justify-between cursor-pointer border-0 transition-colors",
                                    isCurrent
                                      ? "bg-[#ECF2EE]/70 font-medium text-[#1C1917]"
                                      : "bg-[#FFFFFF] text-[#1C1917]"
                                  )}
                                >
                                  <span className="inline-flex items-center gap-2">
                                    <span
                                      className="w-2 h-2 rounded-full shrink-0"
                                      style={{ backgroundColor: ch.color }}
                                    />
                                    {ch.name}
                                  </span>
                                  {isCurrent && (
                                    <Check className="w-4 h-4 text-[#5B7A68]" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </DrawerContent>
          </Drawer>
        </div>
      ) : (
      /* 桌面端：左树右表核心工作区 */
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* 左侧：可折叠两级自定义分类树 */}
        <Card className="lg:col-span-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#E6E2D8]">
            <div>
              <h3 className="font-editorial text-lg font-medium text-[#1C1917] m-0">
                底层资产两级分类树
              </h3>
              <p className="text-xs text-[#78716C] mt-0.5 mb-0">
                支持拖拽排序、色点配置与目标占比管理；点击类目可筛选右侧持仓
              </p>
            </div>
            <Button variant="outline" size="xs" onClick={() => openCreateForm("root")}>
              <FolderPlus className="w-3.5 h-3.5" />
              新建大类
            </Button>
          </div>

          {addingParentId === "root" && (
            <form
              onSubmit={handleCreateCategory}
              className="rounded-xl border border-[#E6E2D8] bg-[#F5F2EB] p-3.5 space-y-3"
            >
              <div className="text-xs font-medium text-[#1C1917]">新建一级资产大类</div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="如：海外房产、另类投资"
                  autoFocus
                  className="flex-1 min-w-[130px] h-8 px-2.5 rounded-lg bg-[#FFFFFF] border border-[#E6E2D8] text-xs outline-none focus:border-[#5B7A68]"
                />
                <div className="flex items-center gap-1 text-xs text-[#78716C]">
                  <span>目标%</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={newCatTarget}
                    onChange={(e) => setNewCatTarget(e.target.value)}
                    className="w-14 h-8 px-2 rounded-lg bg-[#FFFFFF] border border-[#E6E2D8] text-xs tabular-nums text-right outline-none"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {MORANDI_PALETTE.slice(0, 6).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setNewCatColor(c)}
                      className={cn(
                        "w-4 h-4 rounded-full cursor-pointer border transition-transform",
                        newCatColor === c ? "scale-125 border-[#1C1917]" : "border-transparent"
                      )}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => setAddingParentId(null)}
                  >
                    取消
                  </Button>
                  <Button type="submit" size="xs">
                    创建
                  </Button>
                </div>
              </div>
            </form>
          )}

          <div className="space-y-2.5">
            {tree.map((root) => {
              const isCollapsed = !!collapsedIds[root.id];
              const isSelectedRoot = selectedCatFilter === root.id;
              const isEditingRoot = editingId === root.id;

              return (
                <div
                  key={root.id}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverId(root.id);
                  }}
                  onDragLeave={() => setDragOverId(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleDropReorder(root);
                  }}
                  className={cn(
                    "rounded-xl border transition-colors",
                    dragOverId === root.id
                      ? "border-[#5B7A68] bg-[#ECF2EE]/50"
                      : "border-[#E6E2D8] bg-[#FBF9F5]"
                  )}
                >
                  {/* 一级分类行 */}
                  <div
                    draggable={!isEditingRoot}
                    onDragStart={() =>
                      setDraggingNode({ id: root.id, parentId: null })
                    }
                    onDragEnd={() => {
                      setDraggingNode(null);
                      setDragOverId(null);
                    }}
                    className={cn(
                      "p-3 flex items-center justify-between gap-2 rounded-t-xl group",
                      isSelectedRoot && "bg-[#F5F2EB]"
                    )}
                  >
                    {isEditingRoot ? (
                      <div className="w-full space-y-2.5">
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="flex-1 h-7 px-2 rounded bg-[#FFFFFF] border border-[#E6E2D8] text-xs"
                          />
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={editTarget}
                            onChange={(e) => setEditTarget(e.target.value)}
                            className="w-14 h-7 px-2 rounded bg-[#FFFFFF] border border-[#E6E2D8] text-xs text-right tabular-nums"
                            title="目标占比 %"
                          />
                          <span className="text-xs text-[#78716C]">%</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5">
                            {MORANDI_PALETTE.slice(0, 6).map((c) => (
                              <button
                                key={c}
                                type="button"
                                onClick={() => setEditColor(c)}
                                className={cn(
                                  "w-4 h-4 rounded-full cursor-pointer border",
                                  editColor === c
                                    ? "scale-125 border-[#1C1917]"
                                    : "border-transparent"
                                )}
                                style={{ backgroundColor: c }}
                              />
                            ))}
                          </div>
                          <div className="flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => setEditingId(null)}
                            >
                              <X className="w-3.5 h-3.5" />
                            </Button>
                            <Button
                              size="xs"
                              onClick={() => handleSaveEditCategory(root.id)}
                            >
                              <Check className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center gap-1.5 min-w-0">
                          <GripVertical className="w-3.5 h-3.5 text-[#A8A29E] cursor-grab shrink-0" />
                          <button
                            type="button"
                            onClick={() => toggleCollapse(root.id)}
                            className="p-0.5 rounded hover:bg-[#EFECE3] text-[#78716C] cursor-pointer bg-transparent border-0"
                          >
                            {isCollapsed ? (
                              <ChevronRight className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: root.color }}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setUnmappedOnly(false);
                              setSelectedCatFilter(
                                isSelectedRoot ? null : root.id
                              );
                            }}
                            className="font-medium text-sm text-[#1C1917] truncate cursor-pointer bg-transparent border-0 p-0 text-left hover:underline"
                          >
                            {root.name}
                          </button>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] text-[#78716C] tabular-nums">
                            实 {formatPct(root.actual_weight, { signed: false, decimals: 1 })} / 目{" "}
                            {formatPct(root.target_weight, { signed: false, decimals: 0 })}
                          </span>
                          <div className="flex items-center gap-0.5 opacity-80 group-hover:opacity-100">
                            <button
                              type="button"
                              onClick={() => openCreateForm(root.id)}
                              title="添加二级细分"
                              className="p-1 rounded hover:bg-[#EFECE3] text-[#78716C] hover:text-[#1C1917] cursor-pointer bg-transparent border-0"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => startEditCategory(root)}
                              title="编辑分类"
                              className="p-1 rounded hover:bg-[#EFECE3] text-[#78716C] hover:text-[#1C1917] cursor-pointer bg-transparent border-0"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteCategory(root)}
                              title="删除分类"
                              className="p-1 rounded hover:bg-[#F9ECE8] text-[#78716C] hover:text-[#C26D5A] cursor-pointer bg-transparent border-0"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>

                  {/* 新建二级子分类内联表单 */}
                  {addingParentId === root.id && (
                    <form
                      onSubmit={handleCreateCategory}
                      className="mx-3 mb-2.5 p-2.5 rounded-lg border border-[#E6E2D8] bg-[#FFFFFF] space-y-2"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={newCatName}
                          onChange={(e) => setNewCatName(e.target.value)}
                          placeholder={`在「${root.name}」下新建二级细分...`}
                          autoFocus
                          className="flex-1 h-7 px-2 rounded bg-[#FBF9F5] border border-[#E6E2D8] text-xs outline-none"
                        />
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={newCatTarget}
                          onChange={(e) => setNewCatTarget(e.target.value)}
                          className="w-14 h-7 px-2 rounded bg-[#FBF9F5] border border-[#E6E2D8] text-xs text-right tabular-nums"
                          title="目标占比 %"
                        />
                      </div>
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1">
                          {MORANDI_PALETTE.slice(0, 6).map((c) => (
                            <button
                              key={c}
                              type="button"
                              onClick={() => setNewCatColor(c)}
                              className={cn(
                                "w-3.5 h-3.5 rounded-full cursor-pointer border",
                                newCatColor === c
                                  ? "scale-125 border-[#1C1917]"
                                  : "border-transparent"
                              )}
                              style={{ backgroundColor: c }}
                            />
                          ))}
                        </div>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => setAddingParentId(null)}
                          >
                            取消
                          </Button>
                          <Button type="submit" size="xs">
                            添加
                          </Button>
                        </div>
                      </div>
                    </form>
                  )}

                  {/* 二级子分类列表 */}
                  {!isCollapsed && root.children.length > 0 && (
                    <div className="px-3 pb-2.5 pt-1 border-t border-[#E6E2D8]/60 space-y-1">
                      {root.children.map((child) => {
                        const isSelectedChild = selectedCatFilter === child.id;
                        const isEditingChild = editingId === child.id;
                        return (
                          <div
                            key={child.id}
                            draggable={!isEditingChild}
                            onDragStart={(e) => {
                              e.stopPropagation();
                              setDraggingNode({
                                id: child.id,
                                parentId: root.id,
                              });
                            }}
                            onDragOver={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setDragOverId(child.id);
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              handleDropReorder(child);
                            }}
                            className={cn(
                              "pl-5 pr-2 py-1.5 rounded-lg flex items-center justify-between gap-2 group transition-colors",
                              isSelectedChild
                                ? "bg-[#EFECE3]"
                                : "hover:bg-[#F5F2EB]",
                              dragOverId === child.id && "ring-1 ring-[#5B7A68]"
                            )}
                          >
                            {isEditingChild ? (
                              <div className="w-full space-y-2 py-1">
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={editName}
                                    onChange={(e) => setEditName(e.target.value)}
                                    className="flex-1 h-7 px-2 rounded bg-[#FFFFFF] border border-[#E6E2D8] text-xs"
                                  />
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    value={editTarget}
                                    onChange={(e) => setEditTarget(e.target.value)}
                                    className="w-14 h-7 px-2 rounded bg-[#FFFFFF] border border-[#E6E2D8] text-xs text-right tabular-nums"
                                  />
                                </div>
                                <div className="flex items-center justify-between">
                                  <div className="flex items-center gap-1">
                                    {MORANDI_PALETTE.slice(0, 6).map((c) => (
                                      <button
                                        key={c}
                                        type="button"
                                        onClick={() => setEditColor(c)}
                                        className={cn(
                                          "w-3.5 h-3.5 rounded-full cursor-pointer border",
                                          editColor === c
                                            ? "scale-125 border-[#1C1917]"
                                            : "border-transparent"
                                        )}
                                        style={{ backgroundColor: c }}
                                      />
                                    ))}
                                  </div>
                                  <div className="flex items-center gap-1">
                                    <Button
                                      variant="ghost"
                                      size="xs"
                                      onClick={() => setEditingId(null)}
                                    >
                                      <X className="w-3 h-3" />
                                    </Button>
                                    <Button
                                      size="xs"
                                      onClick={() => handleSaveEditCategory(child.id)}
                                    >
                                      <Check className="w-3 h-3" />
                                    </Button>
                                  </div>
                                </div>
                              </div>
                            ) : (
                              <>
                                <div className="flex items-center gap-2 min-w-0">
                                  <GripVertical className="w-3 h-3 text-[#A8A29E] cursor-grab shrink-0" />
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: child.color }}
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setUnmappedOnly(false);
                                      setSelectedCatFilter(
                                        isSelectedChild ? null : child.id
                                      );
                                    }}
                                    className="text-xs text-[#1C1917] truncate cursor-pointer bg-transparent border-0 p-0 text-left hover:underline"
                                  >
                                    {child.name}
                                  </button>
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="text-[11px] text-[#78716C] tabular-nums">
                                    {formatPct(child.actual_weight, {
                                      signed: false,
                                      decimals: 1,
                                    })}{" "}
                                    /{" "}
                                    {formatPct(child.target_weight, {
                                      signed: false,
                                      decimals: 0,
                                    })}
                                  </span>
                                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                                    <button
                                      type="button"
                                      onClick={() => startEditCategory(child)}
                                      className="p-1 rounded hover:bg-[#E6E2D8]/60 text-[#78716C] hover:text-[#1C1917] cursor-pointer bg-transparent border-0"
                                    >
                                      <Pencil className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteCategory(child)}
                                      className="p-1 rounded hover:bg-[#F9ECE8] text-[#78716C] hover:text-[#C26D5A] cursor-pointer bg-transparent border-0"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Card>

        {/* 右侧：持仓标的映射表 */}
        <Card className="lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E6E2D8]">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-editorial text-lg font-medium text-[#1C1917] m-0">
                持仓标的映射列表
              </h3>
              {selectedCategoryName && (
                <Badge variant="neutral" className="gap-1">
                  筛选：{selectedCategoryName}
                  <button
                    type="button"
                    onClick={() => setSelectedCatFilter(null)}
                    className="ml-0.5 cursor-pointer bg-transparent border-0 p-0 text-[#78716C] hover:text-[#1C1917]"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </Badge>
              )}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索基金/股票名称、代码、账户..."
                className="h-8 pl-8 pr-3 w-60 rounded-lg bg-[#FBF9F5] border border-[#E6E2D8] text-xs text-[#1C1917] outline-none focus:border-[#5B7A68]"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] table-fixed text-sm border-collapse">
              <thead>
                <tr className="border-b border-[#E6E2D8] text-xs text-[#78716C]">
                  <th className="py-2.5 px-2.5 text-left font-medium">标的名称 / 代码</th>
                  <th className="w-[116px] py-2.5 px-2.5 text-left font-medium">所属账户 / 平台</th>
                  <th className="w-[104px] py-2.5 px-2.5 text-right font-medium">当前市值</th>
                  <th className="w-[238px] py-2.5 px-2.5 text-left font-medium">指定底层资产分类</th>
                </tr>
              </thead>
              <tbody>
                {loading && holdings.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-12 text-center text-xs text-[#78716C]">
                      正在加载持仓标的列表...
                    </td>
                  </tr>
                ) : filteredHoldings.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-12 text-center text-xs text-[#78716C]">
                      {unmappedOnly
                        ? "当前视角下没有未归类的持仓标的"
                        : "未找到匹配的持仓标的"}
                    </td>
                  </tr>
                ) : (
                  filteredHoldings.map((item) => {
                    const saveState = savingMap[item.symbol];
                    return (
                      <tr
                        key={item.symbol}
                        className="border-b border-[#E6E2D8]/70 hover:bg-[#F5F2EB]/55 transition-colors"
                      >
                        <td className="py-3 px-2.5">
                          <div className="font-medium text-[#1C1917] leading-snug">
                            {item.name}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-[#78716C] tabular-nums">
                            <span>{item.clean_symbol}</span>
                            {item.symbol !== item.clean_symbol && (
                              <span className="text-[#A8A29E]">({item.symbol})</span>
                            )}
                            <span>· {item.currency}</span>
                          </div>
                        </td>

                        <td className="py-3 px-2.5">
                          <div className="flex flex-wrap gap-1">
                            {item.accounts.map((accName) => (
                              <span
                                key={accName}
                                className="inline-block rounded-md bg-[#F5F2EB] border border-[#E6E2D8] px-2 py-0.5 text-[11px] text-[#78716C]"
                              >
                                {accName}
                              </span>
                            ))}
                          </div>
                        </td>

                        <td className="py-3 px-2.5 text-right tabular-nums font-medium text-[#1C1917] whitespace-nowrap">
                          {formatMoney(item.total_value_in_base, {
                            privacy: privacyMode,
                          })}
                        </td>

                        <td className="py-3 px-2.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{
                                backgroundColor: item.is_mapped
                                  ? item.category_color
                                  : "#D4B483",
                              }}
                            />
                            <select
                              value={item.category_id ?? ""}
                              onChange={(e) =>
                                handleSelectHoldingCategory(
                                  item.symbol,
                                  e.target.value
                                )
                              }
                              className={cn(
                                "h-8 w-[152px] shrink-0 px-2 rounded-lg border text-xs outline-none transition-colors truncate",
                                item.is_mapped
                                  ? "bg-[#FFFFFF] border-[#E6E2D8] text-[#1C1917] focus:border-[#5B7A68]"
                                  : "bg-[#F7EFE1]/60 border-[#E5D3B3] text-[#8E6B32]"
                              )}
                            >
                              <option value="">— 待归类 —</option>
                              {tree.map((root) => (
                                <optgroup key={root.id} label={root.name}>
                                  {root.children.map((ch) => (
                                    <option key={ch.id} value={ch.id}>
                                      {ch.name}
                                    </option>
                                  ))}
                                  <option value={root.id}>
                                    {root.name}（直接归入大类）
                                  </option>
                                </optgroup>
                              ))}
                            </select>

                            <span
                              className={cn(
                                "w-[42px] shrink-0 text-[11px] whitespace-nowrap inline-flex items-center gap-0.5 transition-opacity",
                                saveState === "saving"
                                  ? "text-[#78716C] opacity-100"
                                  : saveState === "saved"
                                  ? "text-[#5B7A68] opacity-100"
                                  : "opacity-0 pointer-events-none select-none"
                              )}
                              aria-live="polite"
                            >
                              {saveState === "saving" ? (
                                "保存中"
                              ) : saveState === "saved" ? (
                                <>
                                  <Check className="w-3 h-3 shrink-0" />
                                  已存
                                </>
                              ) : (
                                "\u00A0"
                              )}
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
      )}
    </div>
  );
}

/**
 * 侧滑抽屉 / 移动端底部 Drawer 版底层资产分类映射台
 */
export function MappingWorkbenchDrawer({
  open,
  onClose,
  initialCategoryFilterId = null,
}: {
  open: boolean;
  onClose: () => void;
  initialCategoryFilterId?: number | "unmapped" | null;
}) {
  return (
    <ResponsiveDrawer
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      desktopMaxWidthClass="max-w-[1160px]"
    >
      <div className="px-4 md:px-6 py-3.5 md:py-4 bg-[#FFFFFF] border-b border-[#E6E2D8] flex items-center justify-between gap-4 shrink-0">
        <div>
          <h2 className="font-editorial text-lg md:text-xl font-medium text-[#1C1917] m-0">
            底层资产分类映射台
          </h2>
          <p className="text-xs text-[#78716C] mt-0.5 mb-0">
            维护自定义两级分类树并指定各基金/股票的底层资产归属
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onClose}>
          <X className="w-3.5 h-3.5" />
          关闭
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 md:p-6 [scrollbar-gutter:stable]">
        <CategoryMappingWorkbench
          initialCategoryFilterId={initialCategoryFilterId}
          compactDrawerMode
        />
      </div>
    </ResponsiveDrawer>
  );
}
