/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo, useRef } from "react";
import { observer } from "mobx-react";
import { usePathname } from "next/navigation";
// plane imports
import { PROJECT_ERROR_MESSAGES, isProjectPermissionError } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { CopyLinkIcon } from "@plane/propel/icons";
import { IconButton } from "@plane/propel/icon-button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Tooltip } from "@plane/propel/tooltip";
import { EIssuesStoreType } from "@plane/types";
import { generateWorkItemLink, copyTextToClipboard } from "@plane/utils";
// components
import { DetailRecordNavigator } from "@/components/common/detail-record-navigator";
// hooks
import { useStandaloneRecordNavigation } from "@/hooks/use-detail-record-navigation";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useIssues } from "@/hooks/store/use-issues";
import { useProject } from "@/hooks/store/use-project";
import { useUser } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { usePlatformOS } from "@/hooks/use-platform-os";
// lib & services
import type { TDetailNavItem } from "@/lib/detail-nav-context";
import { detailNavKeys } from "@/lib/detail-nav-context";
import { adjacentRecordService } from "@/services/adjacent-record.service";
import { useProjectIssueTypes } from "@/hooks/store/use-project-issue-types";
import { DEFECT_CATEGORY_NAME } from "@/store/user/base-permissions.store";
import { resolveIssueAdjacentPageScope } from "@/store/issue/project/scope";
// local imports
import { WorkItemDetailQuickActions } from "../issue-layouts/quick-action-dropdowns";
import { ISSUE_DETAIL_HEADER_EDIT_ACTIONS_ID } from "./edit-mode-actions";
import { IssueSubscription } from "./subscription";

type Props = {
  workspaceSlug: string;
  projectId: string;
  issueId: string;
};

