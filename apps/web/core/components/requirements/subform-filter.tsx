import { useState } from "react";
import { FILTER_EMPTY_VALUE } from "@plane/constants";
import type {
  TRequirementData,
  TRequirementField,
  TRequirementFilter,
  TRequirementFormRow,
  TRequirementValue,
} from "@plane/types";
import { cn, stripAndTruncateHTML } from "@plane/utils";
import { getSubformColumnDataFieldId } from "./parsed-attachment";
import {
  getFormRows,
  getPinnedBodyClass,
  REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
  type TPinnedBodyTone,
} from "./requirement-grid-shared";
import { getRequirementSelectMode } from "./requirement-select";
import { asRuleValue, isRuleValue } from "./rule/requirement-rule";
import type { TRequirementColumnPinning } from "./use-requirement-column-pinning";

/** 与后端 utils/requirement.py::_is_empty_requirement_value 同口径 */
export const isEmptyRequirementFilterValue = (value: TRequirementValue | undefined): boolean => {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return stripAndTruncateHTML(value, 5000).trim().length === 0;
  if (isRuleValue(value)) return !asRuleValue(value);
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.keys(value).length === 0;
  return false;
};

const matchInValues = (
  value: TRequirementValue | undefined,
  expected: unknown,
  field: TRequirementField
): boolean => {
  const targets = Array.isArray(expected) ? expected : [expected];
  const wantEmpty = targets.includes(FILTER_EMPTY_VALUE);
  const nonEmptyTargets = targets.filter((item) => item !== FILTER_EMPTY_VALUE);

  if (isEmptyRequirementFilterValue(value)) return wantEmpty;
  if (nonEmptyTargets.length === 0) return false;

  if (field.field_type === "select" && getRequirementSelectMode(field) === "multiple") {
    if (!Array.isArray(value)) return false;
    const targetSet = new Set(nonEmptyTargets.map((item) => String(item)));
    return value.some((item) => targetSet.has(String(item)));
  }

  if (field.field_type === "boolean") {
    const normalizedTargets = nonEmptyTargets
      .map((item) => {
        if (typeof item === "boolean") return item;
        const text = String(item).trim().toLowerCase();
        if (text === "true") return true;
        if (text === "false") return false;
        return null;
      })
      .filter((item): item is boolean => item !== null);
    return normalizedTargets.some((item) => value === item);
  }

  if (typeof value === "string") {
    const valFolded = value.toLowerCase();
    return nonEmptyTargets.some((item) => typeof item === "string" && valFolded === item.toLowerCase());
  }

  return nonEmptyTargets.includes(value);
};

/** 与后端 utils/requirement.py::_value_matches_filter 同口径 */
export const matchRequirementFilterValue = (
  value: TRequirementValue | undefined,
  filter: TRequirementFilter,
  field: TRequirementField
): boolean => {
  const { operator, value: expected } = filter;
  if (operator === "is_empty") return isEmptyRequirementFilterValue(value);
  if (operator === "is_not_empty") return !isEmptyRequirementFilterValue(value);
  if (operator === "in") return matchInValues(value, expected, field);
  if (operator === "not_in") return !matchInValues(value, expected, field);
  if (operator === "contains" || operator === "not_contains") {
    let matched = false;
    if (field.field_type === "select" && getRequirementSelectMode(field) === "multiple") {
      matched = Array.isArray(value) && value.includes(expected as never);
    } else {
      const needle = String(expected ?? "").toLowerCase();
      const haystack = stripAndTruncateHTML(String(value ?? ""), 5000).toLowerCase();
      matched = haystack.includes(needle);
    }
    return operator === "contains" ? matched : !matched;
  }
  if (operator === "equals") {
    if (expected === FILTER_EMPTY_VALUE) return isEmptyRequirementFilterValue(value);
    if (typeof value === "string" && typeof expected === "string") {
      return value.toLowerCase() === expected.toLowerCase();
    }
    return value === expected;
  }
  return true;
};

export type TResolvedSubformVisibility = {
  /** 当前筛选是否包含作用于该子表单的条件 */
  hasActiveFilter: boolean;
  /** 完整原始子行列表 */
  fullRows: TRequirementFormRow[];
  /** 当前应渲染的子行列表（收起时仅渲染命中 + 本次编辑保活行；展开时渲染全部） */
  visibleRows: TRequirementFormRow[];
  /** 满足当前筛选条件的子行 ID 集合 */
  matchedRowIds: Set<string>;
  /** 每个子行在完整列表中的 0-based 原始下标（用于编号显示与精确插入） */
  originalIndexById: Map<string, number>;
  /** 未满足筛选条件的子行总数 */
  hiddenCount: number;
  /** 用户是否已手动展开该需求的全部子行 */
  isExpanded: boolean;
  /** 是否需要在该子表单最底部追加一行「已隐藏 N 条 / 展开全部」提示条 */
  showSummaryBar: boolean;
  /** 该子表单在网格中占用的总 <tr> 行数（数据行至少 1 行 + 可选提示行 1 行） */
  displayRowCount: number;
};

