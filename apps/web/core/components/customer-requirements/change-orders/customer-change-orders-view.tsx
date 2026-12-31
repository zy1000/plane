import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  IUserLite,
  TDataDictionaryItemLite,
  TRequirementChangeItem,
  TRequirementChangeRequest,
  TRequirementChangeStatus,
} from "@plane/types";
import { Avatar, EModalPosition, EModalWidth, Loader, ModalCore } from "@plane/ui";
import { getFileURL } from "@plane/utils";
import { getUserAvatarFallbackBackgroundColor } from "@/helpers/user-avatar.helper";
import {
  useRequirementChangeRequestDetail,
  type useRequirementChangeRequests,
} from "@/hooks/store/use-requirement-changes";
import {
  CR_PILL_BASE_CLASS,
  CR_PILL_TONE,
  cx,
  formatCustomerRequirementTime,
} from "../constants";
import { ChangeOrderApprovalRail } from "./change-order-approval-rail";
import { ChangeOrderReviewContent } from "./change-order-review-content";

type TStatusFilterKey = "all" | "pending" | "approved" | "rejected";

const STATUS_TABS: { key: TStatusFilterKey; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "pending", label: "待审批" },
  { key: "approved", label: "已通过" },
  { key: "rejected", label: "已驳回" },
];

const CHANGE_STATUS_META: Record<TRequirementChangeStatus, { label: string; className: string }> = {
  pending: { label: "待审批", className: CR_PILL_TONE.info },
  approved: { label: "已通过", className: CR_PILL_TONE.ok },
  rejected: { label: "已驳回", className: CR_PILL_TONE.danger },
  cancelled: { label: "已撤回", className: CR_PILL_TONE.slate },
};

const formatCrCode = (seq: number) => `CR-${String(seq).padStart(3, "0")}`;

