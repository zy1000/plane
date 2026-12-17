"use client";

import React, { useEffect, useMemo, useState } from "react";
import { CircleAlert } from "lucide-react";
import { Checkbox } from "@plane/ui";
import { RequirementGridPagination } from "@/components/requirements/requirement-grid-pagination";
import type { TFillPreviewFilterTab } from "@/hooks/store/use-requirement-fill";
import type {
  TFillPreviewRow,
  TFillSubformRowKind,
  TRequirementFillOverwriteMode,
  TRequirementFillPreviewResponse,
} from "@/services/requirement-fill.service";
import { FillSegmentedControl } from "./fill-segmented-control";

type TStepPreviewProps = {
  error: string | null;
  sourceProductText: string;
  matchPairText: string;
  subformPairText: string | null;
  selectedAttrCount: number;
  overwriteMode: TRequirementFillOverwriteMode;

  previewData: TRequirementFillPreviewResponse | null;
  previewTab: TFillPreviewFilterTab;
  previewSearch: string;
  filteredRows: TFillPreviewRow[];
  selectedRequirementIds: string[];
  expandedRequirementIds: string[];
  showUnmatchedSourceDetail: boolean;

  onPreviewTabChange: (tab: TFillPreviewFilterTab) => void;
  onPreviewSearchChange: (query: string) => void;
  onToggleSelectRequirement: (reqId: string, checked: boolean) => void;
  onToggleSelectAllVisible: (checked: boolean) => void;
  onToggleExpandRequirement: (reqId: string) => void;
  onToggleUnmatchedSourceDetail: () => void;
};

const OVERWRITE_LABELS: Record<TRequirementFillOverwriteMode, string> = {
  non_empty: "来源非空时覆盖",
  only_empty: "仅填充目标空值",
  full: "完全按来源覆盖",
};

function getRowPillStyle(row: TFillPreviewRow): string {
  if (row.category === "updatable") {
    return "bg-accent-subtle text-accent-primary";
  }
  if (row.category === "partial") {
    return "bg-warning-subtle text-warning-primary";
  }
  if (row.category === "issue") {
    if (
      row.status_code === "in_review" ||
      row.status_code === "closed" ||
      row.status_code === "reference_readonly"
    ) {
      return "border border-subtle-1 bg-layer-1 text-tertiary";
    }
    return "bg-danger-subtle text-danger-primary";
  }
  return "bg-layer-1 text-tertiary";
}

function getSummaryTone(row: TFillPreviewRow): string {
  if (row.category === "partial") return "text-warning-primary";
  if (row.category === "issue") {
    if (
      row.status_code === "in_review" ||
      row.status_code === "closed" ||
      row.status_code === "reference_readonly"
    ) {
      return "text-tertiary";
    }
    return "text-danger-primary";
  }
  if (row.category === "unmatched" || row.category === "unchanged") {
    return "text-tertiary";
  }
  return "text-primary";
}

function getSubRowBg(kind: TFillSubformRowKind): string {
  if (kind === "target_unmatched") return "bg-warning-subtle/50";
  if (kind === "dup_error") return "bg-danger-subtle/50";
  if (kind === "source_append") return "bg-success-subtle/40";
  return "bg-surface-1";
}

function getSubRowNoteStyle(kind: TFillSubformRowKind): string {
  if (kind === "target_unmatched") return "font-semibold text-warning-primary";
  if (kind === "dup_error") return "font-semibold text-danger-primary";
  if (kind === "source_append") return "font-semibold text-success-primary";
  if (kind === "updated") return "font-medium text-accent-primary";
  return "text-tertiary";
}

function CellDiffDisplay({ oldVal, newVal, changed }: { oldVal: string; newVal: string; changed: boolean }) {
  if (!changed) {
    return <span className="text-secondary">{oldVal || "—"}</span>;
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {oldVal ? (
        <span className="text-tertiary line-through">{oldVal}</span>
      ) : (
        <span className="text-placeholder">—</span>
      )}
      <span className="text-placeholder">→</span>
      <span className="rounded bg-accent-subtle px-1.5 py-0.5 font-semibold text-accent-primary">
        {newVal || "清空"}
      </span>
    </span>
  );
}

