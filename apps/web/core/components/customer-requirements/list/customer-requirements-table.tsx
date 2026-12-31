import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@plane/propel/button";
import type { TRequirement } from "@plane/types";
import { AlertModalCore, Checkbox, Loader } from "@plane/ui";
import { BulkOperationsBar } from "@/components/common/bulk-operations-bar";
import { RequirementClarificationCountCell } from "@/components/requirement-clarifications";
import { RequirementGridPagination } from "@/components/requirements/requirement-grid-pagination";
import {
  CustomerAssigneeStack,
  CustomerLifecycleStageCell,
  CustomerPriorityBadge,
  CustomerRequirementReviewBadge,
  cx,
  getDisplayVersionNumber,
  getRequirementAssignees,
} from "../constants";

const parsePageIndexFromNextCursor = (nextCursor: string | undefined, perPage: number): number => {
  if (!nextCursor) return 0;
  const parts = nextCursor.split(":");
  const nextIdx = Number(parts[1]);
  if (Number.isFinite(nextIdx) && nextIdx >= 1) return nextIdx - 1;
  return perPage > 0 ? 0 : 0;
};

type TColumnId =
  | "code"
  | "title"
  | "module"
  | "category"
  | "source"
  | "lifecycle"
  | "consensus"
  | "acceptance"
  | "implementation"
  | "approval"
  | "priority"
  | "assignee"
  | "target_date"
  | "clarifications"
  | "actions";

type TColumnSpec = {
  id: TColumnId;
  label: string;
  width: number;
  grow: number;
  locked?: boolean;
};

const CHECKBOX_COL_WIDTH = 36;

/**
 * 默认 10 列总基准宽 966px：1440px 常用屏宽下可完整展示含「操作」的全部列、零溢出；
 * 更宽屏幕按 grow 权重自然分配余量，勾选更多列时平滑横滚并保持左右冻结列。
 */
const COLUMN_SPECS: TColumnSpec[] = [
  { id: "code", label: "编号", width: 118, grow: 0.4, locked: true },
  { id: "title", label: "标题", width: 152, grow: 4.0, locked: true },
  { id: "module", label: "所属模块", width: 104, grow: 0.6 },
  { id: "category", label: "需求分类", width: 92, grow: 0.5 },
  { id: "source", label: "来源", width: 96, grow: 0.5 },
  { id: "lifecycle", label: "生命周期", width: 116, grow: 0.9 },
  { id: "consensus", label: "需求分析", width: 88, grow: 0.7 },
  { id: "acceptance", label: "验收标准", width: 82, grow: 0.6 },
  { id: "implementation", label: "实现进度", width: 84, grow: 0.8 },
  { id: "approval", label: "审批状态", width: 88, grow: 0.6 },
  { id: "priority", label: "优先级", width: 74, grow: 0.3 },
  { id: "assignee", label: "负责人", width: 120, grow: 0.9 },
  { id: "target_date", label: "期望完成日期", width: 110, grow: 0.5 },
  { id: "clarifications", label: "需求澄清", width: 82, grow: 0.4 },
  { id: "actions", label: "操作", width: 82, grow: 0, locked: true },
];

type TProps = {
  requirements: TRequirement[];
  totalCount: number;
  perPage: number;
  nextCursor?: string;
  isLoading: boolean;
  isMutating: boolean;
  error: string | null;
  hiddenColumns: string[];
  canEdit: boolean;
  canDelete: boolean;
  canSubmitReview: boolean;
  canCreateClarification: boolean;
  selectionResetKey?: string;
  onOpenDetail: (requirementId: string) => void;
  onCursorChange: (cursor: string | undefined) => void;
  onPerPageChange: (perPage: number) => void;
  onSubmitReview?: (requirementIds: string[]) => void;
  onMoveToModule?: (requirementIds: string[]) => void;
  onClarify?: (requirements: TRequirement[]) => void;
  onCloseRequirements?: (requirements: TRequirement[]) => void;
  onDeleteRequirements?: (requirementIds: string[]) => Promise<unknown>;
};

