"use client";

/**
 * 导入预览中单行的变更摘要、字段/子表单前后对比面板及子表单异常明细面板。
 */

import React from "react";
import { useTranslation } from "@plane/i18n";
import type {
  TRequirementExcelErrorForm,
  TRequirementExcelFormChange,
  TRequirementExcelRow,
  TRequirementExcelScalarChange,
} from "@plane/types";
import { cn } from "@plane/utils";

const ValueBadge = ({ value, tone }: { value: string; tone: "old" | "new" }) => {
  const { t } = useTranslation();
  if (!value) {
    return <span className="text-12 text-placeholder">{t("requirement_excel.validate.diff.empty_value")}</span>;
  }
  return (
    <span
      className={
        tone === "old"
          ? "text-12 text-tertiary line-through [overflow-wrap:anywhere]"
          : "text-12 font-medium text-success-primary [overflow-wrap:anywhere]"
      }
    >
      {value}
    </span>
  );
};

/** 主表「变更与说明」列里的清爽中点摘要 */
export function RequirementExcelRowChangeSummary({ row }: { row: TRequirementExcelRow }) {
  const { t } = useTranslation();
  const changes = row.changes ?? [];
  if (changes.length === 0) return null;

  const parts: string[] = [];
  if (row.action === "create") {
    const scalarCount = changes.filter((item): item is TRequirementExcelScalarChange => item.kind === "scalar").length;
    const formItems = changes.filter((item): item is TRequirementExcelFormChange => item.kind === "form");
    if (scalarCount > 0) {
      parts.push(
        `${t("requirement_excel.validate.diff.create_scalar_summary")} ${t("requirement_excel.validate.diff.scalar_count", { count: scalarCount })}`
      );
    }
    for (const form of formItems) {
      parts.push(
        `${form.label} ${t("requirement_excel.validate.diff.form_rows_added", { count: form.after_count })}`
      );
    }
  } else {
    for (const item of changes) {
      if (item.kind === "form") {
        parts.push(
          `${item.label}（${t("requirement_excel.validate.diff.form_rows_changed", {
            count: item.changed_row_count ?? item.rows.length,
          })}）`
        );
      } else {
        parts.push(item.label);
      }
    }
  }

  return (
    <div className="text-12 leading-5 text-secondary">
      {parts.map((part, idx) => (
        <React.Fragment key={`${part}-${idx}`}>
          {idx > 0 && <span className="mx-1.5 text-placeholder">·</span>}
          <span>{part}</span>
        </React.Fragment>
      ))}
    </div>
  );
}

