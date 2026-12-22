import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  TRequirementBuiltinFieldConfig,
  TRequirementBuiltinSortableKey,
  TRequirementField,
  TRequirementFieldDraft,
  TRequirementType,
  TRequirementTypeConfiguration,
} from "@plane/types";
import { useRequirementTypeDetails } from "@/hooks/store/use-requirement-type-details";
import { findRuleValueConfigIssue } from "./requirement-builder-items";
import { mergeBuiltinAndFields } from "./requirement-builtin-layout";
import { countRequirementColumns } from "./requirement-fields-preview";
import { hasValidRequirementSelectOptions } from "./requirement-select";

export type TRequirementTypeMetadataDraft = Pick<
  TRequirementType,
  "name" | "description" | "is_active" | "logo_props"
>;

/**
 * 字段结构页的统一混排列表项：内置字段与自定义字段在同一个 Sortable 里交叉排序。
 * 内置项只有两个可变量 —— 位置（由数组下标表达）与「纳入标准库」；定义本身不可改。
 * 编号与标题不在这里 —— 它们锁定在列表最前，静态渲染、不参与排序。
 */
export type TRequirementBuilderItem =
  | { kind: "builtin"; key: TRequirementBuiltinSortableKey | string; show_in_library: boolean }
  | { kind: "custom"; field: TRequirementFieldDraft };

export const builderItemKey = (item: TRequirementBuilderItem) =>
  item.kind === "builtin" ? `builtin:${item.key}` : (item.field.id ?? item.field.client_id ?? "");

export const toRequirementDraftField = (field: TRequirementField): TRequirementFieldDraft => ({
  id: field.id,
  client_id: field.client_id,
  name: field.name,
  field_type: field.field_type,
  is_required: field.is_required,
  is_active: field.is_active,
  show_in_library: field.show_in_library,
  // 绑定的通用字段：只读展示用；保存时后端以库里存的绑定为准
  library_field_id: field.library_field_id ?? null,
  config: { ...field.config },
  default_value: field.default_value,
  children: field.children.map(toRequirementDraftField),
});

/**
 * 配置 -> 统一混排草稿。内置项与自定义字段按 sort_order 归并（相等内置在前），
 * builtin_fields 缺失（旧缓存/新建类型）时回退为「内置在前」的现状顺序。
 * baseline 与草稿都必须经这里归一化，否则后端补齐布局后一进页面就判脏。
 */
const buildItems = (
  builtinConfigs: TRequirementBuiltinFieldConfig[] | null | undefined,
  fields: TRequirementField[]
): TRequirementBuilderItem[] =>
  mergeBuiltinAndFields("product", builtinConfigs ?? null, fields).map((descriptor) =>
    descriptor.kind === "builtin"
      ? {
          kind: "builtin" as const,
          key: descriptor.entry.key,
          show_in_library: descriptor.entry.show_in_library,
        }
      : { kind: "custom" as const, field: toRequirementDraftField(descriptor.field) }
  );

const serializeDraft = (metadata: TRequirementTypeMetadataDraft, items: TRequirementBuilderItem[]) =>
  JSON.stringify({ metadata, items });

export const customFieldsOfBuilderItems = (items: TRequirementBuilderItem[]): TRequirementFieldDraft[] =>
  items.flatMap((item) => (item.kind === "custom" ? [item.field] : []));

const customFieldsOf = customFieldsOfBuilderItems;

/**
 * 同级字段名重复（大小写不敏感，对齐后端 casefold）。后端的唯一性校验把回收站里的
 * 字段也算在内，所以这里连停用的一起查，命中时能指出是和回收站撞了名。
 */
export const findDuplicateRequirementFieldName = (fields: TRequirementFieldDraft[]) => {
  const seen = new Map<string, TRequirementFieldDraft>();
  for (const field of fields) {
    const key = field.name.trim().toLocaleLowerCase();
    const previous = seen.get(key);
    if (previous) return { name: field.name.trim(), inBin: !previous.is_active || !field.is_active };
    seen.set(key, field);
  }
  return null;
};

const findDuplicateFieldName = findDuplicateRequirementFieldName;

