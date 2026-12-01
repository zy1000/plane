import { observer } from "mobx-react";
import type { IUserLite } from "@plane/types";
import { EModalWidth } from "@plane/ui";
import { RequirementApprovalRuleFields } from "@/components/products/requirements/approval/approval-rule-fields";
import type { TRequirementApprovalRuleTexts } from "@/components/products/requirements/approval/approval-rule-fields";
import { useSubmitReviewForm } from "@/components/products/requirements/approval/use-submit-review-form";
import { useMember } from "@/hooks/store/use-member";
import type { TCustomerRequirement, TCustomerRequirementSubmitReviewPayload } from "@/types/customer-requirement";
import { CustomerRequirementDialog, DialogRequirementList } from "./modal-parts";

/** 规则卡片是和研发需求共用的，这里换成「评审」的叫法 */
const RULE_TEXTS: TRequirementApprovalRuleTexts = {
  approvers: "评审人",
  addApprover: "添加评审人",
  approversNotNeeded: "无需评审时不用选评审人",
  cardTitles: { none: "无需评审" },
  cardDescriptions: { none: "提交即通过，不走评审", any: "一人通过即通过", all: "所有评审人都通过" },
};

/**
 * 提交评审：选这一次的评审人和通过规则，单条与批量共用。规则沿用研发需求那一套。
 * 评审人从本项目成员里选（提交人也可以把自己选进去）；每次打开都从空白开始。
 */
export const CustomerRequirementSubmitReviewModal = observer(function CustomerRequirementSubmitReviewModal({
  isOpen,
  projectId,
  requirements,
  isSubmitting,
  error,
  onClose,
  onSubmit,
}: {
  isOpen: boolean;
  projectId: string;
  /** 这次一起提交的需求 */
  requirements: Pick<TCustomerRequirement, "id" | "code" | "title">[];
  isSubmitting: boolean;
  error?: string | null;
  onClose: () => void;
  onSubmit: (payload: TCustomerRequirementSubmitReviewPayload) => void;
}) {
  const form = useSubmitReviewForm({ isOpen });
  const {
    getUserDetails,
    project: { getProjectMemberIds },
  } = useMember();
  const memberOptions = (getProjectMemberIds(projectId, false) ?? [])
    .map((id) => getUserDetails(id))
    .filter((user): user is IUserLite => Boolean(user));

  const handleSubmit = () => {
    const payload = form.buildPayload();
    onSubmit({
      approval_type: payload.approval_type,
      required_count: payload.required_count,
      reviewer_ids: payload.approver_ids,
    });
  };

  return (
    <CustomerRequirementDialog
      isOpen={isOpen}
      title="提交评审"
      width={EModalWidth.XXL}
      submitText="提交评审"
      isSubmitting={isSubmitting}
      canSubmit={form.canSubmit}
      error={error}
      onClose={onClose}
      onSubmit={handleSubmit}
    >
      <DialogRequirementList requirements={requirements} />
      <RequirementApprovalRuleFields
        memberOptions={memberOptions}
        approverIds={form.approverIds}
        approvalType={form.approvalType}
        requiredCount={form.requiredCount}
        onApproverIdsChange={form.setApproverIds}
        onApprovalTypeChange={form.setApprovalType}
        onRequiredCountChange={form.setRequiredCount}
        approversHelp={form.canSubmit ? undefined : "请至少选择一名评审人"}
        texts={RULE_TEXTS}
      />
    </CustomerRequirementDialog>
  );
});
