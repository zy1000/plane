"use client";

/**
 * 导入预览中单行的字段级与子表单行级变更摘要及展开对比面板。
 */

import React from "react";
import { useTranslation } from "@plane/i18n";
import type {
  TRequirementExcelFormChange,
  TRequirementExcelRow,
  TRequirementExcelScalarChange,
} from "@plane/types";
import { cn } from "@plane/utils";

const OLD_VALUE_CLASS =
  "inline-block rounded bg-danger-subtle px-1.5 py-0.5 text-12 leading-5 text-danger-secondary line-through [overflow-wrap:anywhere]";
const NEW_VALUE_CLASS =
  "inline-block rounded bg-success-subtle px-1.5 py-0.5 text-12 font-medium leading-5 text-success-primary [overflow-wrap:anywhere]";

const ValueBadge = ({ value, tone }: { value: string; tone: "old" | "new" }) => {
  const { t } = useTranslation();
  if (!value) {
    return <span className="text-12 text-placeholder">{t("requirement_excel.validate.diff.empty_value")}</span>;
  }
  return <span className={tone === "old" ? OLD_VALUE_CLASS : NEW_VALUE_CLASS}>{value}</span>;
};

/** 主表「变更与说明」列里的紧凑字段芯片摘要 */
export function RequirementExcelRowChangeSummary({ row }: { row: TRequirementExcelRow }) {
  const { t } = useTranslation();
  const changes = row.changes ?? [];
  if (changes.length === 0) return null;

  if (row.action === "create") {
    const scalarCount = changes.filter((item): item is TRequirementExcelScalarChange => item.kind === "scalar").length;
    const formItems = changes.filter((item): item is TRequirementExcelFormChange => item.kind === "form");
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {scalarCount > 0 && (
          <span className="inline-flex items-center gap-1 rounded border border-subtle bg-layer-1 px-2 py-0.5 text-12 leading-5 text-primary">
            {t("requirement_excel.validate.diff.create_scalar_summary")}
            <span className="tabular-nums text-tertiary">
              {t("requirement_excel.validate.diff.scalar_count", { count: scalarCount })}
            </span>
          </span>
        )}
        {formItems.map((form) => (
          <span
            key={form.field_key}
            className="inline-flex items-center gap-1 rounded border border-subtle bg-layer-1 px-2 py-0.5 text-12 leading-5 text-primary"
          >
            {form.label}
            <span className="tabular-nums text-tertiary">
              {t("requirement_excel.validate.diff.form_rows_added", { count: form.after_count })}
            </span>
          </span>
        ))}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {changes.map((item) =>
        item.kind === "form" ? (
          <span
            key={item.field_key}
            className="inline-flex items-center gap-1 rounded border border-subtle bg-layer-1 px-2 py-0.5 text-12 leading-5 text-primary"
          >
            {item.label}
            <span className="tabular-nums text-tertiary">
              {t("requirement_excel.validate.diff.form_rows_changed", {
                count: item.changed_row_count ?? item.rows.length,
              })}
            </span>
          </span>
        ) : (
          <span
            key={item.field_key}
            className="inline-flex items-center rounded border border-subtle bg-layer-1 px-2 py-0.5 text-12 leading-5 text-primary"
          >
            {item.label}
          </span>
        )
      )}
    </div>
  );
}

const SUBROW_STATE_BADGE = {
  modified: "bg-accent-subtle text-accent-primary",
  added: "bg-success-subtle text-success-primary",
  deleted: "bg-danger-subtle text-danger-primary",
} as const;

const SUBROW_BG = {
  modified: "",
  added: "bg-success-subtle/35",
  deleted: "bg-danger-subtle/35",
} as const;

/** 展开行：普通字段三栏对比表 + 子表单逐格对照表 */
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
              <tr className="border-b border-subtle bg-layer-1">
                <th className="w-[148px] px-3 py-1.5 font-medium text-secondary">
                  {t("requirement_excel.validate.diff.field")}
                </th>
                {isCreate ? (
                  <th className="px-3 py-1.5 font-medium text-secondary">
                    {t("requirement_excel.validate.diff.import_value")}
                  </th>
                ) : (
                  <>
                    <th className="w-[calc((100%-148px)/2)] px-3 py-1.5 font-medium text-secondary">
                      {t("requirement_excel.validate.diff.before")}
                    </th>
                    <th className="w-[calc((100%-148px)/2)] px-3 py-1.5 font-medium text-secondary">
                      {t("requirement_excel.validate.diff.after")}
                    </th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {scalars.map((item) => (
                <tr key={item.field_key} className="border-b border-subtle last:border-b-0">
                  <td className="px-3 py-1.5 align-top font-medium text-tertiary [overflow-wrap:anywhere]">
                    {item.label}
                  </td>
                  {isCreate ? (
                    <td className="px-3 py-1.5 align-top">
                      <ValueBadge value={item.after} tone="new" />
                    </td>
                  ) : (
                    <>
                      <td className="px-3 py-1.5 align-top">
                        <ValueBadge value={item.before} tone="old" />
                      </td>
                      <td className="px-3 py-1.5 align-top">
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
            <div className="flex items-center justify-between gap-2 border-b border-subtle bg-layer-1 px-3 py-1.5 text-12">
              <span className="font-semibold text-primary">{form.label}</span>
              <span className="tabular-nums text-tertiary">{metaText}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-full border-collapse text-left text-12">
                <thead>
                  <tr className="border-b border-subtle bg-surface-2">
                    <th className="w-[82px] whitespace-nowrap px-2.5 py-1.5 font-medium text-secondary">
                      {t("requirement_excel.validate.diff.row_index")}
                    </th>
                    {form.columns.map((colName, colIdx) => (
                      <th
                        key={`${colName}-${colIdx}`}
                        className="min-w-[110px] whitespace-nowrap border-l border-subtle px-2.5 py-1.5 font-medium text-secondary"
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
                      className={cn("border-b border-subtle last:border-b-0", SUBROW_BG[subRow.state])}
                    >
                      <td className="whitespace-nowrap px-2.5 py-1.5 align-top">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-11 text-tertiary">#{subRow.index}</span>
                          <span
                            className={cn(
                              "inline-flex items-center rounded px-1.5 text-11 font-medium leading-[18px]",
                              SUBROW_STATE_BADGE[subRow.state]
                            )}
                          >
                            {t(`requirement_excel.validate.diff.subrow_${subRow.state}`)}
                          </span>
                        </div>
                      </td>
                      {subRow.cells.map((cell, cellIdx) => (
                        <td
                          key={cellIdx}
                          className={cn(
                            "border-l border-subtle px-2.5 py-1.5 align-top [overflow-wrap:anywhere]",
                            subRow.state === "modified" && cell.changed && "bg-warning-subtle/40"
                          )}
                        >
                          {subRow.state === "added" ? (
                            <ValueBadge value={cell.after} tone="new" />
                          ) : subRow.state === "deleted" ? (
                            <ValueBadge value={cell.before} tone="old" />
                          ) : cell.changed ? (
                            <div className="flex flex-col items-start gap-1">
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
