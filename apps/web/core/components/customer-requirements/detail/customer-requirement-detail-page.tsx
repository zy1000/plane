"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { observer } from "mobx-react";
import { useTranslation } from "@plane/i18n";
import { IconButton } from "@plane/propel/icon-button";
import { CopyLinkIcon } from "@plane/propel/icons";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Tooltip } from "@plane/propel/tooltip";
import type { IUserLite, TRequirementItemStatus, TRequirementStatusUpdatePayload } from "@plane/types";
import { Loader } from "@plane/ui";
import { cn, copyUrlToClipboard } from "@plane/utils";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { DetailRecordNavigator } from "@/components/common/detail-record-navigator";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { SubmitReviewModal } from "@/components/products/requirements/approval/submit-review-modal";
import { useRequirementApprovalActions } from "@/components/products/requirements/approval/use-requirement-approval-actions";
import {
  RequirementApprovalPanel,
  RequirementDetailContent,
  RequirementDetailProperties,
  RequirementEditModeActions,
  useRequirementDetail,
  useRequirementEditSession,
} from "@/components/requirements/requirement-detail";
import { RequirementIdentifier } from "@/components/requirements/requirement-identifier";
import { canEditRequirementContent } from "@/components/requirements/requirement-status-cell";
import { useRequirementTitles } from "@/components/requirements/use-requirement-titles";
import { useMember } from "@/hooks/store/use-member";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useProjectCustomerRequirements } from "@/hooks/store/use-product-requirements";
import { useProject } from "@/hooks/store/use-project";
import { useRequirementChangeRequests } from "@/hooks/store/use-requirement-changes";
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { useStandaloneRecordNavigation } from "@/hooks/use-detail-record-navigation";
import { detailNavKeys } from "@/lib/detail-nav-context";
import { adjacentRecordService } from "@/services/adjacent-record.service";
import { CustomerRequirementCloseModal } from "../close-modal";
import {
  CUSTOMER_REQUIREMENT_HEADER_ACTIONS_ID,
  CUSTOMER_REQUIREMENT_HEADER_TITLE_ID,
  customerRequirementDetailPath,
} from "../constants";
import { useCustomerRequirementPermissions } from "../permissions";
import { CustomerRequirementRelations } from "./customer-requirement-relations";

/**
 * 一条项目客户需求的独立详情页（/projects/:projectId/requirements/customer/:requirementId）。
 *
 * 与抽屉共用统一引擎的 RequirementDetailContent / RequirementDetailProperties，
 * 复用顶栏预留的两个 portal 挂点（编号 + 编辑/审批/复制链接动作），并挂载客户需求关联区与关闭弹窗。
 */
