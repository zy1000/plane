"use client";

import { useCallback, useMemo } from "react";
import { observer } from "mobx-react";
import { Link, useParams } from "react-router";
import { useTranslation } from "@plane/i18n";
import { IconButton } from "@plane/propel/icon-button";
import { CopyLinkIcon } from "@plane/propel/icons";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Tooltip } from "@plane/propel/tooltip";
import { Header, Loader } from "@plane/ui";
import { cn, copyUrlToClipboard } from "@plane/utils";
import { AppHeader } from "@/components/core/app-header";
import { DetailRecordNavigator } from "@/components/common/detail-record-navigator";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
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
import { useProductRequirements } from "@/hooks/store/use-product-requirements";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useRequirementChangeRequests } from "@/hooks/store/use-requirement-changes";
import { useAppRouter } from "@/hooks/use-app-router";
import { useStandaloneRecordNavigation } from "@/hooks/use-detail-record-navigation";
import { detailNavKeys } from "@/lib/detail-nav-context";
import { adjacentRecordService } from "@/services/adjacent-record.service";
import { SubmitReviewModal } from "./approval/submit-review-modal";
import { useRequirementApprovalActions } from "./approval/use-requirement-approval-actions";

/**
 * 需求详情整页。
 *
 * 与抽屉共用 RequirementDetailContent，差别在版式：主列铺满、属性从横条挪进右栏、
 * 审批动作提到标题行右侧、关联区与工作项详情同一套（操作条 + 有内容才出折叠块）、历史区左右分栏。
 * 深链进来时网格没加载过，行数据由 useRequirementDetail 自己按 id 取。
 */
