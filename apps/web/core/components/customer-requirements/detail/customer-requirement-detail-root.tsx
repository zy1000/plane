import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { MoveDiagonal, Trash2, X } from "lucide-react";
import { Link } from "react-router";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Tooltip } from "@plane/propel/tooltip";
import type { TRequirementModule } from "@plane/types";
import { AlertModalCore, Breadcrumbs, CustomMenu, Loader } from "@plane/ui";
import { cn } from "@plane/utils";
import { triggerFileDownload } from "@/components/risks/attachments/use-risk-upload-queue";
import { RiskAttachments } from "@/components/risks/detail/risk-attachments";
import { MISSING_CLASS, RiskEditActions } from "@/components/risks/detail/risk-detail-fields";
import type { TRiskPeekMode } from "@/components/risks/detail/risk-peek-mode";
import { RiskPeekModeSelect } from "@/components/risks/detail/risk-peek-mode";
import { getDownloadErrorMessage } from "@/helpers/network-zone.helper";
import { useCustomerRequirementDetail } from "@/hooks/store/use-customer-requirement-detail";
import { getCustomerRequirementError } from "@/hooks/store/use-customer-requirements";
import { useUser } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import useKeypress from "@/hooks/use-keypress";
import type {
  TCustomerRequirementDetail,
  TCustomerRequirementOptions,
  TCustomerRequirementStatus,
} from "@/types/customer-requirement";
import { CustomerRequirementCloseModal } from "../close-modal";
import {
  CUSTOMER_REQUIREMENT_HEADER_ACTIONS_ID,
  CUSTOMER_REQUIREMENT_HEADER_TITLE_ID,
  CUSTOMER_REQUIREMENT_STATUS_LABEL,
  CustomerRequirementStatusBadge,
  customerRequirementDetailPath,
  customerRequirementsListPath,
} from "../constants";
import {
  CustomerRequirementRichTextEditor,
  CustomerRequirementRichTextValue,
  areCustomerRequirementUploadsDone,
  discardCustomerRequirementAssetDeletions,
  flushCustomerRequirementAssetDeletions,
} from "../customer-requirement-rich-text";
import { useCustomerRequirementPermissions } from "../permissions";
import { CustomerRequirementReviewDecisionModal } from "../review-decision-modal";
import { CustomerRequirementSubmitReviewModal } from "../submit-review-modal";
import { CustomerRequirementActivityList } from "./customer-requirement-activity";
import { CustomerRequirementCustomFieldsSection } from "./customer-requirement-custom-fields";
import { CustomerRequirementRelations } from "./customer-requirement-relations";
import { CustomerRequirementReviewBanner, CustomerRequirementReviewRecords } from "./customer-requirement-review";
import { CustomerRequirementSidebar } from "./customer-requirement-sidebar";
import { useCustomerRequirementEditSession } from "./use-customer-requirement-edit-session";

/** 标题：查看与编辑同一个盒子，切换时文字不跳；编辑时才出边框 */
const TITLE_CLASS =
  "-mx-2.5 h-10 w-[calc(100%+1.25rem)] min-w-0 rounded-md border border-transparent px-2.5 text-20 leading-snug font-semibold text-primary";

/** 头一行的图标按钮（关闭 / 在新页面中打开 / ⋯），28px 方块 */
const HEAD_ICON_CLASS =
  "grid size-7 place-items-center rounded-md text-tertiary transition hover:bg-layer-2 hover:text-secondary";

const SECTION_TITLE_CLASS = "text-13 font-semibold text-secondary";

/** 挂点是 layout 渲染出来的 DOM 节点，要等挂载后才找得到；不在那个路由下（抽屉里）就是 null */
const useHeaderSlot = (id: string) => {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => setHost(document.getElementById(id)), [id]);
  return host;
};

const CodeAndStatus = ({ detail }: { detail: TCustomerRequirementDetail }) => (
  <span className="flex min-w-0 items-center gap-2.5">
    <span className="shrink-0 font-mono text-13 font-medium text-secondary">{detail.code}</span>
    <CustomerRequirementStatusBadge status={detail.status} />
  </span>
);

const Section = ({ title, required, children }: { title: string; required?: boolean; children: ReactNode }) => (
  <section className="flex flex-col gap-1.5">
    <h4 className={SECTION_TITLE_CLASS}>
      {title}
      {required && <span className="ml-0.5 text-danger-primary">*</span>}
    </h4>
    {children}
  </section>
);

type TTab = "reviews" | "activity";