export const CustomerRequirementDetailPage = observer(function CustomerRequirementDetailPage({
  workspaceSlug,
  projectId,
  requirementId,
}: {
  workspaceSlug: string;
  projectId: string;
  requirementId: string;
}) {
  const { t } = useTranslation();
  const router = useAppRouter();
  const { getProjectById } = useProject();
  const { workspaceUserInfo } = useUserPermissions();
  const permissions = useCustomerRequirementPermissions(workspaceSlug, projectId);
  const {
    getUserDetails,
    project: { getProjectMemberIds, fetchProjectMembers },
  } = useMember();

  const projectMemberIds = getProjectMemberIds(projectId, false) ?? [];
  useEffect(() => {
    if (workspaceSlug && projectId && projectMemberIds.length === 0) {
      void fetchProjectMembers(workspaceSlug, projectId).catch(() => undefined);
    }
  }, [fetchProjectMembers, projectId, projectMemberIds.length, workspaceSlug]);

  const projectMembers = useMemo(
    () =>
      projectMemberIds
        .map((memberId) => getUserDetails(memberId))
        .filter((member): member is IUserLite => Boolean(member)),
    [getUserDetails, projectMemberIds]
  );

  const ownerScope = useMemo(
    () => (projectId ? ({ kind: "project_customer", id: projectId } as const) : undefined),
    [projectId]
  );

  const store = useProjectCustomerRequirements({ workspaceSlug, projectId });
  const detail = useRequirementDetail({
    workspaceSlug,
    projectCustomerId: projectId,
    requirementId,
  });
  const { requirement } = detail;

  const [isCloseModalOpen, setIsCloseModalOpen] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [headerHosts, setHeaderHosts] = useState<{ title: HTMLElement | null; actions: HTMLElement | null }>({
    title: null,
    actions: null,
  });

  useEffect(() => {
    setHeaderHosts({
      title: document.getElementById(CUSTOMER_REQUIREMENT_HEADER_TITLE_ID),
      actions: document.getElementById(CUSTOMER_REQUIREMENT_HEADER_ACTIONS_ID),
    });
  }, []);

  const requirementType = useMemo(
    () => store.requirementTypes.find((item) => item.id === requirement?.requirement_type_id) ?? null,
    [requirement?.requirement_type_id, store.requirementTypes]
  );

  const canEdit = store.configuration ? store.canEdit : permissions.canEdit;
  const canSubmitReview = store.configuration ? store.canSubmitReview : permissions.canSubmit;
  const isEditable = canEditRequirementContent(requirement, canEdit);

  const session = useRequirementEditSession({
    requirement,
    enabled: isEditable,
    onPatch: detail.submitPatch,
    onStatusChange: canEdit ? detail.updateStatus : undefined,
    onModuleChange: canEdit ? detail.updateModule : undefined,
  });
  const contentReadOnly = !(isEditable && session.isEditing);

  const onStatusChange = useMemo(() => {
    if (!session.onStatusChange) return undefined;
    return (next: TRequirementItemStatus) => {
      if (next === "closed") {
        if (requirement?.is_locked) {
          setToast({
            type: TOAST_TYPE.WARNING,
            title: "无法关闭",
            message: "评审中的客户需求不允许关闭，请等待评审结束或先撤回变更单。",
          });
          return;
        }
        setCloseError(null);
        setIsCloseModalOpen(true);
        return;
      }
      session.onStatusChange?.(next);
    };
  }, [requirement?.is_locked, session]);

  const handleConfirmClose = async (payload: TRequirementStatusUpdatePayload) => {
    setIsClosing(true);
    setCloseError(null);
    try {
      if (session.isEditing) {
        session.onStatusChange?.(payload);
        await session.save();
        setIsCloseModalOpen(false);
        return;
      }
      const updated = await detail.updateStatus(payload);
      if (updated) {
        setIsCloseModalOpen(false);
      }
    } catch (error) {
      const err = error as { error?: string; detail?: string } | null;
      setCloseError(err?.error ?? err?.detail ?? "关闭失败，请稍后重试。");
    } finally {
      setIsClosing(false);
    }
  };

  const knownRows = useMemo(
    () => (requirement ? [requirement, ...detail.children] : []),
    [detail.children, requirement]
  );
  const parentTitles = useRequirementTitles({
    workspaceSlug,
    entityKind: "project_customer",
    entityId: projectId,
    knownRows,
    parentIds: detail.parentIds,
  });
  const resolveParentTitle = useCallback((parentId: string) => parentTitles[parentId], [parentTitles]);

  const openRequirement = useCallback(
    (nextId: string) => router.push(customerRequirementDetailPath(workspaceSlug, projectId, nextId)),
    [projectId, router, workspaceSlug]
  );

  const changesStore = useRequirementChangeRequests({ workspaceSlug, ownerScope });
  const approvalActions = useRequirementApprovalActions({
    changesStore,
    onSettled: () => {
      void detail.refresh();
      void detail.refreshTrail();
    },
  });

  const openChangeRequest = useCallback(
    (changeRequestId: string) =>
      router.push(`/${workspaceSlug}/projects/${projectId}/requirements?kind=customer&tab=changes&cr=${changeRequestId}`),
    [projectId, router, workspaceSlug]
  );

  const copyLink = useCallback(
    () =>
      void copyUrlToClipboard(
        `${workspaceSlug}/projects/${projectId}/requirements/customer/${requirementId}`
      ).then(() => setToast({ type: TOAST_TYPE.SUCCESS, title: t("requirement_detail.link_copied") })),
    [projectId, requirementId, t, workspaceSlug]
  );

  const { isPeekOpen } = useIssueDetail();
  const recordNav = useStandaloneRecordNavigation({
    contextKey: workspaceSlug && projectId ? detailNavKeys.customerRequirement(workspaceSlug, projectId) : null,
    activeId: requirementId,
    enabled: Boolean(workspaceSlug && projectId && requirementId),
    fetchAdjacent: () => adjacentRecordService.getCustomerRequirementAdjacent(workspaceSlug, projectId, requirementId),
    onSelect: (target) => openRequirement(target.id),
  });

  if ((workspaceUserInfo && !permissions.canView) || store.configuration?.can_view === false) {
    return <NotAuthorizedView section="general" isProjectView className="h-auto" />;
  }

  const projectName = getProjectById(projectId)?.name;

  const headerActionsNode = requirement ? (
    <>
      <RequirementEditModeActions session={session} canEdit={isEditable} />
      {canSubmitReview && (
        <div
          className={cn("flex items-center gap-2", session.isEditing && "pointer-events-none opacity-50")}
          aria-disabled={session.isEditing || undefined}
        >
          <RequirementApprovalPanel
            variant="actions"
            requirement={requirement}
            isMutating={changesStore.isMutating}
            onSubmitReview={(id) => approvalActions.openSubmitModal([id])}
            onWithdrawReview={(changeRequestId) => void approvalActions.withdraw(changeRequestId)}
            onOpenChangeRequest={openChangeRequest}
          />
        </div>
      )}
      <Tooltip tooltipContent={t("requirement_detail.copy_link")}>
        <IconButton
          variant="secondary"
          size="lg"
          icon={CopyLinkIcon}
          aria-label={t("requirement_detail.copy_link")}
          onClick={copyLink}
        />
      </Tooltip>
      <DetailRecordNavigator
        controller={recordNav}
        hasUnsavedChanges={session.isEditing && session.hasChanges}
        onDiscardChanges={session.cancel}
        isActive={!isPeekOpen}
      />
    </>
  ) : null;

  return (
    <>
      <PageHead
        title={
          requirement?.title
            ? `${requirement.display_id ? `${requirement.display_id} ` : ""}${requirement.title}`
            : projectName
              ? `${projectName} - 客户需求`
              : "客户需求"
        }
      />

      {headerHosts.title &&
        requirement?.display_id &&
        createPortal(
          <div className="flex items-center gap-2 pl-2">
            <span className="text-13 text-tertiary">/</span>
            <RequirementIdentifier displayId={requirement.display_id} size="sm" enableClickToCopy />
          </div>,
          headerHosts.title
        )}

      {headerHosts.actions && headerActionsNode && createPortal(headerActionsNode, headerHosts.actions)}

      <ContentWrapper className="overflow-hidden">
        {detail.isLoading && !requirement ? (
          <div className="p-6">
            <Loader className="flex flex-col gap-3">
              <Loader.Item height="32px" width="50%" />
              <Loader.Item height="400px" />
            </Loader>
          </div>
        ) : detail.error || !requirement ? (
          <div className="grid flex-1 place-items-center p-6 text-center">
            <p className="text-13 text-secondary">{detail.error ?? t("requirement_detail.not_found")}</p>
          </div>
        ) : (
          <div className="flex h-full w-full overflow-hidden">
            <div className="vertical-scrollbar scrollbar-sm h-full min-w-0 flex-1 overflow-y-auto px-6 py-6 md:px-10 md:py-7">
              <div className="w-full">
                <RequirementDetailContent
                  workspaceSlug={workspaceSlug}
                  projectCustomerId={projectId}
                  requirement={session.requirement ?? requirement}
                  requirementType={requirementType}
                  subRequirements={detail.children}
                  trail={detail.trail}
                  readOnly={contentReadOnly}
                  canEditContent={isEditable}
                  layout="page"
                  resolveParentTitle={resolveParentTitle}
                  onPatch={session.onPatch}
                  onAttachmentsChange={(updater) => void detail.submitPatch({ attachments: updater })}
                  onStatusChange={onStatusChange}
                  onModuleChange={session.onModuleChange}
                  onOpenRequirement={openRequirement}
                  onRolledBack={() => {
                    void detail.refresh();
                    void detail.refreshTrail();
                  }}
                  headerActions={!headerHosts.actions ? headerActionsNode : undefined}
                  extraRelations={
                    <CustomerRequirementRelations
                      workspaceSlug={workspaceSlug}
                      projectId={projectId}
                      requirement={requirement}
                      editable={canEdit && requirement.status !== "closed"}
                      onChanged={() => void detail.refresh()}
                    />
                  }
                />

                <div className="mt-8 border-t border-subtle pt-6 lg:hidden">
                  <RequirementDetailProperties
                    requirement={session.requirement ?? requirement}
                    requirementTypeName={requirementType?.name ?? null}
                    builtinLayout={requirementType?.builtin_fields ?? null}
                    readOnly={contentReadOnly}
                    canEdit={canEdit}
                    workspaceSlug={workspaceSlug}
                    projectCustomerId={projectId}
                    resolveParentTitle={resolveParentTitle}
                    onPatch={session.onPatch}
                    onStatusChange={onStatusChange}
                    onModuleChange={session.onModuleChange}
                  />
                </div>
              </div>
            </div>

            <div
              className={cn(
                "vertical-scrollbar hidden scrollbar-sm h-full w-[380px] flex-shrink-0 flex-col overflow-y-auto",
                "border-l border-subtle px-6 py-6 lg:flex"
              )}
            >
              <RequirementDetailProperties
                requirement={session.requirement ?? requirement}
                requirementTypeName={requirementType?.name ?? null}
                builtinLayout={requirementType?.builtin_fields ?? null}
                readOnly={contentReadOnly}
                canEdit={canEdit}
                workspaceSlug={workspaceSlug}
                projectCustomerId={projectId}
                resolveParentTitle={resolveParentTitle}
                onPatch={session.onPatch}
                onStatusChange={onStatusChange}
                onModuleChange={session.onModuleChange}
              />
            </div>
          </div>
        )}
      </ContentWrapper>

      <CustomerRequirementCloseModal
        isOpen={isCloseModalOpen}
        requirements={requirement ? [requirement] : []}
        closeReasons={store.closeReasons}
        isSubmitting={isClosing}
        error={closeError}
        onClose={() => setIsCloseModalOpen(false)}
        onSubmit={(payload) => void handleConfirmClose(payload)}
      />

      <SubmitReviewModal
        isOpen={approvalActions.isSubmitModalOpen}
        isSubmitting={changesStore.isMutating}
        workspaceSlug={workspaceSlug}
        memberOptions={projectMembers}
        changeType={approvalActions.pendingChangeType}
        requirementIds={approvalActions.pendingSelection}
        requirements={requirement ? [requirement] : []}
        onClose={approvalActions.closeSubmitModal}
        onSubmit={(payload) => void approvalActions.submit(payload)}
      />
    </>
  );
});
