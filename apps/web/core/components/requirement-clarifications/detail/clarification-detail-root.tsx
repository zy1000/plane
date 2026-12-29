import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { FileText, Link2, Link2Off, MoveDiagonal, Paperclip, Trash2, UserRound, X } from "lucide-react";
import { Link } from "react-router";
import { observer } from "mobx-react";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Tooltip } from "@plane/propel/tooltip";
import type {
  TDataDictionary,
  TRequirementClarificationDetail,
  TRequirementClarificationScope,
  TRequirementClarificationStatus,
  TRequirementClarificationWritePayload,
  TRiskAttachment,
} from "@plane/types";
import { AlertModalCore, CustomMenu, CustomSelect, Loader } from "@plane/ui";
import { cn, renderFormattedDateTime, renderFormattedPayloadDate } from "@plane/utils";
import { useAttachmentSectionToggle } from "@/components/common/custom-attachment";
import { DetailRecordNavigator } from "@/components/common/detail-record-navigator";
import {
  MemberValueButton,
  PROPERTY_VALUE_CLASS,
  PropertyRailGroup,
  PropertyRailRow,
} from "@/components/common/form-modal";
import { customerRequirementDetailPath } from "@/components/customer-requirements/constants";
import { DateDropdown } from "@/components/dropdowns/date";
import { DictionaryMultiItemSelect } from "@/components/dropdowns/dictionary-multi-item-select";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { IssueDetailWidgetButton } from "@/components/issues/issue-detail-widgets/widget-button";
import { RequirementRelationCollapsible } from "@/components/requirements/requirement-detail/requirement-relation-collapsible";
import { triggerFileDownload } from "@/components/risks/attachments/use-risk-upload-queue";
import { RiskAttachments } from "@/components/risks/detail/risk-attachments";
import { RiskEditActions } from "@/components/risks/detail/risk-detail-fields";
import type { TRiskPeekMode } from "@/components/risks/detail/risk-peek-mode";
import { RiskPeekModeSelect } from "@/components/risks/detail/risk-peek-mode";
import { getDownloadErrorMessage } from "@/helpers/network-zone.helper";
import { useRequirementClarificationDetail } from "@/hooks/store/use-requirement-clarification-detail";
import { getClarificationError } from "@/hooks/store/use-requirement-clarifications";
import { useAppRouter } from "@/hooks/use-app-router";
import type { TDetailRecordNavController } from "@/hooks/use-detail-record-navigation";
import { useStandaloneRecordNavigation } from "@/hooks/use-detail-record-navigation";
import useKeypress from "@/hooks/use-keypress";
import { detailNavKeys } from "@/lib/detail-nav-context";
import { adjacentRecordService } from "@/services/adjacent-record.service";
import { RequirementClarificationService } from "@/services/requirement-clarification.service";
import {
  ClarificationRequirementPickerModal,
  type TClarificationRequirementSelection,
} from "../clarification-requirement-picker-modal";
import {
  ClarificationRichTextEditor,
  ClarificationRichTextValue,
  areClarificationUploadsDone,
  flushClarificationAssetDeletions,
  isClarificationHtmlEmpty,
} from "../clarification-rich-text";
import {
  CLARIFICATION_FIELD_LABELS,
  CLARIFICATION_HEADER_ACTIONS_ID,
  CLARIFICATION_HEADER_TITLE_ID,
  CLARIFICATION_STATUSES,
  CLARIFICATION_STATUS_LABEL,
  ClarificationStatusBadge,
  clarificationDetailPath,
} from "../constants";
import { ClarificationActivityTimeline } from "./clarification-activity-timeline";
import { useClarificationEditSession } from "./use-clarification-edit-session";

const service = new RequirementClarificationService();

const HEAD_ICON_CLASS =
  "grid size-7 place-items-center rounded-md text-tertiary transition hover:bg-layer-2 hover:text-secondary";
const WIDGET_GROUP_LAYOUT =
  "inline-flex w-fit max-w-full flex-nowrap items-stretch self-start divide-x divide-subtle overflow-hidden rounded-md border border-subtle bg-layer-1 shadow-raised-100";
const WIDGET_GROUP_TRIGGER_CLASS =
  "inline-flex h-7 w-auto min-w-0 items-center justify-center gap-1 rounded-none !border-0 !bg-transparent !px-2 text-secondary !shadow-none hover:bg-layer-2-hover";
