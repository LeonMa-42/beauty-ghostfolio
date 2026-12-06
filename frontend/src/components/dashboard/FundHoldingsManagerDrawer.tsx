import { useCallback, useEffect, useState } from "react";
import { Check, RefreshCw, Save, Trash2, X } from "lucide-react";
import { lookthroughApi } from "@/lib/api";
import { useAppPreferences } from "@/contexts/AppPreferencesContext";
import { Badge, Switch } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn, formatMoney, formatPct } from "@/lib/utils";
import type { FundLookthroughSummary, FundUnderlyingItem } from "@/types/api";

interface FundHoldingsManagerDrawerProps {
  open: boolean;
  onClose: () => void;
}

export function FundHoldingsManagerDrawer({
  open,
  onClose,
}: FundHoldingsManagerDrawerProps) {
  const { privacyMode, bumpDataVersion } = useAppPreferences();

  const [funds, setFunds] = useState<FundLookthroughSummary[]>([]);
  const [selectedFundSym, setSelectedFundSym] = useState<string>("");
  const [editorText, setEditorText] = useState<string>("");
  const [reportDate, setReportDate] = useState<string>("");

  const [syncing, setSyncing] = useState(false);
  const [overwriteManual, setOverwriteManual] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadFundsList = useCallback(async () => {
    const list = await lookthroughApi.listFunds();
    const onlyFunds = list.filter((f) => f.is_fund);
    setFunds(onlyFunds);
    setSelectedFundSym((prev) => {
      if (prev && onlyFunds.some((f) => f.fund_symbol === prev)) return prev;
      return onlyFunds[0]?.fund_symbol || "";
    });
  }, []);

  const loadSelectedFundDetail = useCallback(async (sym: string) => {
    if (!sym) {
      setEditorText("");
      setReportDate("");
      return;
    }
    const items: FundUnderlyingItem[] = await lookthroughApi.getFundHoldings(sym);
    setReportDate(items[0]?.report_date || "");
    setEditorText(
      items
        .map((i) => `${i.stock_symbol},${i.stock_name},${i.weight}`)
        .join("\n")
    );
  }, []);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    loadFundsList().catch(() => {});
  }, [open, loadFundsList]);

  useEffect(() => {
    if (!open || !selectedFundSym) return;
    loadSelectedFundDetail(selectedFundSym).catch(() => {});
  }, [open, selectedFundSym, loadSelectedFundDetail]);

  if (!open) return null;

  const selectedMeta = funds.find((f) => f.fund_symbol === selectedFundSym);

  const handleAutoSyncAll = async () => {
    setSyncing(true);
    setFeedback(null);
    try {
      const res = await lookthroughApi.sync([], overwriteManual);
      await loadFundsList();
      if (selectedFundSym) {
        await loadSelectedFundDetail(selectedFundSym);
      }
      bumpDataVersion();
      setFeedback(
        `同步完成：成功拉取 ${res.synced_funds} 只基金，保留手动维护 ${res.skipped_manual_funds} 只`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "自动同步失败");
    } finally {
      setSyncing(false);
    }
  };

  const handleSaveManualCsv = async () => {
    if (!selectedFundSym || !editorText.trim()) return;
    setSaving(true);
    setFeedback(null);
    try {
      const saved = await lookthroughApi.importHoldings({
        fund_symbol: selectedFundSym,
        report_date: reportDate.trim(),
        mode: "replace",
        csv_text: editorText,
      });
      await loadFundsList();
      await loadSelectedFundDetail(selectedFundSym);
      bumpDataVersion();
      setFeedback(`已保存 ${saved.length} 条手动重仓成分（已保护免受自动覆盖）`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "保存失败，请检查每行格式");
    } finally {
      setSaving(false);
    }
  };

  const handleClearFund = async () => {
    if (!selectedFundSym) return;
    if (!window.confirm(`确认清空「${selectedMeta?.fund_name || selectedFundSym}」的成分数据？`)) {
      return;
    }
    await lookthroughApi.clearFundHoldings(selectedFundSym);
    await loadFundsList();
    setEditorText("");
    bumpDataVersion();
    setFeedback("已清空该基金成分记录");
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#1C1917]/30 backdrop-blur-[2px] flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[960px] h-full bg-[#FBF9F5] border-l border-[#E6E2D8] flex flex-col">
        {/* 抽屉顶栏 */}
        <div className="px-6 py-4 bg-[#FFFFFF] border-b border-[#E6E2D8] flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-editorial text-xl font-medium text-[#1C1917] m-0">
              管理基金与 ETF 底层重仓成分
            </h2>
            <p className="text-xs text-[#78716C] mt-0.5 mb-0">
              支持自动拉取最新披露前十大重仓（含联接基金二阶穿透），或手动粘贴 CSV 维护完整比例
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={onClose}>
            <X className="w-3.5 h-3.5" />
            关闭
          </Button>
        </div>

        {/* 同步工具条 */}
        <div className="px-6 py-3 bg-[#F5F2EB] border-b border-[#E6E2D8] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <Button
              size="sm"
              disabled={syncing}
              onClick={handleAutoSyncAll}
            >
              <RefreshCw className={cn("w-3.5 h-3.5", syncing && "animate-spin")} />
              <span>{syncing ? "正在拉取各基金重仓..." : "自动拉取全部基金成分"}</span>
            </Button>

            <label className="inline-flex items-center gap-2 text-xs text-[#78716C] cursor-pointer select-none">
              <Switch
                checked={overwriteManual}
                onCheckedChange={setOverwriteManual}
              />
              <span>允许覆盖手动维护项</span>
            </label>
          </div>

          {feedback && (
            <span className="text-xs text-[#5B7A68] inline-flex items-center gap-1">
              <Check className="w-3.5 h-3.5" />
              {feedback}
            </span>
          )}
        </div>

        {/* 左基金列表 + 右侧成分编辑器 */}
        <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
          <div className="md:col-span-5 rounded-xl border border-[#E6E2D8] bg-[#FFFFFF] divide-y divide-[#E6E2D8] max-h-[640px] overflow-y-auto">
            {funds.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#78716C]">
                当前持仓中暂无基金或 ETF
              </div>
            ) : (
              funds.map((f) => {
                const active = f.fund_symbol === selectedFundSym;
                return (
                  <button
                    key={f.fund_symbol}
                    type="button"
                    onClick={() => setSelectedFundSym(f.fund_symbol)}
                    className={cn(
                      "w-full text-left p-3.5 transition-colors cursor-pointer bg-transparent border-0 block",
                      active ? "bg-[#F5F2EB]" : "hover:bg-[#FBF9F5]"
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-medium text-xs text-[#1C1917] leading-snug">
                        {f.fund_name}
                      </div>
                      <Badge
                        variant={
                          f.source === "manual"
                            ? "amber"
                            : f.stocks_count > 0
                              ? "sage"
                              : "neutral"
                        }
                      >
                        {f.source === "manual"
                          ? "手动"
                          : f.stocks_count > 0
                            ? "自动"
                            : "未穿透"}
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[#78716C] tabular-nums mt-1.5">
                      <span>
                        {f.clean_symbol} · 市值{" "}
                        {formatMoney(f.market_value, {
                          privacy: privacyMode,
                          decimals: 0,
                        })}
                      </span>
                      <span>
                        {f.stocks_count} 股 · 覆盖{" "}
                        {formatPct(f.covered_weight_pct, {
                          signed: false,
                          decimals: 1,
                        })}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="md:col-span-7 rounded-xl border border-[#E6E2D8] bg-[#FFFFFF] p-5 space-y-4">
            {selectedMeta ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#E6E2D8]">
                  <div>
                    <div className="font-medium text-sm text-[#1C1917]">
                      {selectedMeta.fund_name}
                    </div>
                    <div className="text-xs text-[#78716C] tabular-nums mt-0.5">
                      代码：{selectedMeta.fund_symbol} · 已录入权重合计{" "}
                      {formatPct(selectedMeta.covered_weight_pct, {
                        signed: false,
                        decimals: 2,
                      })}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-[#78716C]">
                    <span>披露期：</span>
                    <input
                      type="text"
                      value={reportDate}
                      onChange={(e) => setReportDate(e.target.value)}
                      placeholder="如 2026-09-30"
                      className="h-7 w-28 px-2 rounded bg-[#FBF9F5] border border-[#E6E2D8] text-xs tabular-nums text-[#1C1917] outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs text-[#78716C]">
                    每行一条成分股，格式：
                    <code className="mx-1 px-1.5 py-0.5 rounded bg-[#F5F2EB] text-[#1C1917]">
                      股票代码,公司名称,占净值比例(0-100)
                    </code>
                  </div>
                  <textarea
                    rows={13}
                    value={editorText}
                    onChange={(e) => setEditorText(e.target.value)}
                    placeholder={
                      "NVDA,英伟达,8.50\nAAPL,苹果,7.25\nMSFT,微软,6.40\nAMZN,亚马逊,4.10"
                    }
                    className="w-full rounded-xl bg-[#FBF9F5] border border-[#E6E2D8] p-3.5 text-xs font-mono tabular-nums text-[#1C1917] leading-relaxed outline-none focus:border-[#5B7A68]"
                  />
                </div>

                <div className="flex items-center justify-between gap-3 pt-1">
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={handleClearFund}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    清空成分
                  </Button>

                  <Button
                    size="sm"
                    disabled={saving || !editorText.trim()}
                    onClick={handleSaveManualCsv}
                  >
                    <Save className="w-3.5 h-3.5" />
                    {saving ? "保存中..." : "保存为手动穿透配置"}
                  </Button>
                </div>
              </>
            ) : (
              <div className="py-16 text-center text-xs text-[#78716C]">
                请在左侧选择一只基金以查看或编辑其底层股票比例
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
