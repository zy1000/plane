"use client";

import { useEffect, useState } from "react";
import { Button } from "@plane/propel/button";
import { CloseIcon } from "@plane/propel/icons";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TProductSet } from "@plane/types";
import { Checkbox, EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import { CaseProductScopeService } from "@/services/qa/case-product-scope.service";
import type { TCaseBulkScopeMode } from "@/services/qa/case-product-scope.service";

const scopeService = new CaseProductScopeService();
const MODES: { key: TCaseBulkScopeMode; label: string; hint: string }[] = [
  { key: "add", label: "添加", hint: "给所选用例加上这些产品，原有的保留" },
  { key: "remove", label: "移除", hint: "从所选用例里去掉这些产品，其余保留" },
  { key: "replace", label: "覆盖", hint: "所选用例的使用范围都改成这些产品；一个都不选即清空" },
];

type TProps = {
  workspaceSlug: string;
  productSetId: string;
  /** 勾选的用例；空数组 = 关着 */
  caseIds: string[];
  members: TProductSet["products"];
  handleClose: () => void;
  onSaved: (scopes: Record<string, string[]>) => void;
};

/** 批量设置使用范围：给勾选的用例加上 / 去掉 / 换成所选产品（同产品集需求的批量设置）。 */
export function CaseBulkScopeModal({ workspaceSlug, productSetId, caseIds, members, handleClose, onSaved }: TProps) {
  const isOpen = caseIds.length > 0;
  const [mode, setMode] = useState<TCaseBulkScopeMode>("add");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setMode("add");
    // 默认勾满：最常见的用法是「给这些用例加上全部产品」
    setSelectedIds(members.map((member) => member.id));
  }, [isOpen, members]);

  const toggle = (id: string) =>
    setSelectedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  const allSelected = members.length > 0 && selectedIds.length === members.length;

  const handleSubmit = async () => {
    setIsSubmitting(true);
    try {
      const response = await scopeService.bulkSetCaseScope(workspaceSlug, productSetId, {
        case_ids: caseIds,
        product_ids: selectedIds,
        mode,
      });
      onSaved(response.scope_product_ids);
      setToast({
        type: TOAST_TYPE.SUCCESS,
        title: "已保存",
        message: response.skipped.length
          ? `已更新 ${response.updated} 条用例的使用范围，${response.skipped.length} 处因产品已转为自有而跳过。`
          : `已更新 ${response.updated} 条用例的使用范围。`,
      });
      handleClose();
    } catch (requestError) {
      const error = requestError as { error?: string } | null;
      setToast({ type: TOAST_TYPE.ERROR, title: "保存失败", message: error?.error ?? "请稍后重试" });
    } finally {
      setIsSubmitting(false);
    }
  };

  // 「覆盖」可以一个都不选（= 清空）；加上 / 去掉至少要选一个
  const canSubmit = mode === "replace" || selectedIds.length > 0;
  const activeMode = MODES.find((item) => item.key === mode) ?? MODES[0];

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={() => !isSubmitting && handleClose()}
      position={EModalPosition.TOP}
      width={EModalWidth.LG}
    >
      <div className="flex max-h-[min(80vh,36rem)] min-h-0 flex-col">
        <div className="flex h-14 shrink-0 items-center gap-3 border-b border-subtle px-5">
          <h2 className="text-16 font-semibold text-primary">设置使用范围</h2>
          <span className="text-13 text-tertiary">已选 {caseIds.length} 条用例</span>
          <button
            type="button"
            onClick={handleClose}
            className="ml-auto grid size-8 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
            aria-label="关闭"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
        <div className="flex shrink-0 flex-col gap-2 px-5 pt-4">
          <span className="text-13 font-medium text-secondary">设置方式</span>
          <div className="inline-flex gap-0.5 self-start rounded-lg bg-layer-1 p-[3px]" role="tablist">
            {MODES.map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={mode === item.key}
                onClick={() => setMode(item.key)}
                className={cn(
                  "h-7 rounded-md px-3 text-13 whitespace-nowrap",
                  mode === item.key
                    ? "bg-surface-1 font-medium text-primary shadow-sm"
                    : "text-secondary hover:text-primary"
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
          <p className="text-12 text-tertiary">{activeMode.hint}</p>
        </div>
        <div className="flex shrink-0 items-center justify-between px-5 pt-3 pb-1">
          <span className="text-13 font-medium text-secondary">产品</span>
          {members.length > 0 && (
            <button
              type="button"
              className="text-13 font-medium text-accent-primary hover:underline"
              onClick={() => setSelectedIds(allSelected ? [] : members.map((member) => member.id))}
            >
              {allSelected ? "清空" : "全选"}
            </button>
          )}
        </div>
        <div className="vertical-scrollbar scrollbar-sm min-h-16 flex-1 overflow-y-auto px-2 pb-2">
          {members.length === 0 ? (
            <p className="py-8 text-center text-13 text-tertiary">产品集里还没有产品</p>
          ) : (
            members.map((member) => (
              <label
                key={member.id}
                className="flex h-10 cursor-pointer items-center gap-2.5 rounded-lg px-3 text-13 hover:bg-layer-transparent-hover"
              >
                <Checkbox checked={selectedIds.includes(member.id)} onChange={() => toggle(member.id)} />
                <span className="shrink-0 font-medium text-primary tabular-nums">{member.identifier}</span>
                <span className="min-w-0 flex-1 truncate text-secondary" title={member.name}>
                  {member.name}
                </span>
                {member.short_name && (
                  <span className="max-w-[35%] shrink-0 truncate text-12 text-tertiary" title={member.short_name}>
                    {member.short_name}
                  </span>
                )}
              </label>
            ))
          )}
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-subtle px-5 py-3.5">
          <Button variant="secondary" size="lg" type="button" onClick={handleClose} disabled={isSubmitting}>
            取消
          </Button>
          <Button
            variant="primary"
            size="lg"
            type="button"
            loading={isSubmitting}
            disabled={!canSubmit}
            onClick={() => void handleSubmit()}
          >
            确定
          </Button>
        </div>
      </div>
    </ModalCore>
  );
}
