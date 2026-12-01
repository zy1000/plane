import { useEffect, useState } from "react";
import { cn } from "@plane/utils";
import type {
  TCustomerRequirement,
  TCustomerRequirementDecision,
  TCustomerRequirementDecisionPayload,
} from "@/types/customer-requirement";
import { CustomerRequirementDialog, DIALOG_TEXTAREA_CLASS, DialogFieldLabel, DialogRequirementList } from "./modal-parts";

type TDecision = Exclude<TCustomerRequirementDecision, "pending">;

const DECISIONS: { value: TDecision; label: string }[] = [
  { value: "approved", label: "通过" },
  { value: "rejected", label: "不通过" },
];

/**
 * 评审结论：通过 / 不通过 + 评审意见。不通过必须写意见。
 * 详情的评审条上点「通过」「不通过」都开这个弹窗，结论按点的那个预选好。
 */
export const CustomerRequirementReviewDecisionModal = ({
  isOpen,
  requirement,
  initialDecision,
  isSubmitting,
  error,
  onClose,
  onSubmit,
}: {
  isOpen: boolean;
  requirement: Pick<TCustomerRequirement, "id" | "code" | "title"> | null;
  initialDecision: TDecision;
  isSubmitting: boolean;
  error?: string | null;
  onClose: () => void;
  /** 轮次由调用方补（详情里当前这一轮） */
  onSubmit: (payload: Omit<TCustomerRequirementDecisionPayload, "review_id">) => void;
}) => {
  const [decision, setDecision] = useState<TDecision>(initialDecision);
  const [comment, setComment] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    setDecision(initialDecision);
    setComment("");
  }, [isOpen, initialDecision]);

  const isCommentRequired = decision === "rejected";
  const canSubmit = !isCommentRequired || comment.trim().length > 0;

  return (
    <CustomerRequirementDialog
      isOpen={isOpen}
      title="评审"
      isSubmitting={isSubmitting}
      canSubmit={canSubmit}
      error={error}
      onClose={onClose}
      onSubmit={() => onSubmit({ decision, comment: comment.trim() })}
    >
      {requirement && <DialogRequirementList requirements={[requirement]} />}
      <div>
        <DialogFieldLabel required>评审结论</DialogFieldLabel>
        <div role="radiogroup" aria-label="评审结论" className="grid grid-cols-2 gap-2.5">
          {DECISIONS.map((option) => {
            const isSelected = decision === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => setDecision(option.value)}
                className={cn(
                  "flex h-11 items-center gap-2 rounded-[10px] border px-3.5 text-left text-14 font-semibold text-primary transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent-strong",
                  isSelected
                    ? "border-accent-strong bg-accent-subtle ring-1 ring-accent-strong ring-inset"
                    : "border-subtle-1 bg-surface-1 hover:bg-layer-1"
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "size-4 shrink-0 rounded-full",
                    isSelected ? "border-[5px] border-accent-strong" : "border-[1.5px] border-strong"
                  )}
                />
                {option.label}
              </button>
            );
          })}
        </div>
      </div>
      <div>
        <DialogFieldLabel required={isCommentRequired}>评审意见</DialogFieldLabel>
        <textarea
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          rows={4}
          maxLength={2000}
          aria-label="评审意见"
          className={DIALOG_TEXTAREA_CLASS}
        />
      </div>
    </CustomerRequirementDialog>
  );
};
