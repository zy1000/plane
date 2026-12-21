import { cn } from "@plane/utils";
import type { TRequirementClarificationScope, TRequirementClarificationStatus } from "@plane/types";

/** 列表抽屉 URL 参数，避开研发需求的 ?peek= 和客户需求的 ?ur= */
export const CLARIFICATION_PEEK_PARAM = "rq";

/** 项目侧独立详情页顶栏 portal 挂点 ID */
export const CLARIFICATION_HEADER_TITLE_ID = "requirement-clarification-detail-header-title";
export const CLARIFICATION_HEADER_ACTIONS_ID = "requirement-clarification-detail-header-actions";

export const CLARIFICATION_STATUSES: readonly TRequirementClarificationStatus[] = ["open", "pending", "closed"];

export const CLARIFICATION_STATUS_LABEL: Record<TRequirementClarificationStatus, string> = {
  open: "待处理",
  pending: "待确认",
  closed: "已关闭",
};

export const CLARIFICATION_STATUS_STYLE: Record<TRequirementClarificationStatus, { badge: string; dot: string }> = {
  open: {
    badge: "bg-accent-subtle text-accent-primary",
    dot: "bg-accent-primary",
  },
  pending: {
    badge: "bg-warning-subtle text-warning-primary",
    dot: "bg-warning-primary",
  },
  closed: {
    badge: "bg-success-subtle text-success-primary",
    dot: "bg-success-primary",
  },
};

export const ClarificationStatusBadge = ({
  status,
  className,
}: {
  status: TRequirementClarificationStatus;
  className?: string;
}) => {
  const style = CLARIFICATION_STATUS_STYLE[status] ?? CLARIFICATION_STATUS_STYLE.open;
  return (
    <span
      className={cn(
        "inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full px-2 text-12 font-medium whitespace-nowrap",
        style.badge,
        className
      )}
    >
      <span className={cn("size-1.5 rounded-full", style.dot)} />
      {CLARIFICATION_STATUS_LABEL[status] ?? status}
    </span>
  );
};

export const clarificationListPath = (workspaceSlug: string, scope: TRequirementClarificationScope) =>
  scope.kind === "project"
    ? `/${workspaceSlug}/projects/${scope.projectId}/requirements?kind=clarification`
    : `/${workspaceSlug}/products/${scope.productId}/requirements?tab=clarifications`;

export const clarificationDetailPath = (
  workspaceSlug: string,
  scope: TRequirementClarificationScope,
  clarificationId: string
) =>
  scope.kind === "project"
    ? `/${workspaceSlug}/projects/${scope.projectId}/requirements/clarifications/${clarificationId}`
    : `/${workspaceSlug}/products/${scope.productId}/requirements/clarifications/${clarificationId}`;

export const todayDateString = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};
