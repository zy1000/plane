import type {
  IUserLite,
  TCustomerRequirementLifecycleStage,
  TCustomerRequirementOriginRef,
  TRequirement,
  TRequirementApprovalType,
  TRequirementPriority,
} from "@plane/types";
import { Avatar } from "@plane/ui";
import { getFileURL } from "@plane/utils";
import { getUserAvatarFallbackBackgroundColor } from "@/helpers/user-avatar.helper";
import {
  CUSTOMER_REQUIREMENT_LIFECYCLE_STAGES,
  type TCustomerRequirementDecision,
  type TCustomerRequirementReviewStatus,
  type TCustomerRequirementRoundStatus,
  type TCustomerRequirementStatus,
} from "@/types/customer-requirement";

/** 纯净类名拼接（避开 @plane/utils cn() 将 text-[12.5px] / text-left / text-[#xxx] 当作同组互斥吞掉的陷阱） */
export const cx = (...classes: (string | false | null | undefined)[]) =>
  classes.filter(Boolean).join(" ");

/** 客户需求词表、配色令牌与通用胶囊（严格对齐原型 Precision Cerulean 视觉规范） */

export const STAGE_CIRCLED_NUM: Record<TCustomerRequirementLifecycleStage, string> = {
  intake: "①",
  align: "②",
  review: "③",
  implement: "④",
  verify: "⑤",
  closed: "⑥",
};

export const CUSTOMER_REQUIREMENT_STATUS_LABEL: Record<string, string> = {
  not_started: "未开始",
  projected: "已立项",
  initiated: "已立项",
  in_progress: "进行中",
  released: "已发布",
  closed: "已关闭",
};

const STATUS_DOT_CLASS: Record<string, string> = {
  not_started: "text-[#94a3b8]",
  projected: "text-[#0062a8]",
  initiated: "text-[#0062a8]",
  in_progress: "text-[#0f9f6e]",
  released: "text-[#0f9f6e]",
  closed: "text-[#94a3b8]",
};

export const CUSTOMER_REQUIREMENT_REVIEW_LABEL: Record<string, string> = {
  draft: "草稿",
  in_review: "评审中",
  pending_deletion: "删除待审",
  modified: "变更中",
  rejected: "已驳回",
  approved: "已通过",
};

export const CR_PILL_TONE = {
  ok: "border-[#a7f3d0] bg-[#ecfdf5] text-[#065f46] dark:border-success-subtle dark:bg-success-subtle dark:text-success-primary",
  info: "border-[#bfdbfe] bg-[#eff6ff] text-[#1d4ed8] dark:border-accent-subtle dark:bg-accent-subtle dark:text-accent-primary",
  warn: "border-[#fde68a] bg-[#fffbeb] text-[#92400e] dark:border-warning-subtle dark:bg-warning-subtle dark:text-warning-primary",
  danger:
    "border-[#fecaca] bg-[#fef2f2] text-[#b91c1c] dark:border-danger-subtle dark:bg-danger-subtle dark:text-danger-primary",
  purple: "border-[#ddd6fe] bg-[#f5f3ff] text-[#5b21b6]",
  slate:
    "border-[rgba(15,23,42,0.11)] bg-[#f1f5f9] text-[#334155] dark:border-subtle dark:bg-layer-3 dark:text-secondary",
  brand:
    "border-[#b8dbf4] bg-[#eaf4fc] text-[#0062a8] dark:border-accent-subtle dark:bg-accent-subtle dark:text-accent-primary",
} as const;

const REVIEW_PILL_CLASS: Record<string, string> = {
  draft: CR_PILL_TONE.slate,
  in_review: CR_PILL_TONE.info,
  pending_deletion: CR_PILL_TONE.danger,
  modified: CR_PILL_TONE.warn,
  rejected: CR_PILL_TONE.danger,
  approved: CR_PILL_TONE.ok,
  withdrawn: CR_PILL_TONE.slate,
};

export const CUSTOMER_REQUIREMENT_PRIORITY_LABEL: Record<TRequirementPriority, string> = {
  urgent: "紧急",
  high: "高",
  medium: "中",
  low: "低",
  none: "无",
};

