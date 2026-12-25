"use client";

/**
 * 导入弹窗 Step 2（清爽版）：精简提示条、分段筛选、错误报告导出、精确行号与参数编号定位，
 * 以及按需展开的子表单异常/变更明细面板。
 *
 * 勾选的 key 是 `row_key`（`工作表名!行号`）而不是行号 —— 产品下按需求类型分了多个
 * 工作表，光有行号会在工作表之间撞车。
 */

import React from "react";
import { ChevronRight, CircleAlert } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import type { TRequirementExcelRow, TRequirementExcelValidation } from "@plane/types";
import { cn } from "@plane/utils";
import {
  RequirementExcelRowChangeSummary,
  RequirementExcelRowDiffPanel,
  RequirementExcelRowErrorFormPanel,
} from "./row-diff-panel";

type TProps = {
  validation: TRequirementExcelValidation | null;
  selectedRowKeys: string[];
  onSelectionChange: (keys: string[]) => void;
  error: string | null;
  onExportErrorReport?: () => void;
  isExportingErrorReport?: boolean;
  /** 弹窗全屏时去掉 480px 固定限高，让预览表格占满剩余高度 */
  fullHeight?: boolean;
};

type TFilterTab = "changed" | "actionable" | "issues" | "all";

const ACTION_PILL_CLASS: Record<TRequirementExcelRow["action"] | "error", string> = {
  create: "bg-success-subtle text-success-primary",
  update: "bg-accent-subtle text-accent-primary",
  skip: "bg-warning-subtle text-warning-primary",
  error: "bg-danger-subtle text-danger-primary",
  unchanged: "bg-layer-1 text-tertiary",
};

const isIssueRow = (row: TRequirementExcelRow) => row.errors.length > 0 || row.action === "skip";
const isActionableRow = (row: TRequirementExcelRow) =>
  row.errors.length === 0 && (row.action === "create" || row.action === "update");
const isChangedOrIssueRow = (row: TRequirementExcelRow) => row.action !== "unchanged" || row.errors.length > 0;
const isExpandableRow = (row: TRequirementExcelRow) =>
  (row.error_forms?.length ?? 0) > 0 || (row.errors.length === 0 && (row.changes?.length ?? 0) > 0);

