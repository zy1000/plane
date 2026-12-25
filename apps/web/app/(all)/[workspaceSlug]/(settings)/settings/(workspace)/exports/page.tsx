/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
import { PERMISSION_KEYS } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { cn } from "@plane/utils";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PageHead } from "@/components/core/page-title";
import { ExportGuide } from "@/components/exporter/guide";
import { SettingsFullBleedContentWrapper } from "@/components/settings/content-wrapper";
import { SettingsHeading } from "@/components/settings/heading";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserPermissions } from "@/hooks/store/user";
// local imports
import { ExportsWorkspaceSettingsHeader } from "./header";

function ExportsPage() {
  // store hooks
  const { workspaceUserInfo, allowWorkspacePermissionKeys } = useUserPermissions();
  const { currentWorkspace } = useWorkspace();
  const { t } = useTranslation();

  // derived values
  // 导出接口（exporter）要 workspace.export.manage
  const canPerformWorkspaceMemberActions = allowWorkspacePermissionKeys([PERMISSION_KEYS.WORKSPACE_EXPORT_MANAGE]);
  const pageTitle = currentWorkspace?.name
    ? `${currentWorkspace.name} - ${t("workspace_settings.settings.exports.title")}`
    : undefined;

  // if user is not authorized to view this page
  if (workspaceUserInfo && !canPerformWorkspaceMemberActions) {
    return <NotAuthorizedView section="settings" className="h-auto" />;
  }

  return (
    <SettingsFullBleedContentWrapper header={<ExportsWorkspaceSettingsHeader />}>
      <PageHead title={pageTitle} />
      <div
        className={cn("flex min-h-0 w-full flex-1 flex-col gap-y-6 overflow-hidden px-page-x pt-9 lg:px-12", {
          "opacity-60": !canPerformWorkspaceMemberActions,
        })}
      >
        <div className="shrink-0">
          <SettingsHeading
            title={t("workspace_settings.settings.exports.heading")}
            description={t("workspace_settings.settings.exports.description")}
          />
        </div>
        <ExportGuide />
      </div>
    </SettingsFullBleedContentWrapper>
  );
}

export default observer(ExportsPage);