/**
 * 客户需求表格卡片：
 * - table-fixed + 按权重分配列宽（1440px 下默认全列不溢出、宽屏自然舒展）
 * - 无竖向网格线，仅保留干净横线分隔；横滚时左右冻结列边缘浮出轻投影
 * - 统一系统字号（表头 12px medium / 正文 13px / 44px 行高），操作列固定最右且左对齐
 */
export function CustomerRequirementsTable({
  requirements,
  totalCount,
  perPage,
  nextCursor,
  isLoading,
  isMutating,
  error,
  hiddenColumns,
  canEdit,
  canDelete,
  canSubmitReview,
  canCreateClarification,
  selectionResetKey,
  onOpenDetail,
  onCursorChange,
  onPerPageChange,
  onSubmitReview,
  onMoveToModule,
  onClarify,
  onCloseRequirements,
  onDeleteRequirements,
}: TProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deleteConfirmIds, setDeleteConfirmIds] = useState<string[]>([]);
  const [isDeleting, setIsDeleting] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [scrollState, setScrollState] = useState({ left: false, right: false });

  useEffect(() => {
    setSelectedIds([]);
  }, [selectionResetKey]);

  const hiddenSet = useMemo(() => new Set(hiddenColumns), [hiddenColumns]);
  const visibleColumns = useMemo(
    () => COLUMN_SPECS.filter((col) => col.locked || !hiddenSet.has(col.id)),
    [hiddenSet]
  );

  const { colWidths, tableWidth } = useMemo(() => {
    const baseSum = CHECKBOX_COL_WIDTH + visibleColumns.reduce((sum, c) => sum + c.width, 0);
    const extra = containerWidth > baseSum ? containerWidth - baseSum : 0;
    const totalGrow = visibleColumns.reduce((sum, c) => sum + c.grow, 0) || 1;

    const widths = {} as Record<TColumnId, number>;
    let acc = CHECKBOX_COL_WIDTH;
    for (const col of visibleColumns) {
      let w = col.width;
      if (extra > 0 && col.grow > 0) {
        w += Math.floor((extra * col.grow) / totalGrow);
      }
      widths[col.id] = w;
      acc += w;
    }
    if (extra > 0 && widths.title !== undefined) {
      widths.title += Math.max(0, containerWidth - acc);
      acc = containerWidth;
    }
    return { colWidths: widths, tableWidth: acc };
  }, [containerWidth, visibleColumns]);

  const syncScrollShadows = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollWidth - el.clientWidth - el.scrollLeft > 2;
    setScrollState((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      setContainerWidth(el.clientWidth);
      syncScrollShadows();
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [syncScrollShadows]);

  useEffect(() => {
    syncScrollShadows();
  }, [tableWidth, requirements.length, syncScrollShadows]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allPageSelected = requirements.length > 0 && requirements.every((r) => selectedSet.has(r.id));
  const somePageSelected = requirements.some((r) => selectedSet.has(r.id)) && !allPageSelected;

  const toggleAllOnPage = () => {
    if (allPageSelected) {
      const pageIds = new Set(requirements.map((r) => r.id));
      setSelectedIds((prev) => prev.filter((id) => !pageIds.has(id)));
    } else {
      const merged = new Set(selectedIds);
      for (const r of requirements) merged.add(r.id);
      setSelectedIds(Array.from(merged));
    }
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const selectedRows = useMemo(
    () => requirements.filter((r) => selectedSet.has(r.id)),
    [requirements, selectedSet]
  );
  const submittableIds = useMemo(
    () =>
      selectedRows
        .filter(
          (r) =>
            !r.is_locked &&
            r.status !== "closed" &&
            (r.effective_approval_state ?? r.approval_state) !== "approved"
        )
        .map((r) => r.id),
    [selectedRows]
  );
  const clarifiableRows = useMemo(
    () => selectedRows.filter((r) => r.status !== "closed"),
    [selectedRows]
  );
  const closableRows = useMemo(
    () => selectedRows.filter((r) => r.status !== "closed" && !r.is_locked),
    [selectedRows]
  );
  const deletableIds = useMemo(
    () => selectedRows.filter((r) => !r.is_locked).map((r) => r.id),
    [selectedRows]
  );

  const pageIndex = parsePageIndexFromNextCursor(nextCursor, perPage);

  const handleConfirmDelete = async () => {
    if (!deleteConfirmIds.length || !onDeleteRequirements) return;
    setIsDeleting(true);
    try {
      await onDeleteRequirements(deleteConfirmIds);
      setSelectedIds((prev) => prev.filter((id) => !deleteConfirmIds.includes(id)));
      setDeleteConfirmIds([]);
    } finally {
      setIsDeleting(false);
    }
  };

  const renderCell = (row: TRequirement, colId: TColumnId): ReactNode => {
    switch (colId) {
      case "code":
        return (
          <span
            className="block truncate font-code text-12 font-medium text-secondary"
            title={row.display_id || row.code || undefined}
          >
            {row.display_id || row.code || "—"}
          </span>
        );

      case "title":
        return (
          <span
            className="block truncate text-13 font-medium text-primary"
            title={row.title || undefined}
          >
            {row.title || "未命名需求"}
          </span>
        );

      case "module":
        return row.module_name ? (
          <span className="block truncate text-13 text-tertiary" title={row.module_name}>
            {row.module_name}
          </span>
        ) : (
          <span className="text-13 text-placeholder">—</span>
        );

      case "category":
        return row.customer_category_detail?.label ? (
          <span
            className="block truncate text-13 text-tertiary"
            title={row.customer_category_detail.label}
          >
            {row.customer_category_detail.label}
          </span>
        ) : (
          <span className="text-13 text-placeholder">—</span>
        );

      case "source":
        return row.customer_source_detail?.label ? (
          <span
            className="block truncate text-13 text-tertiary"
            title={row.customer_source_detail.label}
          >
            {row.customer_source_detail.label}
          </span>
        ) : (
          <span className="text-13 text-placeholder">—</span>
        );

      case "lifecycle":
        return (
          <CustomerLifecycleStageCell
            stage={row.lifecycle_stage}
            closeReasonLabel={row.close_reason_detail?.label}
          />
        );

      case "consensus": {
        const cs = row.consensus_summary ?? { total: 0, aligned: 0, question: 0 };
        const assignees = getRequirementAssignees(row);
        const assigneeById = new Map(assignees.map((u) => [u.id, u]));
        const acpl = row.analysis_completion;
        const assigneeCount = acpl?.assignee_ids?.length ?? assignees.length;
        const completedCount = acpl?.completed_ids?.length ?? 0;
        const missingIds = acpl?.missing_ids ?? [];
        const missingCount = missingIds.length || Math.max(0, assigneeCount - completedCount);
        const missingNames = missingIds.map(
          (uid) => assigneeById.get(uid)?.display_name ?? "负责人"
        );
        const isComplete = acpl?.is_complete ?? false;

        if (!isComplete) {
          if (assigneeCount === 0) {
            return (
              <span
                className="text-13 whitespace-nowrap text-placeholder"
                title="未指派负责人，需先指派并填写需求分析"
              >
                未指派
              </span>
            );
          }
          const tipParts = [
            missingNames.length > 0 ? `待填需求分析：${missingNames.join("、")}` : null,
            `负责人 ${completedCount}/${assigneeCount} 已填`,
            cs.question > 0 ? `${cs.question} 疑问` : null,
          ].filter(Boolean);
          return (
            <span
              className="inline-flex max-w-full items-center gap-1.5 text-13 font-medium whitespace-nowrap text-warning-primary tabular-nums"
              title={tipParts.join(" · ")}
            >
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning-primary" />
              <span className="truncate">
                待填 {missingCount}/{assigneeCount}
              </span>
            </span>
          );
        }

        if (cs.question > 0) {
          return (
            <span
              className="inline-flex max-w-full items-center gap-1.5 text-13 font-medium whitespace-nowrap text-warning-primary tabular-nums"
              title={`${cs.aligned}/${cs.total} 已一致 · ${cs.question} 疑问 · 负责人 ${completedCount}/${assigneeCount} 已全填`}
            >
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning-primary" />
              <span className="truncate">{cs.question} 疑问</span>
            </span>
          );
        }

        return (
          <span
            className="inline-flex max-w-full items-center gap-1.5 text-13 font-medium whitespace-nowrap text-success-primary tabular-nums"
            title={`${cs.aligned}/${cs.total} 已一致 · 负责人 ${completedCount}/${assigneeCount} 已全填`}
          >
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-success-primary" />
            <span className="truncate">
              {cs.total > 0 ? `${cs.aligned}/${cs.total} 一致` : "已全填"}
            </span>
          </span>
        );
      }

      case "acceptance": {
        const ac = row.acceptance_summary ?? {
          total: 0,
          passed: 0,
          failed: 0,
          pending: 0,
          pct: 0,
        };
        if (ac.failed > 0) {
          return (
            <span
              className="text-13 font-medium whitespace-nowrap text-danger-primary tabular-nums"
              title={`${ac.passed}/${ac.total} 通过 · ${ac.failed} 项未通过`}
            >
              {ac.passed}/{ac.total} · {ac.failed}失败
            </span>
          );
        }
        if (ac.total > 0 && ac.passed === ac.total) {
          return (
            <span className="text-13 font-medium whitespace-nowrap text-success-primary tabular-nums">
              {ac.passed}/{ac.total} 通过
            </span>
          );
        }
        if (ac.total > 0) {
          return (
            <span className="text-13 whitespace-nowrap text-tertiary tabular-nums">
              {ac.passed}/{ac.total} 通过
            </span>
          );
        }
        return <span className="text-13 whitespace-nowrap text-placeholder tabular-nums">0/0</span>;
      }

      case "implementation": {
        const im = row.implementation_summary ?? {
          total: 0,
          done: 0,
          in_progress: 0,
          blocked: 0,
          todo: 0,
          pct: 0,
        };
        const barClass =
          im.pct === 100
            ? "bg-success-primary"
            : im.blocked > 0
              ? "bg-warning-primary"
              : "bg-accent-primary";
        return (
          <div className="flex items-center gap-1.5">
            <div className="h-[5px] flex-1 overflow-hidden rounded-full bg-layer-3">
              <div
                className={cx("h-full rounded-full transition-all", barClass)}
                style={{ width: `${im.pct}%` }}
              />
            </div>
            <span className="w-7 shrink-0 text-right text-12 font-medium whitespace-nowrap text-secondary tabular-nums">
              {im.pct}%
            </span>
          </div>
        );
      }

      case "approval": {
        const effApproval = row.effective_approval_state ?? row.approval_state;
        const verNum = getDisplayVersionNumber(row);
        return <CustomerRequirementReviewBadge status={effApproval} version={verNum} />;
      }

      case "priority":
        return row.priority && row.priority !== "none" ? (
          <CustomerPriorityBadge priority={row.priority} />
        ) : (
          <span className="text-13 text-placeholder">—</span>
        );

      case "assignee":
        return (
          <CustomerAssigneeStack
            assignees={getRequirementAssignees(row)}
            size={19}
            maxAvatars={2}
            className="max-w-full text-13"
          />
        );

      case "target_date":
        return row.target_date ? (
          <span className="font-code text-12 whitespace-nowrap text-tertiary tabular-nums">
            {row.target_date}
          </span>
        ) : (
          <span className="text-13 text-placeholder">—</span>
        );

      case "clarifications":
        return <RequirementClarificationCountCell count={row.clarification_count} />;

      case "actions":
        return (
          <div className="inline-flex items-center justify-start gap-2.5 whitespace-nowrap">
            {canCreateClarification && row.status !== "closed" && onClarify && (
              <button
                type="button"
                onClick={() => onClarify([row])}
                className="text-13 font-medium text-secondary transition-colors hover:text-primary hover:underline"
              >
                澄清
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenDetail(row.id)}
              className="text-13 font-medium text-accent-primary transition-colors hover:underline"
            >
              详情
            </button>
          </div>
        );
    }
  };

  if (error) {
    return (
      <div className="grid flex-1 place-items-center rounded-[10px] border border-subtle bg-surface-1 p-8 text-center">
        <p className="text-13 text-danger-primary">{error}</p>
      </div>
    );
  }

  const colCount = visibleColumns.length + 1;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[10px] border border-subtle bg-surface-1 shadow-raised-100">
      <div
        ref={scrollRef}
        onScroll={syncScrollShadows}
        className="horizontal-scrollbar vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-auto"
      >
        <table
          className="table-fixed border-separate border-spacing-0 text-left"
          style={{ width: tableWidth }}
        >
          <colgroup>
            <col style={{ width: CHECKBOX_COL_WIDTH }} />
            {visibleColumns.map((col) => (
              <col key={col.id} style={{ width: colWidths[col.id] }} />
            ))}
          </colgroup>

          <thead>
            <tr>
              <th className="sticky top-0 left-0 z-20 h-10 border-b border-subtle bg-layer-1 p-0 text-center align-middle">
                <div className="grid place-items-center">
                  <Checkbox
                    checked={allPageSelected}
                    indeterminate={somePageSelected}
                    onChange={toggleAllOnPage}
                    disabled={requirements.length === 0}
                  />
                </div>
              </th>
              {visibleColumns.map((col) => {
                const isCode = col.id === "code";
                const isTitle = col.id === "title";
                const isActions = col.id === "actions";
                return (
                  <th
                    key={col.id}
                    style={isCode ? { left: CHECKBOX_COL_WIDTH } : undefined}
                    className={cx(
                      "sticky top-0 h-10 border-b border-subtle bg-layer-1 text-left align-middle text-12 font-medium whitespace-nowrap text-tertiary",
                      isCode || isTitle ? "px-3" : "px-2.5",
                      isCode && "z-20",
                      isCode && scrollState.left && "shadow-[4px_0_8px_-4px_rgba(15,23,42,0.12)]",
                      isActions && "right-0 z-20",
                      isActions && scrollState.right && "shadow-[-6px_0_10px_-6px_rgba(15,23,42,0.12)]",
                      !isCode && !isActions && "z-10"
                    )}
                  >
                    <span className="block truncate" title={col.label}>
                      {col.label}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody>
            {isLoading && requirements.length === 0 ? (
              <tr>
                <td colSpan={colCount} className="p-5">
                  <Loader className="space-y-2.5">
                    <Loader.Item height="40px" />
                    <Loader.Item height="40px" />
                    <Loader.Item height="40px" />
                    <Loader.Item height="40px" />
                  </Loader>
                </td>
              </tr>
            ) : requirements.length === 0 ? (
              <tr>
                <td colSpan={colCount} className="px-6 py-14 text-center">
                  <p className="text-14 font-semibold text-primary">没有符合筛选条件的客户需求</p>
                  <p className="mt-1.5 text-13 text-tertiary">
                    可调整搜索关键词或筛选条件查看其余记录。
                  </p>
                </td>
              </tr>
            ) : (
              requirements.map((row) => {
                const isSelected = selectedSet.has(row.id);
                const rowBg = isSelected
                  ? "bg-accent-subtle"
                  : "bg-surface-1 group-hover/row:bg-layer-1";
                return (
                  <tr
                    key={row.id}
                    onClick={() => onOpenDetail(row.id)}
                    className={cx(
                      "group/row cursor-pointer text-13 text-primary transition-colors",
                      row.status === "closed" && "opacity-75"
                    )}
                  >
                    <td
                      className={cx(
                        "sticky left-0 z-10 h-11 border-b border-subtle-1 p-0 text-center align-middle transition-colors",
                        rowBg
                      )}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="grid place-items-center">
                        <Checkbox checked={isSelected} onChange={() => toggleOne(row.id)} />
                      </div>
                    </td>

                    {visibleColumns.map((col) => {
                      const isCode = col.id === "code";
                      const isTitle = col.id === "title";
                      const isActions = col.id === "actions";
                      return (
                        <td
                          key={col.id}
                          style={isCode ? { left: CHECKBOX_COL_WIDTH } : undefined}
                          onClick={isActions ? (e) => e.stopPropagation() : undefined}
                          className={cx(
                            "h-11 overflow-hidden border-b border-subtle-1 align-middle transition-colors",
                            isCode || isTitle ? "px-3" : "px-2.5",
                            rowBg,
                            isCode && "sticky z-10",
                            isCode && scrollState.left && "shadow-[4px_0_8px_-4px_rgba(15,23,42,0.12)]",
                            isActions && "sticky right-0 z-10 text-left",
                            isActions &&
                              scrollState.right &&
                              "shadow-[-6px_0_10px_-6px_rgba(15,23,42,0.12)]"
                          )}
                        >
                          {renderCell(row, col.id)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="relative shrink-0 border-t border-subtle bg-surface-1">
        {selectedIds.length > 0 && (
          <BulkOperationsBar
            selectedCount={selectedIds.length}
            selectedLabel={`已选择 ${selectedIds.length} 条`}
            onClearSelection={() => setSelectedIds([])}
          >
            {canSubmitReview && onSubmitReview && submittableIds.length > 0 && (
              <Button
                variant="ghost"
                size="lg"
                disabled={isMutating}
                onClick={() => {
                  onSubmitReview(submittableIds);
                  setSelectedIds([]);
                }}
              >
                提交评审
              </Button>
            )}
            {canEdit && onMoveToModule && (
              <Button
                variant="ghost"
                size="lg"
                disabled={isMutating}
                onClick={() => {
                  onMoveToModule(selectedIds);
                  setSelectedIds([]);
                }}
              >
                移至模块
              </Button>
            )}
            {canCreateClarification && onClarify && clarifiableRows.length > 0 && (
              <Button
                variant="ghost"
                size="lg"
                disabled={isMutating}
                onClick={() => {
                  onClarify(clarifiableRows);
                  setSelectedIds([]);
                }}
              >
                发起澄清
              </Button>
            )}
            {canEdit && onCloseRequirements && closableRows.length > 0 && (
              <Button
                variant="ghost"
                size="lg"
                disabled={isMutating}
                onClick={() => {
                  onCloseRequirements(closableRows);
                  setSelectedIds([]);
                }}
              >
                关闭需求
              </Button>
            )}
            {canDelete && onDeleteRequirements && deletableIds.length > 0 && (
              <>
                <span className="mx-0.5 h-4 border-l border-subtle" aria-hidden />
                <Button
                  variant="ghost"
                  size="lg"
                  className="text-danger-primary"
                  disabled={isMutating}
                  onClick={() => setDeleteConfirmIds(deletableIds)}
                >
                  删除
                </Button>
              </>
            )}
          </BulkOperationsBar>
        )}

        <RequirementGridPagination
          totalCount={totalCount}
          perPage={perPage}
          pageIndex={pageIndex}
          isLoading={isLoading}
          onPageChange={(nextIdx) => onCursorChange(`${perPage}:${nextIdx}:0`)}
          onPerPageChange={onPerPageChange}
        />
      </div>

      <AlertModalCore
        isOpen={deleteConfirmIds.length > 0}
        title="删除客户需求"
        content={`确定删除选中的 ${deleteConfirmIds.length} 条客户需求吗？删除后将无法恢复。`}
        isLoading={isDeleting}
        handleClose={() => setDeleteConfirmIds([])}
        handleSubmit={() => void handleConfirmDelete()}
      />
    </div>
  );
}