type TArgs = {
  workspaceSlug: string | undefined;
  requirementTypeId: string | undefined;
  /**
   * 引用必须稳定 —— 它会进 useRequirementTypeDetails.fetchConfiguration 的
   * useCallback 依赖，而后者本身又是一个 useEffect 的依赖。传内联箭头会对
   * /configuration/ 打出无上限的 GET 循环。
   */
  onRequirementTypeUpdate?: (requirementType: TRequirementType) => void;
};

type TSaveOptions = {
  confirmDataLoss?: boolean;
  /** 名称为空时的回调 —— 让调用方去打开自己的设置弹窗，hook 不持有弹窗状态 */
  onNameInvalid?: () => void;
};

export type TRequirementTypeEditorState = {
  configuration: TRequirementTypeConfiguration | null;
  requirementType: TRequirementType | undefined;
  metadata: TRequirementTypeMetadataDraft | null;
  setMetadata: (next: TRequirementTypeMetadataDraft) => void;
  items: TRequirementBuilderItem[];
  setItems: (next: TRequirementBuilderItem[]) => void;
  isDirty: boolean;
  fieldSummary: { topLevel: number; columns: number };
  isLoading: boolean;
  isSaving: boolean;
  error: string | null;
  save: (options?: TSaveOptions) => Promise<boolean>;
  reload: () => Promise<void>;
  confirmDiscard: () => boolean;
};

/**
 * 需求类型编辑器的状态内核：草稿、脏检查、校验与带乐观锁的保存。
 *
 * 与外壳（模板中心的 RequirementTypeEditor）分开 —— 保存路径涉及乐观锁与三种错误码，
 * 外壳换地方时这块不该跟着重写。
 */