const RAIL_ROW_CLASS = "min-h-9 grid-cols-[152px_minmax(0,1fr)]";

const useHeaderSlot = (id: string) => {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => setHost(document.getElementById(id)), [id]);
  return host;
};

const Section = ({ title, required, children }: { title: string; required?: boolean; children: ReactNode }) => (
  <section className="flex flex-col gap-1.5">
    <h4 className="text-13 font-semibold text-secondary">
      {title}
      {required && <span className="ml-0.5 text-danger-primary">*</span>}
    </h4>
    {children}
  </section>
);

export type TClarificationDetailRootProps = {
  variant: "drawer" | "page";
  workspaceSlug: string;
  scope: TRequirementClarificationScope;
  clarificationId: string | undefined;
  productCategoryDictionary: TDataDictionary | null;
  canEdit: boolean;
  canDelete: boolean;
  initialEditing?: boolean;
  peekMode?: TRiskPeekMode;
  onPeekModeChange?: (mode: TRiskPeekMode) => void;
  onClose?: () => void;
  onUpdated?: (detail: TRequirementClarificationDetail) => void;
  onDeleted?: (id: string) => void;
  recordNavigation?: TDetailRecordNavController | null;
};

export const ClarificationDetailRoot = observer(function ClarificationDetailRoot(props: TClarificationDetailRootProps) {
  const {
    variant,
    workspaceSlug,
    scope,
    clarificationId,
    productCategoryDictionary,
    canEdit,
    canDelete,
    initialEditing = false,
    peekMode = "side-peek",
    onPeekModeChange,
    onClose,
    onUpdated,
    onDeleted,
    recordNavigation,
  } = props;

  const router = useAppRouter();
  const projectId = scope.kind === "project" ? scope.projectId : undefined;
  const scopeId = scope.kind === "project" ? scope.projectId : scope.productId;
  const navContextKey =
    workspaceSlug && scopeId ? detailNavKeys.clarification(workspaceSlug, scope.kind, scopeId) : null;

  const standaloneNav = useStandaloneRecordNavigation({
    contextKey: navContextKey,
    activeId: clarificationId,
    enabled: variant === "page" && Boolean(workspaceSlug && scopeId && clarificationId),
    fetchAdjacent: () =>
      adjacentRecordService.getClarificationAdjacent(workspaceSlug, { kind: scope.kind, id: scopeId }, clarificationId!),
    onSelect: (target) => router.push(clarificationDetailPath(workspaceSlug, scope, target.id)),
  });

  const activeNav = variant === "drawer" ? recordNavigation : standaloneNav;

  const {
    detail,
    isLoading,
    isSaving,
    error,
    reload,
    update,
    linkDevRequirements,
    unlinkDevRequirement,
    linkCustomerRequirements,
    unlinkCustomerRequirement,
  } = useRequirementClarificationDetail(workspaceSlug, scope, clarificationId);

  const editSession = useClarificationEditSession(detail);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isReqPickerOpen, setIsReqPickerOpen] = useState(false);
  const [hasActiveAttachmentUploads, setHasActiveAttachmentUploads] = useState(false);
  const [isAttachmentsCollapsibleOpen, setIsAttachmentsCollapsibleOpen] = useState(true);

  const currentClarificationEntityId = detail?.id ?? "";
  const {
    shouldShowSection: shouldShowAttachments,
    sectionRef: attachmentSectionRef,
    panelRef: attachmentPanelRef,
    handleActionClick: handleAttachmentActionClick,
  } = useAttachmentSectionToggle({
    entityId: currentClarificationEntityId,
    attachmentsCount: detail?.attachments.length ?? 0,
    hasUploads: hasActiveAttachmentUploads,
    disabled: !canEdit,
    isCollapsibleOpen: isAttachmentsCollapsibleOpen,
    setCollapsibleOpen: setIsAttachmentsCollapsibleOpen,
  });
  useEffect(() => {
    setIsAttachmentsCollapsibleOpen(true);
    setHasActiveAttachmentUploads(false);
  }, [currentClarificationEntityId]);

  const titleSlot = useHeaderSlot(CLARIFICATION_HEADER_TITLE_ID);
  const actionsSlot = useHeaderSlot(CLARIFICATION_HEADER_ACTIONS_ID);

  useEffect(() => {
    if (initialEditing && canEdit && detail && !editSession.isEditing) {
      editSession.start();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialEditing, detail?.id, canEdit]);

  const hasSubOverlay = isDeleteOpen || isReqPickerOpen;
  useKeypress("Escape", () => {
    if (variant !== "drawer" || hasSubOverlay) return;
    if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
    if (editSession.isEditing) editSession.cancel();
    else onClose?.();
  });

  const handleSaveEdit = async () => {
    if (!detail || !editSession.draft) return;
    if (isClarificationHtmlEmpty(editSession.draft.question_html)) {
      setToast({ type: TOAST_TYPE.ERROR, title: "问题不能为空" });
      return;
    }
    if (!areClarificationUploadsDone()) {
      setToast({ type: TOAST_TYPE.WARNING, title: "富文本内仍有图片正在上传，请稍候" });
      return;
    }
    const payload = editSession.buildDiffPayload();
    if (!payload || Object.keys(payload).length === 0) {
      editSession.cancel();
      return;
    }
    try {
      const updated = await update(payload);
      await flushClarificationAssetDeletions(workspaceSlug, scope, [
        updated.original_requirement_html,
        updated.question_html,
        updated.answer_html,
      ]);
      editSession.cancel();
      onUpdated?.(updated);
      setToast({ type: TOAST_TYPE.SUCCESS, title: "已保存修改" });
    } catch (err) {
      setToast({ type: TOAST_TYPE.ERROR, title: "保存失败", message: getClarificationError(err) });
    }
  };

  const handleInstantPatch = async (payload: TRequirementClarificationWritePayload) => {
    try {
      const updated = await update(payload);
      onUpdated?.(updated);
    } catch (err) {
      setToast({ type: TOAST_TYPE.ERROR, title: "更新失败", message: getClarificationError(err) });
    }
  };

  const handleDelete = async () => {
    if (!detail) return;
    setIsDeleting(true);
    try {
      await service.destroy(workspaceSlug, scope, detail.id);
      setToast({ type: TOAST_TYPE.SUCCESS, title: `已删除 ${detail.code}` });
      setIsDeleteOpen(false);
      onDeleted?.(detail.id);
      onClose?.();
    } catch (err) {
      setToast({ type: TOAST_TYPE.ERROR, title: "删除失败", message: getClarificationError(err) });
    } finally {
      setIsDeleting(false);
    }
  };

  const renderActions = () => {
    if (!detail) return null;
    return (
      <div className="flex items-center gap-1.5">
        {canEdit && (
          <RiskEditActions
            session={{
              isEditing: editSession.isEditing,
              isSaving,
              start: editSession.start,
              cancel: editSession.cancel,
            }}
            onSave={() => void handleSaveEdit()}
          />
        )}
        {variant === "drawer" && (
          <Tooltip tooltipContent="在新页面中打开">
            <Link
              to={clarificationDetailPath(workspaceSlug, scope, detail.id)}
              onClick={() => {
                if (navContextKey) recordNavigation?.persistForFullPage?.(navContextKey);
                // 不要在这里调用 onClose：列表页的 ?rq= 同步副作用会触发 setSearchParams(replace)，覆盖 Link 正在进行的路由跳转；跳转后抽屉会随列表页卸载自动关闭
              }}
              className={HEAD_ICON_CLASS}
              aria-label="在新页面中打开"
            >
              <MoveDiagonal className="size-3.5" />
            </Link>
          </Tooltip>
        )}
        {variant === "drawer" && onPeekModeChange && (
          <RiskPeekModeSelect mode={peekMode} onChange={onPeekModeChange} />
        )}
        {canDelete && (
          <CustomMenu placement="bottom-end" closeOnSelect ellipsis>
            <CustomMenu.MenuItem onClick={() => setIsDeleteOpen(true)} className="text-danger-primary">
              <span className="flex items-center gap-2">
                <Trash2 className="size-3.5" />
                删除需求澄清
              </span>
            </CustomMenu.MenuItem>
          </CustomMenu>
        )}
        <DetailRecordNavigator
          controller={activeNav}
          hasUnsavedChanges={editSession.isDirty}
          onDiscardChanges={editSession.cancel}
          isActive={!hasSubOverlay}
        />
        {variant === "drawer" && onClose && (
          <button type="button" onClick={onClose} className={HEAD_ICON_CLASS} aria-label="关闭">
            <X className="size-4" />
          </button>
        )}
      </div>
    );
  };

  const codeAndStatus = detail ? (
    <span className="flex min-w-0 items-center gap-2.5">
      <span className="font-mono shrink-0 text-13 font-medium text-secondary">{detail.code}</span>
      <ClarificationStatusBadge status={detail.status} />
    </span>
  ) : null;

  const isPortalPage = variant === "page" && Boolean(titleSlot && actionsSlot);

  // 抽屉关闭过渡期 clarificationId 已清空，直接返回 null，防止闪现错误态
  if (!clarificationId) return null;

  if (isLoading || (!error && (!detail || detail.id !== clarificationId))) {
    return (
      <div className="flex h-full flex-1 flex-col p-6">
        <Loader className="space-y-4">
          <Loader.Item height="32px" width="40%" />
          <Loader.Item height="120px" />
          <Loader.Item height="120px" />
        </Loader>
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="flex h-full flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="text-14 font-medium text-primary">{error ?? "需求澄清不存在或无权查看"}</p>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-lg border border-strong px-3 text-13 text-secondary hover:bg-layer-1"
          >
            关闭
          </button>
        )}
      </div>
    );
  }

  const mappedAttachments: TRiskAttachment[] = detail.attachments.map((att) => ({
    id: att.id,
    name: att.name,
    description: att.description ?? "",
    size: att.size,
    type: att.type,
    is_uploaded: att.is_uploaded,
    can_download: att.can_download,
    created_at: att.created_at,
    updated_at: att.updated_at ?? att.created_at,
    created_by_id: att.created_by_id,
    created_by_name: att.created_by_name,
    created_by_detail: att.created_by_detail,
  }));

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-surface-1">
      {isPortalPage ? (
        <>
          {titleSlot && createPortal(codeAndStatus, titleSlot)}
          {actionsSlot && createPortal(renderActions(), actionsSlot)}
        </>
      ) : (
        <div className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-subtle px-5">
          {codeAndStatus}
          {renderActions()}
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* 左主内容区 */}
        <div className="flex min-w-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-5">
          <Section title={CLARIFICATION_FIELD_LABELS.original_requirement}>
            {editSession.isEditing && editSession.draft ? (
              <ClarificationRichTextEditor
                editorId={`detail-orig-${detail.id}`}
                workspaceSlug={workspaceSlug}
                scope={scope}
                value={editSession.draft.original_requirement_html}
                onChange={(html) => editSession.patchDraft({ original_requirement_html: html })}
                minHeightClassName="min-h-[120px]"
              />
            ) : (
              <div className="rounded-lg border border-subtle bg-layer-1 px-3.5 py-2.5">
                <ClarificationRichTextValue
                  editorId={`view-orig-${detail.id}`}
                  projectId={projectId}
                  value={detail.original_requirement_html}
                />
              </div>
            )}
          </Section>

          <Section title={CLARIFICATION_FIELD_LABELS.question} required={editSession.isEditing}>
            {editSession.isEditing && editSession.draft ? (
              <ClarificationRichTextEditor
                editorId={`detail-q-${detail.id}`}
                workspaceSlug={workspaceSlug}
                scope={scope}
                value={editSession.draft.question_html}
                onChange={(html) => editSession.patchDraft({ question_html: html })}
                minHeightClassName="min-h-[120px]"
              />
            ) : (
              <div className="rounded-lg border border-subtle bg-layer-1 px-3.5 py-2.5">
                <ClarificationRichTextValue
                  editorId={`view-q-${detail.id}`}
                  projectId={projectId}
                  value={detail.question_html}
                />
              </div>
            )}
          </Section>

          <Section title={CLARIFICATION_FIELD_LABELS.answer}>
            {editSession.isEditing && editSession.draft ? (
              <ClarificationRichTextEditor
                editorId={`detail-a-${detail.id}`}
                workspaceSlug={workspaceSlug}
                scope={scope}
                value={editSession.draft.answer_html}
                onChange={(html) => editSession.patchDraft({ answer_html: html })}
                minHeightClassName="min-h-[110px]"
              />
            ) : (
              <div className="rounded-lg border border-subtle bg-layer-1 px-3.5 py-2.5">
                <ClarificationRichTextValue
                  editorId={`view-a-${detail.id}`}
                  projectId={projectId}
                  value={detail.answer_html}
                  emptyLabel="暂无回复"
                />
              </div>
            )}
          </Section>

          <Section title={CLARIFICATION_FIELD_LABELS.remark}>
            {editSession.isEditing && editSession.draft ? (
              <textarea
                rows={2}
                value={editSession.draft.remark}
                onChange={(e) => editSession.patchDraft({ remark: e.target.value })}
                placeholder="请输入备注"
                className="w-full rounded-md border border-subtle-1 bg-layer-2 px-3 py-2 text-13 text-primary outline-none placeholder:text-placeholder focus:border-accent-strong"
              />
            ) : (
              <p className={cn("text-14 leading-relaxed whitespace-pre-wrap", detail.remark ? "text-primary" : "text-placeholder")}>
                {detail.remark || "暂无备注"}
              </p>
            )}
          </Section>

          {/* 关联与附件区：顶部快捷按钮条 + 按需展开的关联列表与附件面板（0 附件默认隐藏） */}
          <div className="flex flex-col gap-3">
            {canEdit && (
              <div className={WIDGET_GROUP_LAYOUT} role="group" aria-label="关联与附件操作">
                <div className="flex min-w-0 shrink-0 items-stretch">
                  <Tooltip tooltipContent="关联需求" position="top" openDelay={200}>
                    <div className="inline-flex h-full items-stretch">
                      <IssueDetailWidgetButton
                        title="关联需求"
                        showLabel={false}
                        variant="ghost"
                        className={WIDGET_GROUP_TRIGGER_CLASS}
                        icon={<Link2 className="size-3.5 shrink-0" strokeWidth={2} />}
                        onClick={() => setIsReqPickerOpen(true)}
                      />
                    </div>
                  </Tooltip>
                </div>
                <div className="flex min-w-0 shrink-0 items-stretch">
                  <Tooltip tooltipContent="上传附件" position="top" openDelay={200}>
                    <div className="inline-flex h-full items-stretch">
                      <IssueDetailWidgetButton
                        title="上传附件"
                        showLabel={false}
                        variant="ghost"
                        className={WIDGET_GROUP_TRIGGER_CLASS}
                        icon={<Paperclip className="size-3.5 shrink-0" strokeWidth={2} />}
                        onClick={handleAttachmentActionClick}
                      />
                    </div>
                  </Tooltip>
                </div>
              </div>
            )}

            {shouldShowAttachments && (
              <RiskAttachments
                workspaceSlug={workspaceSlug}
                projectId={projectId ?? ""}
                attachments={mappedAttachments}
                editable={canEdit}
                isOpen={isAttachmentsCollapsibleOpen}
                onOpenChange={setIsAttachmentsCollapsibleOpen}
                sectionRef={attachmentSectionRef}
                panelRef={attachmentPanelRef}
                onActiveUploadsChange={setHasActiveAttachmentUploads}
                onUpload={async (file, onProgress) => {
                  await service.uploadAttachment(workspaceSlug, scope, detail.id, file, onProgress);
                }}
                onBatchComplete={async () => {
                  const refreshed = await reload({ silent: true });
                  if (refreshed) onUpdated?.(refreshed);
                }}
                onUpdateMeta={async (assetId, patch) => {
                  await service.updateAttachmentMetadata(workspaceSlug, scope, detail.id, assetId, patch);
                  const refreshed = await reload({ silent: true });
                  if (refreshed) onUpdated?.(refreshed);
                }}
                onDownload={async (assetId) => {
                  try {
                    const { download_url } = await service.getAttachmentDownloadUrl(workspaceSlug, scope, detail.id, assetId);
                    triggerFileDownload(download_url);
                  } catch (err) {
                    setToast({
                      type: TOAST_TYPE.ERROR,
                      title: "下载失败",
                      message: getDownloadErrorMessage(err, "下载失败，请稍后重试"),
                    });
                  }
                }}
                onDelete={async (assetId) => {
                  await service.deleteAttachment(workspaceSlug, scope, detail.id, assetId);
                  const refreshed = await reload({ silent: true });
                  if (refreshed) onUpdated?.(refreshed);
                }}
                getFileURL={async (assetId) => {
                  const { download_url } = await service.getAttachmentDownloadUrl(workspaceSlug, scope, detail.id, assetId);
                  return download_url;
                }}
              />
            )}

            {detail.dev_requirements.length > 0 && (
              <RequirementRelationCollapsible title="研发需求" icon={FileText} count={detail.dev_requirements.length}>
                <div className="pb-1">
                  {detail.dev_requirements.map((req) => (
                    <div
                      key={req.id}
                      className="group relative flex min-h-10 w-full items-center py-1 pr-2 pl-6 transition-colors hover:bg-surface-2"
                    >
                      <Link
                        to={
                          req.product_id
                            ? `/${workspaceSlug}/products/${req.product_id}/requirements/${req.id}`
                            : "#"
                        }
                        className="flex min-w-0 flex-1 items-center gap-3 hover:text-accent-primary"
                      >
                        <span className="font-mono shrink-0 text-12 font-medium text-tertiary">{req.display_id}</span>
                        <span className="truncate text-13 text-primary">{req.title}</span>
                      </Link>
                      {canEdit && (
                        <Tooltip tooltipContent="取消关联">
                          <button
                            type="button"
                            aria-label="取消关联"
                            onClick={async () => {
                              try {
                                const refreshed = await unlinkDevRequirement(req.id);
                                if (refreshed) onUpdated?.(refreshed);
                                setToast({ type: TOAST_TYPE.SUCCESS, title: "已取消关联" });
                              } catch (err) {
                                setToast({ type: TOAST_TYPE.ERROR, title: "取消关联失败", message: getClarificationError(err) });
                              }
                            }}
                            className="grid size-6 shrink-0 place-items-center rounded text-tertiary opacity-70 transition-opacity hover:bg-layer-2 hover:text-danger-primary group-hover:opacity-100"
                          >
                            <Link2Off className="size-3.5" />
                          </button>
                        </Tooltip>
                      )}
                    </div>
                  ))}
                </div>
              </RequirementRelationCollapsible>
            )}

            {detail.customer_requirements.length > 0 && (
              <RequirementRelationCollapsible
                title="客户需求"
                icon={UserRound}
                count={detail.customer_requirements.length}
              >
                <div className="pb-1">
                  {detail.customer_requirements.map((cr) => (
                    <div
                      key={cr.id}
                      className="group relative flex min-h-10 w-full items-center py-1 pr-2 pl-6 transition-colors hover:bg-surface-2"
                    >
                      <Link
                        to={customerRequirementDetailPath(workspaceSlug, cr.project_id, cr.id)}
                        className="flex min-w-0 flex-1 items-center gap-3 hover:text-accent-primary"
                      >
                        <span className="font-mono shrink-0 text-12 font-medium text-tertiary">{cr.code}</span>
                        <span className="truncate text-13 text-primary">{cr.title}</span>
                      </Link>
                      {canEdit && scope.kind === "project" && cr.status !== "closed" && (
                        <Tooltip tooltipContent="取消关联">
                          <button
                            type="button"
                            aria-label="取消关联"
                            onClick={async () => {
                              try {
                                const refreshed = await unlinkCustomerRequirement(cr.id);
                                if (refreshed) onUpdated?.(refreshed);
                                setToast({ type: TOAST_TYPE.SUCCESS, title: "已取消关联" });
                              } catch (err) {
                                setToast({ type: TOAST_TYPE.ERROR, title: "取消关联失败", message: getClarificationError(err) });
                              }
                            }}
                            className="grid size-6 shrink-0 place-items-center rounded text-tertiary opacity-70 transition-opacity hover:bg-layer-2 hover:text-danger-primary group-hover:opacity-100"
                          >
                            <Link2Off className="size-3.5" />
                          </button>
                        </Tooltip>
                      )}
                    </div>
                  ))}
                </div>
              </RequirementRelationCollapsible>
            )}
          </div>

          {/* 工作项收敛版活动时间线 */}
          <ClarificationActivityTimeline activities={detail.activities} />
        </div>

        {/* 右侧属性栏 */}
        <aside className="flex w-[376px] shrink-0 flex-col gap-5 overflow-y-auto border-l border-subtle bg-layer-1 px-5 py-4">
          <PropertyRailGroup title="基本信息">
            <PropertyRailRow label={CLARIFICATION_FIELD_LABELS.status} required className={RAIL_ROW_CLASS}>
              <CustomSelect
                value={detail.status}
                disabled={!canEdit}
                onChange={(next: TRequirementClarificationStatus) => void handleInstantPatch({ status: next })}
                className="w-full"
                customButtonClassName="w-full"
                customButton={
                  <span className={cn(PROPERTY_VALUE_CLASS, "whitespace-nowrap")}>
                    <ClarificationStatusBadge status={detail.status} />
                  </span>
                }
              >
                {CLARIFICATION_STATUSES.map((st) => (
                  <CustomSelect.Option key={st} value={st}>
                    {CLARIFICATION_STATUS_LABEL[st]}
                  </CustomSelect.Option>
                ))}
              </CustomSelect>
            </PropertyRailRow>

            <PropertyRailRow label={CLARIFICATION_FIELD_LABELS.assignee} required className={RAIL_ROW_CLASS}>
              <MemberDropdown
                projectId={projectId}
                disabled={!canEdit}
                value={detail.assignee_id}
                onChange={(next) => {
                  if (typeof next === "string" && next) void handleInstantPatch({ assignee_id: next });
                }}
                multiple={false}
                buttonVariant="transparent-with-text"
                button={<MemberValueButton userIds={detail.assignee_id ? [detail.assignee_id] : []} placeholder="未设置" />}
                className="h-9 w-full"
              />
            </PropertyRailRow>

            <PropertyRailRow label={CLARIFICATION_FIELD_LABELS.proposer} required className={RAIL_ROW_CLASS}>
              <MemberDropdown
                projectId={projectId}
                disabled={!canEdit}
                value={detail.proposer_ids?.length ? detail.proposer_ids : detail.proposer_id ? [detail.proposer_id] : []}
                onChange={(next) => {
                  const list = Array.isArray(next) ? next.filter(Boolean) : next ? [next] : [];
                  if (list.length === 0) {
                    setToast({
                      type: TOAST_TYPE.WARNING,
                      title: `${CLARIFICATION_FIELD_LABELS.proposer}至少保留一位`,
                    });
                    return;
                  }
                  void handleInstantPatch({ proposer_ids: list });
                }}
                multiple
                buttonVariant="transparent-with-text"
                button={
                  <MemberValueButton
                    userIds={
                      detail.proposer_ids?.length ? detail.proposer_ids : detail.proposer_id ? [detail.proposer_id] : []
                    }
                    placeholder="未设置"
                  />
                }
                className="h-9 w-full"
              />
            </PropertyRailRow>

            <PropertyRailRow label={CLARIFICATION_FIELD_LABELS.open_date} required className={RAIL_ROW_CLASS}>
              <DateDropdown
                disabled={!canEdit}
                value={detail.open_date}
                onChange={(dt) => {
                  const formatted = dt ? renderFormattedPayloadDate(dt) : null;
                  if (formatted) void handleInstantPatch({ open_date: formatted });
                }}
                isClearable={false}
                hideIcon
                formatToken="yyyy-MM-dd"
                buttonVariant="transparent-with-text"
                buttonClassName={PROPERTY_VALUE_CLASS}
                placeholder="未设置"
              />
            </PropertyRailRow>

            <PropertyRailRow label={CLARIFICATION_FIELD_LABELS.close_date} className={RAIL_ROW_CLASS}>
              <DateDropdown
                disabled={!canEdit}
                value={detail.close_date}
                onChange={(dt) => {
                  const formatted = dt ? renderFormattedPayloadDate(dt) : null;
                  void handleInstantPatch({ close_date: formatted ?? null });
                }}
                isClearable
                hideIcon
                formatToken="yyyy-MM-dd"
                buttonVariant="transparent-with-text"
                buttonClassName={PROPERTY_VALUE_CLASS}
                placeholder="未设置"
              />
            </PropertyRailRow>

            <PropertyRailRow
              label={CLARIFICATION_FIELD_LABELS.product_categories}
              className="min-h-9 grid-cols-[152px_minmax(0,1fr)] items-start"
            >
              <DictionaryMultiItemSelect
                disabled={!canEdit}
                dictionary={productCategoryDictionary}
                value={detail.product_category_ids}
                fallbackItems={detail.product_categories_detail}
                onChange={(ids) => void handleInstantPatch({ product_category_ids: ids })}
                placeholder="未设置"
                hideChevron
                className="-ml-2.5 w-[calc(100%+0.625rem)]"
                buttonClassName="border-transparent bg-transparent px-2.5 hover:border-subtle hover:bg-surface-1"
              />
            </PropertyRailRow>

            <PropertyRailRow label={CLARIFICATION_FIELD_LABELS.ref_doc} className={RAIL_ROW_CLASS}>
              {editSession.isEditing && editSession.draft ? (
                <input
                  type="text"
                  value={editSession.draft.ref_doc}
                  onChange={(e) => editSession.patchDraft({ ref_doc: e.target.value })}
                  placeholder="文档名称"
                  className="h-8 w-full rounded-md border border-subtle bg-surface-1 px-2 text-13 text-primary outline-none focus:border-accent-strong"
                />
              ) : (
                <span className={cn("px-2 text-13 break-all", detail.ref_doc ? "text-primary" : "text-placeholder")}>
                  {detail.ref_doc || "未设置"}
                </span>
              )}
            </PropertyRailRow>

            <PropertyRailRow label={CLARIFICATION_FIELD_LABELS.page_section} className={RAIL_ROW_CLASS}>
              {editSession.isEditing && editSession.draft ? (
                <input
                  type="text"
                  value={editSession.draft.page_section}
                  onChange={(e) => editSession.patchDraft({ page_section: e.target.value })}
                  placeholder="例如 P12 / 3.4"
                  className="h-8 w-full rounded-md border border-subtle bg-surface-1 px-2 text-13 text-primary outline-none focus:border-accent-strong"
                />
              ) : (
                <span
                  className={cn("px-2 text-13 break-all", detail.page_section ? "text-primary" : "text-placeholder")}
                >
                  {detail.page_section || "未设置"}
                </span>
              )}
            </PropertyRailRow>
          </PropertyRailGroup>

          <PropertyRailGroup title="记录">
            <PropertyRailRow label="创建来源" className={RAIL_ROW_CLASS}>
              <span className="px-2 text-13 text-secondary">
                {detail.scope_type === "product"
                  ? `产品（${detail.product_name ?? ""}）`
                  : `项目（${detail.project_name ?? ""}）`}
              </span>
            </PropertyRailRow>
            <PropertyRailRow label="创建时间" className={RAIL_ROW_CLASS}>
              <span className="px-2 text-12 text-secondary tabular-nums">
                {renderFormattedDateTime(detail.created_at)}
              </span>
            </PropertyRailRow>
            <PropertyRailRow label="更新时间" className={RAIL_ROW_CLASS}>
              <span className="px-2 text-12 text-secondary tabular-nums">
                {renderFormattedDateTime(detail.updated_at)}
              </span>
            </PropertyRailRow>
          </PropertyRailGroup>
        </aside>
      </div>

      {/* 统一关联需求弹窗（项目侧支持研发需求/客户需求切换，产品侧为研发需求） */}
      <ClarificationRequirementPickerModal
        workspaceSlug={workspaceSlug}
        scope={scope}
        isOpen={isReqPickerOpen}
        targetLabel={detail.code}
        excludeDevRequirementIds={detail.dev_requirements.map((r) => r.id)}
        excludeCustomerRequirementIds={detail.customer_requirements.map((r) => r.id)}
        onClose={() => setIsReqPickerOpen(false)}
        onSubmit={async (selection: TClarificationRequirementSelection) => {
          const devIds = selection.devRequirements.map((r) => r.id);
          const custIds = selection.customerRequirements.map((r) => r.id);
          let updated: TRequirementClarificationDetail = detail;
          if (devIds.length > 0) {
            updated = await linkDevRequirements(devIds);
            onUpdated?.(updated);
          }
          if (custIds.length > 0 && scope.kind === "project") {
            updated = await linkCustomerRequirements(custIds);
            onUpdated?.(updated);
          }
          setToast({ type: TOAST_TYPE.SUCCESS, title: `已关联 ${devIds.length + custIds.length} 条需求` });
        }}
      />

      <AlertModalCore
        isOpen={isDeleteOpen}
        handleClose={() => setIsDeleteOpen(false)}
        handleSubmit={() => void handleDelete()}
        isSubmitting={isDeleting}
        title="删除需求澄清"
        content={`确定要删除需求澄清「${detail.code}」吗？关联关系将同步解除，此操作不可撤销。`}
        primaryButtonText={{ default: "删除", loading: "删除中..." }}
      />
    </div>
  );
});
