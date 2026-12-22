import { useMemo } from "react";
import { observer } from "mobx-react";
import { useSearchParams } from "react-router";
import { useTranslation } from "@plane/i18n";
import type { TRequirementTypeScope } from "@plane/types";
import { cn } from "@plane/utils";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { useRequirementTypes } from "@/hooks/store/use-requirement-types";
import { useTemplatePermissions } from "../permissions";
import { RequirementTypesList } from "./requirement-types-list";

function RequirementTemplateKindSwitch({
  activeKind,
  devCount,
  customerCount,
  onSelect,
}: {
  activeKind: TRequirementTypeScope;
  devCount?: number;
  customerCount?: number;
  onSelect: (kind: TRequirementTypeScope) => void;
}) {
  return (
    <nav aria-label="需求模板分类" className="inline-flex gap-0.5 rounded-lg bg-layer-3 p-0.5">
      {(
        [
          { key: "dev" as const, label: "研发需求", count: devCount },
          { key: "customer" as const, label: "客户需求", count: customerCount },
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
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}

/**
 * 模板中心「需求模板」：页头分段开关切换「研发需求」与「客户需求」两套多类型模板列表。
 * 读 = 工作区成员（路由页已拦），增删改与后端同一把 key（workspace.requirement_type.manage）。
 */
export const RequirementTypesPage = observer(function RequirementTypesPage({ workspaceSlug }: { workspaceSlug: string }) {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeKind: TRequirementTypeScope = searchParams.get("kind") === "customer" ? "customer" : "dev";
  const { canManageRequirementTypes } = useTemplatePermissions(workspaceSlug);
  const {
    requirementTypes,
    isLoading,
    isMutating,
    error,
    fetchRequirementTypes,
    createRequirementType,
    copyRequirementType,
    updateRequirementType,
    deleteRequirementType,
  } = useRequirementTypes(workspaceSlug, "all");

  const devTypes = useMemo(
    () => requirementTypes.filter((item) => item.scope !== "customer"),
    [requirementTypes]
  );
  const customerTypes = useMemo(
    () => requirementTypes.filter((item) => item.scope === "customer"),
    [requirementTypes]
  );
  const activeTypes = activeKind === "customer" ? customerTypes : devTypes;

  const handleSelectKind = (nextKind: TRequirementTypeScope) => {
    if (nextKind === activeKind) return;
    const nextParams = new URLSearchParams(searchParams);
    if (nextKind === "customer") nextParams.set("kind", "customer");
    else nextParams.delete("kind");
    setSearchParams(nextParams, { replace: true });
  };

  const kindSwitch = (
    <RequirementTemplateKindSwitch
      activeKind={activeKind}
      devCount={isLoading && requirementTypes.length === 0 ? undefined : devTypes.length}
      customerCount={isLoading && requirementTypes.length === 0 ? undefined : customerTypes.length}
      onSelect={handleSelectKind}
    />
  );

  return (
    <>
      <PageHead
        title={`${activeKind === "customer" ? "客户需求模板" : "需求模板"} - ${t("workspace_templates.title")}`}
      />
      <ContentWrapper className="flex min-h-0 flex-col overflow-hidden bg-surface-1">
        <RequirementTypesList
          workspaceSlug={workspaceSlug}
          scope={activeKind}
          canEdit={canManageRequirementTypes}
          headerAfter={kindSwitch}
          requirementTypes={activeTypes}
          isLoading={isLoading}
          isMutating={isMutating}
          error={error}
          fetchRequirementTypes={fetchRequirementTypes}
          createRequirementType={createRequirementType}
          copyRequirementType={copyRequirementType}
          updateRequirementType={updateRequirementType}
          deleteRequirementType={deleteRequirementType}
        />
      </ContentWrapper>
    </>
  );
});
