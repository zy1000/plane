import { useTranslation } from "@plane/i18n";
import type { TRequirementFieldType } from "@plane/types";
import {
  getParsedColumnDisplayLabel,
  normalizeParsedAttachmentColumns,
} from "@/components/requirements/parsed-attachment";

/**
 * 预览只需要这几个属性。写成结构类型而不是 TRequirementField | TRequirementFieldDraft
 * 的联合：联合数组上调用 filter/reduce 在严格模式下不可用。
 */
export type TPreviewField = {
  id?: string;
  client_id?: string;
  name: string;
  field_type: TRequirementFieldType;
  is_active: boolean;
  sort_order?: number;
  config?: Record<string, unknown>;
  children: TPreviewField[];
};

const previewFieldKey = (field: TPreviewField) => field.id ?? field.client_id ?? field.name;

const expandPreviewFormChildren = (form: TPreviewField): Array<{ key: string; name: string }> => {
  const active = form.children.filter((child) => child.is_active);
  const parsed = active.find((child) => child.field_type === "parsed_attachment");
  if (!parsed) {
    return active.map((child) => ({ key: previewFieldKey(child), name: child.name }));
  }
  const cols = normalizeParsedAttachmentColumns(parsed.config?.columns);
  const parsedItems = cols
    .filter((col) => col.visible)
    .map((col) => ({
      key: `${previewFieldKey(parsed)}::${col.key}`,
      name: getParsedColumnDisplayLabel(col),
      sortOrder: col.sort_order,
    }));
  const customItems = active
    .filter((child) => child !== parsed)
    .map((child, idx) => ({
      key: previewFieldKey(child),
      name: child.name,
      sortOrder: child.sort_order ?? (cols.length + idx + 1) * 1000,
    }));
  return [...parsedItems, ...customItems].sort((a, b) => a.sortOrder - b.sortOrder);
};

/**
 * 启用字段展开成明细表后的列数。
 *
 * 可重复表单按它启用的子字段数计；没有子字段时仍占 1 列（表头要有东西可画）。
 */
export const countRequirementColumns = (fields: TPreviewField[]) =>
  fields
    .filter((field) => field.is_active)
    .reduce((count, field) => {
      if (field.field_type !== "form") return count + 1;
      return count + Math.max(expandPreviewFormChildren(field).length, 1);
    }, 0);

/**
 * 字段结构的只读表头预览，含子表单的两行表头。
 *
 * 类型编辑器与类型详情页共用：两处展示的是同一份结构，没有理由渲染出两种样子。
 */
export function RequirementFieldsPreview({ fields }: { fields: TPreviewField[] }) {
  const { t } = useTranslation();
  const visibleFields = fields.filter((field) => field.is_active);
  const formFields = visibleFields.filter((field) => field.field_type === "form");
  const hasForms = formFields.length > 0;
  const columnCount = countRequirementColumns(fields);

  return (
    <div className="overflow-x-auto rounded-lg border border-subtle bg-surface-1">
      <table className="min-w-full border-collapse text-left">
        <thead className="bg-layer-1 text-11 text-secondary">
          <tr className="border-b border-subtle">
            {visibleFields.map((field) =>
              field.field_type === "form" ? (
                <th
                  key={previewFieldKey(field)}
                  colSpan={Math.max(expandPreviewFormChildren(field).length, 1)}
                  className="min-w-40 border-r border-subtle px-3 py-1 text-center text-11 font-medium text-primary"
                >
                  {field.name || t("requirement_fields.fields.untitled")}
                </th>
              ) : (
                <th
                  key={previewFieldKey(field)}
                  rowSpan={hasForms ? 2 : 1}
                  className="min-w-40 border-r border-subtle px-3 py-2 align-bottom"
                >
                  {field.name || t("requirement_fields.fields.untitled")}
                </th>
              )
            )}
          </tr>
          {hasForms && (
            <tr className="border-b border-subtle">
              {formFields.flatMap((field) => {
                const children = expandPreviewFormChildren(field);
                return children.length ? (
                  children.map((child) => (
                    <th key={child.key} className="min-w-40 border-r border-subtle px-3 py-2">
                      {child.name || t("requirement_fields.fields.untitled")}
                    </th>
                  ))
                ) : (
                  <th key={`${previewFieldKey(field)}-empty`} className="min-w-40 border-r border-subtle px-3 py-2">
                    {t("requirement_fields.fields.no_children")}
                  </th>
                );
              })}
            </tr>
          )}
        </thead>
        <tbody>
          <tr>
            <td colSpan={Math.max(1, columnCount)} className="h-24 px-4 text-center text-11 text-placeholder">
              {t("requirement_fields.preview.empty")}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
