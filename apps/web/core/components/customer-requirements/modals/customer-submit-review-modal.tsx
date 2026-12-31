import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import type {
  IUserLite,
  TCustomerRequirementFieldDiff,
  TRequirement,
  TRequirementApprovalSpec,
  TRequirementApprovalType,
  TRequirementChangeType,
} from "@plane/types";
import { EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import {
  ApprovalFieldLabel,
  RequirementApprovalRuleFields,
} from "@/components/products/requirements/approval/approval-rule-fields";

type TProps = {
  isOpen: boolean;
  isSubmitting: boolean;
  memberOptions: IUserLite[];
  changeType?: TRequirementChangeType;
  requirementIds: string[];
  requirements: TRequirement[];
  baselineDiffs?: TCustomerRequirementFieldDiff[];
  onClose: () => void;
  onSubmit: (payload: TRequirementApprovalSpec & { reason: string; impact?: string }) => void;
};

export function CustomerSubmitReviewModal({
  isOpen,
  isSubmitting,
  memberOptions,
  changeType,
  requirementIds,
  requirements,
  baselineDiffs,
  onClose,
  onSubmit,
}: TProps) {
  const [approverIds, setApproverIds] = useState<string[]>([]);
  const [approvalType, setApprovalType] = useState<TRequirementApprovalType>("any");
  const [requiredCount, setRequiredCount] = useState<number>(1);
  const [reason, setReason] = useState("");
  const [impact, setImpact] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    setApproverIds([]);
    setApprovalType("any");
    setRequiredCount(1);
    setReason("");
    setImpact("");
  }, [isOpen]);

  const rows = useMemo(() => {
    const byId = new Map(requirements.map((row) => [row.id, row]));
    return requirementIds.map((id) => byId.get(id)).filter((row): row is TRequirement => Boolean(row));
  }, [requirementIds, requirements]);

  const isDelete = changeType === "delete";
  const hasBaselineUpdate = rows.some((r) => r.approved_version !== null);

  const handleApprovalTypeChange = (next: TRequirementApprovalType) => {
    setApprovalType(next);
    if (next === "none") {
      setApproverIds([]);
    }
  };

  const approverValid = approvalType === "none" || approverIds.length > 0;
  const reasonValid = Boolean(reason.trim());
  const canSubmit = approverValid && reasonValid && !isSubmitting;

  const handleConfirm = () => {
    if (!canSubmit) return;
    const normalizedCount =
      approvalType === "n_of_m"
        ? Math.min(Math.max(requiredCount, 1), Math.max(approverIds.length, 1))
        : null;
    onSubmit({
      approval_type: approvalType,
      approver_ids: approvalType === "none" ? [] : approverIds,
      required_count: normalizedCount,
      reason: reason.trim(),
      impact: impact.trim() || undefined,
    });
  };

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={onClose}
      position={EModalPosition.CENTER}
      width={EModalWidth.XXL}
      className="sm:max-w-[600px]"
    >
      <div className="flex max-h-[88vh] min-h-0 flex-col">
        <div className="flex shrink-0 items-center justify-between border-b border-[rgba(15,23,42,0.065)] px-[18px] py-[14px]">
          <h2 className="text-[14.5px] font-bold text-[#0f172a] dark:text-primary">
            {isDelete ? "提交删除评审" : hasBaselineUpdate ? "提交需求变更评审 / 发起变更单" : "提交需求评审 / 发起变更单"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="grid size-7 shrink-0 place-items-center rounded-[6px] text-[#64748b] hover:bg-layer-1 hover:text-primary"
          >
            <X className="size-4" />
          </button>
        </div>

        <div
          data-modal-wheel-scroll
          className="vertical-scrollbar scrollbar-sm flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[18px] py-4"
        >
          {rows.length > 0 && (
            <ul className="vertical-scrollbar scrollbar-sm max-h-40 shrink-0 divide-y divide-[rgba(15,23,42,0.065)] overflow-y-auto rounded-[8px] border border-[rgba(15,23,42,0.11)] bg-[#f8fafc] dark:border-subtle dark:bg-layer-1">
              {rows.map((row) => {
                const base = row.approved_version;
                return (
                  <li key={row.id} className="flex h-9 min-w-0 items-center gap-2.5 px-3 text-[12.5px]">
                    {row.display_id && (
                      <span className="w-24 shrink-0 truncate font-code text-11 font-semibold text-[#0062a8]">
                        {row.display_id}
                      </span>
                    )}
                    <span className="min-w-0 flex-1 truncate font-medium text-[#0f172a] dark:text-primary" title={row.title}>
                      {row.title || "未命名需求"}
                    </span>
                    <span className="shrink-0 text-12 text-[#64748b]">
                      {base === null ? "草稿" : <span className="font-code font-medium">v{base}</span>}
                      {" → "}
                      {isDelete ? (
                        <span className="font-medium text-[#dc2626]">删除</span>
                      ) : (
                        <span className="font-code font-semibold text-[#0062a8]">v{(base ?? 0) + 1}</span>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          {baselineDiffs && baselineDiffs.length > 0 && (
            <div className="rounded-[8px] border border-[#fde68a] bg-[#fffbeb] px-3 py-2.5 text-12 text-[#92400e]">
              <div className="font-semibold">
                检测到 {baselineDiffs.length} 项相对已通过基线的改动：
              </div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {baselineDiffs.map((diff) => (
                  <span
                    key={diff.field_key}
                    className="rounded border border-[#fde68a] bg-surface-1 px-2 py-0.5 text-11 font-medium text-[#0f172a]"
                  >
                    {diff.field_label}
                  </span>
                ))}
              </div>
            </div>
          )}

          <RequirementApprovalRuleFields
            memberOptions={memberOptions}
            approverIds={approverIds}
            approvalType={approvalType}
            requiredCount={requiredCount}
            onApproverIdsChange={setApproverIds}
            onApprovalTypeChange={handleApprovalTypeChange}
            onRequiredCountChange={setRequiredCount}
            approversHelp={approverValid ? undefined : "请至少选择一名项目成员作为评审人"}
            texts={{
              approvers: "评审人",
              addApprover: "选择评审人",
              approversNotNeeded: "无需选择评审人",
            }}
          />

          <div>
            <ApprovalFieldLabel required>变更原因 / 评审说明</ApprovalFieldLabel>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="说明为什么要修改或发布该版本客户需求..."
              className="min-h-[76px] w-full rounded-[7px] border border-[rgba(15,23,42,0.11)] bg-surface-1 px-2.5 py-2 text-[12.5px] leading-[1.55] text-[#0f172a] outline-none placeholder:text-[#94a3b8] focus:border-[#0062a8] focus:shadow-[0_0_0_3px_rgba(0,98,168,0.16)] dark:border-subtle dark:text-primary"
            />
          </div>

          <div>
            <ApprovalFieldLabel>影响范围评估</ApprovalFieldLabel>
            <input
              type="text"
              value={impact}
              onChange={(e) => setImpact(e.target.value)}
              maxLength={2000}
              placeholder="例如：影响固件驱动 0.5 人日与 1 条台架用例"
              className="h-[33px] w-full rounded-[7px] border border-[rgba(15,23,42,0.11)] bg-surface-1 px-2.5 text-[12.5px] text-[#0f172a] outline-none placeholder:text-[#94a3b8] focus:border-[#0062a8] focus:shadow-[0_0_0_3px_rgba(0,98,168,0.16)] dark:border-subtle dark:text-primary"
            />
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[rgba(15,23,42,0.065)] bg-[#f8fafc] px-[18px] py-[11px] dark:border-subtle dark:bg-layer-1">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="inline-flex h-[30px] items-center justify-center rounded-[7px] border border-[rgba(15,23,42,0.11)] bg-surface-1 px-[11px] text-12 font-medium text-[#334155] hover:bg-[#f3f7fc]"
          >
            取消
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={handleConfirm}
            className="inline-flex h-[30px] items-center justify-center rounded-[7px] border border-[#0062a8] bg-[#0062a8] px-[12px] text-12 font-medium text-white hover:bg-[#004f88] disabled:opacity-45"
          >
            {isSubmitting ? "提交中..." : "提交评审单"}
          </button>
        </div>
      </div>
    </ModalCore>
  );
}