export const resolveRequirementSubformVisibility = ({
  requirementId,
  data,
  formFields,
  filters,
  expandedFormKeys,
  pinnedSubRowIds,
}: {
  requirementId: string;
  data: TRequirementData;
  formFields: TRequirementField[];
  filters: TRequirementFilter[] | undefined;
  expandedFormKeys: Set<string>;
  pinnedSubRowIds?: Set<string>;
}): Map<string, TResolvedSubformVisibility> => {
  const result = new Map<string, TResolvedSubformVisibility>();
  const activeFilters = filters ?? [];

  for (const form of formFields) {
    const fullRows = getFormRows(data, form.id);
    const originalIndexById = new Map<string, number>();
    fullRows.forEach((row, idx) => originalIndexById.set(row.id, idx));

    const childById = new Map<string, TRequirementField>();
    for (const child of form.children) {
      const dataFieldId = getSubformColumnDataFieldId(child);
      if (!childById.has(dataFieldId)) childById.set(dataFieldId, child);
      childById.set(child.id, child);
    }

    const formFilters = activeFilters
      .map((filter) => {
        const child = childById.get(filter.field_id);
        return child ? { filter, child } : null;
      })
      .filter((entry): entry is { filter: TRequirementFilter; child: TRequirementField } => entry !== null);

    if (formFilters.length === 0) {
      result.set(form.id, {
        hasActiveFilter: false,
        fullRows,
        visibleRows: fullRows,
        matchedRowIds: new Set(fullRows.map((row) => row.id)),
        originalIndexById,
        hiddenCount: 0,
        isExpanded: false,
        showSummaryBar: false,
        displayRowCount: Math.max(1, fullRows.length),
      });
      continue;
    }

    const matchedRowIds = new Set<string>();
    for (const row of fullRows) {
      const matched = formFilters.every(({ filter, child }) =>
        matchRequirementFilterValue(row.values?.[getSubformColumnDataFieldId(child)], filter, child)
      );
      if (matched) matchedRowIds.add(row.id);
    }

    const hiddenCount = fullRows.length - matchedRowIds.size;
    const expandKey = `${requirementId}:${form.id}`;
    const isExpanded = expandedFormKeys.has(expandKey);
    const visibleRows = isExpanded
      ? fullRows
      : fullRows.filter((row) => matchedRowIds.has(row.id) || Boolean(pinnedSubRowIds?.has(row.id)));
    const showSummaryBar = hiddenCount > 0;
    const displayRowCount = Math.max(1, visibleRows.length) + (showSummaryBar ? 1 : 0);

    result.set(form.id, {
      hasActiveFilter: true,
      fullRows,
      visibleRows,
      matchedRowIds,
      originalIndexById,
      hiddenCount,
      isExpanded,
      showSummaryBar,
      displayRowCount,
    });
  }

  return result;
};

/**
 * 渲染子表单底部的「已隐藏 N 条不匹配参数 / 展开全部」提示条单元格。
 * 复用 pinning.getGroupPinSegments 按固定/非固定段拆分 <td>，避免跨越固定列边界破坏 sticky 偏移。
 */
