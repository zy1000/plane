/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useTheme } from "next-themes";
// plane imports
import { PROJECT_NOTES_VIEW_PERMISSION_KEY, PROJECT_SETTINGS_EDIT_PERMISSION_KEY } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TPageNavigationTabs } from "@plane/types";
// assets
import { isProjectFeatureEnabled } from "@plane/utils";
import darkPagesAsset from "@/app/assets/empty-state/disabled-feature/pages-dark.webp?url";
import lightPagesAsset from "@/app/assets/empty-state/disabled-feature/pages-light.webp?url";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PageHead } from "@/components/core/page-title";
import { DetailedEmptyState } from "@/components/empty-state/detailed-empty-state-root";
import { PagesListRoot } from "@/components/pages/list/root";
import { PagesListView } from "@/components/pages/pages-list-view";
import { buildProjectSettingsPath, getPathWithSearch } from "@/components/settings/project/navigation";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
// plane web hooks
import { EPageStoreType } from "@/plane-web/hooks/store";
import type { Route } from "./+types/page";

const getPageType = (pageType?: string | null): TPageNavigationTabs => {
  if (pageType === "private") return "private";
  if (pageType === "archived") return "archived";
  return "public";
};

function ProjectPagesPage({ params }: Route.ComponentProps) {
  // router
  const router = useAppRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const type = searchParams.get("type");
  const { workspaceSlug, projectId } = params;
  // theme hook
  const { resolvedTheme } = useTheme();
  // plane hooks
  const { t } = useTranslation();
  // store hooks
  const { getProjectById, currentProjectDetails } = useProject();
  const { allowProjectPermissionKeys, workspaceUserInfo } = useUserPermissions();
  // derived values
  const project = getProjectById(projectId);
  const pageTitle = project?.name ? `${project?.name} - 笔记` : undefined;
  // 空状态的动作是去项目设置里开功能
  const canPerformEmptyStateActions = allowProjectPermissionKeys([PROJECT_SETTINGS_EDIT_PERMISSION_KEY]);
  const canViewPages = allowProjectPermissionKeys([PROJECT_NOTES_VIEW_PERMISSION_KEY], workspaceSlug, projectId);
  const resolvedPath = resolvedTheme === "light" ? lightPagesAsset : darkPagesAsset;
  const pageType = getPageType(type);
  const currentPath = getPathWithSearch(pathname, searchParams);

  if (workspaceUserInfo && !canViewPages) {
    return <NotAuthorizedView section="general" isProjectView className="h-auto" />;
  }

  // No access to cycle
  if (!!currentProjectDetails && !isProjectFeatureEnabled(currentProjectDetails, "page_view"))
    return (
      <div className="flex h-full w-full items-center justify-center">
        <DetailedEmptyState
          title={t("disabled_project.empty_state.page.title")}
          description={t("disabled_project.empty_state.page.description")}
          assetPath={resolvedPath}
          primaryButton={{
            text: t("disabled_project.empty_state.page.primary_button.text"),
            onClick: () => {
              router.push(
                buildProjectSettingsPath({
                  workspaceSlug,
                  projectId,
                  settingsPath: "/features",
                  currentPath,
                })
              );
            },
            disabled: !canPerformEmptyStateActions,
          }}
        />
      </div>
    );
  return (
    <>
      <PageHead title={pageTitle} />
      <PagesListView
        pageType={pageType}
        projectId={projectId}
        storeType={EPageStoreType.PROJECT}
        workspaceSlug={workspaceSlug}
      >
        <PagesListRoot pageType={pageType} storeType={EPageStoreType.PROJECT} />
      </PagesListView>
    </>
  );
}

export default observer(ProjectPagesPage);
