import { useMemo } from "react";
import { Info } from "lucide-react";
import { Tooltip } from "@plane/propel/tooltip";
import type { TRequirementData, TRequirementField, TRequirementValue } from "@plane/types";
import { cn } from "@plane/utils";
import { ModalInlineError } from "@/components/common/form-modal";
import { RequirementSubformSection } from "@/components/requirements/requirement-detail/requirement-subform-section";
import {
  getFormRows,
  isRichRuleValueField,
  LeafEditor,
  LeafValue,
} from "@/components/requirements/requirement-grid-shared";
import { isRequirementValueEmpty } from "@/components/requirements/requirement-required";
import { useRequirementAssetUpload } from "@/components/requirements/use-requirement-asset-upload";

/** 独占整行的自定义字段类型：富文本、附件、图片及富文本动态取值 */
export const CUSTOMER_WIDE_CUSTOM_FIELD_TYPES = new Set<string>(["rich_text", "attachment", "image"]);

export const customerRequirementFieldsTemplatePath = (workspaceSlug: string) =>
  `/${workspaceSlug}/templates/requirement-types?kind=customer`;

export const splitActiveCustomerCustomFields = (fields?: TRequirementField[]) => {
  const activeFields = (fields ?? []).filter((field) => field.is_active);
  return {
    activeFields,
    leafFields: activeFields.filter((field) => field.field_type !== "form"),
    formFields: activeFields.filter((field) => field.field_type === "form"),
  };
};

/**
 * 校验启用中的客户需求自定义字段必填项（口径与后端 validate_requirement_data 一致）：
 * 1. 必填叶子字段不能为空；
 * 2. 必填子表单（form）至少一行；
 * 3. 子表单已有行时，行内启用中的必填子字段不能为空。
 */
export const getCustomerCustomFieldErrors = (
  activeFields: TRequirementField[],
  data: TRequirementData
): Record<string, string> => {
  const errors: Record<string, string> = {};
  for (const field of activeFields) {
    if (field.field_type !== "form") {
      if (field.is_required && isRequirementValueEmpty(field, data[field.id])) {
        errors[field.id] =
          field.field_type === "select" || field.field_type === "member"
            ? `请选择${field.name}`
            : `请填写${field.name}`;
      }
      continue;
    }

    const rows = getFormRows(data, field.id);
    if (field.is_required && rows.length === 0) {
      errors[field.id] = `请至少添加一行${field.name}`;
      continue;
    }
    if (rows.length > 0) {
      const missingChild = field.children.find(
        (child) =>
          child.is_active &&
          child.is_required &&
          rows.some((row) => isRequirementValueEmpty(child, row.values?.[child.id]))
      );
      if (missingChild) {
        errors[field.id] = `请填写「${field.name}」中的「${missingChild.name}」`;
      }
    }
  }
  return errors;
};

/**
 * 客户需求详情（侧边抽屉 / 独立详情页共用）的全局自定义字段区块。
 * 无启用自定义字段时整块不渲染。
 */
