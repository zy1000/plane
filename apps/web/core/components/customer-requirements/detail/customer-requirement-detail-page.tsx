"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { observer } from "mobx-react";
import { ChevronDown, ChevronUp, PanelLeft } from "lucide-react";
import { PERMISSION_KEYS } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { CopyLinkIcon } from "@plane/propel/icons";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Tooltip } from "@plane/propel/tooltip";
import type {
  IUserLite,
  TDataDictionary,
  TRequirementClarificationScope,
  TRequirementClarificationWritePayload,
  TRequirementItemStatus,
  TRequirementStatusUpdatePayload,
} from "@plane/types";
import { Loader } from "@plane/ui";
import { copyUrlToClipboard } from "@plane/utils";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { useRequirementApprovalActions } from "@/components/products/requirements/approval/use-requirement-approval-actions";
import {
  buildOriginalRequirementHtmlFromSource,
  clarificationDetailPath,
  ClarificationFormModal,
  ClarificationPickerModal,
  type TClarificationFormSeed,
} from "@/components/requirement-clarifications";
import { useCustomerRequirementWorkbench } from "@/hooks/store/use-customer-requirement-workbench";
import { useMember } from "@/hooks/store/use-member";
import { useProjectCustomerRequirements } from "@/hooks/store/use-product-requirements";
import { useProject } from "@/hooks/store/use-project";
import { useRequirementChangeRequests } from "@/hooks/store/use-requirement-changes";
import { useUser, useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { RequirementClarificationService } from "@/services/requirement-clarification.service";
import type { TCustomerRequirementAnalysis } from "@/types/customer-requirement";
import { CustomerRequirementCloseModal } from "../close-modal";
import {
  CustomerLifecycleStageBadge,
  customerRequirementDetailPath,
  CustomerRequirementReviewBadge,
  customerRequirementsListPath,
  getDisplayVersionNumber,
} from "../constants";
import { CustomerSubmitReviewModal } from "../modals/customer-submit-review-modal";
import { useCustomerRequirementPermissions } from "../permissions";
import { ChangeStatusBanner } from "./change-status-banner";
import { DetailCardRail } from "./detail-card-rail";
import { LifecyclePanoramicBar } from "./lifecycle-panoramic-bar";
import { SectionAcceptance } from "./section-acceptance";
import { SectionAnalysis } from "./section-analysis";
import { SectionDefinition } from "./section-definition";
import { SectionGovernance, type TGovernanceTab } from "./section-governance";
import { SectionImplementation } from "./section-implementation";

const clarificationService = new RequirementClarificationService();

const escapeHtml = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const TB_SEC_BTN =
  "inline-flex h-8 items-center justify-center rounded-md border border-subtle bg-surface-1 px-3 text-13 font-medium whitespace-nowrap text-primary transition-colors hover:border-strong hover:bg-layer-1-hover disabled:pointer-events-none disabled:opacity-45";

const TB_PRI_BTN =
  "inline-flex h-8 items-center justify-center rounded-md border border-accent-strong bg-accent-primary px-3.5 text-13 font-medium whitespace-nowrap text-on-color transition-colors hover:bg-accent-primary-hover disabled:pointer-events-none disabled:opacity-45";

const TB_ICON_BTN =
  "inline-flex size-8 items-center justify-center rounded-md border border-subtle bg-surface-1 text-secondary transition-colors hover:border-strong hover:bg-layer-1-hover hover:text-primary disabled:pointer-events-none disabled:opacity-40";

/**
 * 项目客户需求全宽详情工作台（52px 顶栏 + 左侧可收起 260px 精简列表 + 右侧流式工作区）。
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
  const { data: currentUser } = useUser();
  const { workspaceUserInfo, allowProjectPermissionKeys } = useUserPermissions();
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
  const clarificationScope = useMemo<TRequirementClarificationScope>(
    () => ({ kind: "project", projectId }),
    [projectId]
  );

  const configStore = useProjectCustomerRequirements({ workspaceSlug, projectId });
  const workbench = useCustomerRequirementWorkbench({
    workspaceSlug,
    projectId,
    requirementId,
  });
  const { requirement, data: wbData } = workbench;

  const [railCollapsed, setRailCollapsed] = useState(false);
  const [filteredRailIds, setFilteredRailIds] = useState<string[]>([]);
  const [govTab, setGovTab] = useState<TGovernanceTab>("diff");
  const [isCloseModalOpen, setIsCloseModalOpen] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);

  const [isClarifCreateOpen, setIsClarifCreateOpen] = useState(false);
  const [isClarifPickerOpen, setIsClarifPickerOpen] = useState(false);
  const [convertingAnalysis, setConvertingAnalysis] = useState<TCustomerRequirementAnalysis | null>(
    null
  );
  const [productCategoryDict, setProductCategoryDict] = useState<TDataDictionary | null>(null);

  const detailScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (detailScrollRef.current) {
      detailScrollRef.current.scrollTop = 0;
    }
  }, [requirementId]);

  useEffect(() => {
    if (!isClarifCreateOpen || productCategoryDict) return;
    let active = true;
    void clarificationService
      .options(workspaceSlug, clarificationScope)
      .then((res) => {
        if (active) setProductCategoryDict(res.product_category);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [clarificationScope, isClarifCreateOpen, productCategoryDict, workspaceSlug]);

  const canEdit = configStore.configuration ? configStore.canEdit : permissions.canEdit;
  const canSubmitReview = configStore.configuration
    ? configStore.canSubmitReview
    : permissions.canSubmit;
  const canCreateClarification = allowProjectPermissionKeys(
    [PERMISSION_KEYS.PROJECT_REQUIREMENT_CREATE],
    workspaceSlug,
    projectId
  );

  const openRequirement = useCallback(
    (nextId: string) => {
      if (nextId === requirementId) return;
      router.push(customerRequirementDetailPath(workspaceSlug, projectId, nextId));
    },
    [projectId, requirementId, router, workspaceSlug]
  );

  const backToList = useCallback(() => {
    router.push(customerRequirementsListPath(workspaceSlug, projectId));
  }, [projectId, router, workspaceSlug]);

  const openChangeRequest = useCallback(
    (changeRequestId: string) =>
      router.push(
        `/${workspaceSlug}/projects/${projectId}/requirements?kind=customer&tab=changes&cr=${changeRequestId}`
      ),
    [projectId, router, workspaceSlug]
  );

  const openClarificationDetail = useCallback(
    (clarifId: string) => {
      router.push(clarificationDetailPath(workspaceSlug, clarificationScope, clarifId));
    },
    [clarificationScope, router, workspaceSlug]
  );

  const changesStore = useRequirementChangeRequests({ workspaceSlug, ownerScope });
  const approvalActions = useRequirementApprovalActions({
    changesStore,
    onSettled: () => {
      void workbench.fetchWorkbench({ silent: true });
      void workbench.fetchRailItems();
    },
  });

  const handleStatusChange = useCallback(
    (nextStatus: TRequirementItemStatus) => {
      if (!requirement) return;
      if (nextStatus === "closed") {
        if (requirement.is_locked) {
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
      void workbench.updateStatus(nextStatus);
    },
    [requirement, workbench]
  );

  const handleConfirmClose = async (payload: TRequirementStatusUpdatePayload) => {
    setIsClosing(true);
    setCloseError(null);
    try {
      await workbench.updateStatus(payload);
      setIsCloseModalOpen(false);
    } catch (error) {
      const err = error as { error?: string; detail?: string } | null;
      setCloseError(err?.error ?? err?.detail ?? "关闭失败，请稍后重试。");
    } finally {
      setIsClosing(false);
    }
  };

  const handleViewDiffs = () => {
    setGovTab("diff");
    setTimeout(() => {
      document
        .getElementById("sec-cr-governance")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 30);
  };

  const handleConvertAnalysisToClarif = (analysis: TCustomerRequirementAnalysis) => {
    setConvertingAnalysis(analysis);
    setIsClarifCreateOpen(true);
  };

  const handleOpenRegularClarif = () => {
    setConvertingAnalysis(null);
    setIsClarifCreateOpen(true);
  };

  const clarificationSeed = useMemo<TClarificationFormSeed | null>(() => {
    if (!requirement) return null;
    const questionParts: string[] = [];
    if (convertingAnalysis) {
      questionParts.push(`<p>${escapeHtml(convertingAnalysis.content)}</p>`);
      if (convertingAnalysis.assumptions?.length) {
        questionParts.push(
          `<p>前提假设：${escapeHtml(convertingAnalysis.assumptions.join("；"))}</p>`
        );
      }
    }
    return {
      modalTitle: convertingAnalysis ? "由需求分析转为需求澄清" : "新建需求澄清",
      originalRequirementHtml: buildOriginalRequirementHtmlFromSource(requirement),
      questionHtml: questionParts.join(""),
      refDoc: requirement.origin_ref?.doc ?? "",
      pageSection: requirement.origin_ref?.section ?? "",
      assigneeId: requirement.assignee_id ?? null,
      customerRequirements: [
        {
          id: requirement.id,
          code: requirement.display_id || requirement.code || "",
          title: requirement.title,
        },
      ],
    };
  }, [convertingAnalysis, requirement]);

  const handleCreateClarification = async (payload: TRequirementClarificationWritePayload) => {
    const created = await clarificationService.create(workspaceSlug, clarificationScope, payload);
    if (convertingAnalysis && created?.id) {
      await workbench.bindAnalysisClarification(convertingAnalysis.id, created.id);
    } else {
      await workbench.fetchWorkbench({ silent: true });
    }
    setConvertingAnalysis(null);
    return created;
  };

  const handleLinkExistingClarifications = async (clarificationIds: string[]) => {
    if (!requirement) return;
    await clarificationService.linkToCustomerRequirement(
      workspaceSlug,
      projectId,
      requirement.id,
      clarificationIds
    );
    await workbench.fetchWorkbench({ silent: true });
    setToast({ type: TOAST_TYPE.SUCCESS, title: `已关联 ${clarificationIds.length} 条需求澄清` });
  };

  const copyLink = useCallback(
    () =>
      void copyUrlToClipboard(
        `${workspaceSlug}/projects/${projectId}/requirements/customer/${requirementId}`
      ).then(() =>
        setToast({ type: TOAST_TYPE.SUCCESS, title: t("requirement_detail.link_copied") })
      ),
    [projectId, requirementId, t, workspaceSlug]
  );

  const navIds = useMemo(() => {
    if (filteredRailIds.length > 0 && filteredRailIds.includes(requirementId)) {
      return filteredRailIds;
    }
    return workbench.railItems.map((r) => r.id);
  }, [filteredRailIds, requirementId, workbench.railItems]);

  const activeNavIndex = navIds.indexOf(requirementId);
  const prevNavId = activeNavIndex > 0 ? navIds[activeNavIndex - 1] : null;
  const nextNavId =
    activeNavIndex >= 0 && activeNavIndex < navIds.length - 1 ? navIds[activeNavIndex + 1] : null;

  if ((workspaceUserInfo && !permissions.canView) || configStore.configuration?.can_view === false) {
    return <NotAuthorizedView section="general" isProjectView className="h-auto" />;
  }

  const projectName = getProjectById(projectId)?.name;
  const effApproval = requirement
    ? (requirement.effective_approval_state ?? requirement.approval_state)
    : "draft";
  const verNum = requirement ? getDisplayVersionNumber(requirement) : 1;
  const pendingCrId = wbData?.pending_change_request?.id ?? requirement?.pending_change_request_id;
  const pendingCrCode = wbData?.pending_change_request
    ? `CR-${String(wbData.pending_change_request.sequence_id).padStart(3, "0")}`
    : "";

  const currentUserLite: IUserLite | null = currentUser
    ? {
        id: currentUser.id,
        first_name: currentUser.first_name ?? "",
        last_name: currentUser.last_name ?? "",
        email: currentUser.email,
        avatar_url: currentUser.avatar_url ?? "",
        display_name: currentUser.display_name ?? currentUser.email ?? "",
      }
    : null;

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

      <ContentWrapper className="flex h-full min-h-0 flex-col overflow-hidden bg-layer-1">
        {/* 52px 专属吸顶操作栏 */}
        <div className="flex h-[52px] shrink-0 items-center justify-between gap-4 border-b border-subtle bg-surface-1 px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <Tooltip tooltipContent={railCollapsed ? "展开需求列表" : "收起需求列表"}>
              <button
                type="button"
                onClick={() => setRailCollapsed((v) => !v)}
                aria-label={railCollapsed ? "展开需求列表" : "收起需求列表"}
                className={
                  railCollapsed
                    ? TB_ICON_BTN
                    : "inline-flex size-8 items-center justify-center rounded-md border border-accent-subtle bg-accent-subtle text-accent-primary transition-colors hover:border-accent-strong"
                }
              >
                <PanelLeft className="size-4" />
              </button>
            </Tooltip>

            <button
              type="button"
              onClick={backToList}
              className="inline-flex h-8 items-center rounded-md px-2 text-13 font-medium whitespace-nowrap text-secondary transition-colors hover:bg-layer-1-hover hover:text-primary"
            >
              客户需求
            </button>

            {requirement && (
              <>
                <span className="text-13 text-placeholder">/</span>
                <span className="font-code text-13 font-semibold whitespace-nowrap text-accent-primary">
                  {requirement.display_id || requirement.code}
                </span>
                <CustomerRequirementReviewBadge status={effApproval} version={verNum} dotSep />
                <CustomerLifecycleStageBadge
                  stage={requirement.lifecycle_stage}
                  closeReasonLabel={requirement.close_reason_detail?.label}
                  className="hidden sm:inline-flex"
                />
              </>
            )}
          </div>

          {requirement && (
            <div className="flex shrink-0 items-center gap-2">
              {canSubmitReview &&
                requirement.status !== "closed" &&
                (effApproval === "draft" ||
                  effApproval === "modified" ||
                  effApproval === "rejected") && (
                  <button
                    type="button"
                    onClick={() => approvalActions.openSubmitModal([requirement.id])}
                    className={TB_PRI_BTN}
                  >
                    提交评审
                  </button>
                )}

              {effApproval === "in_review" && pendingCrId && (
                <>
                  <button
                    type="button"
                    onClick={() => openChangeRequest(pendingCrId)}
                    className={TB_SEC_BTN}
                  >
                    {pendingCrCode ? `查看审批单 · ${pendingCrCode}` : "查看审批单"}
                  </button>
                  {canSubmitReview && requirement.can_withdraw && (
                    <button
                      type="button"
                      disabled={changesStore.isMutating}
                      onClick={() => void approvalActions.withdraw(pendingCrId)}
                      className={TB_SEC_BTN}
                    >
                      撤回评审
                    </button>
                  )}
                </>
              )}

              {canEdit &&
                (requirement.status === "closed" ? (
                  <button
                    type="button"
                    disabled={workbench.isSaving}
                    onClick={() => handleStatusChange("in_progress")}
                    className={TB_SEC_BTN}
                  >
                    重新打开
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleStatusChange("closed")}
                    className={TB_SEC_BTN}
                  >
                    关闭需求
                  </button>
                ))}

              <Tooltip tooltipContent={t("requirement_detail.copy_link")}>
                <button
                  type="button"
                  onClick={copyLink}
                  aria-label={t("requirement_detail.copy_link")}
                  className={TB_ICON_BTN}
                >
                  <CopyLinkIcon className="size-3.5" />
                </button>
              </Tooltip>

              {navIds.length > 0 && (
                <div className="ml-0.5 inline-flex items-center gap-1 text-12 text-tertiary tabular-nums">
                  <button
                    type="button"
                    disabled={!prevNavId}
                    onClick={() => prevNavId && openRequirement(prevNavId)}
                    title="上一条"
                    aria-label="上一条"
                    className={TB_ICON_BTN}
                  >
                    <ChevronUp className="size-4" />
                  </button>
                  <span className="px-1.5 font-code">
                    {activeNavIndex >= 0 ? activeNavIndex + 1 : 1}/{navIds.length}
                  </span>
                  <button
                    type="button"
                    disabled={!nextNavId}
                    onClick={() => nextNavId && openRequirement(nextNavId)}
                    title="下一条"
                    aria-label="下一条"
                    className={TB_ICON_BTN}
                  >
                    <ChevronDown className="size-4" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 主体双栏区 */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <DetailCardRail
            items={workbench.railItems}
            isLoading={workbench.isRailLoading}
            activeRequirementId={requirementId}
            collapsed={railCollapsed}
            onSelect={openRequirement}
            onFilteredIdsChange={setFilteredRailIds}
          />

          <div
            ref={detailScrollRef}
            className="vertical-scrollbar scrollbar-sm min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-6 pt-4 pb-14 2xl:px-8"
          >
            {workbench.isLoading && !requirement ? (
              <div className="w-full space-y-4">
                <Loader className="space-y-4">
                  <Loader.Item height="96px" />
                  <Loader.Item height="280px" />
                  <Loader.Item height="220px" />
                </Loader>
              </div>
            ) : workbench.error || !requirement || !wbData ? (
              <div className="grid h-full place-items-center p-8 text-center">
                <div>
                  <p className="text-13 text-secondary">
                    {workbench.error ?? t("requirement_detail.not_found")}
                  </p>
                  <button
                    type="button"
                    className={TB_SEC_BTN + " mt-3"}
                    onClick={() => void workbench.fetchWorkbench()}
                  >
                    重试
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex w-full flex-col gap-4">
                <LifecyclePanoramicBar
                  requirement={requirement}
                  steps={wbData.lifecycle_steps}
                  canEdit={canEdit}
                  onOverrideStage={(stage) => void workbench.updateLifecycleStage(stage)}
                />

                <ChangeStatusBanner
                  requirement={requirement}
                  baselineDiffs={wbData.baseline_diffs}
                  pendingChangeRequest={wbData.pending_change_request}
                  canEdit={canEdit}
                  canSubmitReview={canSubmitReview}
                  isSaving={workbench.isSaving}
                  onViewDiffs={handleViewDiffs}
                  onDiscardChanges={() => void workbench.discardChanges()}
                  onSubmitReview={() => approvalActions.openSubmitModal([requirement.id])}
                  onOpenChangeRequest={openChangeRequest}
                  onWithdrawReview={
                    canSubmitReview ? (crId) => void approvalActions.withdraw(crId) : undefined
                  }
                />

                <SectionDefinition
                  workspaceSlug={workspaceSlug}
                  projectId={projectId}
                  requirement={requirement}
                  categories={configStore.categories}
                  sources={configStore.sources}
                  stakeholders={configStore.stakeholders}
                  members={projectMembers}
                  canEdit={canEdit}
                  isSaving={workbench.isSaving}
                  onPatch={workbench.patchRequirement}
                  onUpdateModule={workbench.updateModule}
                  onStatusChange={handleStatusChange}
                />

                <SectionAnalysis
                  requirement={requirement}
                  analyses={wbData.analyses}
                  members={projectMembers}
                  currentUser={currentUserLite}
                  canEdit={canEdit}
                  canCreateClarification={canCreateClarification}
                  isSaving={workbench.isSaving}
                  onSaveAnalysis={workbench.saveAnalysis}
                  onDeleteAnalysis={workbench.deleteAnalysis}
                  onConvertToClarification={handleConvertAnalysisToClarif}
                  onOpenClarificationDetail={openClarificationDetail}
                />

                <SectionAcceptance
                  workspaceSlug={workspaceSlug}
                  projectId={projectId}
                  requirement={requirement}
                  items={wbData.acceptance_criteria}
                  canEdit={canEdit}
                  onAdd={workbench.addAcceptanceCriterion}
                  onUpdate={workbench.patchAcceptanceCriterion}
                  onDelete={workbench.removeAcceptanceCriterion}
                />

                <SectionImplementation
                  workspaceSlug={workspaceSlug}
                  projectId={projectId}
                  requirement={requirement}
                  implementation={wbData.implementation}
                  canEdit={canEdit}
                  onLinkDevRequirements={workbench.linkDevRequirements}
                  onUnlinkDevRequirement={workbench.unlinkDevRequirement}
                  onLinkIssues={workbench.linkIssues}
                  onUnlinkIssue={workbench.unlinkIssue}
                  onLinkTestCases={workbench.linkTestCases}
                  onUnlinkTestCase={workbench.unlinkTestCase}
                  onLinkRisks={workbench.linkRisks}
                  onUnlinkRisk={workbench.unlinkRisk}
                  onRefresh={() => void workbench.fetchWorkbench({ silent: true })}
                />

                <SectionGovernance
                  requirement={requirement}
                  activeTab={govTab}
                  onTabChange={setGovTab}
                  baselineDiffs={wbData.baseline_diffs}
                  versions={wbData.versions}
                  clarifications={wbData.clarifications}
                  activities={wbData.activities}
                  canEdit={canEdit}
                  canCreateClarification={canCreateClarification}
                  onCreateClarification={handleOpenRegularClarif}
                  onPickClarification={() => setIsClarifPickerOpen(true)}
                  onOpenClarificationDetail={openClarificationDetail}
                  onUnlinkClarification={workbench.unlinkClarification}
                  onOpenChangeRequest={openChangeRequest}
                />
              </div>
            )}
          </div>
        </div>
      </ContentWrapper>

      <CustomerRequirementCloseModal
        isOpen={isCloseModalOpen}
        requirements={requirement ? [requirement] : []}
        closeReasons={configStore.closeReasons}
        isSubmitting={isClosing}
        error={closeError}
        onClose={() => setIsCloseModalOpen(false)}
        onSubmit={(payload) => void handleConfirmClose(payload)}
      />

      <CustomerSubmitReviewModal
        isOpen={approvalActions.isSubmitModalOpen}
        isSubmitting={changesStore.isMutating}
        memberOptions={projectMembers}
        changeType={approvalActions.pendingChangeType}
        requirementIds={approvalActions.pendingSelection}
        requirements={requirement ? [requirement] : []}
        baselineDiffs={wbData?.baseline_diffs}
        onClose={approvalActions.closeSubmitModal}
        onSubmit={(payload) => void approvalActions.submit(payload)}
      />

      <ClarificationFormModal
        isOpen={isClarifCreateOpen}
        workspaceSlug={workspaceSlug}
        scope={clarificationScope}
        productCategoryDictionary={productCategoryDict}
        initialSeed={clarificationSeed}
        onClose={() => {
          setIsClarifCreateOpen(false);
          setConvertingAnalysis(null);
        }}
        onCreate={handleCreateClarification}
      />

      {requirement && (
        <ClarificationPickerModal
          workspaceSlug={workspaceSlug}
          isOpen={isClarifPickerOpen}
          mode={{
            kind: "customer_requirement",
            projectId,
            customerRequirementId: requirement.id,
          }}
          targetLabel={`${requirement.display_id || ""} ${requirement.title}`.trim()}
          onClose={() => setIsClarifPickerOpen(false)}
          onSubmit={handleLinkExistingClarifications}
          onCreateNew={
            canCreateClarification
              ? () => {
                  setIsClarifPickerOpen(false);
                  handleOpenRegularClarif();
                }
              : undefined
          }
        />
      )}
    </>
  );
});
