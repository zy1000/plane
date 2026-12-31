import { useEffect, useMemo, useRef, useState } from "react";
import { CloseIcon, SearchIcon } from "@plane/propel/icons";
import type { TRequirement } from "@plane/types";
import { Loader } from "@plane/ui";
import { CUSTOMER_REQUIREMENT_LIFECYCLE_STAGES } from "@/types/customer-requirement";
import {
  CR_PILL_TONE,
  CUSTOMER_REQUIREMENT_REVIEW_LABEL,
  CustomerAssigneeStack,
  cx,
  formatOriginRef,
  getCloseReasonVisual,
  getDisplayVersionNumber,
  getLifecycleStageMeta,
  getRequirementAssignees,
} from "../constants";
import { DetailSelect, type TDetailSelectOption } from "./detail-select";

type TProps = {
  items: TRequirement[];
  isLoading: boolean;
  activeRequirementId: string;
  collapsed: boolean;
  onSelect: (requirementId: string) => void;
  onFilteredIdsChange?: (ids: string[]) => void;
};

const APPROVAL_PILL_TONE: Record<string, string> = {
  draft: CR_PILL_TONE.slate,
  modified: CR_PILL_TONE.warn,
  in_review: CR_PILL_TONE.info,
  approved: CR_PILL_TONE.ok,
  rejected: CR_PILL_TONE.danger,
  pending_deletion: CR_PILL_TONE.danger,
};

const RAIL_PILL_BASE =
  "inline-flex max-w-full shrink-0 items-center gap-1 rounded-full border font-semibold whitespace-nowrap";

const RAIL_METRIC_BASE =
  "inline-flex h-[18px] items-center rounded-full px-1.5 text-[10.5px] font-semibold whitespace-nowrap tabular-nums";

const RAIL_METRIC_TONE = {
  default: "bg-[#f1f5f9] text-[#334155] dark:bg-layer-3 dark:text-secondary",
  warn: "bg-[#fffbeb] text-[#92400e] dark:bg-warning-subtle dark:text-warning-primary",
  danger: "bg-[#fef2f2] text-[#b91c1c] dark:bg-danger-subtle dark:text-danger-primary",
  ok: "bg-[#ecfdf5] text-[#065f46] dark:bg-success-subtle dark:text-success-primary",
} as const;

const APPROVAL_FILTER_OPTIONS: TDetailSelectOption[] = [
  { value: "all", label: "全部审批" },
  { value: "draft", label: "草稿", dotColor: "#94a3b8" },
  { value: "modified", label: "变更中", dotColor: "#f59e0b" },
  { value: "in_review", label: "评审中", dotColor: "#2563eb" },
  { value: "approved", label: "已通过", dotColor: "#10b981" },
  { value: "rejected", label: "已驳回", dotColor: "#ef4444" },
];

/**
 * 详情工作台左侧 288px 需求卡片列表（对齐 demo 卡片样式：白底细框卡片、选中左侧蓝条、状态/指标胶囊与负责人）。
 */