const PRIORITY_PILL_CLASS: Record<TRequirementPriority, string> = {
  urgent: CR_PILL_TONE.danger,
  high: CR_PILL_TONE.warn,
  medium: CR_PILL_TONE.info,
  low: CR_PILL_TONE.slate,
  none: CR_PILL_TONE.slate,
};

const LIFECYCLE_STAGE_PILL_CLASS: Record<TCustomerRequirementLifecycleStage, string> = {
  intake: CR_PILL_TONE.brand,
  align: CR_PILL_TONE.warn,
  review: CR_PILL_TONE.info,
  implement: CR_PILL_TONE.brand,
  verify: CR_PILL_TONE.brand,
  closed: CR_PILL_TONE.ok,
};

export const CUSTOMER_REQUIREMENT_ROUND_LABEL: Record<TCustomerRequirementRoundStatus, string> = {
  in_review: "评审中",
  approved: "已通过",
  rejected: "已驳回",
  withdrawn: "已撤回",
};

export const CUSTOMER_REQUIREMENT_DECISION_LABEL: Record<TCustomerRequirementDecision, string> = {
  pending: "待评审",
  approved: "通过",
  rejected: "驳回",
};

export const getApprovalTypeLabel = (type: TRequirementApprovalType, requiredCount?: number | null) => {
  if (type === "none") return "无需评审";
  if (type === "all") return "全部通过";
  if (type === "n_of_m") return `至少 ${requiredCount ?? 1} 人通过`;
  return "任一人通过";
};

export const getLifecycleStageMeta = (stage?: string | null) =>
  CUSTOMER_REQUIREMENT_LIFECYCLE_STAGES.find((s) => s.key === stage) ?? CUSTOMER_REQUIREMENT_LIFECYCLE_STAGES[0];

export const formatOriginRef = (ref?: TCustomerRequirementOriginRef | null): string => {
  if (!ref) return "";
  return [ref.doc, ref.section].map((s) => (s ?? "").trim()).filter(Boolean).join(" · ");
};

