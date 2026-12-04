import { useMemo } from "react";
import { AlertTriangle, LayoutTemplate } from "lucide-react";
import { Link } from "react-router";
import { useTranslation } from "@plane/i18n";
import { ChevronDownIcon } from "@plane/propel/icons";
import type { TProductCategory } from "@plane/types";
import { CustomSearchSelect } from "@plane/ui";
import { cn } from "@plane/utils";
import {
  PROPERTY_READONLY_CLASS,
  PROPERTY_VALUE_CLASS,
  PROPERTY_VALUE_ERROR_CLASS,
  PropertyRailRow,
} from "@/components/common/form-modal";
import { FormFieldShell } from "@/components/common/form-section";
import type { TFormVariantStyles } from "@/components/common/form-section";
import type { TProductTemplateField } from "./use-product-template-field";

const I18N = "workspace_products.product_template";

type TSelectProps = {
  templates: TProductCategory[];
  value: string | null;
  onChange: (templateId: string | null) => void;
  isLoading?: boolean;
  placeholder: string;
  hasError?: boolean;
  placeholderClassName?: string;
  buttonClassName?: string;
  triggerClassName?: string;
  /** 属性行式的幽灵按钮不画下拉箭头 */
  hideChevron?: boolean;
};

/** 产品模板下拉：只列模板名，可搜索 */
export function ProductTemplateSelect(props: TSelectProps) {
  const {
    templates,
    value,
    onChange,
    isLoading = false,
    placeholder,
    hasError = false,
    placeholderClassName,
    buttonClassName,
    triggerClassName,
    hideChevron = false,
  } = props;
  const options = useMemo(
    () =>
      templates.map((template) => ({
        value: template.id,
        query: template.name,
        content: <span className="truncate">{template.name}</span>,
      })),
    [templates]
  );
  const selected = templates.find((template) => template.id === value) ?? null;

  return (
    <CustomSearchSelect
      value={value}
      onChange={(templateId: string | null) => onChange(templateId ?? null)}
      // options 为 undefined 时下拉内显示 Loading
      options={isLoading ? undefined : options}
      className="h-full w-full"
      customButtonClassName={cn("h-full rounded-md", triggerClassName)}
      optionsClassName="w-[min(16rem,calc(100vw-2rem))]"
      customButton={
        <div
          className={cn(
            "flex h-full w-full items-center justify-between gap-1.5 rounded-md border-[0.5px] border-strong px-2 text-left",
            hasError && "border-danger-strong",
            buttonClassName
          )}
        >
          <span className={cn("min-w-0 flex-1 truncate", !selected && cn("text-placeholder", placeholderClassName))}>
            {selected ? selected.name : placeholder}
          </span>
          {!hideChevron && <ChevronDownIcon className="size-3 shrink-0 text-secondary" aria-hidden="true" />}
        </div>
      }
    />
  );
}

/** 模板中心还没有任何产品模板：提示去维护 */
function ProductTemplateEmptyHint({ workspaceSlug }: { workspaceSlug: string }) {
  const { t } = useTranslation();
  return (
    <span className="flex h-8 min-w-0 items-center gap-1.5 text-13 text-warning-primary">
      <AlertTriangle className="size-3.5 shrink-0" />
      <span className="truncate">{t(`${I18N}.empty`)}</span>
      <Link to={`/${workspaceSlug}/templates/product`} className="shrink-0 text-accent-primary hover:underline">
        {t(`${I18N}.manage`)}
      </Link>
    </span>
  );
}

type TFieldProps = {
  workspaceSlug: string;
  field: TProductTemplateField;
  /** 表单是否可编辑；可编辑但模板已设置（锁定）时仍只读 */
  editable: boolean;
  /** 新建时必填，挂红星 */
  required: boolean;
  templates: TProductCategory[];
  isLoading: boolean;
  /** 模板列表还没回来时兜住当前值的名称（详情接口的 product_template_detail） */
  fallbackName?: string | null;
};

const useTemplateName = (props: TFieldProps) => {
  const { field, templates, fallbackName } = props;
  return templates.find((template) => template.id === field.value)?.name ?? fallbackName ?? null;
};

/** 产品弹窗右栏「分类」组里的一行 */
export function ProductTemplateRailRow(props: TFieldProps) {
  const { workspaceSlug, field, editable, required, templates, isLoading } = props;
  const { t } = useTranslation();
  const name = useTemplateName(props);
  const selectable = editable && !field.locked;

  let control;
  if (!selectable) {
    control = <span className={cn(PROPERTY_READONLY_CLASS, !name && "text-placeholder")}>{name ?? "—"}</span>;
  } else if (!isLoading && templates.length === 0) {
    control = <ProductTemplateEmptyHint workspaceSlug={workspaceSlug} />;
  } else {
    control = (
      <ProductTemplateSelect
        templates={templates}
        value={field.value}
        onChange={field.setValue}
        isLoading={isLoading}
        placeholder={
          field.error ?? t(required ? "workspace_products.fields.select_placeholder" : "workspace_products.fields.optional")
        }
        placeholderClassName={field.error ? "text-danger-primary" : undefined}
        hasError={Boolean(field.error)}
        hideChevron
        triggerClassName="hover:bg-transparent"
        buttonClassName={cn(PROPERTY_VALUE_CLASS, field.error && PROPERTY_VALUE_ERROR_CLASS)}
      />
    );
  }

  return (
    <PropertyRailRow icon={LayoutTemplate} label={t(`${I18N}.label`)} required={editable && required}>
      {control}
    </PropertyRailRow>
  );
}

/** 设置页 / 产品集弹窗的表单字段（FormFieldShell 样式） */
export function ProductTemplateFormField(
  props: TFieldProps & { styles: TFormVariantStyles; className?: string }
) {
  const { workspaceSlug, field, editable, required, templates, isLoading, styles, className } = props;
  const { t } = useTranslation();
  const name = useTemplateName(props);
  const selectable = editable && !field.locked;

  return (
    <FormFieldShell
      label={t(`${I18N}.label`)}
      required={required}
      editable={editable}
      styles={styles}
      error={selectable ? (field.error ?? undefined) : undefined}
      className={className}
    >
      {!selectable ? (
        <p className={cn(styles.text, "truncate", !name && "text-placeholder")}>{name ?? "—"}</p>
      ) : !isLoading && templates.length === 0 ? (
        <ProductTemplateEmptyHint workspaceSlug={workspaceSlug} />
      ) : (
        <div className={styles.control}>
          <ProductTemplateSelect
            templates={templates}
            value={field.value}
            onChange={field.setValue}
            isLoading={isLoading}
            placeholder={t("workspace_products.fields.select_placeholder")}
            hasError={Boolean(field.error)}
            buttonClassName={styles.dropdownButton}
          />
        </div>
      )}
    </FormFieldShell>
  );
}
