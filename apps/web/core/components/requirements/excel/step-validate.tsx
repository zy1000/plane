"use client";

/**
 * 导入弹窗 Step 2：逐行校验结果、分段筛选、勾选与字段级展开对比。
 *
 * 勾选的 key 是 `row_key`（`工作表名!行号`）而不是行号 —— 产品下按需求类型分了多个
 * 工作表，光有行号会在工作表之间撞车。
 */

import React from "react";
import { ChevronRight, CircleAlert, Info, TriangleAlert } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import type { TRequirementExcelRow, TRequirementExcelValidation } from "@plane/types";
import { cn } from "@plane/utils";
import { RequirementExcelRowChangeSummary, RequirementExcelRowDiffPanel } from "./row-diff-panel";

type TProps = {
  validation: TRequirementExcelValidation | null;
  selectedRowKeys: string[];
  onSelectionChange: (keys: string[]) => void;
  error: string | null;
};

type TFilterTab = "changed" | "actionable" | "issues" | "all";

const BANNER_TONE = {
  error: { className: "border-danger-subtle bg-danger-subtle text-danger-primary", Icon: CircleAlert },
  warning: { className: "border-warning-subtle bg-warning-subtle text-warning-primary", Icon: TriangleAlert },
  info: { className: "border-subtle bg-layer-1 text-secondary", Icon: Info },
} as const;