export function RequirementFillStepPreview({
  error,
  sourceProductText,
  matchPairText,
  subformPairText,
  selectedAttrCount,
  overwriteMode,
  previewData,
  previewTab,
  previewSearch,
  filteredRows,
  selectedRequirementIds,
  expandedRequirementIds,
  showUnmatchedSourceDetail,
  onPreviewTabChange,
  onPreviewSearchChange,
  onToggleSelectRequirement,
  onToggleSelectAllVisible,
  onToggleExpandRequirement,
  onToggleUnmatchedSourceDetail,
}: TStepPreviewProps) {
  const [pageIndex, setPageIndex] = useState(0);
  const [perPage, setPerPage] = useState(20);

  useEffect(() => {
    setPageIndex(0);
  }, [previewTab, previewSearch]);

  const counts = previewData?.counts ?? {
    all: 0,
    updatable: 0,
    partial: 0,
    unmatched: 0,
    issue: 0,
    unchanged: 0,
    selectable: 0,
  };

  const tabOptions = useMemo<{ value: TFillPreviewFilterTab; label: string }[]>(
    () => [
      { value: "all", label: `全部 (${counts.all})` },
      { value: "updatable", label: `完全匹配 (${counts.updatable})` },
      { value: "partial", label: `部分子行未匹配 (${counts.partial})` },
      { value: "unmatched", label: `需求未匹配 (${counts.unmatched})` },
      { value: "issue", label: `异常与跳过 (${counts.issue})` },
      { value: "unchanged", label: `无变化 (${counts.unchanged})` },
    ],
    [counts]
  );

  const selectedSet = useMemo(() => new Set(selectedRequirementIds), [selectedRequirementIds]);
  const expandedSet = useMemo(() => new Set(expandedRequirementIds), [expandedRequirementIds]);

  const visibleSelectable = useMemo(() => filteredRows.filter((r) => r.selectable), [filteredRows]);
  const visibleSelectedCount = useMemo(
    () => visibleSelectable.filter((r) => selectedSet.has(r.requirement_id)).length,
    [selectedSet, visibleSelectable]
  );
  const allVisibleChecked = visibleSelectable.length > 0 && visibleSelectedCount === visibleSelectable.length;
  const someVisibleChecked = visibleSelectedCount > 0 && visibleSelectedCount < visibleSelectable.length;

  const pagedRows = useMemo(() => {
    const start = pageIndex * perPage;
    return filteredRows.slice(start, start + perPage);
  }, [filteredRows, pageIndex, perPage]);

  const unmatchedSourceRows = previewData?.unmatched_source_rows ?? [];

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <div className="flex items-start gap-2 rounded-md border border-danger-subtle bg-danger-subtle px-3 py-2 text-13 text-danger-primary">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}

      {/* 顶部配置摘要条 */}
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 rounded-lg border border-subtle bg-surface-2 px-3.5 py-2.5 text-12 text-secondary">
        <span>
          来源产品：<strong className="font-semibold text-primary">{sourceProductText}</strong>
        </span>
        <span className="text-placeholder">·</span>
        <span>
          需求匹配：<strong className="font-semibold text-primary">{matchPairText}</strong>
        </span>
        {subformPairText && (
          <>
            <span className="text-placeholder">·</span>
            <span>
              子表单行匹配：<strong className="font-semibold text-primary">{subformPairText}</strong>
            </span>
          </>
        )}
        <span className="text-placeholder">·</span>
        <span>
          填充属性：<strong className="font-semibold text-primary">{selectedAttrCount} 项</strong>（
          {OVERWRITE_LABELS[overwriteMode]}）
        </span>
      </div>

      {/* 来源产品未匹配需求提醒条 */}
      {unmatchedSourceRows.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-3 rounded-md border border-warning-subtle bg-warning-subtle px-3 py-2 text-12 text-warning-primary">
            <span className="min-w-0">
              来源产品另有 <strong className="font-semibold">{unmatchedSourceRows.length}</strong>{" "}
              条需求在当前产品中无对应项（
              {unmatchedSourceRows
                .slice(0, 5)
                .map((item) => item.match_value || item.display_id)
                .join("、")}
              {unmatchedSourceRows.length > 5 ? " 等" : ""}），本次不会导入新增需求
            </span>
            <button
              type="button"
              onClick={onToggleUnmatchedSourceDetail}
              className="shrink-0 whitespace-nowrap font-medium text-accent-primary hover:underline"
            >
              {showUnmatchedSourceDetail ? "收起明细" : "查看明细"}
            </button>
          </div>
          {showUnmatchedSourceDetail && (
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 rounded-md border border-subtle bg-surface-2 px-3 py-2 text-12 text-secondary">
              {unmatchedSourceRows.map((item) => (
                <span key={item.id}>
                  <strong className="font-mono text-primary">{item.match_value || "无匹配键"}</strong>（{item.display_id}
                  ）{item.title || "无标题"}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 分段筛选 + 搜索框 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FillSegmentedControl value={previewTab} options={tabOptions} onChange={onPreviewTabChange} />
        <input
          type="text"
          value={previewSearch}
          onChange={(e) => onPreviewSearchChange(e.target.value)}
          placeholder="搜索编号或标题..."
          className="h-7 w-[210px] rounded-md border border-subtle-1 bg-surface-1 px-2.5 text-12 text-primary outline-none focus:border-accent-strong"
        />
      </div>

      {/* 预览与行勾选表格 */}
      <div className="overflow-hidden rounded-lg border border-subtle-1">
        <div className="max-h-[420px] overflow-y-auto">
          <table className="w-full border-collapse text-13">
            <thead>
              <tr className="sticky top-0 z-10 border-b border-subtle bg-surface-2 text-12 text-tertiary">
                <th className="w-10 px-2.5 py-2 text-center font-medium">
                  <Checkbox
                    checked={allVisibleChecked}
                    indeterminate={someVisibleChecked}
                    disabled={visibleSelectable.length === 0}
                    onChange={() => onToggleSelectAllVisible(!allVisibleChecked)}
                    aria-label="全选当前列表可更新需求"
                  />
                </th>
                <th className="w-[260px] px-2.5 py-2 text-left font-medium whitespace-nowrap">目标需求（当前产品）</th>
                <th className="w-[180px] px-2.5 py-2 text-left font-medium whitespace-nowrap">匹配键值 / 来源需求</th>
                <th className="w-[128px] px-2.5 py-2 text-left font-medium whitespace-nowrap">匹配状态</th>
                <th className="px-2.5 py-2 text-left font-medium whitespace-nowrap">变更与异常说明</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-subtle">
              {pagedRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-13 text-tertiary">
                    当前筛选条件下无需求记录
                  </td>
                </tr>
              ) : (
                pagedRows.map((row) => {
                  const isChecked = selectedSet.has(row.requirement_id);
                  const hasDetail = row.root_diffs.length > 0 || row.subform_diffs.length > 0;
                  const isExpanded = hasDetail && expandedSet.has(row.requirement_id);
                  const isErrorRow =
                    row.category === "issue" &&
                    row.status_code !== "in_review" &&
                    row.status_code !== "closed" &&
                    row.status_code !== "reference_readonly";

                  return (
                    <React.Fragment key={row.requirement_id}>
                      <tr
                        onClick={() => hasDetail && onToggleExpandRequirement(row.requirement_id)}
                        className={`transition-colors ${hasDetail ? "cursor-pointer" : ""} ${
                          isErrorRow
                            ? "bg-danger-subtle/20 hover:bg-danger-subtle/30"
                            : !row.selectable
                              ? "bg-surface-2/60 hover:bg-surface-2"
                              : "bg-surface-1 hover:bg-surface-2/70"
                        }`}
                      >
                        <td className="px-2.5 py-2 text-center" onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            checked={isChecked}
                            disabled={!row.selectable}
                            onChange={() => onToggleSelectRequirement(row.requirement_id, !isChecked)}
                            aria-label={row.target_display_id}
                          />
                        </td>
                        <td className="max-w-[260px] px-2.5 py-2">
                          <div className="flex min-w-0 items-center">
                            {hasDetail ? (
                              <span className="mr-1 inline-grid size-[18px] shrink-0 place-items-center rounded text-11 text-tertiary">
                                {isExpanded ? "▾" : "▸"}
                              </span>
                            ) : (
                              <span className="mr-1 inline-block size-[18px] shrink-0" />
                            )}
                            <span className="mr-1.5 shrink-0 font-mono text-12 text-tertiary tabular-nums">
                              {row.target_display_id}
                            </span>
                            <span className="truncate font-medium text-primary" title={row.target_title}>
                              {row.target_title || "—"}
                            </span>
                            {row.selectable && row.approval_state === "approved" && (
                              <span
                                className="ml-1.5 shrink-0 rounded bg-layer-1 px-1.5 py-0.5 text-11 text-secondary"
                                title="填充后审批状态将变为已改动"
                              >
                                已通过
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          <span className="font-mono text-12 font-semibold text-primary tabular-nums">
                            {row.match_value || "—"}
                          </span>
                          <span className="mx-1 text-placeholder">·</span>
                          <span className="font-mono text-12 text-tertiary tabular-nums">
                            {row.source_display_id || "无对应项"}
                          </span>
                        </td>
                        <td className="px-2.5 py-2">
                          <span
                            className={`inline-flex h-[22px] items-center whitespace-nowrap rounded-full px-2 text-12 font-medium ${getRowPillStyle(
                              row
                            )}`}
                          >
                            {row.pill_text}
                          </span>
                        </td>
                        <td className={`px-2.5 py-2 text-12 ${getSummaryTone(row)}`}>{row.summary}</td>
                      </tr>

                      {isExpanded && (
                        <tr>
                          <td colSpan={5} className="bg-surface-2/80 py-3 pr-4 pl-11">
                            <div className="flex flex-col gap-2.5">
                              {/* 根属性变更对照 */}
                              {row.root_diffs.length > 0 && (
                                <div>
                                  <div className="mb-1 text-12 font-semibold text-secondary">根属性变更对照</div>
                                  <div className="overflow-hidden rounded-md border border-subtle-1 bg-surface-1">
                                    <table className="w-full border-collapse text-12">
                                      <thead>
                                        <tr className="border-b border-subtle bg-surface-2 text-tertiary">
                                          <th className="w-[160px] px-2.5 py-1.5 text-left font-medium">属性名称</th>
                                          <th className="w-[38%] px-2.5 py-1.5 text-left font-medium">目标当前值</th>
                                          <th className="px-2.5 py-1.5 text-left font-medium">
                                            填充后新值{row.source_display_id ? `（来源 ${row.source_display_id}）` : ""}
                                          </th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-subtle">
                                        {row.root_diffs.map((diff) => (
                                          <tr key={diff.field_id}>
                                            <td className="px-2.5 py-1.5 font-medium text-primary">
                                              {diff.field_name}
                                            </td>
                                            <td className="px-2.5 py-1.5 text-secondary">
                                              {diff.old_display || <span className="text-placeholder">—</span>}
                                            </td>
                                            <td className="px-2.5 py-1.5">
                                              {diff.changed ? (
                                                <span className="rounded bg-accent-subtle px-1.5 py-0.5 font-semibold text-accent-primary">
                                                  {diff.new_display || "清空"}
                                                </span>
                                              ) : (
                                                <span className="text-secondary">
                                                  {diff.new_display || "—"}（无变化）
                                                </span>
                                              )}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              )}

                              {/* 子表单逐行匹配与变更对照 */}
                              {row.subform_diffs.map((group) => (
                                <div key={group.form_field_id}>
                                  <div className="mb-1 flex items-center gap-2 text-12 font-semibold text-secondary">
                                    <span>子表单「{group.form_name}」行级匹配与变更对照</span>
                                    <span className="font-normal text-tertiary">
                                      （目标：{group.target_key_name} ← 来源：{group.source_key_name}）
                                    </span>
                                  </div>
                                  <div className="overflow-x-auto rounded-md border border-subtle-1 bg-surface-1">
                                    <table className="w-full border-collapse text-12">
                                      <thead>
                                        <tr className="border-b border-subtle bg-surface-2 text-tertiary">
                                          <th className="w-[120px] px-2.5 py-1.5 text-left font-medium whitespace-nowrap">
                                            目标{group.target_key_name}
                                          </th>
                                          <th className="w-[120px] px-2.5 py-1.5 text-left font-medium whitespace-nowrap">
                                            来源{group.source_key_name}
                                          </th>
                                          {group.columns.map((col) => (
                                            <th
                                              key={col.field_id}
                                              className="px-2.5 py-1.5 text-left font-medium whitespace-nowrap"
                                            >
                                              {col.field_name}（当前 → 填充后）
                                            </th>
                                          ))}
                                          <th className="w-[160px] px-2.5 py-1.5 text-left font-medium whitespace-nowrap">
                                            行状态
                                          </th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-subtle">
                                        {group.rows.map((sRow, idx) =>
                                          sRow.row_kind === "dup_error" ? (
                                            <tr key={idx} className="bg-danger-subtle/50">
                                              <td className="px-2.5 py-1.5 font-mono font-semibold text-primary">
                                                {sRow.target_key}
                                              </td>
                                              <td className="px-2.5 py-1.5 font-mono text-secondary">
                                                {sRow.source_key}
                                              </td>
                                              <td
                                                colSpan={group.columns.length + 1}
                                                className="px-2.5 py-1.5 font-medium text-danger-primary"
                                              >
                                                {sRow.note}
                                              </td>
                                            </tr>
                                          ) : (
                                            <tr key={idx} className={getSubRowBg(sRow.row_kind)}>
                                              <td className="px-2.5 py-1.5 font-mono font-semibold text-primary">
                                                {sRow.target_key}
                                              </td>
                                              <td className="px-2.5 py-1.5 font-mono text-secondary">
                                                {sRow.source_key}
                                              </td>
                                              {sRow.cells.map((cell) => (
                                                <td key={cell.field_id} className="px-2.5 py-1.5">
                                                  <CellDiffDisplay
                                                    oldVal={cell.old_display}
                                                    newVal={cell.new_display}
                                                    changed={cell.changed}
                                                  />
                                                </td>
                                              ))}
                                              <td
                                                className={`px-2.5 py-1.5 whitespace-nowrap ${getSubRowNoteStyle(
                                                  sRow.row_kind
                                                )}`}
                                              >
                                                {sRow.note}
                                              </td>
                                            </tr>
                                          )
                                        )}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <RequirementGridPagination
          totalCount={filteredRows.length}
          perPage={perPage}
          pageIndex={pageIndex}
          onPageChange={setPageIndex}
          onPerPageChange={(nextSize) => {
            setPerPage(nextSize);
            setPageIndex(0);
          }}
        />
      </div>
    </div>
  );
}