/** 异常行展开：子表单异常明细（无竖线，仅出错单元格浅红底 + 轻提示） */
export function RequirementExcelRowErrorFormPanel({ errorForms }: { errorForms: TRequirementExcelErrorForm[] }) {
  const { t } = useTranslation();
  if (!errorForms || errorForms.length === 0) return null;

  return (
    <div className="flex flex-col gap-2 pt-0.5">
      {errorForms.map((form) => (
        <div key={form.field_key} className="overflow-hidden rounded-md border border-subtle bg-surface-1">
          <div className="flex items-center justify-between gap-2 border-b border-subtle px-3 py-1.5 text-12">
            <span className="font-semibold text-primary">{form.label}</span>
            <span className="tabular-nums text-danger-secondary">
              {t("requirement_excel.validate.error_form_meta", {
                errors: form.error_row_count,
                total: form.total_rows,
              })}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-full border-collapse text-left text-12">
              <thead>
                <tr className="border-b border-subtle bg-surface-2">
                  <th className="w-[76px] whitespace-nowrap px-3 py-1.5 font-medium text-tertiary">
                    {t("requirement_excel.validate.error_form_row_col")}
                  </th>
                  {form.columns.map((colName, colIdx) => (
                    <th
                      key={`${colName}-${colIdx}`}
                      className="min-w-[104px] whitespace-nowrap px-3 py-1.5 font-medium text-tertiary"
                    >
                      {colName}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {form.rows.map((subRow) => (
                  <tr key={subRow.excel_row} className="border-b border-subtle/70 last:border-b-0">
                    <td className="whitespace-nowrap px-3 py-2 align-top tabular-nums text-tertiary">
                      {t("requirement_excel.validate.row_single", { row: subRow.excel_row })}
                    </td>
                    {subRow.cells.map((cell, cellIdx) => (
                      <td
                        key={cellIdx}
                        className={cn(
                          "px-3 py-2 align-top [overflow-wrap:anywhere]",
                          cell.error ? "bg-danger-subtle" : "text-primary"
                        )}
                      >
                        {cell.error ? (
                          <div>
                            <span className="font-semibold text-danger-primary">
                              {cell.value || t("requirement_excel.validate.diff.empty_value")}
                            </span>
                            <span className="mt-0.5 block text-11 leading-4 text-danger-secondary">{cell.error}</span>
                          </div>
                        ) : cell.value ? (
                          <span>{cell.value}</span>
                        ) : (
                          <span className="text-placeholder">—</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {form.error_row_count > form.rows.length && (
            <div className="border-t border-subtle bg-surface-2 px-3 py-1.5 text-12 text-tertiary">
              {t("requirement_excel.validate.diff.form_truncated", {
                shown: form.rows.length,
                total: form.error_row_count,
              })}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

const SUBROW_STATE_BADGE = {
  modified: "bg-accent-subtle text-accent-primary",
  added: "bg-success-subtle text-success-primary",
  deleted: "bg-danger-subtle text-danger-primary",
} as const;

/** 展开行：普通字段对比表 + 子表单逐格对照表（清爽无竖线） */
export function RequirementExcelRowDiffPanel({ row }: { row: TRequirementExcelRow }) {
  const { t } = useTranslation();
  const changes = row.changes ?? [];
  if (changes.length === 0) return null;

  const isCreate = row.action === "create";
  const scalars = changes.filter((item): item is TRequirementExcelScalarChange => item.kind === "scalar");
  const forms = changes.filter((item): item is TRequirementExcelFormChange => item.kind === "form");

  return (
    <div className="flex flex-col gap-2 pt-0.5">
      {row.action === "skip" && (
        <div className="pl-0.5 text-12 text-tertiary">{t("requirement_excel.validate.diff.skip_caption")}</div>
      )}

      {scalars.length > 0 && (
        <div className="overflow-hidden rounded-md border border-subtle bg-surface-1">
          <table className="w-full table-fixed border-collapse text-left text-12">
            <thead>
              <tr className="border-b border-subtle bg-surface-2">
                <th className="w-[148px] px-3 py-1.5 font-medium text-tertiary">
                  {t("requirement_excel.validate.diff.field")}
                </th>
                {isCreate ? (
                  <th className="px-3 py-1.5 font-medium text-tertiary">
                    {t("requirement_excel.validate.diff.import_value")}
                  </th>
                ) : (
                  <>
                    <th className="w-[calc((100%-148px)/2)] px-3 py-1.5 font-medium text-tertiary">
                      {t("requirement_excel.validate.diff.before")}
                    </th>
                    <th className="w-[calc((100%-148px)/2)] px-3 py-1.5 font-medium text-tertiary">
                      {t("requirement_excel.validate.diff.after")}
                    </th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {scalars.map((item) => (
                <tr key={item.field_key} className="border-b border-subtle/70 last:border-b-0">
                  <td className="px-3 py-2 align-top font-medium text-tertiary [overflow-wrap:anywhere]">
                    {item.label}
                  </td>
                  {isCreate ? (
                    <td className="px-3 py-2 align-top">
                      <ValueBadge value={item.after} tone="new" />
                    </td>
                  ) : (
                    <>
                      <td className="px-3 py-2 align-top">
                        <ValueBadge value={item.before} tone="old" />
                      </td>
                      <td className="px-3 py-2 align-top">
                        <ValueBadge value={item.after} tone="new" />
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {forms.map((form) => {
        const changedCount = form.changed_row_count ?? form.rows.length;
        const metaText = isCreate
          ? t("requirement_excel.validate.diff.form_meta_create", { count: form.after_count })
          : form.before_count === form.after_count
            ? t("requirement_excel.validate.diff.form_meta_same", {
                changed: changedCount,
                total: form.after_count,
              })
            : t("requirement_excel.validate.diff.form_meta_delta", {
                changed: changedCount,
                before: form.before_count,
                after: form.after_count,
              });

        return (
          <div key={form.field_key} className="overflow-hidden rounded-md border border-subtle bg-surface-1">
            <div className="flex items-center justify-between gap-2 border-b border-subtle px-3 py-1.5 text-12">
              <span className="font-semibold text-primary">{form.label}</span>
              <span className="tabular-nums text-tertiary">{metaText}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-full border-collapse text-left text-12">
                <thead>
                  <tr className="border-b border-subtle bg-surface-2">
                    <th className="w-[104px] whitespace-nowrap px-3 py-1.5 font-medium text-tertiary">
                      {t("requirement_excel.validate.error_form_row_col")}
                    </th>
                    {form.columns.map((colName, colIdx) => (
                      <th
                        key={`${colName}-${colIdx}`}
                        className="min-w-[104px] whitespace-nowrap px-3 py-1.5 font-medium text-tertiary"
                      >
                        {colName}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {form.rows.map((subRow) => (
                    <tr
                      key={`${subRow.state}-${subRow.index}`}
                      className="border-b border-subtle/70 last:border-b-0"
                    >
                      <td className="whitespace-nowrap px-3 py-2 align-top">
                        <div className="flex items-center gap-1.5">
                          <span className="tabular-nums text-tertiary">
                            {subRow.excel_row
                              ? t("requirement_excel.validate.row_single", { row: subRow.excel_row })
                              : `#${subRow.index}`}
                          </span>
                          {!isCreate && (
                            <span
                              className={cn(
                                "inline-flex items-center rounded px-1.5 text-11 font-medium leading-[18px]",
                                SUBROW_STATE_BADGE[subRow.state]
                              )}
                            >
                              {t(`requirement_excel.validate.diff.subrow_${subRow.state}`)}
                            </span>
                          )}
                        </div>
                      </td>
                      {subRow.cells.map((cell, cellIdx) => (
                        <td
                          key={cellIdx}
                          className="px-3 py-2 align-top [overflow-wrap:anywhere]"
                        >
                          {subRow.state === "added" ? (
                            <ValueBadge value={cell.after} tone="new" />
                          ) : subRow.state === "deleted" ? (
                            <ValueBadge value={cell.before} tone="old" />
                          ) : cell.changed ? (
                            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                              <ValueBadge value={cell.before} tone="old" />
                              <ValueBadge value={cell.after} tone="new" />
                            </div>
                          ) : cell.after ? (
                            <span className="text-primary">{cell.after}</span>
                          ) : (
                            <span className="text-placeholder">—</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {changedCount > form.rows.length && (
              <div className="border-t border-subtle bg-surface-2 px-3 py-1.5 text-12 text-tertiary">
                {t("requirement_excel.validate.diff.form_truncated", {
                  shown: form.rows.length,
                  total: changedCount,
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
