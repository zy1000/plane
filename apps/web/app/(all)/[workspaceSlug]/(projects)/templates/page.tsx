import { observer } from "mobx-react";
import { Navigate } from "react-router";
// components
import { getTemplateManagementTabPath, useTemplatePermissions } from "@/components/template-management";
// local imports
import type { Route } from "./+types/page";

const TemplateManagementIndexPage = observer(function TemplateManagementIndexPage({
  workspaceSlug,
}: {
  workspaceSlug: string;
}) {
  // 按左栏顺序（研发模式 → 模板库 → 资产库）落到第一个有权看的入口；研发模式落在「全部模式对比」。
  const {
    canViewProductTemplates,
    canViewLibraries,
    canViewCaseTemplates,
    canViewReviewTemplates,
    canViewDevModes,
    canViewIssueSchemes,
    canViewRequirementTypes,
    canViewDataDictionaries,
    canViewStageTypes,
  } = useTemplatePermissions(workspaceSlug);
  const tabKey = canViewDevModes
    ? "dev-modes"
    : canViewProductTemplates
      ? "product"
      : canViewStageTypes
        ? "stage-types"
        : canViewReviewTemplates
          ? "reviews"
          : canViewIssueSchemes
            ? "issue-types"
            : canViewRequirementTypes
              ? "requirement-types"
              : canViewDataDictionaries
                ? "data-dictionaries"
                : canViewLibraries
                  ? "libraries"
                  : canViewCaseTemplates
                    ? "test-cases"
                    : "dev-modes";
  return <Navigate to={getTemplateManagementTabPath(workspaceSlug, tabKey)} replace />;
});

export default function TemplateManagementIndexRoutePage({ params }: Route.ComponentProps) {
  return <TemplateManagementIndexPage workspaceSlug={params.workspaceSlug} />;
}