const formatShortDateTime = (value: string | null | undefined): string => {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const getChangeTypeSummary = (cr: TRequirementChangeRequest): string => {
  if (cr.deleted_count > 0 && cr.created_count === 0 && cr.updated_count === 0) return "删除评审";
  if (cr.created_count > 0 && cr.updated_count === 0) return "首次基线评审";
  if (cr.updated_count > 0 && cr.created_count === 0) return "需求变更评审";
  return `综合评审（${cr.requirement_count} 条）`;
};

const getVersionTransitionLabel = (item?: {
  change_type?: string;
  base_version?: number | null;
}): string => {
  if (!item) return "";
  const base = item.base_version;
  if (item.change_type === "delete") {
    return `${base ? `v${base}` : "草稿"} → 删除`;
  }
  const fromLabel = base ? `v${base}` : "草稿";
  const toLabel = `v${(base ?? 0) + 1}`;
  return `${fromLabel} → ${toLabel}`;
};

type TProps = {
  workspaceSlug: string;
  projectId: string;
  store: ReturnType<typeof useRequirementChangeRequests>;
  members?: IUserLite[];
  categories?: TDataDictionaryItemLite[];
  sources?: TDataDictionaryItemLite[];
  stakeholders?: TDataDictionaryItemLite[];
  openedChangeRequestId: string | null;
  onSelectChangeRequest: (changeRequestId: string | null) => void;
  onOpenRequirementDetail: (requirementId: string) => void;
  onSettled: () => void;
};

/**
 * 客户需求「变更单」三栏审批工作台：
 * 左栏主列表（搜索 + 带计数分段筛选 + 版本跃迁/时间卡片）+
 * 右侧吸顶审批动作头 + 中间主审阅区（元信息/说明 + 差异对比/首版快照）+ 右栏审批流与关联需求速览。
 */
export function CustomerChangeOrdersView({
  workspaceSlug,
  projectId,
  store,
  members = [],
  categories = [],
  sources = [],
  stakeholders = [],
  openedChangeRequestId,
  onSelectChangeRequest,
  onOpenRequirementDetail,
  onSettled,
}: TProps) {
  const [filterTab, setFilterTab] = useState<TStatusFilterKey>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [rejectComment, setRejectComment] = useState("");

  useEffect(() => {
    const nextStatus = filterTab === "all" ? undefined : filterTab;
    if (store.statusFilter !== nextStatus) {
      store.setStatusFilter(nextStatus);
    }
  }, [filterTab, store]);

  const rawList = store.changeRequestsPage.results;
  const list = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rawList;
    return rawList.filter((item) => {
      const preview = item.requirement_previews?.[0];
      const hay = [
        formatCrCode(item.sequence_id),
        preview?.display_id ?? "",
        preview?.title ?? "",
        item.created_by_detail?.display_name ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [rawList, searchQuery]);

  const statusCounts = useMemo(() => {
    const extra = (
      store.changeRequestsPage as {
        extra_stats?: { status_counts?: Record<string, number> } | null;
      }
    ).extra_stats?.status_counts;
    if (extra) {
      return {
        all: extra.all ?? rawList.length,
        pending: extra.pending ?? 0,
        approved: extra.approved ?? 0,
        rejected: extra.rejected ?? 0,
      };
    }
    return {
      all: store.changeRequestsPage.total_count ?? rawList.length,
      pending: rawList.filter((i) => i.status === "pending").length,
      approved: rawList.filter((i) => i.status === "approved").length,
      rejected: rawList.filter((i) => i.status === "rejected").length,
    };
  }, [rawList, store.changeRequestsPage]);

  const activeId = useMemo(() => {
    if (openedChangeRequestId && list.some((c) => c.id === openedChangeRequestId)) {
      return openedChangeRequestId;
    }
    if (openedChangeRequestId && !searchQuery.trim() && filterTab === "all") {
      return openedChangeRequestId;
    }
    return list[0]?.id ?? null;
  }, [filterTab, list, openedChangeRequestId, searchQuery]);

  const ownerScope = useMemo(
    () => ({ kind: "project_customer" as const, id: projectId }),
    [projectId]
  );

  const detail = useRequirementChangeRequestDetail({
    workspaceSlug,
    ownerScope,
    changeRequestId: activeId ?? undefined,
  });

  const cr = detail.changeRequest;
  const items: TRequirementChangeItem[] = useMemo(
    () => cr?.requirement_items ?? detail.itemsPage.results ?? [],
    [cr?.requirement_items, detail.itemsPage.results]
  );
  const primaryItem = items[0];
  const primaryPreview = cr?.requirement_previews?.[0];
  const primarySummary = cr?.primary_requirement_summary ?? null;
  const primaryTargetId = primarySummary?.id ?? primaryItem?.target_id ?? primaryPreview?.id ?? null;
  const primaryDisplayId =
    primarySummary?.display_id ?? primaryItem?.display_id ?? primaryPreview?.display_id ?? null;
  const primaryTitle =
    primaryItem?.title || primaryPreview?.title || primarySummary?.title || "客户需求";
  const hasImpact = Boolean(cr?.impact?.trim());

  const handleApprove = async () => {
    if (!cr) return;
    try {
      await detail.actOnChangeRequest("approved");
      await store.fetchChangeRequests();
      onSettled();
      setToast({
        type: TOAST_TYPE.SUCCESS,
        title: `已通过 ${formatCrCode(cr.sequence_id)}`,
        message: "客户需求基线已更新生效。",
      });
    } catch (err) {
      const msg = (err as { error?: string } | null)?.error ?? "审批操作失败，请稍后重试。";
      setToast({ type: TOAST_TYPE.ERROR, title: "操作失败", message: msg });
    }
  };

  const handleConfirmReject = async () => {
    if (!cr) return;
    try {
      await detail.actOnChangeRequest("rejected", rejectComment.trim() || undefined);
      setRejectModalOpen(false);
      setRejectComment("");
      await store.fetchChangeRequests();
      onSettled();
      setToast({
        type: TOAST_TYPE.WARNING,
        title: `已驳回 ${formatCrCode(cr.sequence_id)}`,
      });
    } catch (err) {
      const msg = (err as { error?: string } | null)?.error ?? "驳回操作失败，请稍后重试。";
      setToast({ type: TOAST_TYPE.ERROR, title: "驳回失败", message: msg });
    }
  };

  const handleWithdraw = async () => {
    if (!cr) return;
    try {
      await detail.cancelChangeRequest();
      await store.fetchChangeRequests();
      onSettled();
      setToast({
        type: TOAST_TYPE.SUCCESS,
        title: `已撤回 ${formatCrCode(cr.sequence_id)}`,
      });
    } catch (err) {
      const msg = (err as { error?: string } | null)?.error ?? "撤回失败，请稍后重试。";
      setToast({ type: TOAST_TYPE.ERROR, title: "撤回失败", message: msg });
    }
  };

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-[#f5f7fa] dark:bg-layer-1">
      {/* 左栏：316px 变更单主列表 */}
      <aside className="flex w-[316px] shrink-0 flex-col border-r border-[rgba(15,23,42,0.09)] bg-surface-1 dark:border-subtle">
        <div className="flex flex-col gap-2.5 border-b border-[rgba(15,23,42,0.06)] px-3.5 pt-3.5 pb-3 dark:border-subtle-1">
          <div className="flex items-center justify-between">
            <span className="text-[13.5px] font-bold text-[#0f172a] dark:text-primary">
              客户需求变更单
            </span>
            <span className="text-[11.5px] font-medium text-[#94a3b8] tabular-nums">
              共 {statusCounts.all} 单
            </span>
          </div>

          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索单号、需求标题或提交人"
            aria-label="搜索变更单"
            className="h-[30px] w-full rounded-[7px] border border-[rgba(15,23,42,0.09)] bg-[#f8fafc] px-2.5 text-12 text-[#0f172a] outline-none transition-colors placeholder:text-[#94a3b8] focus:border-[#0062a8] focus:bg-surface-1 focus:shadow-[0_0_0_2px_rgba(0,98,168,0.12)] dark:border-subtle dark:bg-layer-2 dark:text-primary"
          />

          {/* 官方分段开关样式 */}
          <div
            role="tablist"
            aria-label="变更单状态筛选"
            className="grid w-full grid-cols-4 gap-0.5 rounded-[8px] bg-layer-3 p-0.5"
          >
            {STATUS_TABS.map((tab) => {
              const isActive = filterTab === tab.key;
              const cnt = statusCounts[tab.key];
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setFilterTab(tab.key)}
                  className={cx(
                    "inline-flex h-[26px] items-center justify-center gap-[3px] rounded-[6px] px-1 text-[11.5px] whitespace-nowrap transition-all",
                    isActive
                      ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring ring-accent-subtle"
                      : "font-medium text-secondary hover:text-primary"
                  )}
                >
                  <span>{tab.label}</span>
                  <span
                    className={cx(
                      "text-[10.5px] font-semibold tabular-nums",
                      isActive ? "text-accent-primary" : "text-[#94a3b8]"
                    )}
                  >
                    {cnt}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="vertical-scrollbar scrollbar-sm flex flex-1 flex-col gap-1 overflow-y-auto p-2">
          {store.isLoading && rawList.length === 0 ? (
            <Loader className="space-y-2 p-1.5">
              <Loader.Item height="74px" />
              <Loader.Item height="74px" />
              <Loader.Item height="74px" />
            </Loader>
          ) : list.length === 0 ? (
            <div className="m-1.5 rounded-[10px] border border-dashed border-[rgba(15,23,42,0.14)] bg-[#f8fafc] px-4 py-7 text-center text-[12.5px] text-[#94a3b8] dark:border-subtle dark:bg-layer-1">
              {searchQuery.trim() ? "未找到匹配的变更单" : "暂无变更单"}
            </div>
          ) : (
            list.map((item) => {
              const isActive = item.id === activeId;
              const statusMeta = CHANGE_STATUS_META[item.status] ?? CHANGE_STATUS_META.pending;
              const preview = item.requirement_previews?.[0];
              const codeText = preview?.display_id ?? "";
              const verText = getVersionTransitionLabel(preview);
              const titleText =
                item.requirement_count > 1
                  ? `${preview?.title || "客户需求"}（等 ${item.requirement_count} 条）`
                  : (preview?.title || "客户需求");

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectChangeRequest(item.id)}
                  className={cx(
                    "relative flex w-full shrink-0 flex-col gap-[5px] rounded-[9px] border px-3 py-2.5 text-left transition-all",
                    isActive
                      ? "border-[#b8dbf4] bg-[#eef6fd] shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:border-accent-subtle dark:bg-accent-subtle/40"
                      : "border-transparent bg-transparent hover:border-[rgba(15,23,42,0.06)] hover:bg-[#f8fafc] dark:hover:bg-layer-1"
                  )}
                >
                  {isActive && (
                    <span
                      aria-hidden
                      className="absolute top-[9px] bottom-[9px] left-0 w-[3px] rounded-r-[3px] bg-[#0062a8] dark:bg-accent-primary"
                    />
                  )}

                  <div className="flex w-full items-center justify-between gap-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="font-code text-[11.5px] font-bold text-[#0062a8] dark:text-accent-primary">
                        {formatCrCode(item.sequence_id)}
                      </span>
                      {verText && (
                        <span
                          className={cx(
                            "rounded-[4px] px-1.5 py-[1px] font-code text-[10.5px] font-semibold",
                            isActive
                              ? "bg-[rgba(0,98,168,0.1)] text-[#0062a8] dark:bg-accent-subtle dark:text-accent-primary"
                              : "bg-[rgba(15,23,42,0.05)] text-[#64748b] dark:bg-layer-3 dark:text-tertiary"
                          )}
                        >
                          {verText}
                        </span>
                      )}
                    </div>
                    <span className={cx(CR_PILL_BASE_CLASS, statusMeta.className)}>
                      {statusMeta.label}
                    </span>
                  </div>

                  <div
                    className="truncate text-[12.5px] font-semibold text-[#0f172a] dark:text-primary"
                    title={titleText}
                  >
                    {titleText}
                  </div>

                  <div className="flex items-center justify-between gap-2 text-11 text-[#64748b] dark:text-tertiary">
                    <span className="min-w-0 truncate">
                      {[codeText, item.created_by_detail?.display_name ?? "系统"]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    <span className="shrink-0 text-[#94a3b8] tabular-nums">
                      {formatShortDateTime(item.created_at)}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* 右侧详情舞台 */}
      <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {!activeId ? (
          <div className="mx-auto my-7 w-full max-w-[560px] rounded-[10px] border border-dashed border-[rgba(15,23,42,0.14)] bg-surface-1 px-4 py-8 text-center text-[12.5px] text-[#94a3b8] dark:border-subtle">
            请选择左侧变更单查看详情
          </div>
        ) : detail.isLoading && !cr ? (
          <div className="p-6">
            <Loader className="space-y-3">
              <Loader.Item height="64px" />
              <Loader.Item height="320px" />
            </Loader>
          </div>
        ) : !cr ? (
          <div className="mx-auto my-7 w-full max-w-[560px] rounded-[10px] border border-[rgba(15,23,42,0.09)] bg-surface-1 p-8 text-center text-13 text-secondary dark:border-subtle">
            {detail.error ?? "未找到该变更单"}
          </div>
        ) : (
          <>
            {/* 固定吸顶审批头部 */}
            <header className="flex shrink-0 flex-wrap items-start justify-between gap-4 border-b border-[rgba(15,23,42,0.09)] bg-surface-1 px-6 py-3.5 dark:border-subtle">
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-code text-[13.5px] font-bold text-[#0062a8] dark:text-accent-primary">
                    {formatCrCode(cr.sequence_id)}
                  </span>
                  <span
                    className={cx(
                      CR_PILL_BASE_CLASS,
                      (CHANGE_STATUS_META[cr.status] ?? CHANGE_STATUS_META.pending).className
                    )}
                  >
                    {(CHANGE_STATUS_META[cr.status] ?? CHANGE_STATUS_META.pending).label}
                  </span>
                  {(primaryItem || primaryPreview) && (
                    <span className={cx(CR_PILL_BASE_CLASS, CR_PILL_TONE.slate, "font-code")}>
                      {getVersionTransitionLabel(primaryItem ?? primaryPreview)}
                    </span>
                  )}
                  <span className={cx(CR_PILL_BASE_CLASS, CR_PILL_TONE.slate)}>
                    {getChangeTypeSummary(cr)}
                  </span>
                </div>

                <h2 className="text-16 leading-[1.35] font-bold text-[#0f172a] dark:text-primary">
                  {primaryDisplayId && (
                    <span className="mr-1.5 font-code text-13 font-semibold text-[#64748b] dark:text-tertiary">
                      {primaryDisplayId}
                    </span>
                  )}
                  <span>
                    {cr.requirement_count > 1
                      ? `${primaryTitle}（等 ${cr.requirement_count} 条需求）`
                      : primaryTitle}
                  </span>
                </h2>
              </div>

              {/* 右上操作区（文字按钮不带图标，主次分组拉开） */}
              <div className="flex shrink-0 items-center gap-2 pt-0.5">
                {primaryTargetId && (
                  <button
                    type="button"
                    onClick={() => onOpenRequirementDetail(primaryTargetId)}
                    className="inline-flex h-[30px] items-center justify-center rounded-[7px] border border-[rgba(15,23,42,0.14)] bg-surface-1 px-3 text-[12.5px] font-medium whitespace-nowrap text-[#334155] transition-colors hover:border-[rgba(15,23,42,0.22)] hover:bg-[#f3f7fc] hover:text-[#0f172a] dark:border-subtle dark:text-secondary dark:hover:bg-layer-2"
                  >
                    打开关联需求
                  </button>
                )}
                {cr.status === "pending" && cr.can_cancel && (
                  <button
                    type="button"
                    disabled={detail.isMutating}
                    onClick={() => void handleWithdraw()}
                    className="inline-flex h-[30px] items-center justify-center rounded-[7px] px-3 text-[12.5px] font-medium whitespace-nowrap text-[#64748b] transition-colors hover:bg-[#f1f5f9] hover:text-[#0f172a] disabled:opacity-50 dark:text-tertiary dark:hover:bg-layer-2"
                  >
                    撤回评审
                  </button>
                )}
                {cr.status === "pending" && cr.can_approve && (
                  <>
                    <span
                      aria-hidden
                      className="mx-0.5 h-[18px] w-[1px] bg-[rgba(15,23,42,0.14)] dark:bg-subtle"
                    />
                    <button
                      type="button"
                      disabled={detail.isMutating}
                      onClick={() => {
                        setRejectComment("");
                        setRejectModalOpen(true);
                      }}
                      className="inline-flex h-[32px] items-center justify-center rounded-[7px] border border-[#fecaca] bg-surface-1 px-3.5 text-[12.5px] font-semibold whitespace-nowrap text-[#b91c1c] transition-colors hover:border-[#dc2626] hover:bg-[#fef2f2] disabled:opacity-50 dark:border-danger-subtle dark:text-danger-primary"
                    >
                      驳回
                    </button>
                    <button
                      type="button"
                      disabled={detail.isMutating}
                      onClick={() => void handleApprove()}
                      className="inline-flex h-[32px] items-center justify-center rounded-[7px] border border-[#0f9f6e] bg-[#0f9f6e] px-[15px] text-[12.5px] font-semibold whitespace-nowrap text-white shadow-[0_1px_3px_rgba(15,159,110,0.24)] transition-colors hover:border-[#0c875d] hover:bg-[#0c875d] disabled:opacity-50"
                    >
                      通过并生效
                    </button>
                  </>
                )}
              </div>
            </header>

            {/* 双栏审阅正文：左侧主审阅流 + 右侧审批流程与需求速览 */}
            <div className="vertical-scrollbar scrollbar-sm flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-4 xl:flex-row xl:gap-0 xl:overflow-hidden xl:p-0">
              {/* 主审阅列 */}
              <div className="vertical-scrollbar scrollbar-sm flex min-w-0 flex-1 flex-col gap-3.5 xl:overflow-y-auto xl:py-[18px] xl:pr-5 xl:pb-8 xl:pl-6">
                {/* 卡片 1：单行元信息条 + 变更原因与影响评估 */}
                <div className="shrink-0 overflow-hidden rounded-[12px] border border-[rgba(15,23,42,0.09)] bg-surface-1 shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:border-subtle">
                  <div className="flex flex-wrap items-center gap-x-[18px] gap-y-2 border-b border-[rgba(15,23,42,0.06)] bg-[#f8fafc] px-4 py-[11px] text-12 dark:border-subtle-1 dark:bg-layer-1">
                    <span className="inline-flex items-center gap-[7px]">
                      <span className="font-medium text-[#94a3b8]">提交人</span>
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#0f172a] dark:text-primary">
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
                            <span>{cr.created_by_detail.display_name}</span>
                          </>
                        ) : (
                          <span>系统</span>
                        )}
                      </span>
                    </span>

                    <span
                      aria-hidden
                      className="h-3 w-[1px] bg-[rgba(15,23,42,0.14)] dark:bg-subtle"
                    />

                    <span className="inline-flex items-center gap-[7px]">
                      <span className="font-medium text-[#94a3b8]">提交时间</span>
                      <span className="font-semibold text-[#0f172a] tabular-nums dark:text-primary">
                        {formatCustomerRequirementTime(cr.created_at) || "—"}
                      </span>
                    </span>

                    <span
                      aria-hidden
                      className="h-3 w-[1px] bg-[rgba(15,23,42,0.14)] dark:bg-subtle"
                    />

                    <span className="inline-flex items-center gap-[7px]">
                      <span className="font-medium text-[#94a3b8]">涉及需求</span>
                      <span className="font-semibold text-[#0f172a] tabular-nums dark:text-primary">
                        {cr.requirement_count} 条
                      </span>
                    </span>
                  </div>

                  <div className="p-4">
                    <div
                      className={cx(
                        "grid gap-3",
                        hasImpact ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1"
                      )}
                    >
                      <div className="flex flex-col gap-[5px] rounded-[9px] border border-[rgba(15,23,42,0.06)] bg-[#f8fafc] px-[13px] py-[11px] dark:border-subtle-1 dark:bg-layer-1">
                        <span className="text-[11.5px] font-semibold text-[#64748b] dark:text-tertiary">
                          变更原因与说明
                        </span>
                        <div className="text-[12.5px] leading-[1.6] whitespace-pre-wrap text-[#0f172a] dark:text-primary">
                          {cr.reason?.trim() || (
                            <span className="text-[#94a3b8]">未填写变更说明</span>
                          )}
                        </div>
                      </div>

                      {hasImpact && (
                        <div className="flex flex-col gap-[5px] rounded-[9px] border border-[rgba(15,23,42,0.06)] bg-[#f8fafc] px-[13px] py-[11px] dark:border-subtle-1 dark:bg-layer-1">
                          <span className="text-[11.5px] font-semibold text-[#64748b] dark:text-tertiary">
                            影响范围评估
                          </span>
                          <div className="text-[12.5px] leading-[1.6] whitespace-pre-wrap text-[#0f172a] dark:text-primary">
                            {cr.impact}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* 卡片 2：审阅核心内容（字段 Diff 或首版基线快照） */}
                <ChangeOrderReviewContent
                  items={items}
                  members={members}
                  categories={categories}
                  sources={sources}
                  stakeholders={stakeholders}
                  primarySummary={primarySummary}
                  onOpenRequirementDetail={onOpenRequirementDetail}
                />
              </div>

              {/* 右侧审批流与关联需求速览栏 */}
              <ChangeOrderApprovalRail
                changeRequest={cr}
                primarySummary={primarySummary}
                primaryTargetId={primaryTargetId}
                primaryDisplayId={primaryDisplayId}
                onOpenRequirementDetail={onOpenRequirementDetail}
              />
            </div>
          </>
        )}
      </section>

      {/* 驳回意见弹窗 */}
      <ModalCore
        isOpen={rejectModalOpen}
        handleClose={() => setRejectModalOpen(false)}
        position={EModalPosition.CENTER}
        width={EModalWidth.LG}
        className="sm:max-w-[460px]"
      >
        <div className="flex flex-col">
          <div className="flex items-center justify-between border-b border-[rgba(15,23,42,0.06)] px-[18px] py-3.5 dark:border-subtle-1">
            <h3 className="text-14 font-bold text-[#0f172a] dark:text-primary">驳回变更单</h3>
            <button
              type="button"
              onClick={() => setRejectModalOpen(false)}
              aria-label="关闭"
              className="grid size-7 place-items-center rounded-[6px] text-[#64748b] hover:bg-layer-1 hover:text-primary"
            >
              <X className="size-4" />
            </button>
          </div>
          <div className="px-[18px] py-4">
            <label className="mb-1.5 block text-12 font-semibold text-[#334155] dark:text-secondary">
              驳回说明
            </label>
            <textarea
              rows={4}
              value={rejectComment}
              onChange={(e) => setRejectComment(e.target.value)}
              placeholder="填写驳回原因或需补充澄清的内容"
              className="min-h-[88px] w-full rounded-[8px] border border-[rgba(15,23,42,0.14)] bg-surface-1 px-3 py-2 text-[12.5px] text-[#0f172a] outline-none placeholder:text-[#94a3b8] focus:border-[#0062a8] focus:shadow-[0_0_0_2px_rgba(0,98,168,0.14)] dark:border-subtle dark:bg-layer-2 dark:text-primary"
            />
          </div>
          <div className="flex items-center justify-end gap-2 border-t border-[rgba(15,23,42,0.06)] bg-[#f8fafc] px-[18px] py-3 dark:border-subtle-1 dark:bg-layer-1">
            <button
              type="button"
              onClick={() => setRejectModalOpen(false)}
              className="inline-flex h-[30px] items-center justify-center rounded-[7px] border border-[rgba(15,23,42,0.14)] bg-surface-1 px-3 text-[12.5px] font-medium text-[#334155] hover:bg-[#f3f7fc] dark:border-subtle dark:text-secondary"
            >
              取消
            </button>
            <button
              type="button"
              disabled={detail.isMutating}
              onClick={() => void handleConfirmReject()}
              className="inline-flex h-[32px] items-center justify-center rounded-[7px] border border-[#dc2626] bg-[#dc2626] px-3.5 text-[12.5px] font-semibold text-white hover:border-[#b91c1c] hover:bg-[#b91c1c] disabled:opacity-50"
            >
              确认驳回
            </button>
          </div>
        </div>
      </ModalCore>
    </div>
  );
}
