import type { ReactNode } from "react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { Loader } from "@plane/ui";
import { cn } from "@plane/utils";
import {
  CUSTOMER_BUILTIN_COLUMNS_META_MAP,
  CUSTOMER_PINNED_BUILTIN_COLUMNS,
} from "@/components/customer-requirements/customer-requirement-builtin-layout";
import { RequirementFieldBuilder } from "@/components/requirements/requirement-field-builder";
import { TemplatePageHeader } from "../template-page-header";
import type { useCustomerRequirementSchemaEditor } from "./use-customer-requirement-schema-editor";

export type TRequirementTemplateKind = "dev" | "customer";

export function RequirementTemplateKindSwitch({
  activeKind,
  devCount,
  customerFieldCount,
  onSelect,
}: {
  activeKind: TRequirementTemplateKind;
  devCount?: number;
  customerFieldCount?: number;
  onSelect: (kind: TRequirementTemplateKind) => void;
}) {
  return (
    <nav aria-label="需求模板分类" className="inline-flex gap-0.5 rounded-lg bg-layer-3 p-0.5">
      {(
        [
          { key: "dev" as const, label: "研发需求", count: devCount },
          {
            key: "customer" as const,
            label: "客户需求",
            count: customerFieldCount,
            suffix: customerFieldCount !== undefined ? " 个自定义字段" : "",
          },
        ] as const
      ).map((item) => {
        const isActive = item.key === activeKind;
        return (
          <button
            key={item.key}
            type="button"
            aria-current={isActive ? "page" : undefined}
            onClick={() => onSelect(item.key)}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-13 whitespace-nowrap transition focus-visible:outline-2 focus-visible:outline-accent-strong",
              isActive
                ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                : "text-secondary hover:text-primary"
            )}
          >
            <span>{item.label}</span>
            {item.count !== undefined && (
              <span
                className={cn(
                  "text-12 font-normal tabular-nums",
                  isActive ? "text-accent-primary/80" : "text-tertiary"
                )}
              >
                {item.count}
                {"suffix" in item ? item.suffix : ""}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}

export function CustomerRequirementFieldsEditor({
  canEdit,
  headerSwitch,
  editor,
}: {
  canEdit: boolean;
  headerSwitch: ReactNode;
  editor: ReturnType<typeof useCustomerRequirementSchemaEditor>;
}) {
  const { t } = useTranslation();

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-surface-1">
      <TemplatePageHeader title="需求模板" after={headerSwitch}>
        {editor.isDirty && (
          <span className="shrink-0 rounded bg-warning-subtle px-2 py-0.5 text-11 font-medium text-warning-primary">
            {t("workspace_templates.requirement_types.editor.unsaved")}
          </span>
        )}
        {canEdit && (
          <Button
            variant="primary"
            size="xl"
            className="px-3"
            onClick={() => void editor.save()}
            loading={editor.isSaving}
            disabled={!editor.isDirty}
          >
            {t("save")}
          </Button>
        )}
      </TemplatePageHeader>

      {editor.isLoading && !editor.configuration ? (
        <div className="flex flex-1 flex-col p-6">
          <Loader className="space-y-3">
            <Loader.Item height="44px" />
            <Loader.Item height="420px" />
          </Loader>
        </div>
      ) : editor.error && !editor.configuration ? (
        <div className="flex flex-1 items-center justify-center p-6 text-center">
          <div>
            <p className="text-13 font-medium text-primary">客户需求字段配置加载失败</p>
            <p className="mt-1 text-12 text-secondary">{editor.error}</p>
            <Button className="mt-3" variant="secondary" onClick={() => void editor.reload()}>
              {t("retry")}
            </Button>
          </div>
        </div>
      ) : (
        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col",
            !canEdit && "pointer-events-none select-none opacity-85"
          )}
        >
          <RequirementFieldBuilder
            items={editor.items}
            onChange={editor.setItems}
            fieldValueCounts={editor.configuration?.field_value_counts ?? {}}
            showLibraryOption={false}
            builtinColumnsMeta={CUSTOMER_BUILTIN_COLUMNS_META_MAP}
            pinnedBuiltinColumns={CUSTOMER_PINNED_BUILTIN_COLUMNS}
          />
        </div>
      )}
    </div>
  );
}
