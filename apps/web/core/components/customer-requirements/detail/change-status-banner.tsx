import type {
  TCustomerRequirementFieldDiff,
  TRequirement,
  TRequirementChangeRequestDetail,
} from "@plane/types";
import { CR_CARD_SEC_BTN, getDisplayVersionNumber } from "../constants";

type TProps = {
  requirement: TRequirement;
  baselineDiffs: TCustomerRequirementFieldDiff[];
  pendingChangeRequest: TRequirementChangeRequestDetail | null;
  canEdit: boolean;
  canSubmitReview: boolean;
  isSaving: boolean;
  onViewDiffs: () => void;
  onDiscardChanges: () => void;
  onSubmitReview?: () => void;
  onOpenChangeRequest: (changeRequestId: string) => void;
  onWithdrawReview?: (changeRequestId: string) => void;
};

/**
 * 详情工作台变更与评审提示条（与顶栏主操作按钮分工明确，避免双蓝色 CTA 重复）。
 */
export function ChangeStatusBanner({
  requirement,
  baselineDiffs,
  pendingChangeRequest,
  canEdit,
  isSaving,
  onViewDiffs,
  onDiscardChanges,
  onOpenChangeRequest,
  onWithdrawReview,
}: TProps) {
  const effState = requirement.effective_approval_state ?? requirement.approval_state;
  const verNum = getDisplayVersionNumber(requirement);

  if (effState === "modified") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning-subtle bg-warning-subtle px-4 py-2.5 text-13 text-warning-primary">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <strong className="font-semibold">有未提交评审的改动</strong>
          <span>
            已通过基线 v{requirement.approved_version ?? 1} → 当前草稿 v{verNum}
            {baselineDiffs.length > 0 ? `（检测到 ${baselineDiffs.length} 项字段差异）` : ""}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" onClick={onViewDiffs} className={CR_CARD_SEC_BTN}>
            查看差异
          </button>
          {canEdit && requirement.approved_version && (
            <button
              type="button"
              disabled={isSaving}
              onClick={onDiscardChanges}
              className={CR_CARD_SEC_BTN}
            >
              {isSaving ? "恢复中..." : "放弃改动"}
            </button>
          )}
        </div>
      </div>
    );
  }

  if (effState === "in_review") {
    const crId = pendingChangeRequest?.id ?? requirement.pending_change_request_id;
    const crCode = pendingChangeRequest
      ? `CR-${String(pendingChangeRequest.sequence_id).padStart(3, "0")}`
      : "";
    const pendingApprovers = (pendingChangeRequest?.approvals ?? [])
      .filter((a) => !a.action)
      .map((a) => a.approver_detail?.display_name)
      .filter(Boolean)
      .join("、");

    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-accent-subtle bg-accent-subtle px-4 py-2.5 text-13 text-accent-primary">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <strong className="font-semibold">评审中</strong>
          <span>
            变更单 {crCode || "待审单"}{" "}
            {pendingApprovers
              ? `正在等待评审人（${pendingApprovers}）确认，期间需求内容已锁定`
              : "正在等待评审确认，期间需求内容已锁定"}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {crId && (
            <button
              type="button"
              onClick={() => onOpenChangeRequest(crId)}
              className={CR_CARD_SEC_BTN}
            >
              前往变更单审批
            </button>
          )}
          {crId && requirement.can_withdraw && onWithdrawReview && (
            <button
              type="button"
              onClick={() => onWithdrawReview(crId)}
              className={CR_CARD_SEC_BTN}
            >
              撤回评审
            </button>
          )}
        </div>
      </div>
    );
  }

  if (effState === "rejected") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger-subtle bg-danger-subtle px-4 py-2.5 text-13 text-danger-primary">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <strong className="font-semibold">上次变更评审已驳回</strong>
          <span>请根据评审意见修订内容后重新提交评审</span>
        </div>
        {baselineDiffs.length > 0 && (
          <button type="button" onClick={onViewDiffs} className={CR_CARD_SEC_BTN}>
            查看差异
          </button>
        )}
      </div>
    );
  }

  return null;
}