export const CustomerRequirementCustomFieldsSection = ({
  workspaceSlug,
  projectId,
  requirementId,
  fields,
  data,
  readOnly,
  getFieldError,
  onChange,
}: {
  workspaceSlug: string;
  projectId: string;
  requirementId: string;
  fields: TRequirementField[] | undefined;
  data: TRequirementData;
  readOnly: boolean;
  getFieldError?: (fieldId: string) => string | undefined;
  onChange: (nextData: TRequirementData) => void;
}) => {
  const { activeFields, leafFields, formFields } = useMemo(
    () => splitActiveCustomerCustomFields(fields),
    [fields]
  );
  const uploadAsset = useRequirementAssetUpload({ workspaceSlug, entityId: projectId });

  if (activeFields.length === 0) return null;

  const formErrors = !readOnly
    ? formFields.map((form) => getFieldError?.(form.id)).filter((msg): msg is string => Boolean(msg))
    : [];

  return (
    <section className="flex flex-col gap-3.5 border-t border-subtle pt-4">
      <div className="flex items-center justify-between gap-3">
        <h4 className="flex items-center gap-1.5 text-13 font-semibold text-secondary">
          <span>自定义字段</span>
          <span className="font-normal text-tertiary">· 共 {activeFields.length} 项</span>
        </h4>
        <a
          href={customerRequirementFieldsTemplatePath(workspaceSlug)}
          target="_blank"
          rel="noreferrer noopener"
          className="text-12 font-medium text-accent-primary transition hover:underline"
        >
          管理字段
        </a>
      </div>

      {leafFields.length > 0 && (
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-8 gap-y-3 lg:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)]">
          {leafFields.map((field) => (
            <CustomerRequirementCustomFieldRow
              key={field.id}
              field={field}
              value={data[field.id]}
              siblings={data}
              workspaceSlug={workspaceSlug}
              projectId={projectId}
              readOnly={readOnly}
              wide={CUSTOMER_WIDE_CUSTOM_FIELD_TYPES.has(field.field_type) || isRichRuleValueField(field, data)}
              errorMessage={!readOnly ? getFieldError?.(field.id) : undefined}
              onChange={(nextValue) => onChange({ ...data, [field.id]: nextValue })}
              onUpload={uploadAsset}
            />
          ))}
        </div>
      )}

      {formFields.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <RequirementSubformSection
            forms={formFields}
            data={data}
            workspaceSlug={workspaceSlug}
            entityId={requirementId}
            assetEntityId={projectId}
            readOnly={readOnly}
            defaultOpenCount={1}
            defaultOpenEmpty={!readOnly}
            storageKey="customer-requirement:subforms:global"
            onChange={onChange}
            onUpload={uploadAsset}
          />
          {formErrors.map((msg) => (
            <ModalInlineError key={msg} message={msg} />
          ))}
        </div>
      )}
    </section>
  );
};

const CustomerRequirementCustomFieldRow = ({
  field,
  value,
  siblings,
  workspaceSlug,
  projectId,
  readOnly,
  wide,
  errorMessage,
  onChange,
  onUpload,
}: {
  field: TRequirementField;
  value: TRequirementValue | undefined;
  siblings: TRequirementData;
  workspaceSlug: string;
  projectId: string;
  readOnly: boolean;
  wide: boolean;
  errorMessage?: string;
  onChange: (value: TRequirementValue) => void;
  onUpload: ReturnType<typeof useRequirementAssetUpload>;
}) => {
  const description = field.config?.description?.trim();
  return (
    <>
      <span
        className={cn(
          "flex min-w-0 max-w-28 items-center pt-1.5 text-body-xs-regular leading-5 text-tertiary",
          wide && "lg:col-start-1"
        )}
      >
        <span className="truncate" title={field.name}>
          {field.name}
        </span>
        {field.is_required && <span className="ml-0.5 shrink-0 text-danger-primary">*</span>}
        {description && (
          <Tooltip tooltipContent={description} position="top">
            <Info className="ml-1 size-3 shrink-0 cursor-help text-placeholder" />
          </Tooltip>
        )}
      </span>
      <div className={cn("min-w-0", wide ? "lg:col-span-3" : "max-w-sm")}>
        {readOnly ? (
          <div className="pt-1.5">
            <LeafValue
              field={field}
              value={value}
              siblings={siblings}
              workspaceSlug={workspaceSlug}
              variant="detail"
            />
          </div>
        ) : (
          <div className="min-w-0">
            <div className={cn("min-w-0", errorMessage && "rounded-md ring-1 ring-danger-strong")}>
              <LeafEditor
                field={field}
                value={value}
                siblings={siblings}
                workspaceSlug={workspaceSlug}
                entityId={projectId}
                onChange={onChange}
                onUpload={onUpload}
                variant="detail"
              />
            </div>
            {errorMessage && <p className="mt-1 text-12 text-danger-primary">{errorMessage}</p>}
          </div>
        )}
      </div>
    </>
  );
};
