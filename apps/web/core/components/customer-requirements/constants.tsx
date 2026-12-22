import type { TRequirementApprovalType } from "@plane/types";
import { cn } from "@plane/utils";
import type {
  TCustomerRequirementDecision,
  TCustomerRequirementReviewStatus,
  TCustomerRequirementRoundStatus,
  TCustomerRequirementStatus,
} from "@/types/customer-requirement";

/** 客户需求的固定词表与徽标。文案直接写中文，口径同页内视图页签那一套 */

export const CUSTOMER_REQUIREMENT_STATUS_LABEL: Record<string, string> = {
  not_started: "未开始",
  projected: "已立项",
  initiated: "已立项",
  in_progress: "进行中",
  released: "已发布",
  closed: "已关闭",
};

/** 状态前的圆点跟文字色走（bg-current），这里只定圆点的颜色 */
const STATUS_DOT_CLASS: Record<string, string> = {
  not_started: "text-placeholder",
  projected: "text-accent-primary",
  initiated: "text-accent-primary",
  in_progress: "text-warning-primary",
  released: "text-success-primary",
  closed: "text-placeholder",
};

export const CUSTOMER_REQUIREMENT_REVIEW_LABEL: Record<string, string> = {
  draft: "草稿",
  in_review: "评审中",
  pending_deletion: "删除待审",
  modified: "已改动",
  rejected: "不通过",
  approved: "已通过",
};

const REVIEW_PILL_CLASS: Record<string, string> = {
  draft: "bg-layer-3 text-secondary",
  in_review: "bg-accent-subtle text-accent-primary",
  pending_deletion: "bg-danger-subtle text-danger-primary",
  modified: "bg-warning-subtle text-warning-primary",
  rejected: "bg-danger-subtle text-danger-primary",
  approved: "bg-success-subtle text-success-primary",
  withdrawn: "bg-layer-3 text-tertiary",
};

export const CUSTOMER_REQUIREMENT_ROUND_LABEL: Record<TCustomerRequirementRoundStatus, string> = {
  in_review: "评审中",
  approved: "已通过",
  rejected: "不通过",
  withdrawn: "已撤回",
};

export const CUSTOMER_REQUIREMENT_DECISION_LABEL: Record<TCustomerRequirementDecision, string> = {
  pending: "待评审",
  approved: "通过",
  rejected: "不通过",
};

export const getApprovalTypeLabel = (type: TRequirementApprovalType, requiredCount?: number | null) => {
  if (type === "none") return "无需评审";
  if (type === "all") return "全部通过";
  if (type === "n_of_m") return `至少 ${requiredCount ?? 1} 人通过`;
  return "任一人通过";
};

const PILL_CLASS = "inline-flex h-[22px] max-w-full shrink-0 items-center rounded-md px-2 text-12 font-medium whitespace-nowrap";

/** 状态：圆点 + 文字；已关闭整体压灰 */
export const CustomerRequirementStatusBadge = ({
  status,
  className,
}: {
  status: TCustomerRequirementStatus | string;
  className?: string;
}) => (
  <span
    className={cn(
      "inline-flex min-w-0 items-center gap-1.5 text-13 whitespace-nowrap",
      status === "closed" ? "text-tertiary" : "text-primary",
      className
    )}
  >
    <span
      aria-hidden
      className={cn("size-[7px] shrink-0 rounded-full bg-current", STATUS_DOT_CLASS[status] ?? "text-placeholder")}
    />
    {CUSTOMER_REQUIREMENT_STATUS_LABEL[status] ?? status}
  </span>
);

/** 评审：彩色小标签 */
export const CustomerRequirementReviewBadge = ({
  status,
  className,
}: {
  status: TCustomerRequirementReviewStatus | string;
  className?: string;
}) => (
  <span className={cn(PILL_CLASS, REVIEW_PILL_CLASS[status] ?? "bg-layer-3 text-secondary", className)}>
    {CUSTOMER_REQUIREMENT_REVIEW_LABEL[status] ?? status}
  </span>
);

/** 一轮评审的结局：同一套标签，多一个「已撤回」 */
export const CustomerRequirementRoundBadge = ({ status }: { status: TCustomerRequirementRoundStatus }) => (
  <span className={cn(PILL_CLASS, REVIEW_PILL_CLASS[status])}>{CUSTOMER_REQUIREMENT_ROUND_LABEL[status] ?? status}</span>
);

const pad = (value: number) => String(value).padStart(2, "0");

/** 时间一律 `2026-12-01 18:54`（本地时区） */
export const formatCustomerRequirementTime = (value: string | null | undefined) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/** 独立详情页的地址：抽屉里「在新页面中打开」、通知、我的工作都指到这里 */
export const customerRequirementDetailPath = (workspaceSlug: string, projectId: string, requirementId: string) =>
  `/${workspaceSlug}/projects/${projectId}/requirements/customer/${requirementId}`;

/** 需求页的客户需求视图：删除后独立页回这里 */
export const customerRequirementsListPath = (workspaceSlug: string, projectId: string) =>
  `/${workspaceSlug}/projects/${projectId}/requirements?kind=customer`;

/** 抽屉在地址里的参数（研发需求用的是 peek） */
export const CUSTOMER_REQUIREMENT_PEEK_PARAM = "ur";

/** 独立详情页顶栏的挂点：编号和「编辑 / 保存」由详情组件 portal 进来 */
export const CUSTOMER_REQUIREMENT_HEADER_TITLE_ID = "customer-requirement-header-title";
export const CUSTOMER_REQUIREMENT_HEADER_ACTIONS_ID = "customer-requirement-header-actions";
