/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState, useMemo, useCallback, useContext } from "react";
import { observer } from "mobx-react";
import { usePathname } from "next/navigation";
// Plane imports
import useSWR from "swr";
import { PROJECT_ERROR_MESSAGES, isProjectPermissionError } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setPromiseToast, setToast } from "@plane/propel/toast";
import type { IWorkItemPeekOverview, TIssue } from "@plane/types";
import { EIssueServiceType, EIssuesStoreType } from "@plane/types";
// hooks
import type { TDetailRecordNavController } from "@/hooks/use-detail-record-navigation";
import { prefetchIssueTransitionData } from "@/hooks/store/use-issue-available-transitions";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useIssues } from "@/hooks/store/use-issues";
import { useIssueStoreType } from "@/hooks/use-issue-layout-store";
import { notifyIssueLayoutError } from "@/utils/issue-type-layout";
import { StoreContext } from "@/lib/store-context";
import { useWorkItemProperties } from "@/plane-web/hooks/use-issue-properties";
// local imports
import type { TIssueOperations } from "../issue-detail";
import { useIssuePermission } from "../issue-permission";
import { changeIssueReleases } from "../issue-detail/release-operations";
import {
  extractIssueUpdateErrorMessage,
  isWorkflowApprovalInitiated,
  type TIssueWorkflowUpdateError,
} from "../workflow-error-utils";
import { IssueView } from "./view";
import { useStoreIssuePeekNavigation } from "./use-peek-issue-navigation";

export type TIssuePeekOverviewProps = IWorkItemPeekOverview & {
  /** 非 BaseIssuesStore 页面（如产品工作项、个人工作台）可显式传入列表切换控制器 */
  recordNavigation?: TDetailRecordNavController | null;
};