export const formatBytesSize = (bytes?: number | null): string => {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export const getDisplayVersionNumber = (row: {
  approved_version?: number | null;
  effective_approval_state?: string;
  approval_state?: string;
}): number => {
  const base = row.approved_version;
  const eff = row.effective_approval_state ?? row.approval_state ?? "draft";
  if (!base) return 1;
  if (eff === "modified" || eff === "in_review" || eff === "rejected") return base + 1;
  return base;
};

export const CR_PILL_SHAPE_CLASS =
  "inline-flex max-w-full shrink-0 items-center gap-1 rounded-full border font-medium whitespace-nowrap";

export const CR_PILL_BASE_CLASS = `${CR_PILL_SHAPE_CLASS} h-[22px] px-2 text-12`;
export const CR_PILL_SM_CLASS = `${CR_PILL_SHAPE_CLASS} h-[20px] px-1.5 text-12`;

/** 详情卡片/子盒内的轻量次级按钮（28px，无前置图标，白底细框） */
export const CR_CARD_SEC_BTN =
  "inline-flex h-7 items-center justify-center gap-1 rounded-md border border-subtle bg-surface-1 px-2.5 text-12 font-medium whitespace-nowrap text-primary transition-colors hover:border-strong hover:bg-layer-1-hover disabled:pointer-events-none disabled:opacity-45";

/** 详情卡片主操作按钮（28px，无前置图标，白底轻强调） */
export const CR_CARD_ACCENT_BTN =
  "inline-flex h-7 items-center justify-center gap-1 rounded-md border border-accent-subtle bg-surface-1 px-2.5 text-12 font-semibold whitespace-nowrap text-accent-primary transition-colors hover:border-accent-strong hover:bg-accent-subtle disabled:pointer-events-none disabled:opacity-45";

/** 状态：圆点 + 文字 */
export const CustomerRequirementStatusBadge = ({
  status,
  className,
}: {
  status: TCustomerRequirementStatus | string;
  className?: string;
}) => (
  <span
    className={cx(
      "inline-flex min-w-0 items-center gap-1.5 text-12 font-medium whitespace-nowrap",
      status === "closed" ? "text-tertiary" : "text-primary",
      className
    )}
  >
    <span
      aria-hidden
      className={cx("size-[6px] shrink-0 rounded-full bg-current", STATUS_DOT_CLASS[status] ?? "text-[#94a3b8]")}
    />
    {CUSTOMER_REQUIREMENT_STATUS_LABEL[status] ?? status}
  </span>
);

/** 评审状态胶囊（带版本号） */
export const CustomerRequirementReviewBadge = ({
  status,
  version,
  dotSep = false,
  compact = false,
  className,
}: {
  status: TCustomerRequirementReviewStatus | string;
  version?: number | null;
  dotSep?: boolean;
  compact?: boolean;
  className?: string;
}) => (
  <span
    className={cx(
      CR_PILL_SHAPE_CLASS,
      compact ? "h-[20px] px-1.5 text-12" : "h-[22px] px-2 text-12",
      REVIEW_PILL_CLASS[status] ?? CR_PILL_TONE.slate,
      className
    )}
  >
    <span>{CUSTOMER_REQUIREMENT_REVIEW_LABEL[status] ?? status}</span>
    {version != null && (
      <span className="font-code">
        {dotSep ? `· v${version}` : `v${version}`}
      </span>
    )}
  </span>
);

export type TCloseReasonVisual = {
  label: string;
  isCompleted: boolean;
  badgePrefix: "已归档" | "已关闭";
  icon: "check" | "copy" | "minus" | "x" | "ban";
  pillClass: string;
  cardClass: string;
  circleClass: string;
  stateTextClass: string;
  bannerClass: string;
};

/**
 * 关闭原因语义视觉映射：区分「已完成」「重复」「不做」「已取消」及自定义关闭原因。
 */
export const getCloseReasonVisual = (reasonLabel?: string | null): TCloseReasonVisual => {
  const label = (reasonLabel ?? "").trim();
  if (!label || label === "已完成") {
    return {
      label: label || "已完成",
      isCompleted: true,
      badgePrefix: "已归档",
      icon: "check",
      pillClass: CR_PILL_TONE.ok,
      cardClass:
        "border-[#a7f3d0] bg-[#f3fcf8] hover:border-[#0f9f6e] dark:border-success-subtle dark:bg-success-subtle/30",
      circleClass: "border-[#0f9f6e] bg-[#0f9f6e] text-white",
      stateTextClass: "text-[#065f46] dark:text-success-primary",
      bannerClass:
        "border-[#a7f3d0] bg-[#ecfdf5] text-[#065f46] dark:border-success-subtle dark:bg-success-subtle/30 dark:text-success-primary",
    };
  }
  if (label === "重复") {
    return {
      label,
      isCompleted: false,
      badgePrefix: "已关闭",
      icon: "copy",
      pillClass: CR_PILL_TONE.purple,
      cardClass:
        "border-[#ddd6fe] bg-[#f5f3ff] hover:border-[#7c3aed] dark:border-purple-500/30 dark:bg-purple-500/15",
      circleClass: "border-[#7c3aed] bg-[#7c3aed] text-white",
      stateTextClass: "text-[#6d28d9] dark:text-purple-300",
      bannerClass:
        "border-[#ddd6fe] bg-[#f5f3ff] text-[#5b21b6] dark:border-purple-500/30 dark:bg-purple-500/15 dark:text-purple-300",
    };
  }
  if (label === "已取消") {
    return {
      label,
      isCompleted: false,
      badgePrefix: "已关闭",
      icon: "x",
      pillClass: CR_PILL_TONE.danger,
      cardClass:
        "border-[#fecaca] bg-[#fef2f2] hover:border-[#dc2626] dark:border-danger-subtle dark:bg-danger-subtle/30",
      circleClass: "border-[#dc2626] bg-[#dc2626] text-white",
      stateTextClass: "text-[#b91c1c] dark:text-danger-primary",
      bannerClass:
        "border-[#fecaca] bg-[#fef2f2] text-[#b91c1c] dark:border-danger-subtle dark:bg-danger-subtle/30 dark:text-danger-primary",
    };
  }
  return {
    label,
    isCompleted: false,
    badgePrefix: "已关闭",
    icon: label === "不做" ? "minus" : "ban",
    pillClass: CR_PILL_TONE.slate,
    cardClass:
      "border-[rgba(15,23,42,0.16)] bg-[#f1f5f9] hover:border-[#64748b] dark:border-subtle dark:bg-layer-3",
    circleClass: "border-[#64748b] bg-[#64748b] text-white",
    stateTextClass: "text-[#475569] dark:text-secondary",
    bannerClass:
      "border-[rgba(15,23,42,0.11)] bg-[#f1f5f9] text-[#334155] dark:border-subtle dark:bg-layer-2 dark:text-secondary",
  };
};

const LIFECYCLE_STAGE_NUM_CLASS: Record<TCustomerRequirementLifecycleStage, string> = {
  intake: "bg-accent-subtle text-accent-primary",
  align: "bg-warning-subtle text-warning-primary",
  review: "bg-accent-subtle text-accent-primary",
  implement: "bg-accent-subtle text-accent-primary",
  verify: "bg-accent-subtle text-accent-primary",
  closed: "bg-success-subtle text-success-primary",
};

/** 列表专用轻量生命周期展示：圆标序号 + 阶段名（去胶囊边框，降低表格视觉噪音） */
export const CustomerLifecycleStageCell = ({
  stage,
  closeReasonLabel,
  className,
}: {
  stage?: string | null;
  closeReasonLabel?: string | null;
  className?: string;
}) => {
  const meta = getLifecycleStageMeta(stage);
  const isClosedStage = meta.key === "closed";
  const closeVisual = isClosedStage ? getCloseReasonVisual(closeReasonLabel) : null;
  const trimmedReason = (closeReasonLabel ?? "").trim();
  const displayName = isClosedStage && trimmedReason ? `关闭 · ${trimmedReason}` : meta.name;

  const numTone =
    isClosedStage && closeVisual
      ? closeVisual.isCompleted
        ? "bg-success-subtle text-success-primary"
        : trimmedReason === "已取消"
          ? "bg-danger-subtle text-danger-primary"
          : trimmedReason === "重复"
            ? "bg-[#f5f3ff] text-[#6d28d9] dark:bg-purple-500/15 dark:text-purple-300"
            : "bg-layer-3 text-secondary"
      : (LIFECYCLE_STAGE_NUM_CLASS[meta.key] ?? "bg-accent-subtle text-accent-primary");

  return (
    <span
      title={isClosedStage && trimmedReason ? `${meta.name}（${trimmedReason}）` : `${meta.num} ${meta.name}`}
      className={cx("inline-flex max-w-full items-center gap-1.5 text-13 whitespace-nowrap text-primary", className)}
    >
      <span
        aria-hidden
        className={cx(
          "inline-grid size-[17px] shrink-0 place-items-center rounded-full text-11 font-semibold tabular-nums",
          numTone
        )}
      >
        {meta.num}
      </span>
      <span className="truncate">{displayName}</span>
    </span>
  );
};

/** 6 阶段生命周期胶囊（1 提出与录入 .. 6 关闭与归档，供详情页与变更单展示） */
export const CustomerLifecycleStageBadge = ({
  stage,
  closeReasonLabel,
  compact = false,
  className,
}: {
  stage?: string | null;
  /** 当处于「关闭与归档」阶段时，透传关闭原因以区分颜色与文案 */
  closeReasonLabel?: string | null;
  compact?: boolean;
  className?: string;
}) => {
  const meta = getLifecycleStageMeta(stage);
  const isClosedStage = meta.key === "closed";
  const closeVisual = isClosedStage ? getCloseReasonVisual(closeReasonLabel) : null;
  const trimmedReason = (closeReasonLabel ?? "").trim();
  const displayName = isClosedStage && trimmedReason ? `关闭 · ${trimmedReason}` : meta.name;

  return (
    <span
      title={isClosedStage && trimmedReason ? `${meta.name}（${trimmedReason}）` : meta.name}
      className={cx(
        CR_PILL_SHAPE_CLASS,
        compact ? "h-[20px] px-1.5 text-12" : "h-[22px] px-2 text-12",
        isClosedStage && closeVisual
          ? closeVisual.pillClass
          : (LIFECYCLE_STAGE_PILL_CLASS[meta.key] ?? CR_PILL_TONE.brand),
        className
      )}
    >
      <span className="font-semibold">{meta.num}</span>
      <span>{displayName}</span>
    </span>
  );
};

/** 优先级胶囊 */
export const CustomerPriorityBadge = ({
  priority,
  className,
}: {
  priority?: TRequirementPriority | null;
  className?: string;
}) => {
  const key: TRequirementPriority = priority ?? "none";
  return (
    <span className={cx(CR_PILL_BASE_CLASS, PRIORITY_PILL_CLASS[key], className)}>
      {CUSTOMER_REQUIREMENT_PRIORITY_LABEL[key] ?? key}
    </span>
  );
};

/** 一轮评审的结局 */
export const CustomerRequirementRoundBadge = ({ status }: { status: TCustomerRequirementRoundStatus }) => (
  <span className={cx(CR_PILL_BASE_CLASS, REVIEW_PILL_CLASS[status])}>
    {CUSTOMER_REQUIREMENT_ROUND_LABEL[status] ?? status}
  </span>
);

const pad = (value: number) => String(value).padStart(2, "0");

export const formatCustomerRequirementTime = (value: string | null | undefined) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export const customerRequirementDetailPath = (workspaceSlug: string, projectId: string, requirementId: string) =>
  `/${workspaceSlug}/projects/${projectId}/requirements/customer/${requirementId}`;

export const customerRequirementsListPath = (workspaceSlug: string, projectId: string) =>
  `/${workspaceSlug}/projects/${projectId}/requirements?kind=customer`;

export const CUSTOMER_REQUIREMENT_PEEK_PARAM = "ur";

/** 统一提取一条客户需求的多选负责人详情列表（兼容旧单选 assignee_detail）。 */
export const getRequirementAssignees = (
  row: Pick<TRequirement, "assignees_detail" | "assignee_detail">
): IUserLite[] => {
  if (row.assignees_detail && row.assignees_detail.length > 0) {
    return row.assignees_detail;
  }
  return row.assignee_detail ? [row.assignee_detail] : [];
};

/** 单人 / 多人负责人紧凑展示（支持自定义最多叠放头像数 + 姓名 / 首人 +N，带完整名单悬停提示）。 */
export const CustomerAssigneeStack = ({
  assignees,
  size = 18,
  maxAvatars = 3,
  emptyLabel = "未分配",
  className,
}: {
  assignees: IUserLite[];
  size?: number;
  maxAvatars?: number;
  emptyLabel?: string;
  className?: string;
}) => {
  if (!assignees.length) {
    return <span className={cx("text-12 font-normal text-placeholder", className)}>{emptyLabel}</span>;
  }
  const names = assignees.map((u) => u.display_name || u.email || "成员");
  const fullTitle = names.join("、");
  const compactLabel = names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`;

  return (
    <span
      title={fullTitle}
      className={cx("inline-flex min-w-0 items-center gap-1.5 text-12 text-secondary", className)}
    >
      <span className="inline-flex shrink-0 items-center -space-x-1.5">
        {assignees.slice(0, maxAvatars).map((member) => (
          <span
            key={member.id}
            className="inline-flex rounded-full ring-1 ring-surface-1"
          >
            <Avatar
              name={member.display_name}
              src={getFileURL(member.avatar_url ?? "")}
              fallbackBackgroundColor={getUserAvatarFallbackBackgroundColor(member)}
              size={size}
              showTooltip={false}
            />
          </span>
        ))}
      </span>
      <span className="truncate">{compactLabel}</span>
    </span>
  );
};

export const CUSTOMER_REQUIREMENT_HEADER_TITLE_ID = "customer-requirement-header-title";
export const CUSTOMER_REQUIREMENT_HEADER_ACTIONS_ID = "customer-requirement-header-actions";