const Banner = ({
  tone,
  action,
  children,
}: {
  tone: keyof typeof BANNER_TONE;
  action?: React.ReactNode;
  children: React.ReactNode;
}) => {
  const { className, Icon } = BANNER_TONE[tone];
  return (
    <div className={cn("flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-13", className)}>
      <div className="flex min-w-0 items-start gap-2">
        <Icon className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0 break-words">{children}</span>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
};

const ACTION_BADGE_CLASS: Record<TRequirementExcelRow["action"] | "error", string> = {
  create: "border-success-subtle bg-success-subtle text-success-primary",
  update: "border-accent-subtle bg-accent-subtle text-accent-primary",
  skip: "border-warning-subtle bg-warning-subtle text-warning-primary",
  error: "border-danger-subtle bg-danger-subtle text-danger-primary",
  unchanged: "border-subtle bg-layer-1 text-tertiary",
};

const isIssueRow = (row: TRequirementExcelRow) => row.errors.length > 0 || row.action === "skip";
const isActionableRow = (row: TRequirementExcelRow) =>
  row.errors.length === 0 && (row.action === "create" || row.action === "update");
const isChangedOrIssueRow = (row: TRequirementExcelRow) => row.action !== "unchanged" || row.errors.length > 0;
const isExpandableRow = (row: TRequirementExcelRow) =>
  row.errors.length === 0 && (row.changes?.length ?? 0) > 0;

export function RequirementExcelStepValidate({ validation, selectedRowKeys, onSelectionChange, error }: TProps) {
  const { t } = useTranslation();
  const [tab, setTab] = React.useState<TFilterTab>("changed");
  const [expandedKeys, setExpandedKeys] = React.useState<Set<string>>(() => new Set());

  const results = validation?.results ?? [];

  // 每次重新校验时，优先落到「变更与异常」（若全表未变化则落到「全部」），并默认展开第一条可展开行
  React.useEffect(() => {
    const hasChanged = results.some(isChangedOrIssueRow);
    setTab(hasChanged ? "changed" : "all");
    const firstExpandable = results.find(isExpandableRow);
    setExpandedKeys(firstExpandable ? new Set([firstExpandable.row_key]) : new Set());
  }, [validation]);

  const counts = React.useMemo(() => {
    let create = 0;
    let update = 0;
    let skip = 0;
    let errorRows = 0;
    let unchanged = 0;
    for (const row of results) {
      if (row.errors.length > 0) errorRows += 1;
      else if (row.action === "create") create += 1;
      else if (row.action === "update") update += 1;
      else if (row.action === "skip") skip += 1;
      else unchanged += 1;
    }
    return {
      create,
      update,
      skip,
      error: errorRows,
      unchanged,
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
  const allVisibleExpanded =
    expandableVisible.length > 0 && expandableVisible.every((row) => expandedKeys.has(row.row_key));
  const anyVisibleExpanded = expandableVisible.some((row) => expandedKeys.has(row.row_key));

  const handleExpandAll = () => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      for (const row of expandableVisible) next.add(row.row_key);
      return next;
    });
  };

  const handleCollapseAll = () => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      for (const row of visibleRows) next.delete(row.row_key);
      return next;
    });
  };

  const issueBannerParts: string[] = [];
  if (counts.error > 0) {
    issueBannerParts.push(t("requirement_excel.validate.banner_error_part", { count: counts.error }));
  }
  if (counts.skip > 0) {
    issueBannerParts.push(t("requirement_excel.validate.banner_skip_part", { count: counts.skip }));
  }

  const tabs: { key: TFilterTab; label: string; count: number }[] = [
    { key: "changed", label: t("requirement_excel.validate.tab_changed"), count: counts.changed },
    { key: "actionable", label: t("requirement_excel.validate.tab_actionable"), count: counts.actionable },
    { key: "issues", label: t("requirement_excel.validate.tab_issues"), count: counts.issues },
    { key: "all", label: t("requirement_excel.validate.tab_all"), count: counts.all },
  ];

  return (
    <div className="flex flex-col gap-3.5">
      {error && <Banner tone="error">{error}</Banner>}
      {validation && validation.ignored_sheets.length > 0 && (
        <Banner tone="warning">
          {t("requirement_excel.validate.ignored_sheets", { names: validation.ignored_sheets.join("、") })}
        </Banner>
      )}
      {validation && validation.ignored_headers.length > 0 && (
        <Banner tone="info">
          {t("requirement_excel.validate.ignored_headers", { names: validation.ignored_headers.join("、") })}
        </Banner>
      )}
      {issueBannerParts.length > 0 && (
        <Banner
          tone={counts.error > 0 && counts.skip === 0 ? "error" : "warning"}
          action={
            tab !== "issues" ? (
              <button
                type="button"
                onClick={() => setTab("issues")}
                className="font-semibold underline underline-offset-2 hover:opacity-80"
              >
                {t("requirement_excel.validate.banner_view_issues")}
              </button>
            ) : undefined
          }
        >
          {t(
            issueBannerParts.length > 1
              ? "requirement_excel.validate.banner_not_imported_multi"
              : "requirement_excel.validate.banner_not_imported_single",
            { detail: issueBannerParts.join("，") }
          )}
        </Banner>
      )}

      {/* 汇总指标条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-13">
        <div className="flex flex-wrap items-center gap-3.5 text-secondary tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-success-primary" />
            {t("requirement_excel.validate.action_create")}
            <span className="font-semibold text-primary">{counts.create}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-accent-primary" />
            {t("requirement_excel.validate.action_update")}
            <span className="font-semibold text-primary">{counts.update}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-warning-primary" />
            {t("requirement_excel.validate.action_skip")}
            <span className="font-semibold text-primary">{counts.skip}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-danger-primary" />
            {t("requirement_excel.validate.action_error")}
            <span className="font-semibold text-primary">{counts.error}</span>
          </span>
          <span className="h-3 w-px bg-layer-3" aria-hidden />
          <span className="inline-flex items-center gap-1.5">
            {t("requirement_excel.validate.action_unchanged")}
            <span className="font-semibold text-primary">{counts.unchanged}</span>
          </span>
        </div>
        <span className="font-semibold text-primary tabular-nums">
          {t("requirement_excel.validate.selected", { count: selectedRowKeys.length })}
        </span>
      </div>

      {/* 分段筛选 + 全部展开/收起 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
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
                <span className="text-12 font-medium opacity-80 tabular-nums">{item.count}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={expandableVisible.length === 0 || allVisibleExpanded}
            onClick={handleExpandAll}
            className="rounded px-1.5 py-0.5 text-13 font-medium text-accent-primary transition-colors hover:bg-accent-subtle disabled:cursor-not-allowed disabled:text-placeholder disabled:hover:bg-transparent"
          >
            {t("requirement_excel.validate.expand_all")}
          </button>
          <button
            type="button"
            disabled={!anyVisibleExpanded}
            onClick={handleCollapseAll}
            className="rounded px-1.5 py-0.5 text-13 font-medium text-accent-primary transition-colors hover:bg-accent-subtle disabled:cursor-not-allowed disabled:text-placeholder disabled:hover:bg-transparent"
          >
            {t("requirement_excel.validate.collapse_all")}
          </button>
        </div>
      </div>

      {/* 预览表格 */}
      <div className="overflow-hidden rounded-lg border border-subtle bg-surface-1">
        <div className="max-h-[460px] overflow-y-auto">
          <table className="w-full table-fixed border-collapse text-left">
            <thead>
              <tr className="sticky top-0 z-10 border-b border-subtle bg-layer-1 text-12 font-semibold text-secondary">
                <th className="w-[38px] py-2.5 pl-3 pr-1 text-center">
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    aria-label="全选"
                    disabled={selectableVisible.length === 0}
                    checked={selectableVisible.length > 0 && checkedVisibleCount === selectableVisible.length}
                    onChange={(event) => handleToggleSelectAll(event.target.checked)}
                    className="mt-0.5 size-3.5 cursor-pointer accent-accent-primary disabled:cursor-not-allowed disabled:opacity-45"
                  />
                </th>
                <th className="w-[30px] px-0.5 py-2.5" />
                <th className="w-[144px] whitespace-nowrap px-2.5 py-2.5">
                  {t("requirement_excel.validate.column_row")}
                </th>
                <th className="w-[236px] whitespace-nowrap px-2.5 py-2.5">
                  {t("requirement_excel.validate.column_title")}
                </th>
                <th className="w-[78px] whitespace-nowrap px-2.5 py-2.5">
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
                  const rowToneClass = hasErrors
                    ? "bg-danger-subtle/35"
                    : record.action === "skip"
                      ? "bg-warning-subtle/40"
                      : record.action === "unchanged"
                        ? "bg-surface-2"
                        : "bg-surface-1";

                  return (
                    <React.Fragment key={record.row_key}>
                      <tr
                        className={cn(
                          "border-b border-subtle text-13 transition-colors last:border-b-0 hover:bg-layer-1/50",
                          rowToneClass,
                          isExpanded && "border-b-transparent"
                        )}
                      >
                        <td className="py-2.5 pl-3 pr-1 text-center align-top">
                          <input
                            type="checkbox"
                            disabled={!record.passed}
                            checked={isChecked}
                            onChange={(event) => handleToggleRowSelect(record.row_key, event.target.checked)}
                            className="mt-0.5 size-3.5 cursor-pointer accent-accent-primary disabled:cursor-not-allowed disabled:opacity-45"
                          />
                        </td>
                        <td className="px-0.5 py-2 text-center align-top">
                          {expandable && (
                            <button
                              type="button"
                              onClick={() => toggleExpand(record.row_key)}
                              aria-label={t(
                                isExpanded
                                  ? "requirement_excel.validate.collapse_row"
                                  : "requirement_excel.validate.expand_row"
                              )}
                              className="inline-grid size-[22px] place-items-center rounded text-tertiary transition-colors hover:bg-layer-1-hover hover:text-primary"
                            >
                              <ChevronRight
                                className={cn("size-3.5 transition-transform duration-150", isExpanded && "rotate-90")}
                              />
                            </button>
                          )}
                        </td>
                        <td className="px-2.5 py-2.5 align-top">
                          <span
                            className="block truncate text-13 text-secondary tabular-nums"
                            title={`${record.sheet} · ${record.row_number}`}
                          >
                            {record.sheet}
                            <span className="mx-1 text-placeholder">·</span>
                            {record.row_number}
                          </span>
                        </td>
                        <td className="px-2.5 py-2.5 align-top">
                          <div className="flex min-w-0 items-baseline gap-1.5">
                            {record.display_id && (
                              <span className="shrink-0 font-mono text-12 text-tertiary">{record.display_id}</span>
                            )}
                            <span
                              className={cn(
                                "truncate text-13",
                                record.action === "unchanged" ? "font-normal text-secondary" : "font-medium text-primary"
                              )}
                              title={record.title || "—"}
                            >
                              {record.title || "—"}
                            </span>
                          </div>
                        </td>
                        <td className="px-2.5 py-2 align-top">
                          <span
                            className={cn(
                              "inline-flex items-center whitespace-nowrap rounded border px-2 py-0.5 text-12 font-medium leading-5",
                              ACTION_BADGE_CLASS[badgeKey]
                            )}
                          >
                            {t(`requirement_excel.validate.action_${badgeKey}`)}
                          </span>
                        </td>
                        <td className="px-2.5 py-2.5 align-top">
                          <div className="flex items-start justify-between gap-2.5">
                            <div className="flex min-w-0 flex-1 flex-col gap-1">
                              {record.errors.map((text, idx) => (
                                <span key={`err-${idx}`} className="break-words text-12 leading-[18px] text-danger-primary">
                                  {text}
                                </span>
                              ))}
                              {record.warnings.map((text, idx) => (
                                <span key={`warn-${idx}`} className="break-words text-12 leading-[18px] text-warning-primary">
                                  {text}
                                </span>
                              ))}
                              {record.skip_reason && (
                                <span className="break-words text-12 leading-[18px] text-warning-primary">
                                  {record.skip_reason}
                                </span>
                              )}
                              {!hasErrors && <RequirementExcelRowChangeSummary row={record} />}
                              {!hasErrors &&
                                record.warnings.length === 0 &&
                                !record.skip_reason &&
                                (record.changes?.length ?? 0) === 0 && <span className="text-12 text-placeholder">—</span>}
                            </div>
                            {expandable && (
                              <button
                                type="button"
                                onClick={() => toggleExpand(record.row_key)}
                                className="shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-12 font-medium leading-5 text-accent-primary transition-colors hover:bg-accent-subtle"
                              >
                                {t(
                                  isExpanded
                                    ? "requirement_excel.validate.collapse_row"
                                    : "requirement_excel.validate.expand_row"
                                )}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr className="border-b border-subtle bg-surface-2 last:border-b-0">
                          <td colSpan={6} className="pb-3 pl-12 pr-4 pt-1">
                            <RequirementExcelRowDiffPanel row={record} />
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
  );
}
