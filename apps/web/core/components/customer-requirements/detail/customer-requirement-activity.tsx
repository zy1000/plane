import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import type { TRequirementApprovalType } from "@plane/types";
import type {
  TCustomerRequirementActivity,
  TCustomerRequirementReviewStatus,
  TCustomerRequirementStatus,
} from "@/types/customer-requirement";
import {
  CUSTOMER_REQUIREMENT_DECISION_LABEL,
  CUSTOMER_REQUIREMENT_REVIEW_LABEL,
  CUSTOMER_REQUIREMENT_STATUS_LABEL,
  formatCustomerRequirementTime,
  getApprovalTypeLabel,
} from "../constants";

const FIELD_LABEL: Record<string, string> = {
  title: "标题",
  description_html: "描述",
  acceptance_criteria_html: "验收标准",
  module: "模块",
  owner: "负责人",
  source: "来源",
  requirement_type: "需求类型",
  priority: "优先级",
  status: "状态",
};

const Value = ({ children, muted = false }: { children: ReactNode; muted?: boolean }) => (
  <span className={muted ? "text-tertiary" : "font-medium break-all text-primary"}>{children}</span>
);

/** 旧值 → 新值；空值写「未设置」 */
const Change = ({ from, to }: { from: string | null; to: string | null }) => (
  <>
    <Value muted={!from}>{from || "未设置"}</Value>
    <ArrowRight className="size-3 shrink-0 text-placeholder" />
    <Value muted={!to}>{to || "未设置"}</Value>
  </>
);

const roundOf = (activity: TCustomerRequirementActivity) =>
  typeof activity.extra?.round === "number" ? `第 ${activity.extra.round} 轮` : "";

/** 一条历史在人名后面的那句话 */
const describe = (activity: TCustomerRequirementActivity): ReactNode => {
  const { verb, field, old_value: from, new_value: to, extra } = activity;
  switch (verb) {
    case "created":
      if (field === "attachment") return <>上传了附件 <Value>{to}</Value></>;
      return "创建了需求";
    case "deleted":
      return <>删除了附件 <Value>{from}</Value></>;
    case "linked":
      return (
        <>
          关联了{field === "dev_requirement" ? "研发需求" : field === "clarification" ? "需求澄清" : "工作项"}{" "}
          <Value>{to}</Value>
        </>
      );
    case "unlinked":
      return (
        <>
          取消关联{field === "dev_requirement" ? "研发需求" : field === "clarification" ? "需求澄清" : "工作项"}{" "}
          <Value>{from}</Value>
        </>
      );
    case "review_submitted": {
      const reviewers = Array.isArray(extra?.reviewers) ? (extra.reviewers as string[]).join("、") : "";
      const rule = getApprovalTypeLabel(
        (extra?.approval_type as TRequirementApprovalType) ?? "any",
        extra?.required_count as number | null
      );
      return (
        <>
          提交了评审
          <Value muted>
            {[roundOf(activity), rule, reviewers && `评审人：${reviewers}`].filter(Boolean).join(" · ")}
          </Value>
        </>
      );
    }
    case "review_withdrawn":
      return <>撤回了评审 <Value muted>{roundOf(activity)}</Value></>;
    case "review_decided":
      return (
        <>
          给出评审结论 <Value>{CUSTOMER_REQUIREMENT_DECISION_LABEL[to as "approved" | "rejected"] ?? to}</Value>
          <Value muted>{roundOf(activity)}</Value>
        </>
      );
    case "review_concluded":
      return (
        <>
          {roundOf(activity)}评审结束，结论{" "}
          <Value>{CUSTOMER_REQUIREMENT_REVIEW_LABEL[to as TCustomerRequirementReviewStatus] ?? to}</Value>
        </>
      );
    case "review_reset":
      return "修改了内容，评审回到草稿";
    case "updated": {
      const label = FIELD_LABEL[field ?? ""] ?? field ?? "";
      if (field === "description_html" || field === "acceptance_criteria_html" || (from === null && to === null)) {
        return <>更新了{label}</>;
      }
      if (field === "status") {
        const reason = typeof extra?.close_reason === "string" ? extra.close_reason : "";
        return (
          <>
            把状态从
            <Change
              from={CUSTOMER_REQUIREMENT_STATUS_LABEL[from as TCustomerRequirementStatus] ?? from}
              to={CUSTOMER_REQUIREMENT_STATUS_LABEL[to as TCustomerRequirementStatus] ?? to}
            />
            {reason && <Value muted>关闭原因：{reason}</Value>}
          </>
        );
      }
      return (
        <>
          把{label}从
          <Change from={from} to={to} />
        </>
      );
    }
    default:
      return verb;
  }
};

/** 活动：变更历史按时间倒序，一行一条；评审意见、关闭原因说明另起一行 */
export const CustomerRequirementActivityList = ({ activities }: { activities: TCustomerRequirementActivity[] }) => {
  if (activities.length === 0) return <p className="py-3 text-14 text-placeholder">还没有活动记录</p>;
  const ordered = [...activities].reverse();
  return (
    <ul className="flex flex-col">
      {ordered.map((activity) => {
        const note =
          activity.comment ||
          (typeof activity.extra?.close_reason_note === "string" ? activity.extra.close_reason_note : "");
        return (
          <li key={activity.id} className="flex gap-3 py-1.5">
            <span className="mt-[9px] size-2 shrink-0 rounded-full bg-layer-3" aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="flex min-h-6 flex-wrap items-center gap-x-1.5 gap-y-1 text-13 text-secondary">
                <span className="font-medium text-primary">{activity.actor_detail?.display_name ?? "系统"}</span>
                {describe(activity)}
                <time dateTime={activity.created_at} className="ml-auto pl-2 text-12 text-placeholder tabular-nums">
                  {formatCustomerRequirementTime(activity.created_at)}
                </time>
              </div>
              {note && (
                <p className="mt-0.5 text-13 leading-5 break-words whitespace-pre-wrap text-tertiary">{note}</p>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
};
