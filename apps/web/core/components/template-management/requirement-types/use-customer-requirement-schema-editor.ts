import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TRequirementBuiltinFieldConfig, TRequirementField } from "@plane/types";
import { mergeCustomerBuiltinAndFields } from "@/components/customer-requirements/customer-requirement-builtin-layout";
import { findRuleValueConfigIssue } from "@/components/requirements/requirement-builder-items";
import { hasValidRequirementSelectOptions } from "@/components/requirements/requirement-select";
import {
  customFieldsOfBuilderItems,
  findDuplicateRequirementFieldName,
  toRequirementDraftField,
  type TRequirementBuilderItem,
} from "@/components/requirements/use-requirement-type-editor-state";
import { CustomerRequirementService } from "@/services/customer-requirement.service";
import type { TCustomerRequirementConfiguration } from "@/types/customer-requirement";

const service = new CustomerRequirementService();

const buildCustomerBuilderItems = (
  builtinConfigs: TRequirementBuiltinFieldConfig[] | null | undefined,
  fields: TRequirementField[]
): TRequirementBuilderItem[] =>
  mergeCustomerBuiltinAndFields(builtinConfigs ?? null, fields).map((descriptor) =>
    descriptor.kind === "builtin"
      ? {
          kind: "builtin" as const,
          key: descriptor.entry.key,
          show_in_library: true,
        }
      : {
          kind: "custom" as const,
          field: { ...toRequirementDraftField(descriptor.field), show_in_library: true },
        }
  );

export const useCustomerRequirementSchemaEditor = (workspaceSlug: string | undefined, enabled = true) => {
  const { t } = useTranslation();
  const [configuration, setConfiguration] = useState<TCustomerRequirementConfiguration | null>(null);
  const [items, setItems] = useState<TRequirementBuilderItem[]>([]);
  const [baseline, setBaseline] = useState("");
  const [isLoading, setIsLoading] = useState(Boolean(workspaceSlug && enabled));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!workspaceSlug || !enabled) return;
    setIsLoading(true);
    setError(null);
    try {
      const next = await service.getConfiguration(workspaceSlug);
      const nextItems = buildCustomerBuilderItems(next.builtin_fields, next.fields);
      setConfiguration(next);
      setItems(nextItems);
      setBaseline(JSON.stringify(nextItems));
    } catch (requestError) {
      const payload = requestError as { error?: string };
      setError(payload?.error ?? "客户需求字段配置加载失败");
    } finally {
      setIsLoading(false);
    }
  }, [workspaceSlug, enabled]);

  useEffect(() => {
    if (!enabled) return;
    void reload();
  }, [reload, enabled]);

  const isDirty = useMemo(
    () => Boolean(configuration && baseline && JSON.stringify(items) !== baseline),
    [baseline, configuration, items]
  );

  const activeCustomFieldCount = useMemo(
    () => customFieldsOfBuilderItems(items).filter((field) => field.is_active).length,
    [items]
  );

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!isDirty) return;
      event.preventDefault();
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  const confirmDiscard = useCallback(
    () => !isDirty || window.confirm(t("workspace_templates.requirement_types.editor.discard_confirm")),
    [isDirty, t]
  );

  const save = useCallback(
    async (confirmDataLoss = false): Promise<boolean> => {
      if (!workspaceSlug || !configuration) return false;
      const customFields = customFieldsOfBuilderItems(items).map((field) => ({
        ...field,
        show_in_library: true,
        children: field.children.map((child) => ({ ...child, show_in_library: true })),
      }));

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

      const ruleValueIssue = findRuleValueConfigIssue(customFields);
      if (ruleValueIssue && ruleValueIssue.kind === "source") {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message: t("requirement_fields.validation.rule_source", { name: ruleValueIssue.name }),
        });
        return false;
      }

      const duplicate =
        findDuplicateRequirementFieldName(customFields) ??
        customFields.map((field) => findDuplicateRequirementFieldName(field.children)).find(Boolean) ??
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

      setIsSaving(true);
      try {
        const response = await service.updateConfiguration(workspaceSlug, {
          expected_updated_at: configuration.updated_at,
          fields: customFields,
          builtin_fields: items.flatMap((item, index) =>
            item.kind === "builtin" ? [{ key: item.key, show_in_library: true, position: index }] : []
          ),
          confirm_data_loss: confirmDataLoss,
        });
        const nextItems = buildCustomerBuilderItems(response.builtin_fields, response.fields);
        setConfiguration(response);
        setItems(nextItems);
        setBaseline(JSON.stringify(nextItems));
        setToast({
          type: TOAST_TYPE.SUCCESS,
          title: t("success"),
          message: "客户需求全局字段配置已保存",
        });
        return true;
      } catch (requestError) {
        const payload = requestError as {
          code?: string;
          error?: string;
          affected_requirement_count?: number;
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
          return save(true);
        }
        if (payload?.code === "REQUIREMENT_CONFIGURATION_CONFLICT") {
          setToast({
            type: TOAST_TYPE.ERROR,
            title: t("workspace_templates.requirement_types.editor.conflict_title"),
            message: t("workspace_templates.requirement_types.editor.conflict_description"),
          });
          await reload();
          return false;
        }
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message: payload?.error ?? t("workspace_templates.requirement_types.toast.failed"),
        });
        return false;
      } finally {
        setIsSaving(false);
      }
    },
    [configuration, items, reload, t, workspaceSlug]
  );

  return {
    configuration,
    items,
    setItems,
    isDirty,
    activeCustomFieldCount,
    isLoading,
    isSaving,
    error,
    save,
    reload,
    confirmDiscard,
  };
};