export function RequirementExcelStepValidate({
  validation,
  selectedRowKeys,
  onSelectionChange,
  error,
  onExportErrorReport,
  isExportingErrorReport = false,
  fullHeight = false,
}: TProps) {
  const { t } = useTranslation();
  const [tab, setTab] = React.useState<TFilterTab>("changed");
  const [expandedKeys, setExpandedKeys] = React.useState<Set<string>>(() => new Set());

  const results = validation?.results ?? [];

  // 每次重新校验时，有异常/变更默认落「变更与异常」，全表未变化落「全部」；默认收起保持清爽
  React.useEffect(() => {
    const hasChanged = results.some(isChangedOrIssueRow);
    setTab(hasChanged ? "changed" : "all");
    setExpandedKeys(new Set());
  }, [validation]);

  const counts = React.useMemo(() => {
    let errorRows = 0;
    let skipRows = 0;
    for (const row of results) {
      if (row.errors.length > 0) errorRows += 1;
      else if (row.action === "skip") skipRows += 1;
    }
    return {
      error: errorRows,
      skip: skipRows,
      changed: results.filter(isChangedOrIssueRow).length,
      actionable: results.filter(isActionableRow).length,
      issues: results.filter(isIssueRow).length,
      all: results.length,
    };
  }, [results]);

  const visibleRows = React.useMemo(() => {
    if (tab === "changed") return results.filter(isChangedOrIssueRow);
    if (tab === "actionable") return results.filter(isActionableRow);
    if (tab === "issues") return results.filter(isIssueRow);
    return results;
  }, [results, tab]);

  const selectedSet = React.useMemo(() => new Set(selectedRowKeys), [selectedRowKeys]);
  const selectableVisible = React.useMemo(() => visibleRows.filter((row) => row.passed), [visibleRows]);
  const checkedVisibleCount = React.useMemo(
    () => selectableVisible.filter((row) => selectedSet.has(row.row_key)).length,
    [selectableVisible, selectedSet]
  );

  const selectAllRef = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (!selectAllRef.current) return;
    selectAllRef.current.indeterminate =
      checkedVisibleCount > 0 && checkedVisibleCount < selectableVisible.length;
  }, [checkedVisibleCount, selectableVisible.length]);

  const handleToggleSelectAll = (checked: boolean) => {
    const next = new Set(selectedRowKeys);
    for (const row of selectableVisible) {
      if (checked) next.add(row.row_key);
      else next.delete(row.row_key);
    }
    onSelectionChange(Array.from(next));
  };

  const handleToggleRowSelect = (rowKey: string, checked: boolean) => {
    const next = new Set(selectedRowKeys);
    if (checked) next.add(rowKey);
    else next.delete(rowKey);
    onSelectionChange(Array.from(next));
  };

  const toggleExpand = (rowKey: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(rowKey)) next.delete(rowKey);
      else next.add(rowKey);
      return next;
    });
  };

  const expandableVisible = React.useMemo(() => visibleRows.filter(isExpandableRow), [visibleRows]);
  const anyVisibleExpanded = expandableVisible.some((row) => expandedKeys.has(row.row_key));

  const handleToggleExpandAll = () => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      for (const row of expandableVisible) {
        if (anyVisibleExpanded) next.delete(row.row_key);
        else next.add(row.row_key);
      }
      return next;
    });
  };

  const ignoredSheets = validation?.ignored_sheets ?? [];
  const ignoredHeaders = validation?.ignored_headers ?? [];
  const hasIgnored = ignoredSheets.length > 0 || ignoredHeaders.length > 0;

  const tabs: { key: TFilterTab; label: string; count: number; highlightDanger?: boolean }[] = [
    { key: "changed", label: t("requirement_excel.validate.tab_changed"), count: counts.changed },
    { key: "actionable", label: t("requirement_excel.validate.tab_actionable"), count: counts.actionable },
    {
      key: "issues",
      label: t("requirement_excel.validate.tab_issues"),
      count: counts.issues,
      highlightDanger: counts.error > 0,
    },
    { key: "all", label: t("requirement_excel.validate.tab_all"), count: counts.all },
  ];

  const formatRowRange = (record: TRequirementExcelRow) => {
    if (record.end_row_number && record.end_row_number > record.row_number) {
      return t("requirement_excel.validate.row_range", {
        start: record.row_number,
        end: record.end_row_number,
      });
    }
    return t("requirement_excel.validate.row_single", { row: record.row_number });
  };

  return (
    <div className={cn("flex flex-col gap-3.5", fullHeight && "min-h-0 flex-1")}>
      {error && (
        <div className="flex shrink-0 items-start gap-2 rounded-lg border border-danger-subtle bg-danger-subtle px-3 py-2 text-13 text-danger-primary">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}

      {/* 合并后的单行轻灰忽略提示 */}
      {hasIgnored && (
        <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-md bg-surface-2 px-3 py-2 text-12 leading-[18px] text-tertiary">
          <span>{t("requirement_excel.validate.ignored_prefix")}</span>
          {ignoredSheets.length > 0 && (
            <span className="text-secondary">
              {t("requirement_excel.validate.ignored_sheets_short", { names: ignoredSheets.join("、") })}
            </span>
          )}
          {ignoredSheets.length > 0 && ignoredHeaders.length > 0 && (
            <span className="text-placeholder" aria-hidden>
              ·
            </span>
          )}
          {ignoredHeaders.length > 0 && (
            <span className="text-secondary">
              {t("requirement_excel.validate.ignored_headers_short", { names: ignoredHeaders.join("、") })}
            </span>
          )}
        </div>
      )}

      {/* 单行控制栏：左侧分段开关，右侧单一展开切换与导出错误报告 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-0.5 rounded-lg bg-layer-3 p-0.5">
          {tabs.map((item) => {
            const active = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                className={cn(
                  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-13 leading-5 transition-colors",
                  active
                    ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                    : "font-medium text-secondary hover:text-primary"
                )}
              >
                <span>{item.label}</span>
                <span
                  className={
                    item.highlightDanger
                      ? "text-12 font-semibold text-danger-secondary tabular-nums"
                      : "text-12 font-medium opacity-80 tabular-nums"
                  }
                >
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2.5">
          {expandableVisible.length > 0 && (
            <button
              type="button"
              onClick={handleToggleExpandAll}
              className="rounded-md px-2 py-1 text-13 font-medium text-secondary transition-colors hover:bg-layer-1 hover:text-primary"
            >
              {t(anyVisibleExpanded ? "requirement_excel.validate.collapse_all" : "requirement_excel.validate.expand_all")}
            </button>
          )}
          {onExportErrorReport && counts.issues > 0 && (
            <Button
              variant="secondary"
              size="lg"
              loading={isExportingErrorReport}
              onClick={onExportErrorReport}
            >
              {t("requirement_excel.validate.export_error_report")}
            </Button>
          )}
        </div>
      </div>

      {/* 清爽纯白预览表格 */}
      <div className={cn(fullHeight && "flex min-h-0 flex-1 flex-col")}>
        <div
          className={cn(
            "overflow-hidden rounded-lg border border-subtle bg-surface-1",
            fullHeight && "flex min-h-0 max-h-full flex-col"
          )}
        >
          <div
            data-modal-scroll-fill=""
            className={cn("overflow-y-auto", fullHeight ? "min-h-0 flex-auto" : "max-h-[480px]")}
          >
          <table className="w-full table-fixed border-collapse text-left">
            <thead>
              <tr className="sticky top-0 z-10 border-b border-subtle bg-surface-2 text-12 font-medium text-tertiary">
                <th className="w-[38px] py-2.5 pl-3 pr-1 text-center">
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    aria-label="全选"
                    disabled={selectableVisible.length === 0}
                    checked={selectableVisible.length > 0 && checkedVisibleCount === selectableVisible.length}
                    onChange={(event) => handleToggleSelectAll(event.target.checked)}
                    className="mt-0.5 size-3.5 cursor-pointer accent-accent-primary disabled:cursor-not-allowed disabled:opacity-40"
                  />
                </th>
                <th className="w-[28px] px-0.5 py-2.5" />
                <th className="w-[156px] whitespace-nowrap px-2.5 py-2.5">
                  {t("requirement_excel.validate.column_row")}
                </th>
                <th className="w-[210px] whitespace-nowrap px-2.5 py-2.5">
                  {t("requirement_excel.validate.column_title")}
                </th>
                <th className="w-[68px] whitespace-nowrap px-2.5 py-2.5">
                  {t("requirement_excel.validate.column_action")}
                </th>
                <th className="whitespace-nowrap px-2.5 py-2.5">{t("requirement_excel.validate.column_message")}</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-10 text-center text-13 text-tertiary">
                    {t("requirement_excel.validate.empty")}
                  </td>
                </tr>
              ) : (
                visibleRows.map((record) => {
                  const hasErrors = record.errors.length > 0;
                  const badgeKey = hasErrors ? "error" : record.action;
                  const expandable = isExpandableRow(record);
                  const isExpanded = expandable && expandedKeys.has(record.row_key);
                  const isChecked = selectedSet.has(record.row_key);
                  const rowRangeLabel = formatRowRange(record);
                  const errorDetails = record.error_details ?? [];

                  return (
                    <React.Fragment key={record.row_key}>
                      <tr
                        onClick={expandable ? () => toggleExpand(record.row_key) : undefined}
                        className={cn(
                          "border-b border-subtle bg-surface-1 text-13 transition-colors last:border-b-0 hover:bg-surface-2",
                          expandable && "cursor-pointer",
                          isExpanded && "border-b-transparent"
                        )}
                      >
                        <td
                          className="py-3 pl-3 pr-1 text-center align-top"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            disabled={!record.passed}
                            checked={isChecked}
                            onChange={(event) => handleToggleRowSelect(record.row_key, event.target.checked)}
                            className="mt-0.5 size-3.5 cursor-pointer accent-accent-primary disabled:cursor-not-allowed disabled:opacity-35"
                          />
                        </td>
                        <td className="px-0.5 py-2.5 text-center align-top">
                          {expandable && (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                toggleExpand(record.row_key);
                              }}
                              aria-label={t(
                                isExpanded
                                  ? "requirement_excel.validate.collapse_row"
                                  : "requirement_excel.validate.expand_row"
                              )}
                              className={cn(
                                "inline-grid size-[22px] place-items-center rounded transition-colors hover:bg-layer-3 hover:text-primary",
                                isExpanded ? "text-primary" : "text-placeholder"
                              )}
                            >
                              <ChevronRight
                                className={cn("size-3.5 transition-transform duration-150", isExpanded && "rotate-90")}
                              />
                            </button>
                          )}
                        </td>
                        <td className="px-2.5 py-3 align-top">
                          <div className="flex min-w-0 flex-col gap-0.5" title={`${record.sheet} · ${rowRangeLabel}`}>
                            <span className="whitespace-nowrap text-13 font-medium leading-5 text-primary tabular-nums">
                              {rowRangeLabel}
                            </span>
                            <span className="truncate text-12 leading-[17px] text-tertiary">{record.sheet}</span>
                          </div>
                        </td>
                        <td className="px-2.5 py-3 align-top">
                          <div className="flex min-w-0 items-baseline gap-1.5 leading-5">
                            {record.display_id && (
                              <span className="shrink-0 font-mono text-12 text-tertiary">{record.display_id}</span>
                            )}
                            <span
                              className={
                                record.action === "unchanged"
                                  ? "truncate text-13 font-normal text-secondary"
                                  : "truncate text-13 font-medium text-primary"
                              }
                              title={record.title || "—"}
                            >
                              {record.title || "—"}
                            </span>
                          </div>
                        </td>
                        <td className="px-2.5 py-2.5 align-top">
                          <span
                            className={`inline-flex items-center whitespace-nowrap rounded px-2 py-0.5 text-12 font-medium leading-5 ${ACTION_PILL_CLASS[badgeKey]}`}
                          >
                            {t(`requirement_excel.validate.action_${badgeKey}`)}
                          </span>
                        </td>
                        <td className="px-2.5 py-3 align-top">
                          <div className="flex min-w-0 flex-col gap-1.5">
                            {hasErrors && errorDetails.length > 0
                              ? errorDetails.map((detail, idx) => (
                                  <div key={`ed-${idx}`} className="flex items-baseline gap-2.5 text-12 leading-5">
                                    <span className="shrink-0 whitespace-nowrap font-medium text-secondary tabular-nums">
                                      {t("requirement_excel.validate.row_single", { row: detail.excel_row })}
                                      {detail.ident_value && (
                                        <>
                                          <span className="mx-1 font-normal text-placeholder">·</span>
                                          <span className="font-mono font-medium text-primary">
                                            {detail.ident_value}
                                          </span>
                                        </>
                                      )}
                                    </span>
                                    <span className="min-w-0 flex-1 break-words text-danger-primary">
                                      {detail.field && (
                                        <span className="mr-1 text-secondary">{detail.field}：</span>
                                      )}
                                      {detail.message}
                                    </span>
                                  </div>
                                ))
                              : record.errors.map((text, idx) => (
                                  <span key={`err-${idx}`} className="break-words text-12 leading-5 text-danger-primary">
                                    {text}
                                  </span>
                                ))}
                            {record.warnings.map((text, idx) => (
                              <span key={`warn-${idx}`} className="break-words text-12 leading-5 text-warning-primary">
                                {text}
                              </span>
                            ))}
                            {record.skip_reason && (
                              <span className="break-words text-12 leading-5 text-warning-primary">
                                {record.skip_reason}
                              </span>
                            )}
                            {!hasErrors && <RequirementExcelRowChangeSummary row={record} />}
                            {!hasErrors &&
                              record.warnings.length === 0 &&
                              !record.skip_reason &&
                              (record.changes?.length ?? 0) === 0 && (
                                <span className="text-12 leading-5 text-placeholder">—</span>
                              )}
                          </div>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr className="border-b border-subtle bg-surface-2 last:border-b-0">
                          <td colSpan={6} className="pb-3.5 pl-16 pr-5 pt-1">
                            {hasErrors && (record.error_forms?.length ?? 0) > 0 ? (
                              <RequirementExcelRowErrorFormPanel errorForms={record.error_forms!} />
                            ) : (
                              <RequirementExcelRowDiffPanel row={record} />
                            )}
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
        </div>
      </div>
    </div>
  );
}