export function DetailCardRail({
  items,
  isLoading,
  activeRequirementId,
  collapsed,
  onSelect,
  onFilteredIdsChange,
}: TProps) {
  const [search, setSearch] = useState("");
  const [stageFilter, setStageFilter] = useState("all");
  const [approvalFilter, setApprovalFilter] = useState("all");
  const activeCardRef = useRef<HTMLButtonElement | null>(null);

  const stageFilterOptions = useMemo<TDetailSelectOption[]>(
    () => [
      { value: "all", label: "全部阶段" },
      ...CUSTOMER_REQUIREMENT_LIFECYCLE_STAGES.map((s) => ({
        value: s.key,
        label: `${s.num} ${s.name}`,
      })),
    ],
    []
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((r) => {
      if (stageFilter !== "all" && r.lifecycle_stage !== stageFilter) return false;
      const effApproval = r.effective_approval_state ?? r.approval_state;
      if (approvalFilter !== "all" && effApproval !== approvalFilter) return false;
      if (q) {
        const assignees = getRequirementAssignees(r);
        const hay = [
          r.display_id,
          r.title,
          r.customer_category_detail?.label,
          r.customer_source_detail?.label,
          ...(r.customer_stakeholders_detail ?? []).map((s) => s.label),
          r.module_name,
          formatOriginRef(r.origin_ref),
          ...assignees.map((u) => u.display_name),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [approvalFilter, items, search, stageFilter]);

  useEffect(() => {
    onFilteredIdsChange?.(filteredItems.map((r) => r.id));
  }, [filteredItems, onFilteredIdsChange]);

  useEffect(() => {
    activeCardRef.current?.scrollIntoView({ block: "nearest" });
  }, [activeRequirementId, filteredItems.length]);

  if (collapsed) return null;

  return (
    <aside className="flex w-[288px] shrink-0 flex-col border-r border-subtle bg-surface-1 select-none">
      <div className="flex flex-col gap-2 border-b border-subtle-1 px-3 pt-3 pb-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-13 font-semibold text-primary">
            <span>客户需求</span>
            <span className="text-12 font-medium text-tertiary tabular-nums">
              {filteredItems.length}/{items.length}
            </span>
          </span>
        </div>

        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-placeholder" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索编号、标题或负责人"
            className="h-8 w-full rounded-md border border-subtle bg-layer-1 pr-7 pl-8 text-13 text-primary outline-none transition-colors placeholder:text-placeholder focus:border-accent-strong focus:bg-surface-1 focus:ring-2 focus:ring-accent-subtle"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="清除搜索"
              className="absolute top-1/2 right-2 -translate-y-1/2 text-placeholder hover:text-primary"
            >
              <CloseIcon className="size-3.5" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <DetailSelect
            value={stageFilter}
            options={stageFilterOptions}
            onChange={setStageFilter}
            active={stageFilter !== "all"}
            ariaLabel="按阶段筛选"
            className="!h-[30px] !px-2 !text-12"
          />
          <DetailSelect
            value={approvalFilter}
            options={APPROVAL_FILTER_OPTIONS}
            onChange={setApprovalFilter}
            active={approvalFilter !== "all"}
            ariaLabel="按审批状态筛选"
            className="!h-[30px] !px-2 !text-12"
          />
        </div>
      </div>

      <div className="vertical-scrollbar scrollbar-sm flex flex-1 flex-col gap-[7px] overflow-y-auto bg-[#f8fafc] p-2 dark:bg-layer-1">
        {isLoading && items.length === 0 ? (
          <Loader className="space-y-2">
            <Loader.Item height="108px" />
            <Loader.Item height="108px" />
            <Loader.Item height="108px" />
          </Loader>
        ) : filteredItems.length === 0 ? (
          <div className="px-3 py-7 text-center text-13 text-placeholder">
            无匹配的客户需求
          </div>
        ) : (
          filteredItems.map((r) => {
            const isActive = r.id === activeRequirementId;
            const effApproval = r.effective_approval_state ?? r.approval_state ?? "draft";
            const verNum = getDisplayVersionNumber(r);
            const stageMeta = getLifecycleStageMeta(r.lifecycle_stage);
            const assignees = getRequirementAssignees(r);

            const subParts = [
              r.customer_category_detail?.label,
              r.customer_source_detail?.label,
            ].filter(Boolean);

            const cs = r.consensus_summary ?? { total: 0, aligned: 0, question: 0 };
            const ac = r.acceptance_summary ?? {
              total: 0,
              passed: 0,
              failed: 0,
              pending: 0,
              pct: 0,
            };
            const acpl = r.analysis_completion;
            const assigneeCount = acpl?.assignee_ids?.length ?? assignees.length;
            const missingIds = acpl?.missing_ids ?? [];
            const missingCount = acpl ? missingIds.length : assigneeCount;
            const isAnalysisComplete = acpl?.is_complete ?? false;
            const missingNames = assignees
              .filter((u) => missingIds.includes(u.id))
              .map((u) => u.display_name || u.email)
              .filter(Boolean);

            const analysisLabel = !isAnalysisComplete
              ? assigneeCount === 0
                ? "待指派"
                : `缺${missingCount}人分析`
              : `分析 ${cs.aligned}/${cs.total}`;

            const analysisMetricTone = !isAnalysisComplete
              ? RAIL_METRIC_TONE.warn
              : cs.question > 0
                ? RAIL_METRIC_TONE.warn
                : cs.total > 0 && cs.aligned === cs.total
                  ? RAIL_METRIC_TONE.ok
                  : RAIL_METRIC_TONE.default;

            const acMetricTone =
              ac.failed > 0
                ? RAIL_METRIC_TONE.danger
                : ac.total > 0 && ac.passed === ac.total
                  ? RAIL_METRIC_TONE.ok
                  : RAIL_METRIC_TONE.default;

            const stagePillTone =
              r.lifecycle_stage === "closed"
                ? getCloseReasonVisual(r.close_reason_detail?.label).pillClass
                : CR_PILL_TONE.brand;

            return (
              <button
                key={r.id}
                ref={isActive ? activeCardRef : null}
                type="button"
                onClick={() => {
                  if (!isActive) onSelect(r.id);
                }}
                style={
                  isActive
                    ? {
                        boxShadow:
                          "inset 3px 0 0 var(--bg-accent-primary), 0 1px 2px rgba(15, 23, 42, 0.04)",
                      }
                    : undefined
                }
                className={cx(
                  "relative flex w-full shrink-0 flex-col gap-1.5 rounded-[10px] border px-[11px] py-[10px] text-left transition-[border-color,background-color,box-shadow] duration-150",
                  isActive
                    ? "border-accent-strong bg-[#f0f7ff] dark:border-accent-strong dark:bg-accent-subtle"
                    : "border-[rgba(15,23,42,0.11)] bg-surface-1 hover:border-[#b8dbf4] hover:bg-[#f3f7fc] dark:border-subtle dark:hover:border-accent-subtle dark:hover:bg-layer-1-hover"
                )}
              >
                {/* 行 1：编号 + 审批版本胶囊 */}
                <div className="flex w-full items-center justify-between gap-1.5">
                  <span className="truncate font-code text-[11px] font-semibold whitespace-nowrap text-accent-primary">
                    {r.display_id || r.code || "—"}
                  </span>
                  <span
                    className={cx(
                      RAIL_PILL_BASE,
                      "h-[19px] px-[7px] text-[10.5px]",
                      APPROVAL_PILL_TONE[effApproval] ?? CR_PILL_TONE.slate
                    )}
                  >
                    <span>{CUSTOMER_REQUIREMENT_REVIEW_LABEL[effApproval] ?? effApproval}</span>
                    <span className="font-code">v{verNum}</span>
                  </span>
                </div>

                {/* 行 2：标题 */}
                <div
                  className="line-clamp-2 text-[12.5px] leading-[1.42] font-semibold text-primary"
                  title={r.title}
                >
                  {r.title || "未命名需求"}
                </div>

                {/* 行 3：分类 · 来源（有值才展示） */}
                {subParts.length > 0 && (
                  <div className="truncate text-[11px] text-placeholder">{subParts.join(" · ")}</div>
                )}

                {/* 行 4：阶段胶囊 + 分析状态胶囊 + 验收进度胶囊 */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={cx(RAIL_PILL_BASE, "h-[18px] px-1.5 text-[10px]", stagePillTone)}>
                    {stageMeta.num} {stageMeta.name}
                  </span>
                  <span
                    className={cx(RAIL_METRIC_BASE, analysisMetricTone)}
                    title={
                      !isAnalysisComplete && missingNames.length > 0
                        ? `未填分析：${missingNames.join("、")}`
                        : undefined
                    }
                  >
                    {analysisLabel}
                  </span>
                  <span className={cx(RAIL_METRIC_BASE, acMetricTone)}>
                    验收 {ac.passed}/{ac.total}
                  </span>
                </div>

                {/* 行 5：多选负责人 */}
                <div className="flex items-center pt-0.5">
                  <CustomerAssigneeStack
                    assignees={assignees}
                    size={19}
                    className="text-[11.5px]!"
                  />
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
