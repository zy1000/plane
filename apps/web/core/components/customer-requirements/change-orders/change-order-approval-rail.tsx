import { Check, X } from "lucide-react";
import type {
  TCustomerRequirementChangePrimarySummary,
  TRequirementChangeRequestDetail,
} from "@plane/types";
import { Avatar } from "@plane/ui";
import { getFileURL } from "@plane/utils";
import { getUserAvatarFallbackBackgroundColor } from "@/helpers/user-avatar.helper";
import {
  CR_PILL_BASE_CLASS,
  CR_PILL_TONE,
  CustomerLifecycleStageBadge,
  cx,
  getApprovalTypeLabel,
} from "../constants";

const formatShortDateTime = (value: string | null | undefined): string => {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

type TProps = {
  changeRequest: TRequirementChangeRequestDetail;
  primarySummary?: TCustomerRequirementChangePrimarySummary | null;
  primaryTargetId?: string | null;
  primaryDisplayId?: string | null;
  onOpenRequirementDetail: (requirementId: string) => void;
};

/**
 * 变更单右侧「审批流程」与「关联需求速览」栏（308px）。
 */
export function ChangeOrderApprovalRail({
  changeRequest: cr,
  primarySummary,
  primaryTargetId,
  primaryDisplayId,
  onOpenRequirementDetail,
}: TProps) {
  const ruleLabel = getApprovalTypeLabel(cr.approval_type, cr.required_count);
  const finalDone = cr.status === "approved";
  const finalEnded = cr.status === "rejected" || cr.status === "cancelled";

  const targetVersion =
    primarySummary?.approved_version != null ? `v${primarySummary.approved_version}` : null;
  const finalTitle = finalDone
    ? targetVersion
      ? `基线 ${targetVersion} 已生效`
      : "审批通过，基线已生效"
    : cr.status === "rejected"
      ? "审批已驳回，待修订重提"
      : cr.status === "cancelled"
        ? "变更单已撤回"
        : "等待审批通过后更新基线";

  const displayCode = primarySummary?.display_id ?? primaryDisplayId ?? "";
  const targetId = primarySummary?.id ?? primaryTargetId ?? null;

  return (
    <aside className="vertical-scrollbar scrollbar-sm flex w-full shrink-0 flex-col gap-3.5 xl:w-[308px] xl:overflow-y-auto xl:py-[18px] xl:pr-[22px] xl:pb-8">
      {/* 卡片 1：审批流程 */}
      <div className="shrink-0 overflow-hidden rounded-[12px] border border-[rgba(15,23,42,0.09)] bg-surface-1 shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:border-subtle">
        <div className="flex items-center justify-between gap-2 border-b border-[rgba(15,23,42,0.06)] px-4 py-3 dark:border-subtle-1">
          <span className="text-13 font-bold text-[#0f172a] dark:text-primary">审批流程</span>
          <span className={cx(CR_PILL_BASE_CLASS, CR_PILL_TONE.slate)}>{ruleLabel}</span>
        </div>

        <div className="p-4">
          <div className="flex flex-col">
            {/* 节点 1：发起评审 */}
            <div className="relative flex gap-[11px] pb-4">
              <span
                aria-hidden
                className="absolute top-[22px] bottom-[2px] left-[9px] w-[2px] bg-[#a7f3d0] dark:bg-success-subtle"
              />
              <span className="relative z-10 mt-[1px] grid size-5 shrink-0 place-items-center rounded-full border-[2px] border-surface-1 bg-[#0f9f6e] text-white shadow-[0_0_0_1px_#a7f3d0]">
                <Check className="size-3" strokeWidth={2.8} />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[12.5px] font-bold text-[#0f172a] dark:text-primary">
                    发起评审
                  </span>
                  <span className="text-11 whitespace-nowrap text-[#94a3b8] tabular-nums">
                    {formatShortDateTime(cr.created_at)}
                  </span>
                </div>
                <div className="mt-0.5 flex items-center justify-between gap-2 rounded-[8px] border border-[rgba(15,23,42,0.06)] bg-[#f8fafc] px-2 py-1.5 dark:border-subtle-1 dark:bg-layer-1">
                  <span className="flex min-w-0 items-center gap-[7px] text-12 font-semibold text-[#0f172a] dark:text-primary">
                    {cr.created_by_detail ? (
                      <>
                        <Avatar
                          name={cr.created_by_detail.display_name}
                          src={getFileURL(cr.created_by_detail.avatar_url ?? "")}
                          fallbackBackgroundColor={getUserAvatarFallbackBackgroundColor(
                            cr.created_by_detail
                          )}
                          size={20}
                          showTooltip={false}
                        />
                        <span className="truncate">{cr.created_by_detail.display_name}</span>
                      </>
                    ) : (
                      <span>系统</span>
                    )}
                  </span>
                  <span className={cx(CR_PILL_BASE_CLASS, CR_PILL_TONE.slate)}>已提交</span>
                </div>
              </div>
            </div>

            {/* 节点 2..N：评审人审批 */}
            {cr.approvals.length === 0 ? (
              <div className="relative flex gap-[11px] pb-4">
                <span
                  aria-hidden
                  className="absolute top-[22px] bottom-[2px] left-[9px] w-[2px] bg-[#a7f3d0] dark:bg-success-subtle"
                />
                <span className="relative z-10 mt-[1px] grid size-5 shrink-0 place-items-center rounded-full border-[2px] border-surface-1 bg-[#0f9f6e] text-white shadow-[0_0_0_1px_#a7f3d0]">
                  <Check className="size-3" strokeWidth={2.8} />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[12.5px] font-bold text-[#0f172a] dark:text-primary">
                      无需评审
                    </span>
                    <span className="text-11 whitespace-nowrap text-[#94a3b8]">自动通过</span>
                  </div>
                </div>
              </div>
            ) : (
              cr.approvals.map((ap, idx) => {
                const isDone = ap.action === "approved";
                const isRej = ap.action === "rejected";
                const isPending = !ap.action;
                const lineColor = isDone
                  ? "bg-[#a7f3d0] dark:bg-success-subtle"
                  : isRej
                    ? "bg-[#fecaca] dark:bg-danger-subtle"
                    : "bg-[rgba(15,23,42,0.09)] dark:bg-subtle";

                const statusLabel = isDone
                  ? "已通过"
                  : isRej
                    ? "已驳回"
                    : cr.status === "pending"
                      ? "待审批"
                      : "未表态";
                const statusTone = isDone
                  ? CR_PILL_TONE.ok
                  : isRej
                    ? CR_PILL_TONE.danger
                    : cr.status === "pending"
                      ? CR_PILL_TONE.info
                      : CR_PILL_TONE.slate;

                return (
                  <div key={ap.id} className="relative flex gap-[11px] pb-4">
                    <span
                      aria-hidden
                      className={cx("absolute top-[22px] bottom-[2px] left-[9px] w-[2px]", lineColor)}
                    />
                    <span
                      className={cx(
                        "relative z-10 mt-[1px] grid size-5 shrink-0 place-items-center rounded-full border-[2px] border-surface-1 text-11 font-bold",
                        isDone
                          ? "bg-[#0f9f6e] text-white shadow-[0_0_0_1px_#a7f3d0]"
                          : isRej
                            ? "bg-[#dc2626] text-white shadow-[0_0_0_1px_#fecaca]"
                            : isPending && cr.status === "pending"
                              ? "bg-[#eff6ff] text-[#0062a8] shadow-[0_0_0_1.5px_#0062a8]"
                              : "bg-[#f1f5f9] text-[#94a3b8] shadow-[0_0_0_1px_rgba(15,23,42,0.14)]"
                      )}
                    >
                      {isDone ? (
                        <Check className="size-3" strokeWidth={2.8} />
                      ) : isRej ? (
                        <X className="size-3" strokeWidth={2.8} />
                      ) : (
                        idx + 1
                      )}
                    </span>

                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-[12.5px] font-bold text-[#0f172a] dark:text-primary">
                          评审人审批
                        </span>
                        <span className="text-11 whitespace-nowrap text-[#94a3b8] tabular-nums">
                          {ap.acted_at
                            ? formatShortDateTime(ap.acted_at)
                            : cr.status === "pending"
                              ? "等待处理"
                              : "—"}
                        </span>
                      </div>

                      <div className="mt-0.5 flex items-center justify-between gap-2 rounded-[8px] border border-[rgba(15,23,42,0.06)] bg-[#f8fafc] px-2 py-1.5 dark:border-subtle-1 dark:bg-layer-1">
                        <span className="flex min-w-0 items-center gap-[7px] text-12 font-semibold text-[#0f172a] dark:text-primary">
                          {ap.approver_detail ? (
                            <>
                              <Avatar
                                name={ap.approver_detail.display_name}
                                src={getFileURL(ap.approver_detail.avatar_url ?? "")}
                                fallbackBackgroundColor={getUserAvatarFallbackBackgroundColor(
                                  ap.approver_detail
                                )}
                                size={20}
                                showTooltip={false}
                              />
                              <span className="truncate">{ap.approver_detail.display_name}</span>
                            </>
                          ) : (
                            <span>评审人</span>
                          )}
                        </span>
                        <span className={cx(CR_PILL_BASE_CLASS, statusTone)}>{statusLabel}</span>
                      </div>

                      {ap.comment && (
                        <div
                          className={cx(
                            "mt-1 rounded-[7px] border-l-[2.5px] px-2.5 py-[7px] text-12 leading-[1.5] whitespace-pre-wrap",
                            isRej
                              ? "border-l-[#dc2626] bg-[#fef2f2] text-[#b91c1c] dark:bg-danger-subtle/30 dark:text-danger-primary"
                              : isDone
                                ? "border-l-[#0f9f6e] bg-[#f4fdf8] text-[#065f46] dark:bg-success-subtle/30 dark:text-success-primary"
                                : "border-l-[rgba(15,23,42,0.2)] bg-[#f8fafc] text-[#334155] dark:bg-layer-1 dark:text-secondary"
                          )}
                        >
                          {ap.comment}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}

            {/* 终态节点 */}
            <div className="relative flex items-center gap-[11px]">
              <span
                className={cx(
                  "relative z-10 grid size-5 shrink-0 place-items-center rounded-full border-[2px] border-surface-1 text-11 font-bold",
                  finalDone
                    ? "bg-[#0f9f6e] text-white shadow-[0_0_0_1px_#a7f3d0]"
                    : finalEnded
                      ? "bg-[#dc2626] text-white shadow-[0_0_0_1px_#fecaca]"
                      : "bg-[#f1f5f9] text-[#94a3b8] shadow-[0_0_0_1px_rgba(15,23,42,0.14)]"
                )}
              >
                {finalDone ? (
                  <Check className="size-3" strokeWidth={2.8} />
                ) : finalEnded ? (
                  <X className="size-3" strokeWidth={2.8} />
                ) : (
                  <span className="size-1.5 rounded-full bg-[#94a3b8]" />
                )}
              </span>
              <span
                className={cx(
                  "text-[12.5px]",
                  finalDone || finalEnded
                    ? "font-bold text-[#0f172a] dark:text-primary"
                    : "font-semibold text-[#64748b] dark:text-tertiary"
                )}
              >
                {finalTitle}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 卡片 2：关联需求速览 */}
      {primarySummary && (
        <div className="shrink-0 overflow-hidden rounded-[12px] border border-[rgba(15,23,42,0.09)] bg-surface-1 shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:border-subtle">
          <div className="flex items-center justify-between gap-2 border-b border-[rgba(15,23,42,0.06)] px-4 py-3 dark:border-subtle-1">
            <span className="text-13 font-bold text-[#0f172a] dark:text-primary">关联需求速览</span>
            {displayCode && (
              <span className="font-code text-[11.5px] font-bold text-[#0062a8] dark:text-accent-primary">
                {displayCode}
              </span>
            )}
          </div>

          <div className="p-4">
            <div className="flex flex-col gap-[9px] text-12">
              <div className="flex items-center justify-between gap-2.5">
                <span className="font-medium text-[#94a3b8]">当前阶段</span>
                <CustomerLifecycleStageBadge stage={primarySummary.lifecycle_stage} />
              </div>

              <div className="flex items-center justify-between gap-2.5">
                <span className="font-medium text-[#94a3b8]">生效基线</span>
                <span className="font-code font-semibold text-[#0f172a] dark:text-primary">
                  {primarySummary.approved_version ? `v${primarySummary.approved_version}` : "尚无基线"}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2.5">
                <span className="font-medium text-[#94a3b8]">需求分类</span>
                <span className="truncate font-semibold text-[#0f172a] dark:text-primary">
                  {primarySummary.customer_category_label || "未分类"}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2.5">
                <span className="font-medium text-[#94a3b8]">需求来源</span>
                <span className="truncate font-semibold text-[#0f172a] dark:text-primary">
                  {primarySummary.customer_source_label || "未设置"}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2.5">
                <span className="shrink-0 font-medium text-[#94a3b8]">需求相关方</span>
                <span
                  className="truncate font-semibold text-[#0f172a] dark:text-primary"
                  title={primarySummary.customer_stakeholder_labels?.join("、") || "未设置"}
                >
                  {primarySummary.customer_stakeholder_labels?.length
                    ? primarySummary.customer_stakeholder_labels.join("、")
                    : "未设置"}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2.5">
                <span className="font-medium text-[#94a3b8]">负责人</span>
                <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-[#0f172a] dark:text-primary">
                  {primarySummary.assignee_detail ? (
                    <>
                      <Avatar
                        name={primarySummary.assignee_detail.display_name}
                        src={getFileURL(primarySummary.assignee_detail.avatar_url ?? "")}
                        fallbackBackgroundColor={getUserAvatarFallbackBackgroundColor(
                          primarySummary.assignee_detail
                        )}
                        size={19}
                        showTooltip={false}
                      />
                      <span className="truncate">
                        {primarySummary.assignee_detail.display_name}
                      </span>
                    </>
                  ) : (
                    <span className="font-normal text-[#94a3b8]">未分配</span>
                  )}
                </span>
              </div>
            </div>

            {targetId && (
              <div className="mt-3 flex justify-end border-t border-[rgba(15,23,42,0.06)] pt-2.5 dark:border-subtle-1">
                <button
                  type="button"
                  onClick={() => onOpenRequirementDetail(targetId)}
                  className="text-12 font-semibold text-[#0062a8] hover:underline dark:text-accent-primary"
                >
                  进入需求工作台 →
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