export type TCustomerRequirementDetailRootProps = {
  /** 抽屉：有头一行（编号 / 状态 / 编辑 / 模式切换 / 关闭）；独立页：这些 portal 到路由顶栏的挂点上 */
  variant: "page" | "drawer";
  workspaceSlug: string;
  projectId: string;
  requirementId: string | null;
  /** 模块树与四本字典：由外层给（列表页本来就有，独立页自己拉） */
  modules: TRequirementModule[];
  modulePathMap: Map<string, string>;
  options: TCustomerRequirementOptions;
  peekMode?: TRiskPeekMode;
  onPeekModeChange?: (mode: TRiskPeekMode) => void;
  onClose?: () => void;
  /** 每次动作成功后回灌给列表；独立页没有列表可同步 */
  onUpdated?: (requirement: TCustomerRequirementDetail) => void;
  /** 删除成功后通知调用方（列表把那一行拿掉并关抽屉）；独立页自己跳回列表 */
  onDeleted?: (requirementId: string) => void;
};

/**
 * 客户需求详情本体。抽屉与独立详情页（/projects/:projectId/requirements/customer/:id）都是它，只差外壳。
 *
 * 布局：头（抽屉才有的一行 + 标题行）、身（左栏正文 + 右栏 320px 属性卡片）。
 * 正文从上到下：评审条、描述、验收标准、附件、「评审记录 | 活动」。
 *
 * 字段改动走「编辑 → 取消 / 保存」会话；状态、评审、附件是动作，即时生效。
 * 已关闭的需求只读（只能改状态把它重新打开）；评审中内容只读，其余字段照常能改。
 */
