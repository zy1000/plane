import { observer } from "mobx-react";
import { useSearchParams } from "react-router";
import { useTranslation } from "@plane/i18n";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { useRequirementTypes } from "@/hooks/store/use-requirement-types";
import { useTemplatePermissions } from "../permissions";
import {
  CustomerRequirementFieldsEditor,
  RequirementTemplateKindSwitch,
  type TRequirementTemplateKind,
} from "./customer-requirement-fields-editor";
import { RequirementTypesList } from "./requirement-types-list";
import { useCustomerRequirementSchemaEditor } from "./use-customer-requirement-schema-editor";

/**
 * 模板中心「需求模板」：页头分段开关切换「研发需求（多类型列表）」与「客户需求（全局唯一字段配置）」。
 * 读 = 工作区成员（路由页已拦），增删改与后端同一把 key（workspace.requirement_type.manage）。
 */
export const RequirementTypesPage = observer(function RequirementTypesPage({ workspaceSlug }: { workspaceSlug: string }) {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeKind: TRequirementTemplateKind = searchParams.get("kind") === "customer" ? "customer" : "dev";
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
  } = useRequirementTypes(workspaceSlug);
  const customerEditor = useCustomerRequirementSchemaEditor(workspaceSlug, true);

  const handleSelectKind = (nextKind: TRequirementTemplateKind) => {
    if (nextKind === activeKind) return;
    if (activeKind === "customer" && !customerEditor.confirmDiscard()) return;
    const nextParams = new URLSearchParams(searchParams);
    if (nextKind === "customer") nextParams.set("kind", "customer");
    else nextParams.delete("kind");
    setSearchParams(nextParams, { replace: true });
  };

  const kindSwitch = (
    <RequirementTemplateKindSwitch
      activeKind={activeKind}
      devCount={isLoading && requirementTypes.length === 0 ? undefined : requirementTypes.length}
      customerFieldCount={customerEditor.configuration ? customerEditor.activeCustomFieldCount : undefined}
      onSelect={handleSelectKind}
    />
  );

  return (
    <>
      <PageHead
        title={`${activeKind === "customer" ? "客户需求字段" : "需求模板"} - ${t("workspace_templates.title")}`}
      />
      {activeKind === "customer" ? (
        <CustomerRequirementFieldsEditor
          canEdit={canManageRequirementTypes}
          headerSwitch={kindSwitch}
          editor={customerEditor}
        />
      ) : (
        <ContentWrapper className="flex min-h-0 flex-col overflow-hidden bg-surface-1">
          <RequirementTypesList
            workspaceSlug={workspaceSlug}
            canEdit={canManageRequirementTypes}
            headerAfter={kindSwitch}
            requirementTypes={requirementTypes}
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
      )}
    </>
  );
});
