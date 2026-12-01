import { observer } from "mobx-react";
import { Button } from "@plane/propel/button";
import { Avatar } from "@plane/ui";
import { cn, getFileURL } from "@plane/utils";
import type {
  TCustomerRequirementDecision,
  TCustomerRequirementDetail,
  TCustomerRequirementReview,
} from "@/types/customer-requirement";
import {
  CUSTOMER_REQUIREMENT_DECISION_LABEL,
  CustomerRequirementReviewBadge,
  CustomerRequirementRoundBadge,
  formatCustomerRequirementTime,
  getApprovalTypeLabel,
} from "../constants";

const DECISION_CLASS: Record<TCustomerRequirementDecision, string> = {
  pending: "text-tertiary",
  approved: "text-success-primary",
  rejected: "text-danger-primary",
};

const namesOf = (review: TCustomerRequirementReview, decision?: TCustomerRequirementDecision) =>
  review.reviewers
    .filter((row) => !decision || row.decision === decision)
    .map((row) => row.reviewer_detail?.display_name ?? "—")
    .join("、");

/** 「第 2 轮 · 任一人通过 · 张伟 提交于 2026-12-01 10:20」 */
const roundMeta = (review: TCustomerRequirementReview) =>
  [
    `第 ${review.round} 轮`,
    getApprovalTypeLabel(review.approval_type, review.required_count),
    `${review.submitted_by_detail?.display_name ?? "—"} 提交于 ${formatCustomerRequirementTime(review.submitted_at)}`,
  ].join(" · ");

/**
 * 标题下面的评审条：一眼看到评审到哪了、轮到谁、我能做什么。
 *
 * - 草稿：可以提交评审。
 * - 评审中：写明在等谁；我是这一轮还没表态的评审人 → 「不通过 / 通过」；我是提交人 → 「撤回」。
 * - 不通过：写明谁没通过，可以改完重新提交。
 * - 已通过：只读一行。
 * 已关闭的需求不出提交 / 重提按钮。
 */
export const CustomerRequirementReviewBanner = ({
  detail,
  currentUserId,
  canSubmit,
  isMutating,
  onSubmitReview,
  onWithdraw,
  onDecide,
}: {
  detail: TCustomerRequirementDetail;
  currentUserId: string | undefined;
  canSubmit: boolean;
  isMutating: boolean;
  onSubmitReview: () => void;
  onWithdraw: () => void;
  onDecide: (decision: "approved" | "rejected") => void;
}) => {
  const review = detail.current_review;
  const isClosed = detail.status === "closed";
  const myRow = review?.reviewers.find((row) => row.reviewer === currentUserId);
  const canDecide = detail.review_status === "in_review" && myRow?.decision === "pending";
  const canWithdraw = detail.review_status === "in_review" && canSubmit && review?.submitted_by === currentUserId;
  const canResubmit = canSubmit && !isClosed && (detail.review_status === "draft" || detail.review_status === "rejected");

  let headline = "还没有提交评审";
  let meta: string | null = null;
  if (review && detail.review_status === "in_review") {
    const pending = namesOf(review, "pending");
    headline = pending ? `等待 ${pending} 评审` : "等待评审";
    meta = roundMeta(review);
  } else if (review && detail.review_status === "rejected") {
    const rejected = namesOf(review, "rejected");
    headline = rejected ? `${rejected} 评审不通过` : "评审不通过";
    meta = roundMeta(review);
  } else if (review && detail.review_status === "approved") {
    headline =
      review.approval_type === "none"
        ? "无需评审，提交即通过"
        : `评审通过于 ${formatCustomerRequirementTime(detail.reviewed_at)}`;
    meta = roundMeta(review);
  }

  return (
    <div className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-subtle bg-layer-1 px-4 py-2.5">
      <CustomerRequirementReviewBadge status={detail.review_status} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-14 font-medium text-primary">{headline}</p>
        {meta && <p className="mt-0.5 truncate text-12 text-tertiary">{meta}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {canWithdraw && (
          <Button variant="secondary" size="lg" disabled={isMutating} onClick={onWithdraw}>
            撤回
          </Button>
        )}
        {canDecide && (
          <>
            <Button variant="secondary" size="lg" disabled={isMutating} onClick={() => onDecide("rejected")}>
              不通过
            </Button>
            <Button variant="primary" size="lg" disabled={isMutating} onClick={() => onDecide("approved")}>
              通过
            </Button>
          </>
        )}
        {canResubmit && (
          <Button variant="primary" size="lg" disabled={isMutating} onClick={onSubmitReview}>
            {detail.review_status === "rejected" ? "重新提交评审" : "提交评审"}
          </Button>
        )}
      </div>
    </div>
  );
};

/** 评审记录：每一轮一张卡，列出每位评审人的结论、意见和时间；新的在前 */
export const CustomerRequirementReviewRecords = observer(function CustomerRequirementReviewRecords({
  reviews,
}: {
  reviews: TCustomerRequirementReview[];
}) {
  if (reviews.length === 0) return <p className="py-3 text-14 text-placeholder">还没有评审记录</p>;
  return (
    <ul className="flex flex-col gap-3">
      {reviews.map((review) => (
        <li key={review.id} className="rounded-xl border border-subtle">
          <div className="flex min-h-11 flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-subtle px-4 py-2">
            <span className="text-14 font-semibold text-primary">第 {review.round} 轮</span>
            <CustomerRequirementRoundBadge status={review.status} />
            <span className="ml-auto text-12 text-tertiary">
              {getApprovalTypeLabel(review.approval_type, review.required_count)} ·{" "}
              {review.submitted_by_detail?.display_name ?? "—"} 提交于 {formatCustomerRequirementTime(review.submitted_at)}
            </span>
          </div>
          {review.reviewers.length === 0 ? (
            <p className="px-4 py-3 text-13 text-tertiary">无需评审，提交即通过</p>
          ) : (
            <ul className="divide-y divide-subtle">
              {review.reviewers.map((row) => (
                <li key={row.id} className="flex items-start gap-3 px-4 py-2.5">
                  <Avatar
                    size="md"
                    name={row.reviewer_detail?.display_name}
                    src={getFileURL(row.reviewer_detail?.avatar_url ?? "")}
                    showTooltip={false}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex min-h-6 flex-wrap items-center gap-x-2.5">
                      <span className="text-14 font-medium text-primary">{row.reviewer_detail?.display_name ?? "—"}</span>
                      <span className={cn("text-13 font-medium", DECISION_CLASS[row.decision])}>
                        {CUSTOMER_REQUIREMENT_DECISION_LABEL[row.decision]}
                      </span>
                      {row.decided_at && (
                        <time dateTime={row.decided_at} className="ml-auto text-12 text-placeholder tabular-nums">
                          {formatCustomerRequirementTime(row.decided_at)}
                        </time>
                      )}
                    </div>
                    {row.comment && (
                      <p className="mt-1 text-14 leading-[22px] break-words whitespace-pre-wrap text-secondary">
                        {row.comment}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
});
