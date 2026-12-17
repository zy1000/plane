"use client";

import React, { useEffect, useMemo, useState } from "react";
import { CircleAlert, Search } from "lucide-react";
import { Checkbox } from "@plane/ui";
import { RequirementGridPagination } from "@/components/requirements/requirement-grid-pagination";
import type { TFillPreviewFilterTab } from "@/hooks/store/use-requirement-fill";
import type { TFillPreviewRow } from "@/services/requirement-fill.service";
import { FillSegmentedControl } from "./fill-segmented-control";

type TStepPreviewProps = {
  error: string | null;
  previewCounts: { updatable: number; skipped: number };
  previewTab: TFillPreviewFilterTab;
  previewSearch: string;
  filteredRows: TFillPreviewRow[];
  selectedRequirementIds: string[];
  expandedRequirementIds: string[];

  onPreviewTabChange: (tab: TFillPreviewFilterTab) => void;
  onPreviewSearchChange: (query: string) => void;
  onToggleSelectRequirement: (reqId: string, checked: boolean) => void;
  onToggleSelectAllVisible: (checked: boolean) => void;
  onToggleExpandRequirement: (reqId: string) => void;
};

function getSkipBadgeInfo(row: TFillPreviewRow): { text: string; isError: boolean } {
  if (row.category === "unmatched") {
    return { text: "来源无对应项", isError: false };
  }
  if (row.category === "unchanged") {
    return { text: "内容无变化", isError: false };
  }
  const isReadonlyGate =
    row.status_code === "in_review" ||
    row.status_code === "closed" ||
    row.status_code === "reference_readonly";
  return {
    text: row.pill_text || "已跳过",
    isError: !isReadonlyGate,
  };
}

function getSkipReasonText(row: TFillPreviewRow): string {
  if (row.category === "unmatched") {
    return "来源产品中未找到相同匹配依据的需求";
  }
  if (row.category === "unchanged") {
    return "所选字段与当前产品无需更新或保留原值";
  }
  return row.summary || "当前不可更新";
}