export const IssueDetailQuickActions = observer(function IssueDetailQuickActions(props: Props) {
  const { workspaceSlug, projectId, issueId } = props;
  const { t } = useTranslation();

  // ref
  const parentRef = useRef<HTMLDivElement>(null);

  // router
  const router = useAppRouter();
  const pathname = usePathname();

  // hooks
  const { data: currentUser } = useUser();
  const { isMobile } = usePlatformOS();
  const { getProjectIdentifierById } = useProject();
  const {
    issue: { getIssueById },
    removeIssue,
    archiveIssue,
    activeEditDirtyIssueId,
    discardActiveEdit,
    isPeekOpen,
  } = useIssueDetail();
  const {
    issues: { restoreIssue },
  } = useIssues(EIssuesStoreType.ARCHIVED);
  const {
    issues: { removeIssue: removeArchivedIssue },
  } = useIssues(EIssuesStoreType.ARCHIVED);

  const { issueTypes } = useProjectIssueTypes(workspaceSlug, projectId);

  // derived values
  const issue = getIssueById(issueId);

  const issueAdjacentScope = useMemo(() => {
    const isDefectCategory =
      !!issue?.type_id &&
      issueTypes?.find((issueType) => issueType.id === issue.type_id)?.category_name === DEFECT_CATEGORY_NAME;
    return resolveIssueAdjacentPageScope(pathname, { isDefectCategory });
  }, [issue?.type_id, issueTypes, pathname]);

  const handleNavigateRecord = useCallback(
    (target: TDetailNavItem) => {
      if (target.href) {
        router.push(target.href);
        return;
      }
      const targetProjectId = target.projectId || projectId;
      const targetArchived = target.isArchived ?? Boolean(issue?.archived_at);
      if (targetArchived) {
        router.push(`/${workspaceSlug}/projects/${targetProjectId}/archives/issues/${target.id}`);
        return;
      }
      if (target.identifier) {
        router.push(`/${workspaceSlug}/browse/${target.identifier}`);
        return;
      }
      router.push(`/${workspaceSlug}/projects/${targetProjectId}/issues/${target.id}`);
    },
    [issue?.archived_at, projectId, router, workspaceSlug]
  );

  const recordNav = useStandaloneRecordNavigation({
    contextKey: detailNavKeys.workItem(workspaceSlug),
    activeId: issueId,
    enabled: Boolean(workspaceSlug && projectId && issueId),
    fetchAdjacent: () =>
      adjacentRecordService.getIssueAdjacent(workspaceSlug, projectId, issueId, issueAdjacentScope),
    onSelect: handleNavigateRecord,
  });

  if (!issue) return <></>;

  const projectIdentifier = getProjectIdentifierById(projectId);

  const workItemLink = generateWorkItemLink({
    workspaceSlug: workspaceSlug,
    projectId,
    issueId,
    projectIdentifier,
    sequenceId: issue?.sequence_id,
  });

  // handlers
  const handleCopyText = async () => {
    try {
      const originURL = typeof window !== "undefined" && window.location.origin ? window.location.origin : "";
      await copyTextToClipboard(`${originURL}${workItemLink}`);
      setToast({
        type: TOAST_TYPE.SUCCESS,
        title: t("common.link_copied"),
        message: t("common.copied_to_clipboard"),
      });
    } catch (_error) {
      setToast({
        title: t("toast.error"),
        type: TOAST_TYPE.ERROR,
      });
    }
  };

  const handleDeleteIssue = async () => {
    try {
      const deleteIssue = issue?.archived_at ? removeArchivedIssue : removeIssue;
      const redirectionPath = issue?.archived_at
        ? `/${workspaceSlug}/projects/${projectId}/archives/issues`
        : `/${workspaceSlug}/projects/${projectId}/issues`;

      await deleteIssue(workspaceSlug, projectId, issueId);
      router.push(redirectionPath);
    } catch (_error) {
      setToast({
        title: t("toast.error "),
        type: TOAST_TYPE.ERROR,
        message: t("entity.delete.failed", { entity: t("issue.label", { count: 1 }) }),
      });
    }
  };

  const handleArchiveIssue = async () => {
    try {
      await archiveIssue(workspaceSlug, projectId, issueId);
      router.push(`/${workspaceSlug}/projects/${projectId}/issues`);
    } catch (error) {
      const currentError = isProjectPermissionError(error)
        ? PROJECT_ERROR_MESSAGES.permissionError
        : {
            i18n_title: "toast.error",
            i18n_message: "issue.archive.failed.message",
          };
      setToast({
        title: t(currentError.i18n_title),
        type: TOAST_TYPE.ERROR,
        message: currentError.i18n_message ? t(currentError.i18n_message) : undefined,
      });
    }
  };

  const handleRestore = async () => {
    if (!workspaceSlug || !projectId || !issueId) return;
    try {
      await restoreIssue(workspaceSlug.toString(), projectId.toString(), issueId.toString());
      setToast({
        type: TOAST_TYPE.SUCCESS,
        title: t("issue.restore.success.title"),
        message: t("issue.restore.success.message"),
      });
      router.push(workItemLink);
    } catch (error) {
      const currentError = isProjectPermissionError(error)
        ? PROJECT_ERROR_MESSAGES.permissionError
        : {
            i18n_title: "toast.error",
            i18n_message: "issue.restore.failed.message",
          };
      setToast({
        title: t(currentError.i18n_title),
        type: TOAST_TYPE.ERROR,
        message: currentError.i18n_message ? t(currentError.i18n_message) : undefined,
      });
    }
  };

  return (
    <>
      <div className="flex flex-shrink-0 items-center justify-end">
        <div className="flex flex-wrap items-center gap-2">
          {/* 详情页主体把「编辑 / 保存 取消」portal 进来；contents 让空挂点不占 gap */}
          <div id={ISSUE_DETAIL_HEADER_EDIT_ACTIONS_ID} className="contents" />
          {currentUser && !issue?.archived_at && (
            <IssueSubscription workspaceSlug={workspaceSlug} projectId={projectId} issueId={issueId} />
          )}
          <div className="flex flex-wrap items-center gap-2 text-tertiary">
            <Tooltip tooltipContent={t("common.actions.copy_link")} isMobile={isMobile}>
              <IconButton variant="secondary" size="lg" onClick={handleCopyText} icon={CopyLinkIcon} />
            </Tooltip>
            <WorkItemDetailQuickActions
              parentRef={parentRef}
              issue={issue}
              handleDelete={handleDeleteIssue}
              handleArchive={handleArchiveIssue}
              handleRestore={handleRestore}
            />
          </div>
          <DetailRecordNavigator
            controller={recordNav}
            hasUnsavedChanges={activeEditDirtyIssueId === issueId}
            onDiscardChanges={discardActiveEdit}
            isActive={!isPeekOpen}
          />
        </div>
      </div>
    </>
  );
});
