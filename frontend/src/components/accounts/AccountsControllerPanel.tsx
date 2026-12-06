import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { controllersApi } from "@/lib/api";
import { useAppPreferences } from "@/contexts/AppPreferencesContext";
import { MORANDI_PALETTE } from "@/lib/echartsTheme";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMoney } from "@/lib/utils";
import type { AccountMerged } from "@/types/api";

export function AccountsControllerPanel() {
  const {
    controllers,
    reloadControllers,
    privacyMode,
    dataVersion,
    bumpDataVersion,
  } = useAppPreferences();

  const [accounts, setAccounts] = useState<AccountMerged[]>([]);
  const [newCtrlName, setNewCtrlName] = useState("");
  const [newCtrlColor, setNewCtrlColor] = useState<string>(MORANDI_PALETTE[0]);

  const loadAccounts = async () => {
    const list = await controllersApi.listAccounts("all");
    setAccounts(list);
  };

  useEffect(() => {
    loadAccounts().catch(() => {});
  }, [dataVersion]);

  const handleAssignController = async (accountId: string, rawVal: string) => {
    const ctrlId = rawVal ? Number(rawVal) : null;
    await controllersApi.updateAccountMeta(accountId, { controller_id: ctrlId });
    await Promise.all([loadAccounts(), reloadControllers()]);
    bumpDataVersion();
  };

  const handleCreateController = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCtrlName.trim();
    if (!trimmed) return;
    await controllersApi.create({
      name: trimmed,
      color: newCtrlColor,
      sort_order: controllers.length + 1,
    });
    setNewCtrlName("");
    await reloadControllers();
    bumpDataVersion();
  };

  const handleDeleteController = async (id: number, name: string) => {
    if (!window.confirm(`确认删除实际控制人「${name}」？关联账户将自动恢复为未分配。`)) {
      return;
    }
    await controllersApi.remove(id);
    await Promise.all([loadAccounts(), reloadControllers()]);
    bumpDataVersion();
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div>
            <CardTitle>实际控制人管理</CardTitle>
            <CardDescription>
              配置家庭成员归属视角，顶部分段切换器将自动同步更新（修改本地配置不受 Ghostfolio 数据同步覆盖）
            </CardDescription>
          </div>
          <form onSubmit={handleCreateController} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={newCtrlName}
              onChange={(e) => setNewCtrlName(e.target.value)}
              placeholder="新增成员，如：子女、父母"
              className="h-9 px-3 rounded-lg bg-[#FBF9F5] border border-[#E6E2D8] text-xs text-[#1C1917] outline-none focus:border-[#5B7A68]"
            />
            <input
              type="color"
              value={newCtrlColor}
              onChange={(e) => setNewCtrlColor(e.target.value)}
              className="h-9 w-10 p-1 rounded-lg bg-[#FBF9F5] border border-[#E6E2D8] cursor-pointer"
            />
            <Button type="submit" size="sm">
              <Plus className="w-3.5 h-3.5" />
              新增视角
            </Button>
          </form>
        </CardHeader>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
          {controllers.map((ctrl) => (
            <div
              key={ctrl.id}
              className="rounded-xl border border-[#E6E2D8] bg-[#F5F2EB] p-4 flex items-center justify-between gap-3"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className="w-2.5 h-2.5 rounded-full"
                    style={{ backgroundColor: ctrl.color }}
                  />
                  <span className="font-medium text-sm text-[#1C1917]">
                    {ctrl.name}
                  </span>
                </div>
                <div className="text-xs text-[#78716C] mt-1 tabular-nums">
                  {ctrl.account_count} 个账户 ·{" "}
                  {formatMoney(ctrl.total_value, { privacy: privacyMode })}
                </div>
              </div>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => handleDeleteController(ctrl.id, ctrl.name)}
                title="删除控制人"
              >
                <Trash2 className="w-3.5 h-3.5 text-[#78716C] hover:text-[#C26D5A]" />
              </Button>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>账户归属分配</CardTitle>
            <CardDescription>
              为每个 Ghostfolio 同步账户指定实际控制人，支持随时切换顶部全局视角独立核算
            </CardDescription>
          </div>
        </CardHeader>

        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b border-[#E6E2D8] text-xs text-[#78716C]">
                <th className="py-3 px-3 text-left font-medium">账户名称</th>
                <th className="py-3 px-3 text-left font-medium">所属平台</th>
                <th className="py-3 px-3 text-left font-medium">计价币种</th>
                <th className="py-3 px-3 text-right font-medium">未投资现金</th>
                <th className="py-3 px-3 text-right font-medium">账户总市值</th>
                <th className="py-3 px-3 text-left font-medium">实际控制人</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((acc) => (
                <tr
                  key={acc.account_id}
                  className="border-b border-[#E6E2D8]/70 hover:bg-[#F5F2EB]/60 transition-colors"
                >
                  <td className="py-3.5 px-3 font-medium text-[#1C1917]">
                    {acc.name}
                  </td>
                  <td className="py-3.5 px-3 text-[#78716C]">
                    {acc.platform_name || "—"}
                  </td>
                  <td className="py-3.5 px-3 text-[#78716C] tabular-nums">
                    {acc.currency}
                  </td>
                  <td className="py-3.5 px-3 text-right tabular-nums text-[#78716C]">
                    {formatMoney(acc.cash_in_base, { privacy: privacyMode })}
                  </td>
                  <td className="py-3.5 px-3 text-right tabular-nums font-medium text-[#1C1917]">
                    {formatMoney(acc.value_in_base, { privacy: privacyMode })}
                  </td>
                  <td className="py-3.5 px-3">
                    <select
                      value={acc.controller_id ?? ""}
                      onChange={(e) =>
                        handleAssignController(acc.account_id, e.target.value)
                      }
                      className="h-8 px-2.5 rounded-lg bg-[#FFFFFF] border border-[#E6E2D8] text-xs text-[#1C1917] outline-none focus:border-[#5B7A68]"
                    >
                      <option value="">未分配</option>
                      {controllers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