export const ProductRequirementDetailPage = observer(function ProductRequirementDetailPage() {
  const { t } = useTranslation();
  const router = useAppRouter();
  const { workspaceSlug, productId, requirementId } = useParams();
  const slug = workspaceSlug ?? "";
  const product = productId ?? "";

  const store = useProductRequirements({ workspaceSlug, productId });
  const detail = useRequirementDetail({
    workspaceSlug: slug,
    productId: product,
    requirementId: requirementId ?? null,
  });
  const { requirement } = detail;

  const requirementType = useMemo(
    () => store.requirementTypes.find((item) => item.id === requirement?.requirement_type_id) ?? null,
    [requirement?.requirement_type_id, store.requirementTypes]
  );
  /** 能不能改需求条目（页面级写权限）；内容还要看这一行在不在评审中 / 有没有关闭 */
  const canEdit = store.canEdit;
  const isEditable = canEditRequirementContent(requirement, canEdit);
  /**
   * 内容走「编辑 → 保存 / 取消」会话：正文与右栏拿到的是叠加了草稿的行与暂存用的回调，保存时
   * 内容并成一次 PATCH、状态 / 模块各走旁路接口。评审中 / 已关闭进不了编辑态时状态 / 模块直通
   * （重开靠它）。附件 / 所属项目不进会话。真实回调只看页面级写权限。
   */
  const session = useRequirementEditSession({
    requirement,
    enabled: isEditable,
    onPatch: detail.submitPatch,
    // 从产品集引用的行整条只读（状态、模块都归产品集），同抽屉
    onStatusChange: canEdit && !requirement?.is_reference ? detail.updateStatus : undefined,
    onModuleChange: canEdit && !requirement?.is_reference ? detail.updateModule : undefined,
  });
  const contentReadOnly = !(isEditable && session.isEditing);
  const onStatusChange = session.onStatusChange;
  const onModuleChange = session.onModuleChange;

  const knownRows = useMemo(
    () => (requirement ? [requirement, ...detail.children] : []),
    [detail.children, requirement]
  );
  const parentTitles = useRequirementTitles({
    workspaceSlug: slug,
    entityKind: "product",
    entityId: product,
    knownRows,
    parentIds: detail.parentIds,
  });
  const resolveParentTitle = useCallback((parentId: string) => parentTitles[parentId], [parentTitles]);

  const openRequirement = useCallback(
    (nextId: string) => router.push(`/${slug}/products/${product}/requirements/${nextId}`),
    [product, router, slug]
  );

  /** 详情页也要能推动评审 —— 与网格行菜单是同一套动作的两个入口 */
  const changesStore = useRequirementChangeRequests({ workspaceSlug, productId });
  const approvalActions = useRequirementApprovalActions({
    changesStore,
    onSettled: () => void detail.refresh(),
  });
  const openChangeRequest = useCallback(
    (changeRequestId: string) =>
      router.push(`/${slug}/products/${product}/requirements?tab=changes&cr=${changeRequestId}`),
    [product, router, slug]
  );
  /** 与抽屉的复制链接同一条路径：整页地址本身就是分享链接 */
  const copyLink = useCallback(
    () =>
      void copyUrlToClipboard(`${slug}/products/${product}/requirements/${requirementId ?? ""}`).then(() =>
        setToast({ type: TOAST_TYPE.SUCCESS, title: t("requirement_detail.link_copied") })
      ),
    [product, requirementId, slug, t]
  );

  const { isPeekOpen } = useIssueDetail();
  const recordNav = useStandaloneRecordNavigation({
    contextKey: slug && product ? detailNavKeys.productRequirement(slug, product) : null,
    activeId: requirementId,
    enabled: Boolean(slug && product && requirementId),
    fetchAdjacent: () => adjacentRecordService.getProductRequirementAdjacent(slug, product, requirementId!),
    onSelect: (target) => openRequirement(target.id),
  });

  return (
    <>
      <PageHead title={requirement?.title || t("requirement_detail.untitled")} />
      <AppHeader
        header={
          <Header className="min-w-0">
            <Header.LeftItem className="max-w-none min-w-0 flex-nowrap gap-2">
              <Link
                to={`/${slug}/products/${product}/requirements`}
                className="shrink-0 text-13 text-secondary hover:text-primary"
              >
                {t("workspace_products.navigation.requirements")}
              </Link>
              <span className="shrink-0 text-13 text-tertiary">/</span>
              <RequirementIdentifier
                displayId={requirement?.display_id}
                sourceDisplayId={requirement?.source_display_id}
                size="sm"
                enableClickToCopy
              />
            </Header.LeftItem>
            <Header.RightItem className="shrink-0">
              <DetailRecordNavigator
                controller={recordNav}
                showDivider={false}
                hasUnsavedChanges={session.isEditing && session.hasChanges}
                onDiscardChanges={session.cancel}
                isActive={!isPeekOpen}
              />
            </Header.RightItem>
          </Header>
        }
      />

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
            {/* 主列从左铺到右栏，大屏也不再封顶，避免描述编辑器右侧空出一条 */}
            <div className="vertical-scrollbar scrollbar-sm h-full min-w-0 flex-1 overflow-y-auto px-6 py-6 md:px-10 md:py-7">
              <div className="w-full">
                <RequirementDetailContent
                  workspaceSlug={slug}
                  productId={product}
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
                  onOpenRequirement={openRequirement}
                  onRolledBack={() => {
                    void detail.refresh();
                    void detail.refreshTrail();
                  }}
                  headerActions={
                    <>
                      <RequirementEditModeActions session={session} canEdit={isEditable} />
                      {/* 推动评审的入口放在标题右侧 —— 页面级动作不该藏在右栏里；编辑中先保存再提交评审 */}
                      <div
                        className={cn(
                          "flex items-center gap-2",
                          session.isEditing && "pointer-events-none opacity-50"
                        )}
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
                      <Tooltip tooltipContent={t("requirement_detail.copy_link")}>
                        <IconButton
                          variant="secondary"
                          size="lg"
                          icon={CopyLinkIcon}
                          aria-label={t("requirement_detail.copy_link")}
                          onClick={copyLink}
                        />
                      </Tooltip>
                    </>
                  }
                  /* 关联不是内容、不走评审：拆分 / 关联 / 解除只看页面级写权限；新建澄清单独校验创建权 */
                  relations={{ canManage: canEdit, canCreate: store.canCreate, onChanged: () => void detail.refresh() }}
                />
                {/* 窄屏没有右栏，属性回落到主列底部 —— 与工作项详情同款处理 */}
                <div className="mt-8 border-t border-subtle pt-6 lg:hidden">
                  <RequirementDetailProperties
                    requirement={session.requirement ?? requirement}
                    requirementTypeName={requirementType?.name ?? null}
                    builtinLayout={requirementType?.builtin_fields ?? null}
                    readOnly={contentReadOnly}
                    canEdit={canEdit}
                    workspaceSlug={slug}
                    productId={product}
                    resolveParentTitle={resolveParentTitle}
                    onPatch={session.onPatch}
                    onStatusChange={onStatusChange}
                    onModuleChange={onModuleChange}
                    onProjectsChanged={() => void detail.refresh()}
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
                workspaceSlug={slug}
                productId={product}
                resolveParentTitle={resolveParentTitle}
                onPatch={session.onPatch}
                onStatusChange={onStatusChange}
                onModuleChange={onModuleChange}
                onProjectsChanged={() => void detail.refresh()}
              />
            </div>
          </div>
        )}
      </ContentWrapper>

      <SubmitReviewModal
        isOpen={approvalActions.isSubmitModalOpen}
        isSubmitting={changesStore.isMutating}
        workspaceSlug={workspaceSlug}
        productId={productId}
        requirementIds={approvalActions.pendingSelection}
        requirements={requirement ? [requirement] : []}
        onClose={approvalActions.closeSubmitModal}
        onSubmit={(payload) => void approvalActions.submit(payload)}
      />
    </>
  );
});