export const IssuePeekOverview = observer(function IssuePeekOverview(props: TIssuePeekOverviewProps) {
  const {
    embedIssue = false,
    embedRemoveCurrentNotification,
    is_draft = false,
    storeType: issueStoreFromProps,
    recordNavigation: customRecordNavigation,
  } = props;
  const { t } = useTranslation();
  // router
  const pathname = usePathname();
  // store hook
  const allowIssueAction = useIssuePermission();

  const {
    issues: { restoreIssue },
  } = useIssues(EIssuesStoreType.ARCHIVED);
  const {
    peekIssue,
    setPeekIssue,
    issue: { fetchIssue, getIssueById },
    fetchActivities,
  } = useIssueDetail();
  const issueStoreType = useIssueStoreType();
  const storeType = issueStoreFromProps ?? issueStoreType;
  const { issues } = useIssues(storeType);
  const issueStore = useContext(StoreContext).issue.issues;

  useWorkItemProperties(
    peekIssue?.projectId,
    peekIssue?.workspaceSlug,
    peekIssue?.issueId,
    storeType === EIssuesStoreType.EPIC ? EIssueServiceType.EPICS : EIssueServiceType.ISSUES
  );
  // state
  const [error, setError] = useState(false);

  const removeRoutePeekId = useCallback(() => {
    setPeekIssue(undefined);
    if (embedIssue) embedRemoveCurrentNotification?.();
  }, [embedIssue, embedRemoveCurrentNotification, setPeekIssue]);

  const issueOperations: TIssueOperations = useMemo(
    () => ({
      fetch: async (workspaceSlug: string, projectId: string, issueId: string) => {
        try {
          setError(false);
          await fetchIssue(workspaceSlug, projectId, issueId);
        } catch (error) {
          setError(true);
          console.error("Error fetching the parent issue", error);
        }
      },
      update: async (workspaceSlug: string, projectId: string, issueId: string, data: Partial<TIssue>) => {
        if (issues?.updateIssue) {
          return await issues
            .updateIssue(workspaceSlug, projectId, issueId, data)
            .then(async () => {
              fetchActivities(workspaceSlug, projectId, issueId);
              return;
            })
            .catch((error) => {
              notifyIssueLayoutError(issueId, error);
              const errorData = error as TIssueWorkflowUpdateError;
              const errorMessage = extractIssueUpdateErrorMessage(errorData);
              const approvalInitiated = isWorkflowApprovalInitiated(errorData);
              setToast({
                title: approvalInitiated ? "已发起审批流程" : t("toast.error"),
                type: approvalInitiated ? TOAST_TYPE.INFO : TOAST_TYPE.ERROR,
                message:
                  errorMessage ??
                  (approvalInitiated
                    ? "该状态变更需审批人通过后才会生效"
                    : t("entity.update.failed", { entity: t("issue.label", { count: 1 }) })),
              });
              return { approvalInitiated };
            });
        }
      },
      remove: async (workspaceSlug: string, projectId: string, issueId: string) => {
        try {
          return issues?.removeIssue(workspaceSlug, projectId, issueId).then(() => {
            removeRoutePeekId();
            return;
          });
        } catch (_error) {
          setToast({
            title: t("toast.error"),
            type: TOAST_TYPE.ERROR,
            message: t("entity.delete.failed", { entity: t("issue.label", { count: 1 }) }),
          });
        }
      },
      archive: async (workspaceSlug: string, projectId: string, issueId: string) => {
        try {
          if (!issues?.archiveIssue) return;
          await issues.archiveIssue(workspaceSlug, projectId, issueId);
        } catch (error) {
          const currentError = isProjectPermissionError(error)
            ? PROJECT_ERROR_MESSAGES.permissionError
            : {
                i18n_title: "toast.error",
                i18n_message: "issue.archive.failed.message",
              };
          setToast({
            type: TOAST_TYPE.ERROR,
            title: t(currentError.i18n_title),
            message: currentError.i18n_message ? t(currentError.i18n_message) : undefined,
          });
        }
      },
      restore: async (workspaceSlug: string, projectId: string, issueId: string) => {
        try {
          await restoreIssue(workspaceSlug, projectId, issueId);
          setToast({
            type: TOAST_TYPE.SUCCESS,
            title: t("issue.restore.success.title"),
            message: t("issue.restore.success.message"),
          });
        } catch (error) {
          const currentError = isProjectPermissionError(error)
            ? PROJECT_ERROR_MESSAGES.permissionError
            : {
                i18n_title: "toast.error",
                i18n_message: "issue.restore.failed.message",
              };
          setToast({
            type: TOAST_TYPE.ERROR,
            title: t(currentError.i18n_title),
            message: currentError.i18n_message ? t(currentError.i18n_message) : undefined,
          });
        }
      },
      addCycleToIssue: async (workspaceSlug: string, projectId: string, cycleId: string, issueId: string) => {
        try {
          await issues.addCycleToIssue(workspaceSlug, projectId, cycleId, issueId);
          fetchActivities(workspaceSlug, projectId, issueId);
        } catch (_error) {
          setToast({
            type: TOAST_TYPE.ERROR,
            title: t("toast.error"),
            message: t("issue.add.cycle.failed"),
          });
        }
      },
      addIssueToCycle: async (workspaceSlug: string, projectId: string, cycleId: string, issueIds: string[]) => {
        try {
          await issues.addIssueToCycle(workspaceSlug, projectId, cycleId, issueIds);
        } catch (_error) {
          setToast({
            type: TOAST_TYPE.ERROR,
            title: t("toast.error"),
            message: t("issue.add.cycle.failed"),
          });
        }
      },
      removeIssueFromCycle: async (workspaceSlug: string, projectId: string, cycleId: string, issueId: string) => {
        try {
          const removeFromCyclePromise = issues.removeIssueFromCycle(workspaceSlug, projectId, cycleId, issueId);
          setPromiseToast(removeFromCyclePromise, {
            loading: t("issue.remove.cycle.loading"),
            success: {
              title: t("toast.success"),
              message: () => t("issue.remove.cycle.success"),
            },
            error: {
              title: t("toast.error"),
              message: () => t("issue.remove.cycle.failed"),
            },
          });
          await removeFromCyclePromise;
          fetchActivities(workspaceSlug, projectId, issueId);
        } catch (error) {
          console.error("Error removing issue from cycle", error);
        }
      },
      changeModulesInIssue: async (
        workspaceSlug: string,
        projectId: string,
        issueId: string,
        addModuleIds: string[],
        removeModuleIds: string[]
      ) => {
        try {
          await issues.changeModulesInIssue(
            workspaceSlug,
            projectId,
            issueId,
            addModuleIds,
            removeModuleIds
          );
          fetchActivities(workspaceSlug, projectId, issueId);
        } catch (error) {
          if (isProjectPermissionError(error)) {
            setToast({
              type: TOAST_TYPE.ERROR,
              title: t(PROJECT_ERROR_MESSAGES.permissionError.i18n_title),
              message: PROJECT_ERROR_MESSAGES.permissionError.i18n_message
                ? t(PROJECT_ERROR_MESSAGES.permissionError.i18n_message)
                : undefined,
            });
          } else {
            setToast({
              type: TOAST_TYPE.ERROR,
              title: t("toast.error"),
              message: t("common.errors.default.message"),
            });
          }
        }
      },
      removeIssueFromModule: async (workspaceSlug: string, projectId: string, moduleId: string, issueId: string) => {
        try {
          const removeFromModulePromise = issues.removeIssuesFromModule(workspaceSlug, projectId, moduleId, [issueId]);
          setPromiseToast(removeFromModulePromise, {
            loading: t("issue.remove.module.loading"),
            success: {
              title: t("toast.success"),
              message: () => t("issue.remove.module.success"),
            },
            error: {
              title: t("toast.error"),
              message: (err: unknown) =>
                isProjectPermissionError(err)
                  ? t(PROJECT_ERROR_MESSAGES.permissionError.i18n_title)
                  : t("issue.remove.module.failed"),
            },
          });
          await removeFromModulePromise;
          fetchActivities(workspaceSlug, projectId, issueId);
        } catch (error) {
          console.error("Error removing issue from module", error);
        }
      },
      changeReleasesInIssue: async (
        workspaceSlug: string,
        projectId: string,
        issueId: string,
        addReleaseIds: string[],
        removeReleaseIds: string[]
      ) => {
        try {
          await changeIssueReleases(issueStore, workspaceSlug, projectId, issueId, addReleaseIds, removeReleaseIds);
        } catch (error) {
          console.error("Error updating issue releases", error);
          setToast({
            type: TOAST_TYPE.ERROR,
            title: t("toast.error"),
            message: t("entity.update.failed", { entity: t("issue.label", { count: 1 }) }),
          });
        }
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fetchIssue, is_draft, issues, issueStore, fetchActivities, pathname, removeRoutePeekId, restoreIssue]
  );

  const { isLoading } = useSWR(
    ["peek-issue", peekIssue?.workspaceSlug, peekIssue?.projectId, peekIssue?.issueId],
    async () => {
      if (!peekIssue) return;
      const { workspaceSlug, projectId, issueId } = peekIssue;
      // 流转按钮的数据和工作项一起请求。两边差不多同时回来，工作项到了之后最多再等它 100ms，
      // 内容出来时按钮已经在，不会晚一拍再把下面的属性顶下去
      const transitionData = prefetchIssueTransitionData(workspaceSlug, projectId, issueId);
      await issueOperations.fetch(workspaceSlug, projectId, issueId);
      await Promise.race([transitionData, new Promise((resolve) => setTimeout(resolve, 100))]);
    },
    {
      revalidateIfStale: false,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
    }
  );

  const storeRecordNavigation = useStoreIssuePeekNavigation({
    storeType,
    workspaceSlug: peekIssue?.workspaceSlug,
    projectId: peekIssue?.projectId,
    activeIssueId: peekIssue?.issueId,
    isArchived: Boolean(peekIssue?.isArchived),
    disabled: embedIssue || customRecordNavigation !== undefined,
  });

  const recordNavigation = customRecordNavigation !== undefined ? customRecordNavigation : storeRecordNavigation;

  if (!peekIssue?.workspaceSlug || !peekIssue?.projectId || !peekIssue?.issueId) return <></>;

  // 按类型的编辑权限（负责人本人直接放行），口径同后端
  const isEditable = allowIssueAction(
    "edit",
    getIssueById(peekIssue.issueId),
    peekIssue.workspaceSlug,
    peekIssue.projectId
  );

  return (
    <IssueView
      workspaceSlug={peekIssue.workspaceSlug}
      projectId={peekIssue.projectId}
      issueId={peekIssue.issueId}
      isLoading={isLoading}
      isError={error}
      is_archived={!!peekIssue.isArchived}
      disabled={!isEditable}
      embedIssue={embedIssue}
      embedRemoveCurrentNotification={embedRemoveCurrentNotification}
      issueOperations={issueOperations}
      recordNavigation={recordNavigation}
    />
  );
});
