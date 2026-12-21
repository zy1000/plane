/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useState } from "react";
import { observer } from "mobx-react";
// types
import {
  PERMISSION_KEYS,
  WORKSPACE_MEMBER_EDIT_PERMISSION_KEY,
  WORKSPACE_MEMBER_INVITE_PERMISSION_KEY,
  WORKSPACE_SETTINGS,
} from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { IWorkspaceBulkInviteFormData } from "@plane/types";
import { renderFormattedDateTime } from "@plane/utils";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PageHead } from "@/components/core/page-title";
import { SettingsFullBleedContentWrapper } from "@/components/settings/content-wrapper";
import { DEPARTMENTS_I18N } from "@/components/workspace/settings/departments/helpers";
import { formatSyncSummary, getIntegrationErrorMessage } from "@/components/workspace/settings/integrations/helpers";
import { WorkspaceMembersList } from "@/components/workspace/settings/members-list";
// hooks
import { useDepartmentTree } from "@/hooks/store/use-department-tree";
import { useMember } from "@/hooks/store/use-member";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserPermissions } from "@/hooks/store/user";
// plane web components
import { SendWorkspaceInvitationModal, MembersActivityButton } from "@/plane-web/components/workspace/members";
// local imports
import type { Route } from "./+types/page";
import { MembersWorkspaceSettingsHeader } from "./header";

/** 工作区设置 › 成员（已合并部门树与人员同步）：左树右表 + 授权/组织双视角 + 顶部同步与添加成员 */
const WorkspaceMembersSettingsPage = observer(function WorkspaceMembersSettingsPage({ params }: Route.ComponentProps) {
  const [inviteModal, setInviteModal] = useState(false);
  const [isTreeCollapsed, setIsTreeCollapsed] = useState(false);
  const [invitePulse, setInvitePulse] = useState(0);
  const { workspaceSlug } = params;

  const { workspaceUserInfo, allowWorkspacePermissionKeys } = useUserPermissions();
  const {
    workspace: { inviteMembersToWorkspace, fetchWorkspaceMembers },
  } = useMember();
  const { currentWorkspace } = useWorkspace();
  const { t } = useTranslation();

  const canViewMembers = allowWorkspacePermissionKeys(WORKSPACE_SETTINGS.members.permissionKeys ?? [], workspaceSlug);
  const canInviteMembers = allowWorkspacePermissionKeys([WORKSPACE_MEMBER_INVITE_PERMISSION_KEY], workspaceSlug);
  const canSync = allowWorkspacePermissionKeys(
    [
      WORKSPACE_MEMBER_EDIT_PERMISSION_KEY,
      PERMISSION_KEYS.WORKSPACE_DEPARTMENT_MANAGE,
      PERMISSION_KEYS.WORKSPACE_INTEGRATION_MANAGE,
    ],
    workspaceSlug
  );

  const handleAfterSync = useCallback(async () => {
    if (workspaceSlug) await fetchWorkspaceMembers(workspaceSlug);
  }, [fetchWorkspaceMembers, workspaceSlug]);

  const { tree, isTreeLoading, treeError, fetchTree, isSyncing, sync } = useDepartmentTree(
    canViewMembers ? workspaceSlug : undefined,
    handleAfterSync
  );

  const handleSync = useCallback(async () => {
    try {
      const response = await sync();
      setToast({
        type: TOAST_TYPE.SUCCESS,
        title: t(`${DEPARTMENTS_I18N}.synced`),
        message: response?.result.summary ? formatSyncSummary(response.result.summary, t) : undefined,
      });
    } catch (error) {
      setToast({ type: TOAST_TYPE.ERROR, title: t("error"), message: getIntegrationErrorMessage(error, t) });
    }
  }, [sync, t]);

  const handleWorkspaceInvite = async (data: IWorkspaceBulkInviteFormData) => {
    try {
      await inviteMembersToWorkspace(workspaceSlug, data);
      setInviteModal(false);
      setInvitePulse((count) => count + 1);
      setToast({
        type: TOAST_TYPE.SUCCESS,
        title: "Success!",
        message: t("workspace_settings.settings.members.invitations_sent_successfully"),
      });
    } catch (error: unknown) {
      let message = undefined;
      if (error instanceof Error) {
        const err = error as Error & { error?: string };
        message = err.error;
      }
      setToast({
        type: TOAST_TYPE.ERROR,
        title: "Error!",
        message: `${message ?? t("something_went_wrong_please_try_again")}`,
      });
      throw error;
    }
  };

  const renderSyncStatus = () => {
    if (!tree) return null;
    if (!tree.sync.is_configured) {
      return <span className="hidden text-12 text-warning-primary lg:inline">{t(`${DEPARTMENTS_I18N}.not_configured`)}</span>;
    }
    const lastSync = tree.sync.last_sync;
    if (!lastSync) {
      return <span className="hidden text-12 text-tertiary lg:inline">{t(`${DEPARTMENTS_I18N}.never_synced`)}</span>;
    }
    const time = renderFormattedDateTime(lastSync.finished_at).slice(5, 16);
    const failed = lastSync.status !== "success";
    return (
      <span className="hidden items-center gap-1.5 text-12 text-tertiary lg:inline-flex">
        <span className={`size-2 rounded-full ${failed ? "bg-danger-primary" : "bg-success-primary"}`} />
        {failed
          ? t(`${DEPARTMENTS_I18N}.last_sync_failed`, { time })
          : t(`${DEPARTMENTS_I18N}.last_sync`, {
              time,
              who: lastSync.triggered_by?.display_name ?? t(`${DEPARTMENTS_I18N}.by_schedule`),
            })}
      </span>
    );
  };

  const pageTitle = currentWorkspace?.name ? `${currentWorkspace.name} - 成员` : undefined;

  if (workspaceUserInfo[workspaceSlug] && !canViewMembers) {
    return <NotAuthorizedView section="settings" className="h-auto" />;
  }

  return (
    <SettingsFullBleedContentWrapper
      header={
        <MembersWorkspaceSettingsHeader
          isTreeCollapsed={isTreeCollapsed}
          onToggleTree={() => setIsTreeCollapsed((prev) => !prev)}
          actions={
            <>
              {renderSyncStatus()}
              <MembersActivityButton workspaceSlug={workspaceSlug} />
              {canSync && tree && (
                <Button
                  variant="secondary"
                  size="lg"
                  loading={isSyncing}
                  disabled={!tree.sync.is_configured || isSyncing}
                  onClick={() => void handleSync()}
                >
                  {t(`${DEPARTMENTS_I18N}.${isSyncing ? "syncing" : "sync_now"}`)}
                </Button>
              )}
              {canInviteMembers && (
                <Button variant="primary" size="lg" onClick={() => setInviteModal(true)}>
                  {t("workspace_settings.settings.members.add_member")}
                </Button>
              )}
            </>
          }
        />
      }
    >
      <PageHead title={pageTitle} />
      <SendWorkspaceInvitationModal
        isOpen={inviteModal}
        onClose={() => setInviteModal(false)}
        onSubmit={handleWorkspaceInvite}
      />
      <WorkspaceMembersList
        isAdmin={canInviteMembers}
        tree={tree}
        isTreeLoading={isTreeLoading}
        treeError={treeError}
        onRetryTree={() => void fetchTree()}
        isTreeCollapsed={isTreeCollapsed}
        invitePulse={invitePulse}
      />
    </SettingsFullBleedContentWrapper>
  );
});

export default WorkspaceMembersSettingsPage;
