/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useTheme } from "next-themes";
// plane imports
import { PROJECT_INTAKE_VIEW_PERMISSION_KEY, PROJECT_SETTINGS_EDIT_PERMISSION_KEY } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { EInboxIssueCurrentTab } from "@plane/types";
// assets
import { isProjectFeatureEnabled } from "@plane/utils";
import darkIntakeAsset from "@/app/assets/empty-state/disabled-feature/intake-dark.webp?url";
import lightIntakeAsset from "@/app/assets/empty-state/disabled-feature/intake-light.webp?url";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PageHead } from "@/components/core/page-title";
import { DetailedEmptyState } from "@/components/empty-state/detailed-empty-state-root";
import { InboxIssueRoot } from "@/components/inbox";
import { buildProjectSettingsPath, getPathWithSearch } from "@/components/settings/project/navigation";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import type { Route } from "./+types/page";

function ProjectInboxPage({ params }: Route.ComponentProps) {
  /// router
  const router = useAppRouter();
  const { workspaceSlug, projectId } = params;
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const navigationTab = searchParams.get("currentTab");
  const inboxIssueId = searchParams.get("inboxIssueId");
  // theme hook
  const { resolvedTheme } = useTheme();
  // plane hooks
  const { t } = useTranslation();
  // hooks
  const { currentProjectDetails } = useProject();
  const { allowProjectPermissionKeys, workspaceUserInfo } = useUserPermissions();
  // derived values
  // 收件箱功能关着时，空状态的动作是去项目设置里开功能
  const canPerformEmptyStateActions = allowProjectPermissionKeys(
    [PROJECT_SETTINGS_EDIT_PERMISSION_KEY],
    workspaceSlug,
    projectId
  );
  const canViewIntake = allowProjectPermissionKeys([PROJECT_INTAKE_VIEW_PERMISSION_KEY], workspaceSlug, projectId);
  const resolvedPath = resolvedTheme === "light" ? lightIntakeAsset : darkIntakeAsset;
  const currentPath = getPathWithSearch(pathname, searchParams);

  if (workspaceUserInfo && !canViewIntake) {
    return <NotAuthorizedView section="general" isProjectView className="h-auto" />;
  }

  // No access to inbox
  if (!!currentProjectDetails && !isProjectFeatureEnabled(currentProjectDetails, "intake_view"))
    return (
      <div className="flex h-full w-full items-center justify-center">
        <DetailedEmptyState
          title={t("disabled_project.empty_state.inbox.title")}
          description={t("disabled_project.empty_state.inbox.description")}
          assetPath={resolvedPath}
          primaryButton={{
            text: t("disabled_project.empty_state.inbox.primary_button.text"),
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

  // derived values
  const pageTitle = currentProjectDetails?.name
    ? t("inbox_issue.page_label", {
        workspace: currentProjectDetails?.name,
      })
    : t("inbox_issue.page_label", {
        workspace: "PMS",
      });

  const currentNavigationTab = navigationTab
    ? navigationTab === "open"
      ? EInboxIssueCurrentTab.OPEN
      : EInboxIssueCurrentTab.CLOSED
    : undefined;

  return (
    <div className="flex h-full flex-col">
      <PageHead title={pageTitle} />
      <div className="h-full w-full overflow-hidden">
        <InboxIssueRoot
          workspaceSlug={workspaceSlug}
          projectId={projectId}
          inboxIssueId={inboxIssueId || undefined}
          inboxAccessible={isProjectFeatureEnabled(currentProjectDetails, "intake_view")}
          navigationTab={currentNavigationTab}
        />
      </div>
    </div>
  );
}

export default observer(ProjectInboxPage);
