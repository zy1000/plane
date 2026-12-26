import { cn } from "@plane/utils";
import type { TRequirementClarificationScope, TRequirementClarificationStatus } from "@plane/types";

/** 列表抽屉 URL 参数，避开研发需求的 ?peek= 和客户需求的 ?ur= */
export const CLARIFICATION_PEEK_PARAM = "rq";

/** 项目侧独立详情页顶栏 portal 挂点 ID */
export const CLARIFICATION_HEADER_TITLE_ID = "requirement-clarification-detail-header-title";
export const CLARIFICATION_HEADER_ACTIONS_ID = "requirement-clarification-detail-header-actions";

export const CLARIFICATION_STATUSES: readonly TRequirementClarificationStatus[] = ["open", "pending", "closed"];

export const CLARIFICATION_STATUS_LABEL: Record<TRequirementClarificationStatus, string> = {
  open: "Open",
  pending: "Pending",
  closed: "Closed",
};

/** 严格按 PMS-65 属性表定义的前端展示字段名 */
export const CLARIFICATION_FIELD_LABELS = {
  linked_requirements: "关联需求",
  code: "ID 编号",
  open_date: "Open Date 提出日期",
  proposer: "Open By 提出人",
  product_categories: "Product 产品",
  ref_doc: "Ref. Doc 参考文档",
  page_section: "Page / Section",
  original_requirement: "Original Requirement 原始需求",
  question: "Question 问题",
  answer: "Reply 回复",
  assignee: "Assigned to 负责人",
  status: "Status 状态",
  close_date: "Close Date 关闭日期",
  remark: "Comments 备注",
  attachments: "附件",
} as const;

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

const escapeHtml = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export type TClarificationRequirementSource = {
  display_id?: string | null;
  code?: string | null;
  title?: string | null;
  description_html?: string | null;
};

/** 从单条研发需求或客户需求组装「Original Requirement 原始需求」默认富文本 */
export const buildOriginalRequirementHtmlFromSource = (source: TClarificationRequirementSource): string => {
  const heading = [source.display_id || source.code, source.title].filter(Boolean).join(" ").trim();
  const desc = (source.description_html || "").trim();
  const headingHtml = heading ? `<p><strong>${escapeHtml(heading)}</strong></p>` : "";
  if (headingHtml && desc) return `${headingHtml}${desc}`;
  return desc || headingHtml;
};

/** 从多条需求（批量发起澄清）组装「Original Requirement 原始需求」默认富文本 */
export const buildOriginalRequirementHtmlFromSources = (sources: TClarificationRequirementSource[]): string =>
  sources
    .map((source) => buildOriginalRequirementHtmlFromSource(source))
    .filter(Boolean)
    .join("");