export const CustomerRequirementDetailRoot = ({
  variant,
  workspaceSlug,
  projectId,
  requirementId,
  modules,
  modulePathMap,
  options,
  peekMode = "side-peek",
  onPeekModeChange,
  onClose,
  onUpdated,
  onDeleted,
}: TCustomerRequirementDetailRootProps) => {
  const router = useAppRouter();
  const { data: currentUser } = useUser();
  const permissions = useCustomerRequirementPermissions(workspaceSlug, projectId);
  const {
    detail,
    reviews,
    activities,
    attachments,
    isLoading,
    isMutating,
    error,
    updateRequirement,
    setStatus,
    submitReview,
    withdrawReview,
    decideReview,
    deleteRequirement,
    uploadAttachment,
    deleteAttachment,
    getAttachmentUrl,
    reloadTrail,
  } = useCustomerRequirementDetail(workspaceSlug, projectId, requirementId);
  const [tab, setTab] = useState<TTab>("reviews");
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [isCloseOpen, setIsCloseOpen] = useState(false);
  const [isSubmitReviewOpen, setIsSubmitReviewOpen] = useState(false);
  const [decision, setDecision] = useState<"approved" | "rejected" | null>(null);
  const isDrawer = variant === "drawer";
  const titleHost = useHeaderSlot(CUSTOMER_REQUIREMENT_HEADER_TITLE_ID);
  const actionsHost = useHeaderSlot(CUSTOMER_REQUIREMENT_HEADER_ACTIONS_ID);
  /** 关联区的选择弹窗、工作项抽屉开着（它们自己处理 Esc） */
  const [isRelationOverlayOpen, setIsRelationOverlayOpen] = useState(false);
  const hasOpenModal =
    isDeleteOpen || isCloseOpen || isSubmitReviewOpen || decision !== null || isRelationOverlayOpen;

  useKeypress("Escape", () => {
    if (isDrawer && onClose && requirementId && !hasOpenModal) onClose();
  });

  const toastError = (err: unknown) =>
    setToast({ type: TOAST_TYPE.ERROR, title: "操作失败", message: getCustomerRequirementError(err) });

  /** 跑一个返回详情的动作：成功回灌列表（可带一句提示），失败弹 toast 并返回 undefined */
  const run = async (action: () => Promise<TCustomerRequirementDetail>, successTitle?: string) => {
    try {
      const next = await action();
      onUpdated?.(next);
      if (successTitle) setToast({ type: TOAST_TYPE.SUCCESS, title: successTitle });
      return next;
    } catch (err) {
      toastError(err);
      return undefined;
    }
  };

  const baseSession = useCustomerRequirementEditSession(detail, options.fields, async (payload) => {
    const next = await run(() => updateRequirement(payload));
    // 编辑时删掉的正文图片，保存成功了才真删
    if (next) {
      void flushCustomerRequirementAssetDeletions(workspaceSlug, projectId, [
        next.description_html,
        next.acceptance_criteria_html,
      ]);
    }
    return next;
  });
  // 开始一次新的编辑、取消编辑：之前记着的「待删图片」都不算数
  const session = {
    ...baseSession,
    start: () => {
      discardCustomerRequirementAssetDeletions();
      baseSession.start();
    },
    cancel: () => {
      discardCustomerRequirementAssetDeletions();
      baseSession.cancel();
    },
  };

  const handleSaveEdit = async () => {
    if (!areCustomerRequirementUploadsDone()) {
      setToast({ type: TOAST_TYPE.WARNING, title: "图片还在上传，稍等一下再保存" });
      return;
    }
    if ((await session.save()) === "invalid") {
      setToast({ type: TOAST_TYPE.ERROR, title: "还有必填项没填" });
    }
  };

  const handleStatusChange = (status: TCustomerRequirementStatus) => {
    if (status === "closed") {
      setIsCloseOpen(true);
      return;
    }
    void run(() => setStatus({ status }), `状态已改为「${CUSTOMER_REQUIREMENT_STATUS_LABEL[status]}」`);
  };

  const handleDelete = async () => {
    if (!requirementId) return;
    try {
      await deleteRequirement();
      setIsDeleteOpen(false);
      setToast({ type: TOAST_TYPE.SUCCESS, title: "已删除" });
      onDeleted?.(requirementId);
      if (!isDrawer) router.push(customerRequirementsListPath(workspaceSlug, projectId));
    } catch (err) {
      toastError(err);
    }
  };

  const handleDownload = async (assetId: string) => {
    try {
      const url = await getAttachmentUrl(assetId);
      if (url) triggerFileDownload(url);
    } catch (err) {
      // 取址被拒（大网下载小网文件是 403 带 error 文案）要提示出来
      setToast({ type: TOAST_TYPE.ERROR, title: "下载失败", message: getDownloadErrorMessage(err, "请稍后重试") });
    }
  };

  // 抽屉关着（requirementId 为空）时什么都不画，外壳的 Transition 已经把面板收起
  if (!requirementId) return null;

  if (error && !detail) {
    return (
      <div className="grid h-full place-items-center px-6 text-center">
        <div>
          <p className="text-14 font-medium text-primary">这条客户需求不存在，或者你没有权限查看</p>
          <p className="mt-1 text-12 text-tertiary">{error}</p>
        </div>
      </div>
    );
  }

  if (isLoading || !detail) {
    return (
      <Loader className="space-y-3 p-6">
        <Loader.Item height="28px" />
        <Loader.Item height="44px" />
        <Loader.Item height="320px" />
      </Loader>
    );
  }

  const isClosed = detail.status === "closed";
  /** 评审中内容只读：标题、描述、验收标准、附件 */
  const isContentLocked = detail.review_status === "in_review";
  const canEditFields = permissions.canEdit && !isClosed;
  const canEditContent = canEditFields && !isContentLocked;
  const { isEditing, value } = session;
  const isEditingContent = isEditing && canEditContent && Boolean(value);

  const detailPath = customerRequirementDetailPath(workspaceSlug, projectId, detail.id);
  const editActions = canEditFields && <RiskEditActions session={session} onSave={() => void handleSaveEdit()} />;
  const moreMenu = permissions.canDelete && (
    <CustomMenu ellipsis closeOnSelect placement="bottom-end" buttonClassName={HEAD_ICON_CLASS} ariaLabel="更多">
      <CustomMenu.MenuItem onClick={() => setIsDeleteOpen(true)}>
        <div className="flex items-center gap-2 text-danger-primary">
          <Trash2 className="size-3.5" />
          <span>删除</span>
        </div>
      </CustomMenu.MenuItem>
    </CustomMenu>
  );

  return (
    <>
      {isDrawer ? (
        /* 头一行：编号 · 状态 在左；编辑（取消 / 保存）· 模式切换 / 在新页面中打开 / ⋯ / 关闭 在右 */
        <div className="flex h-12 shrink-0 items-center gap-1 border-b border-subtle px-4 text-13 text-tertiary">
          <CodeAndStatus detail={detail} />
          <span className="ml-auto flex shrink-0 items-center gap-1 pl-3">
            {editActions && <span className="mr-2 flex">{editActions}</span>}
            {onPeekModeChange && <RiskPeekModeSelect mode={peekMode} onChange={onPeekModeChange} />}
            <Tooltip tooltipContent="在新页面中打开">
              <Link to={detailPath} onClick={onClose} aria-label="在新页面中打开" className={HEAD_ICON_CLASS}>
                <MoveDiagonal className="size-4" />
              </Link>
            </Tooltip>
            {moreMenu}
            <button type="button" onClick={onClose} aria-label="关闭" className={HEAD_ICON_CLASS}>
              <X className="size-4" />
            </button>
          </span>
        </div>
      ) : (
        <>
          {titleHost &&
            createPortal(
              <>
                <Breadcrumbs.Separator />
                <Breadcrumbs.ItemWrapper type="text" isLast label={`${detail.code} ${detail.title}`}>
                  <CodeAndStatus detail={detail} />
                </Breadcrumbs.ItemWrapper>
              </>,
              titleHost
            )}
          {actionsHost &&
            createPortal(
              <>
                {editActions}
                {moreMenu}
              </>,
              actionsHost
            )}
        </>
      )}

      {/* 标题行：20px 加粗；点「编辑」后才变输入框，清空了保存时标红拦下 */}
      <div className="flex shrink-0 items-center border-b border-subtle px-7 py-4">
        {isEditingContent && value ? (
          <input
            value={value.title}
            maxLength={255}
            onChange={(event) => session.patch({ title: event.target.value })}
            aria-label="标题"
            className={cn(
              TITLE_CLASS,
              "border-subtle-1 bg-layer-2 hover:border-strong focus:border-accent-strong focus:outline-none",
              session.isMissing("title") && MISSING_CLASS
            )}
          />
        ) : (
          <h2 className={cn(TITLE_CLASS, "flex items-center truncate")}>{detail.title}</h2>
        )}
      </div>

      {/* 身：正文与属性栏各自滚动。stage-review-drawer-body 借的是 globals.css 里把编辑器正文压到 14px 的那条规则 */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="stage-review-drawer-body flex min-w-0 flex-1 flex-col gap-6 overflow-y-auto px-7 pt-5 pb-8">
          <CustomerRequirementReviewBanner
            detail={detail}
            currentUserId={currentUser?.id}
            canSubmit={permissions.canSubmit}
            isMutating={isMutating}
            onSubmitReview={() => setIsSubmitReviewOpen(true)}
            onWithdraw={() => void run(() => withdrawReview(), "已撤回评审")}
            onDecide={setDecision}
          />

          {isEditing && isContentLocked && (
            <p className="-mt-3 text-12 text-tertiary">
              评审中，标题、描述、验收标准、自定义字段和附件不能修改；其余属性照常可以改。
            </p>
          )}
          {isEditingContent && detail.review_status === "approved" && (
            <p className="-mt-3 text-12 text-warning-primary">
              这条需求已通过评审，修改内容或自定义字段后评审会回到草稿，需要重新提交。
            </p>
          )}

          <Section title="描述" required={isEditingContent}>
            {isEditingContent && value ? (
              <CustomerRequirementRichTextEditor
                editorId={`${detail.id}-description`}
                workspaceSlug={workspaceSlug}
                projectId={projectId}
                value={value.descriptionHtml}
                onChange={(html) => session.patch({ descriptionHtml: html })}
                hasError={session.isMissing("descriptionHtml")}
                tall
              />
            ) : (
              <CustomerRequirementRichTextValue
                editorId={`${detail.id}-description`}
                projectId={projectId}
                value={detail.description_html}
              />
            )}
          </Section>

          <Section title="验收标准">
            {isEditingContent && value ? (
              <CustomerRequirementRichTextEditor
                editorId={`${detail.id}-acceptance`}
                workspaceSlug={workspaceSlug}
                projectId={projectId}
                value={value.acceptanceHtml}
                onChange={(html) => session.patch({ acceptanceHtml: html })}
              />
            ) : (
              <CustomerRequirementRichTextValue
                editorId={`${detail.id}-acceptance`}
                projectId={projectId}
                value={detail.acceptance_criteria_html}
              />
            )}
          </Section>

          <CustomerRequirementCustomFieldsSection
            workspaceSlug={workspaceSlug}
            projectId={projectId}
            requirementId={detail.id}
            fields={options.fields}
            data={isEditingContent && value ? value.data : (detail.data ?? {})}
            readOnly={!isEditingContent}
            getFieldError={session.getCustomFieldError}
            onChange={(nextData) => session.patch({ data: nextData })}
          />

          <div className="flex flex-col">
            <div className="border-t border-subtle pt-2 pb-4">
              <RiskAttachments
                workspaceSlug={workspaceSlug}
                projectId={projectId}
                attachments={attachments}
                editable={canEditContent}
                // 失败要抛回去：上传队列靠它标出哪个文件没传上
                onUpload={(file, onProgress) =>
                  uploadAttachment(file, onProgress).then((next) => {
                    onUpdated?.(next);
                  })
                }
                onDownload={(assetId) => void handleDownload(assetId)}
                onDelete={(assetId) => run(() => deleteAttachment(assetId))}
                getFileURL={getAttachmentUrl}
              />
            </div>

            <div className="border-t border-subtle pt-4 pb-4 empty:hidden">
              <CustomerRequirementRelations
                workspaceSlug={workspaceSlug}
                projectId={projectId}
                requirement={detail}
                editable={permissions.canEdit && detail.status !== "closed"}
                onChanged={reloadTrail}
                onOverlayOpenChange={setIsRelationOverlayOpen}
              />
            </div>

            <div className="flex flex-col gap-3 border-t border-subtle pt-4">
              <div className="flex items-center gap-0.5 self-start rounded-lg bg-layer-1 p-0.5" role="tablist">
                {(
                  [
                    { key: "reviews", label: "评审记录", count: reviews.length },
                    { key: "activity", label: "活动", count: activities.length },
                  ] as { key: TTab; label: string; count: number }[]
                ).map((item) => {
                  const isActive = tab === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setTab(item.key)}
                      className={cn(
                        "flex h-7 items-center gap-1.5 rounded-md px-2.5 text-13 transition",
                        isActive
                          ? "bg-surface-1 font-medium text-primary shadow-raised-100"
                          : "text-tertiary hover:text-secondary"
                      )}
                    >
                      {item.label}
                      <span className={cn("text-12 tabular-nums", isActive ? "text-secondary" : "text-placeholder")}>
                        {item.count}
                      </span>
                    </button>
                  );
                })}
              </div>
              {tab === "reviews" ? (
                <CustomerRequirementReviewRecords reviews={reviews} />
              ) : (
                <CustomerRequirementActivityList activities={activities} />
              )}
            </div>
          </div>
        </div>

        <CustomerRequirementSidebar
          projectId={projectId}
          detail={detail}
          session={session}
          modules={modules}
          modulePathMap={modulePathMap}
          options={options}
          canChangeStatus={permissions.canEdit}
          isMutating={isMutating}
          onStatusChange={handleStatusChange}
        />
      </div>

      <CustomerRequirementSubmitReviewModal
        isOpen={isSubmitReviewOpen}
        projectId={projectId}
        requirements={[detail]}
        isSubmitting={isMutating}
        onClose={() => setIsSubmitReviewOpen(false)}
        onSubmit={(payload) =>
          void run(() => submitReview(payload), "已提交评审").then((next) => {
            if (next) setIsSubmitReviewOpen(false);
          })
        }
      />
      <CustomerRequirementReviewDecisionModal
        isOpen={decision !== null}
        requirement={detail}
        initialDecision={decision ?? "approved"}
        isSubmitting={isMutating}
        onClose={() => setDecision(null)}
        onSubmit={(payload) => {
          // 带上我看到的这一轮：提交人撤回重提过的话后端会拒绝，不会把结论算到新一轮上
          const reviewId = detail.current_review?.id;
          if (!reviewId) return;
          void run(() => decideReview({ ...payload, review_id: reviewId }), "评审结论已提交").then((next) => {
            if (next) setDecision(null);
          });
        }}
      />
      <CustomerRequirementCloseModal
        isOpen={isCloseOpen}
        requirements={[detail]}
        closeReasons={options.close_reason}
        isSubmitting={isMutating}
        onClose={() => setIsCloseOpen(false)}
        onSubmit={(payload) =>
          void run(() => setStatus(payload), "需求已关闭").then((next) => {
            if (next) setIsCloseOpen(false);
          })
        }
      />
      <AlertModalCore
        isOpen={isDeleteOpen}
        handleClose={() => setIsDeleteOpen(false)}
        handleSubmit={() => void handleDelete()}
        isSubmitting={isMutating}
        title="删除客户需求"
        content={
          <>
            确定删除「<span className="font-semibold text-primary">{detail.code} {detail.title}</span>
            」吗？删除后不能恢复，编号也不会再用。
          </>
        }
        primaryButtonText={{ loading: "删除中", default: "删除" }}
        secondaryButtonText="取消"
      />
    </>
  );
};