function DiffValueDisplay({ oldVal, newVal, changed }: { oldVal: string; newVal: string; changed: boolean }) {
  if (!changed) {
    return <span className="text-tertiary">{oldVal || "—"}</span>;
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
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
  previewCounts,
  previewTab,
  previewSearch,
  filteredRows,
  selectedRequirementIds,
  expandedRequirementIds,
  onPreviewTabChange,
  onPreviewSearchChange,
  onToggleSelectRequirement,
  onToggleSelectAllVisible,
  onToggleExpandRequirement,
}: TStepPreviewProps) {
  const [pageIndex, setPageIndex] = useState(0);
  const [perPage, setPerPage] = useState(20);

  useEffect(() => {
    setPageIndex(0);
  }, [previewTab, previewSearch]);

  const tabOptions = useMemo<{ value: TFillPreviewFilterTab; label: string }[]>(
    () => [
      { value: "updatable", label: `可填充 (${previewCounts.updatable})` },
      { value: "skipped", label: `未匹配 / 跳过 (${previewCounts.skipped})` },
    ],
    [previewCounts.skipped, previewCounts.updatable]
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

  return (
    <div className="flex flex-col gap-3.5">
      {error && (
        <div className="flex items-start gap-2 rounded-md border border-danger-subtle bg-danger-subtle px-3 py-2 text-13 text-danger-primary">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}

      {/* 顶部两段切换 + 搜索框 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FillSegmentedControl value={previewTab} options={tabOptions} onChange={onPreviewTabChange} />
        <div className="relative w-[210px]">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-placeholder" />
          <input
            type="text"
            value={previewSearch}
            onChange={(e) => onPreviewSearchChange(e.target.value)}
            placeholder="搜索编号或标题..."
            className="h-8 w-full rounded-[7px] border border-subtle-1 bg-surface-1 pr-2.5 pl-8 text-12 text-primary outline-none transition-colors focus:border-accent-strong"
          />
        </div>
      </div>

      {/* 预览表格 */}
      <div className="overflow-hidden rounded-lg border border-subtle-1 bg-surface-1">
        <div className="max-h-[450px] overflow-y-auto">
          <table className="w-full border-collapse text-13">
            <thead>
              {previewTab === "updatable" ? (
                <tr className="sticky top-0 z-10 border-b border-subtle bg-surface-2 text-12 text-tertiary">
                  <th className="w-10 px-2.5 py-2 text-center font-medium">
                    <Checkbox
                      checked={allVisibleChecked}
                      indeterminate={someVisibleChecked}
                      disabled={visibleSelectable.length === 0}
                      onChange={() => onToggleSelectAllVisible(!allVisibleChecked)}
                      aria-label="全选当前列表可填充需求"
                    />
                  </th>
                  <th className="w-[41%] px-3 py-2 text-left font-medium whitespace-nowrap">需求</th>
                  <th className="px-3 py-2 text-left font-medium whitespace-nowrap">变更字段</th>
                </tr>
              ) : (
                <tr className="sticky top-0 z-10 border-b border-subtle bg-surface-2 text-12 text-tertiary">
                  <th className="w-[39%] px-3 py-2 text-left font-medium whitespace-nowrap">需求</th>
                  <th className="w-[120px] px-3 py-2 text-left font-medium whitespace-nowrap">状态</th>
                  <th className="px-3 py-2 text-left font-medium whitespace-nowrap">跳过原因</th>
                </tr>
              )}
            </thead>

            <tbody className="divide-y divide-subtle">
              {pagedRows.length === 0 ? (
                <tr>
                  <td colSpan={3} className="px-4 py-10 text-center text-13 text-tertiary">
                    当前列表暂无需求记录
                  </td>
                </tr>
              ) : previewTab === "updatable" ? (
                pagedRows.map((row) => {
                  const isChecked = selectedSet.has(row.requirement_id);
                  const changedRoots = row.root_diffs.filter((d) => d.changed);
                  const subformSummaries = row.subform_diffs
                    .map((group) => {
                      const changedRows = group.rows.filter(
                        (sr) => sr.row_kind === "updated" || sr.row_kind === "source_append"
                      );
                      const unmatchedCount = group.rows.filter((sr) => sr.row_kind === "target_unmatched").length;
                      return {
                        group,
                        changedRows,
                        unmatchedCount,
                      };
                    })
                    .filter((item) => item.changedRows.length > 0 || item.unmatchedCount > 0);

                  const hasExpandableDetail =
                    changedRoots.length > 0 || subformSummaries.some((s) => s.changedRows.length > 0);
                  const isExpanded = hasExpandableDetail && expandedSet.has(row.requirement_id);

                  return (
                    <React.Fragment key={row.requirement_id}>
                      <tr
                        onClick={() => hasExpandableDetail && onToggleExpandRequirement(row.requirement_id)}
                        className={`bg-surface-1 transition-colors hover:bg-surface-2 ${
                          hasExpandableDetail ? "cursor-pointer" : ""
                        }`}
                      >
                        <td className="px-2.5 py-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            checked={isChecked}
                            disabled={!row.selectable}
                            onChange={() => onToggleSelectRequirement(row.requirement_id, !isChecked)}
                            aria-label={row.target_display_id}
                          />
                        </td>
                        <td className="max-w-[310px] px-3 py-2.5">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="inline-grid size-4 shrink-0 place-items-center text-11 text-tertiary">
                              {hasExpandableDetail ? (isExpanded ? "▾" : "▸") : ""}
                            </span>
                            <span className="shrink-0 font-mono text-12 text-tertiary tabular-nums">
                              {row.target_display_id}
                            </span>
                            <span className="truncate font-medium text-primary" title={row.target_title}>
                              {row.target_title || "—"}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {changedRoots.map((d) => (
                              <span
                                key={d.field_id}
                                className="inline-flex h-[22px] items-center whitespace-nowrap rounded-[5px] border border-accent-subtle bg-accent-subtle/70 px-2 text-12 font-medium text-accent-primary"
                              >
                                {d.field_name}
                              </span>
                            ))}
                            {subformSummaries.map(({ group, changedRows, unmatchedCount }) => (
                              <React.Fragment key={group.form_field_id}>
                                {changedRows.length > 0 && (
                                  <span className="inline-flex h-[22px] items-center whitespace-nowrap rounded-[5px] border border-accent-subtle bg-accent-subtle/70 px-2 text-12 font-medium text-accent-primary">
                                    {group.form_name} ({changedRows.length} 行)
                                  </span>
                                )}
                                {unmatchedCount > 0 && (
                                  <span className="inline-flex h-[22px] items-center whitespace-nowrap rounded-[5px] border border-warning-subtle bg-warning-subtle px-2 text-12 text-warning-primary">
                                    {unmatchedCount} 行未匹配
                                  </span>
                                )}
                              </React.Fragment>
                            ))}
                          </div>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr>
                          <td colSpan={3} className="bg-surface-2 py-2.5 pr-3.5 pl-11">
                            <div className="flex flex-col gap-2">
                              {changedRoots.length > 0 && (
                                <div className="divide-y divide-subtle overflow-hidden rounded-[7px] border border-subtle bg-surface-1">
                                  {changedRoots.map((diff) => (
                                    <div
                                      key={diff.field_id}
                                      className="grid grid-cols-[124px_1fr] items-baseline gap-2.5 px-3 py-1.5 text-12"
                                    >
                                      <span className="truncate font-medium text-secondary" title={diff.field_name}>
                                        {diff.field_name}
                                      </span>
                                      <div className="min-w-0">
                                        <DiffValueDisplay
                                          oldVal={diff.old_display}
                                          newVal={diff.new_display}
                                          changed={diff.changed}
                                        />
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {subformSummaries
                                .filter((item) => item.changedRows.length > 0)
                                .map(({ group, changedRows }) => (
                                  <div
                                    key={group.form_field_id}
                                    className="overflow-hidden rounded-[7px] border border-subtle bg-surface-1"
                                  >
                                    <div className="flex items-center justify-between border-b border-subtle bg-surface-2 px-3 py-1.5 text-12">
                                      <span className="font-semibold text-secondary">{group.form_name}</span>
                                      <span className="text-tertiary tabular-nums">更新 {changedRows.length} 行</span>
                                    </div>
                                    <div className="overflow-x-auto">
                                      <table className="w-full border-collapse text-12">
                                        <thead>
                                          <tr className="border-b border-subtle bg-surface-2/60 text-tertiary">
                                            <th className="w-[120px] px-2.5 py-1.5 text-left font-medium whitespace-nowrap">
                                              {group.target_key_name}
                                            </th>
                                            {group.columns.map((col) => (
                                              <th
                                                key={col.field_id}
                                                className="px-2.5 py-1.5 text-left font-medium whitespace-nowrap"
                                              >
                                                {col.field_name}
                                              </th>
                                            ))}
                                          </tr>
                                        </thead>
                                        <tbody className="divide-y divide-subtle">
                                          {changedRows.map((sRow, idx) => (
                                            <tr key={idx}>
                                              <td className="px-2.5 py-1.5 font-mono font-semibold text-primary">
                                                {sRow.target_key || sRow.source_key}
                                              </td>
                                              {sRow.cells.map((cell) => (
                                                <td key={cell.field_id} className="px-2.5 py-1.5">
                                                  <DiffValueDisplay
                                                    oldVal={cell.old_display}
                                                    newVal={cell.new_display}
                                                    changed={cell.changed}
                                                  />
                                                </td>
                                              ))}
                                            </tr>
                                          ))}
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
              ) : (
                pagedRows.map((row) => {
                  const badge = getSkipBadgeInfo(row);
                  const reasonText = getSkipReasonText(row);
                  return (
                    <tr key={row.requirement_id} className="bg-surface-1 hover:bg-surface-2">
                      <td className="max-w-[290px] px-3 py-2.5">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="shrink-0 font-mono text-12 text-tertiary tabular-nums">
                            {row.target_display_id}
                          </span>
                          <span className="truncate font-medium text-primary" title={row.target_title}>
                            {row.target_title || "—"}
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`inline-flex h-[22px] items-center whitespace-nowrap rounded-full px-2 text-12 font-medium ${
                            badge.isError
                              ? "bg-danger-subtle text-danger-primary"
                              : "bg-layer-1 text-secondary"
                          }`}
                        >
                          {badge.text}
                        </span>
                      </td>
                      <td
                        className={`px-3 py-2.5 text-12 ${
                          badge.isError ? "text-danger-primary" : "text-tertiary"
                        }`}
                      >
                        {reasonText}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {filteredRows.length > perPage && (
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
        )}
      </div>
    </div>
  );
}