export const useRequirementTypeEditorState = ({
  workspaceSlug,
  requirementTypeId,
  onRequirementTypeUpdate,
}: TArgs): TRequirementTypeEditorState => {
  const { t } = useTranslation();
  const detailsStore = useRequirementTypeDetails({
    workspaceSlug,
    requirementTypeId,
    onRequirementTypeUpdate,
  });
  const [metadata, setMetadata] = useState<TRequirementTypeMetadataDraft | null>(null);
  const [items, setItems] = useState<TRequirementBuilderItem[]>([]);
  const [baseline, setBaseline] = useState("");

  useEffect(() => {
    const configuration = detailsStore.configuration;
    if (!configuration) return;
    const nextMetadata: TRequirementTypeMetadataDraft = {
      name: configuration.requirement_type.name,
      description: configuration.requirement_type.description,
      is_active: configuration.requirement_type.is_active,
      logo_props: configuration.requirement_type.logo_props ?? {},
    };
    const nextItems = buildItems(configuration.builtin_fields, configuration.fields);
    setMetadata(nextMetadata);
    setItems(nextItems);
    setBaseline(serializeDraft(nextMetadata, nextItems));
  }, [detailsStore.configuration]);

  const isDirty = useMemo(
    () => Boolean(metadata && baseline && serializeDraft(metadata, items) !== baseline),
    [baseline, items, metadata]
  );

  // 用草稿算而不是用后端的 field_count，未保存的增删也要反映出来。只数自定义字段，回收站里的不算
  const fieldSummary = useMemo(() => {
    const customFields = customFieldsOf(items);
    return {
      topLevel: customFields.filter((field) => field.is_active).length,
      columns: countRequirementColumns(customFields),
    };
  }, [items]);

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!isDirty) return;
      event.preventDefault();
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  /** 页面本身就是编辑器，任何离开当前需求类型的导航都要先确认丢弃草稿 */
  const confirmDiscard = useCallback(
    () => !isDirty || window.confirm(t("workspace_templates.requirement_types.editor.discard_confirm")),
    [isDirty, t]
  );

  const reload = useCallback(async () => {
    await detailsStore.fetchConfiguration().catch(() => undefined);
  }, [detailsStore]);

  const save = useCallback(
    async (options: TSaveOptions = {}): Promise<boolean> => {
      const { confirmDataLoss = false, onNameInvalid } = options;
      if (!metadata || !detailsStore.configuration) return false;
      if (!metadata.name.trim()) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message: t("workspace_templates.requirement_types.validation.name_required"),
        });
        // 名称在「类型设置」弹窗里，让调用方把它打开
        onNameInvalid?.();
        return false;
      }
      const customFields = customFieldsOf(items);
      if (
        customFields.some(
          (field) => !field.name.trim() || field.children.some((child) => !child.name.trim())
        )
      ) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message: t("requirement_fields.validation.field_name"),
        });
        return false;
      }
      const allFields = customFields.flatMap((field) => [field, ...field.children]);
      if (allFields.some((field) => field.field_type === "select" && !hasValidRequirementSelectOptions(field))) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message: t("requirement_fields.validation.selector_options"),
        });
        return false;
      }
      const isCustomerScope = detailsStore.configuration.requirement_type.scope === "customer";
      const ruleValueIssue = findRuleValueConfigIssue(customFields, { checkLibrary: !isCustomerScope });
      if (ruleValueIssue) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message:
            ruleValueIssue.kind === "source"
              ? t("requirement_fields.validation.rule_source", { name: ruleValueIssue.name })
              : t("requirement_fields.validation.rule_source_library", {
                  name: ruleValueIssue.name,
                  source: ruleValueIssue.source,
                }),
        });
        return false;
      }
      const duplicate =
        findDuplicateFieldName(customFields) ??
        customFields.map((field) => findDuplicateFieldName(field.children)).find(Boolean) ??
        null;
      if (duplicate) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message: t(
            duplicate.inBin
              ? "requirement_fields.validation.duplicate_field_name_in_bin"
              : "requirement_fields.validation.duplicate_field_name",
            { name: duplicate.name }
          ),
        });
        return false;
      }

      try {
        const response = await detailsStore.updateConfiguration({
          expected_updated_at: detailsStore.configuration.requirement_type.updated_at,
          requirement_type: {
            ...metadata,
            name: metadata.name.trim(),
          },
          fields: customFields,
          // position = 统一列表下标；恒发送，回退顺序合成的载荷也幂等
          builtin_fields: items.flatMap((item, index) =>
            item.kind === "builtin"
              ? [
                  {
                    key: item.key as TRequirementBuiltinSortableKey,
                    show_in_library: isCustomerScope ? true : item.show_in_library,
                    position: index,
                  },
                ]
              : []
          ),
          confirm_data_loss: confirmDataLoss,
        });
        const nextMetadata: TRequirementTypeMetadataDraft = {
          name: response.requirement_type.name,
          description: response.requirement_type.description,
          is_active: response.requirement_type.is_active,
          logo_props: response.requirement_type.logo_props ?? {},
        };
        const nextItems = buildItems(response.builtin_fields, response.fields);
        setMetadata(nextMetadata);
        setItems(nextItems);
        setBaseline(serializeDraft(nextMetadata, nextItems));
        setToast({
          type: TOAST_TYPE.SUCCESS,
          title: t("success"),
          message: t("workspace_templates.requirement_types.toast.saved"),
        });
        return true;
      } catch (error) {
        const payload = error as {
          code?: string;
          error?: string;
          affected_requirement_count?: number;
          fields?: string[];
        };
        if (
          payload?.code === "REQUIREMENT_SCHEMA_DATA_LOSS" &&
          !confirmDataLoss &&
          window.confirm(
            t("workspace_templates.requirement_types.editor.data_loss_confirm", {
              count: payload.affected_requirement_count ?? 0,
            })
          )
        ) {
          return save({ confirmDataLoss: true, onNameInvalid });
        }
        if (payload?.code === "REQUIREMENT_CONFIGURATION_CONFLICT") {
          setToast({
            type: TOAST_TYPE.ERROR,
            title: t("workspace_templates.requirement_types.editor.conflict_title"),
            message: t("workspace_templates.requirement_types.editor.conflict_description"),
          });
          await detailsStore.fetchConfiguration().catch(() => undefined);
          return false;
        }
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message: payload?.error ?? t("workspace_templates.requirement_types.toast.failed"),
        });
        return false;
      }
    },
    [detailsStore, items, metadata, t]
  );

  return {
    configuration: detailsStore.configuration,
    requirementType: detailsStore.configuration?.requirement_type,
    metadata,
    setMetadata,
    items,
    setItems,
    isDirty,
    fieldSummary,
    isLoading: detailsStore.isConfigurationLoading || !metadata,
    isSaving: detailsStore.isMutating,
    error: detailsStore.configurationError,
    save,
    reload,
    confirmDiscard,
  };
};