export function SubformFilterSummaryCells({
  form,
  showActionGutter,
  pinning,
  pinnedRowTone,
  totalCount,
  matchedCount,
  hiddenCount,
  isExpanded,
  onToggleExpand,
}: {
  form: TRequirementField;
  showActionGutter: boolean;
  pinning: TRequirementColumnPinning;
  pinnedRowTone: TPinnedBodyTone;
  totalCount: number;
  matchedCount: number;
  hiddenCount: number;
  isExpanded: boolean;
  onToggleExpand: () => void;
}) {
  const leafIds = [
    ...(showActionGutter ? [`${form.id}::row-number`] : []),
    ...form.children.map((child) => child.id),
  ];
  const segments = pinning.getGroupPinSegments(leafIds);
  let renderedContent = false;

  const summaryContent = (
    <div className="flex h-7 items-center justify-between gap-3 px-2.5 text-12 text-tertiary">
      <span className="truncate">
        {isExpanded
          ? `已显示全部 ${totalCount} 条（${matchedCount} 条匹配当前筛选，其余以灰底弱化）`
          : `已隐藏 ${hiddenCount} 条不匹配项`}
      </span>
      <button
        type="button"
        onClick={onToggleExpand}
        className="shrink-0 rounded px-1.5 py-0.5 text-12 font-medium text-accent-primary transition-colors hover:bg-accent-subtle"
      >
        {isExpanded ? "仅看匹配行" : `展开全部 (${totalCount})`}
      </button>
    </div>
  );

  return (
    <>
      {segments.map((seg, idx) => {
        const shouldRender = !renderedContent && (seg.showLabel || idx === segments.length - 1);
        if (shouldRender) renderedContent = true;
        const pinState = {
          isPinned: seg.isPinned,
          left: seg.left,
          isPinnedEdge: seg.isEdge,
          isPinnable: false,
        };
        return (
          <td
            key={`${form.id}-summary-${idx}`}
            colSpan={seg.colSpan}
            className={cn(
              REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
              "bg-layer-1/80",
              getPinnedBodyClass(pinState, { tone: pinnedRowTone })
            )}
            style={seg.isPinned && seg.left !== undefined ? { left: seg.left } : undefined}
          >
            {shouldRender ? summaryContent : null}
          </td>
        );
      })}
    </>
  );
}

/**
 * 渲染可编辑子表单底部的「添加行」通栏操作单元格。
 * 与 SubformFilterSummaryCells 同构：按固定/非固定段拆分 <td>，避免跨冻结列边界破坏 sticky。
 */
export function SubformAddRowCells({
  form,
  showActionGutter,
  pinning,
  pinnedRowTone,
  isEmptyOnly,
  label,
  dropHint,
  onAdd,
  onDropFiles,
}: {
  form: TRequirementField;
  showActionGutter: boolean;
  pinning: TRequirementColumnPinning;
  pinnedRowTone: TPinnedBodyTone;
  /** 该条需求当前没有任何子行且仅占这一行时为 true，保持 44px 正常行高与白底不压扁行高 */
  isEmptyOnly: boolean;
  label: string;
  dropHint?: string;
  onAdd: () => void;
  onDropFiles?: (files: File[]) => void;
}) {
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const leafIds = [
    ...(showActionGutter ? [`${form.id}::row-number`] : []),
    ...form.children.map((child) => child.id),
  ];
  const segments = pinning.getGroupPinSegments(leafIds);
  let renderedContent = false;

  const actionContent = (
    <div className={cn("flex items-center gap-2 px-2.5", isEmptyOnly ? "h-11" : "h-8")}>
      <button
        type="button"
        onClick={onAdd}
        className="rounded px-2 py-0.5 text-12 font-medium text-accent-primary transition-colors hover:bg-accent-subtle hover:underline"
      >
        {isFileDragOver && dropHint ? dropHint : label}
      </button>
      {onDropFiles && !isFileDragOver && (
        <span className="text-11 text-placeholder select-none">或将文件拖入此处</span>
      )}
    </div>
  );

  return (
    <>
      {segments.map((seg, idx) => {
        const shouldRender = !renderedContent && (seg.showLabel || idx === segments.length - 1);
        if (shouldRender) renderedContent = true;
        const pinState = {
          isPinned: seg.isPinned,
          left: seg.left,
          isPinnedEdge: seg.isEdge,
          isPinnable: false,
        };
        return (
          <td
            key={`${form.id}-add-row-${idx}`}
            colSpan={seg.colSpan}
            onDragOver={
              onDropFiles
                ? (event) => {
                    if (Array.from(event.dataTransfer?.types ?? []).includes("Files")) {
                      event.preventDefault();
                      event.stopPropagation();
                      if (!isFileDragOver) setIsFileDragOver(true);
                    }
                  }
                : undefined
            }
            onDragLeave={
              onDropFiles
                ? (event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                      setIsFileDragOver(false);
                    }
                  }
                : undefined
            }
            onDrop={
              onDropFiles
                ? (event) => {
                    setIsFileDragOver(false);
                    const files = Array.from(event.dataTransfer?.files ?? []);
                    if (files.length > 0) {
                      event.preventDefault();
                      event.stopPropagation();
                      onDropFiles(files);
                    }
                  }
                : undefined
            }
            className={cn(
              REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
              getPinnedBodyClass(pinState, { tone: pinnedRowTone }),
              !isEmptyOnly && "!bg-surface-2",
              isFileDragOver && "!bg-accent-subtle outline outline-1 -outline-offset-1 outline-accent-strong"
            )}
            style={seg.isPinned && seg.left !== undefined ? { left: seg.left } : undefined}
          >
            {shouldRender ? actionContent : null}
          </td>
        );
      })}
    </>
  );
}
