import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckSquare,
  ChevronsRight,
  ChevronUp,
  FileText,
  History,
  Info,
  Link2,
  MoreHorizontal,
  Paperclip,
  RefreshCw,
  Rocket,
  Star,
  UserRound,
} from "lucide-react";
import { LIVE_BASE_PATH, LIVE_BASE_URL } from "@plane/constants";
import type {
  CollaborationState,
  EditorRefApi,
  EditorTitleRefApi,
  IEditorPropsExtended,
  IMarking,
  TCollaboratorUser,
  TDisplayConfig,
  TDocumentInfo,
  TEntityEmbedHandler,
  TEntityEmbedInsertPayload,
  TEntityEmbedPickerKind,
  TMentionSection,
  TRealtimeConfig,
  TServerHandler,
} from "@plane/editor";
import {
  CollaborativeDocumentEditorWithRef,
  DocumentEditorWithRef,
  convertBinaryDataToBase64String,
  getBinaryDataFromDocumentEditorHTMLString,
} from "@plane/editor";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { EFileAssetType, EPageAccess } from "@plane/types";
import type {
  ICycle,
  IRelease,
  ISearchIssueResponse,
  TPage,
  TPageAttachment,
  TPageVersion,
  TSearchEntities,
  TSearchEntityRequestPayload,
} from "@plane/types";
import { AlertModalCore } from "@plane/ui";
import { cn, copyTextToClipboard } from "@plane/utils";
import { AddWorkItemsModal } from "@/components/core/modals/add-work-items-modal";
import { EditorMentionsRoot } from "@/components/editor/embeds/mentions";
import { ContentLimitBanner } from "@/components/pages/editor/content-limit-banner";
import { ExportPageModal } from "@/components/pages/modals/export-page-modal";
import { useEditorConfig } from "@/hooks/editor";
import { useEditorAsset } from "@/hooks/store/use-editor-asset";
import { useMember } from "@/hooks/store/use-member";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUser } from "@/hooks/store/user";
import useAutoSave from "@/hooks/use-auto-save";
import { useParseEditorContent } from "@/hooks/use-parse-editor-content";
import { EPageStoreType } from "@/plane-web/hooks/store";
import { useEditorFlagging } from "@/plane-web/hooks/use-editor-flagging";
import { ProjectPageService } from "@/services/page";
import type {
  TPageRelationEntityType,
  TPageRelationsResponse,
} from "@/services/page/page-relation.service";
import { WorkspaceService } from "@/services/workspace.service";
import { useDocumentEntityMeta } from "./document-entity-meta-context";
import type { TLiveInlineEntityRef } from "./document-live-relations.helper";
import {
  buildLiveInlineSignature,
  extractInlineEntitiesFromJSON,
  mergeServerAndLiveInlineRelations,
} from "./document-live-relations.helper";
import {
  CollaboratorsPopover,
  DocumentInfoPopover,
  MoreActionsRichPopover,
  ShareAccessPopover,
} from "./document-header-popovers";
import { DocumentOutlineRail } from "./document-outline-rail";
import type { TDocumentSidePanel } from "./document-right-drawer";
import { DocumentRightDrawer } from "./document-right-drawer";
import { EditorEntityEmbedCard } from "./editor-entity-embed-card";
import { translatePageErrorCode } from "./page-errors";
import { DocumentCyclePickerModal } from "./modals/document-cycle-picker-modal";
import { DocumentReleasePickerModal } from "./modals/document-release-picker-modal";
import type { TDocumentPickedRequirement } from "./modals/document-requirement-picker-modal";
import { DocumentRequirementPickerModal } from "./modals/document-requirement-picker-modal";
import {
  formatDocDateTimeCompact,
  formatDocDateTimeFull,
  formatDocRelativeTime,
  getDocAvatarChar,
  getDocAvatarColor,
} from "./document-ui.helper";
import type { TNamedVersionModalTarget } from "./modals/version-modals";
import { CopyVersionModal, NamedVersionFormModal } from "./modals/version-modals";
import { computeDocumentHtmlDiff } from "./version-diff.helper";

const pageService = new ProjectPageService();
const workspaceService = new WorkspaceService();

type TOpenHeaderPopover = "collab" | "share" | "more" | null;

type Props = {
  workspaceSlug: string;
  projectId: string;
  page: TPage;
  ancestors: TPage[];
  directSubDocs: TPage[];
  subDocumentCount: number;
  canEdit: boolean;
  canCreate: boolean;
  canManageAccess: boolean;
  isTreeCollapsed: boolean;
  onToggleTree: () => void;
  onNavigateHome: () => void;
  onSelectFolder: (folderId: string) => void;
  onSelectDocument: (pageId: string) => void;
  onLocalTitleChange: (pageId: string, name: string) => void;
  onToggleLock: (pageId: string, nextLocked: boolean) => Promise<boolean>;
  onToggleFavorite: (page: TPage) => Promise<boolean>;
  onDuplicateDocument: (pageId: string) => Promise<TPage | null>;
  onRequestToggleAccess: (page: TPage) => void;
  onArchiveDocument: (pageId: string) => Promise<string[]>;
  onOpenRenameModal: (page: TPage) => void;
  onOpenMoveModal: (page: TPage) => void;
  onUpdateFullWidth: (pageId: string, fullWidth: boolean) => void;
  attachments: TPageAttachment[];
  isUploadingAttachment: boolean;
  onUploadAttachment: (file: File) => Promise<TPageAttachment | null>;
  onRemoveAttachment: (assetId: string) => Promise<boolean>;
  onRefreshAttachments: () => Promise<void>;
  checkAttachmentRemoved: (assetId: string) => boolean;
  onPreviewAttachment: (att: TPageAttachment) => void;
  getAttachmentUrl?: (assetId: string) => string;
  getAttachmentDownloadUrl: (assetId: string) => string;
  versions: TPageVersion[];
  isVersionsLoading: boolean;
  previewVersion: TPageVersion | null;
  isPreviewVersionLoading: boolean;
  isRestoringVersion: boolean;
  onFetchVersions: () => Promise<void> | void;
  onSelectVersion: (versionId: string | null) => void;
  onCreateNamedVersion: (payload: {
    version_name: string;
    version_note?: string;
    description_html?: string;
    description_json?: object | null;
    description_binary?: string;
  }) => Promise<TPageVersion | null>;
  onUpdateVersionMeta: (
    versionId: string,
    payload: { is_named: boolean; version_name?: string; version_note?: string }
  ) => Promise<TPageVersion | null>;
  onRestoreVersionById: (versionId: string) => Promise<string | null>;
  onCopyVersionAsDocument: (versionId: string, name: string) => Promise<TPage | null>;
  relations: TPageRelationsResponse;
  isRelationsLoading: boolean;
  onRefreshRelations: () => Promise<void>;
  onAddManualRelations: (entityType: TPageRelationEntityType, entityIds: string[]) => Promise<void>;
  onRemoveManualRelation: (entityType: TPageRelationEntityType, entityId: string) => Promise<void>;
};

export function DocumentEditorPane(props: Props) {
  const {
    workspaceSlug,
    projectId,
    page,
    ancestors,
    directSubDocs,
    subDocumentCount,
    canEdit,
    canCreate,
    canManageAccess,
    isTreeCollapsed,
    onToggleTree,
    onNavigateHome,
    onSelectFolder,
    onSelectDocument,
    onLocalTitleChange,
    onToggleLock,
    onToggleFavorite,
    onDuplicateDocument,
    onRequestToggleAccess,
    onArchiveDocument,
    onOpenRenameModal,
    onOpenMoveModal,
    onUpdateFullWidth,
    attachments,
    isUploadingAttachment,
    onUploadAttachment,
    onRemoveAttachment,
    onRefreshAttachments,
    checkAttachmentRemoved,
    onPreviewAttachment,
    getAttachmentUrl,
    getAttachmentDownloadUrl,
    versions,
    isVersionsLoading,
    previewVersion,
    isPreviewVersionLoading,
    isRestoringVersion,
    onFetchVersions,
    onSelectVersion,
    onCreateNamedVersion,
    onUpdateVersionMeta,
    onRestoreVersionById,
    onCopyVersionAsDocument,
    relations,
    isRelationsLoading,
    onRefreshRelations,
    onAddManualRelations,
    onRemoveManualRelation,
  } = props;

  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const entityMetaCtx = useDocumentEntityMeta();
  const [entityPickerState, setEntityPickerState] = useState<{
    mode: "link" | "embed";
    kind: TEntityEmbedPickerKind;
    onInsert?: (items: TEntityEmbedInsertPayload[]) => void;
  } | null>(null);

  const pageId = page.id ?? "";
  const editorRef = useRef<EditorRefApi | null>(null);
  const titleEditorRef = useRef<EditorTitleRefApi | null>(null);
  const canvasScrollRef = useRef<HTMLDivElement | null>(null);
  const headerPopoverRef = useRef<HTMLDivElement | null>(null);
  const infoPopoverRef = useRef<HTMLDivElement | null>(null);

  const [isEditorReady, setIsEditorReady] = useState(false);
  const [collabState, setCollabState] = useState<CollaborationState | null>(null);
  const [collaborators, setCollaborators] = useState<TCollaboratorUser[]>([]);
  const [showContentTooLarge, setShowContentTooLarge] = useState(false);
  const [headings, setHeadings] = useState<IMarking[]>([]);
  const [docInfo, setDocInfo] = useState<TDocumentInfo>({ characters: 0, paragraphs: 0, words: 0 });
  const [isScrolled, setIsScrolled] = useState(false);
  const [activeOutlineKey, setActiveOutlineKey] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const scrollSpyRafRef = useRef<number | null>(null);
  // 实时跟踪正文中的内联研发对象引用，保证增删 @引用 / 卡片时右侧栏与角标 0 延迟更新
  const [liveInlineMap, setLiveInlineMap] = useState<Map<string, TLiveInlineEntityRef> | null>(null);
  const liveInlineSigRef = useRef<string | null>(null);
  const collabStateRef = useRef<CollaborationState | null>(null);
  collabStateRef.current = collabState;
  const onRefreshRelationsRef = useRef(onRefreshRelations);
  onRefreshRelationsRef.current = onRefreshRelations;

  // 飞书按需交互态：右侧面板默认收起、左置目录默认微缩悬停可固定、顶栏与信息浮层独立受控
  const [activeSidePanel, setActiveSidePanel] = useState<TDocumentSidePanel>(null);
  const [isOutlinePinned, setIsOutlinePinned] = useState(false);
  const [openHeaderPopover, setOpenHeaderPopover] = useState<TOpenHeaderPopover>(null);
  const [isInfoOpen, setIsInfoOpen] = useState(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);

  const [pendingDeleteAtt, setPendingDeleteAtt] = useState<TPageAttachment | null>(null);
  const [isDeletingAtt, setIsDeletingAtt] = useState(false);

  // 历史版本差异高亮与弹窗态
  const [showVersionDiff, setShowVersionDiff] = useState(true);
  const [namedVersionModalTarget, setNamedVersionModalTarget] = useState<TNamedVersionModalTarget | null>(null);
  const [pendingRestoreVersion, setPendingRestoreVersion] = useState<TPageVersion | null>(null);
  const [pendingCopyVersion, setPendingCopyVersion] = useState<TPageVersion | null>(null);
  const [pendingUnmarkVersion, setPendingUnmarkVersion] = useState<TPageVersion | null>(null);
  const [isUnmarkingVersion, setIsUnmarkingVersion] = useState(false);

  const { data: currentUser } = useUser();
  const { getUserDetails } = useMember();
  const { getWorkspaceBySlug } = useWorkspace();
  const { getEditorFileHandlers } = useEditorConfig();
  const { getEditorMetaData } = useParseEditorContent({
    projectId,
    workspaceSlug,
  });
  const { uploadEditorAsset, duplicateEditorAsset } = useEditorAsset();
  const workspaceId = workspaceSlug ? (getWorkspaceBySlug(workspaceSlug)?.id ?? "") : "";

  const documentEditorExtensions = useEditorFlagging({
    workspaceSlug,
    projectId,
    storeType: EPageStoreType.PROJECT,
  }).document;

  const fetchEntityCallback = useCallback(
    async (payload: TSearchEntityRequestPayload) =>
      await workspaceService.searchEntity(workspaceSlug, {
        ...payload,
        project_id: projectId,
      }),
    [workspaceSlug, projectId]
  );

  const extendedEditorProps = useMemo<IEditorPropsExtended>(() => ({}), []);

  const isFullWidth = Boolean(page.view_props?.full_width);
  const isEditable = Boolean(canEdit && !page.is_locked && !page.archived_at && !previewVersion);

  // 从锁定态解锁时递增重连序号，重建 WS 连接刷新服务端只读态与标题回写管理器
  const [wsSessionEpoch, setWsSessionEpoch] = useState(0);
  const prevLockedRef = useRef<{ pageId: string; locked: boolean }>({
    pageId,
    locked: Boolean(page.is_locked),
  });

  useEffect(() => {
    const currLocked = Boolean(page.is_locked);
    if (prevLockedRef.current.pageId === pageId) {
      if (prevLockedRef.current.locked && !currLocked) {
        setWsSessionEpoch((n) => n + 1);
      }
    } else {
      setWsSessionEpoch(0);
    }
    prevLockedRef.current = { pageId, locked: currLocked };
  }, [pageId, page.is_locked]);

  // 记录当前文档最后一次已同步的标题，区分弹窗重命名与标题栏原地键入
  const prevPageNameRef = useRef<{ pageId: string; name: string }>({
    pageId,
    name: page.name ?? "",
  });

  useEffect(() => {
    setShowContentTooLarge(false);
    setIsEditorReady(false);
    setOpenHeaderPopover(null);
    setIsInfoOpen(false);
    setIsScrolled(false);
    setActiveOutlineKey(null);
    setSaveState("idle");
    setLastSavedAt(null);
    setLiveInlineMap(null);
    liveInlineSigRef.current = null;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }, [pageId]);

  useEffect(
    () => () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      if (scrollSpyRafRef.current) window.cancelAnimationFrame(scrollSpyRafRef.current);
    },
    []
  );

  const markLocalEditing = useCallback(() => {
    setSaveState("saving");
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
    }
    // Hocuspocus 服务端防抖为 3000ms；正常情况下由 document_stored 广播精准触发刷新，此处 4200ms 作兜底
    saveTimerRef.current = window.setTimeout(() => {
      setSaveState("saved");
      setLastSavedAt(new Date().toISOString());
      saveTimerRef.current = null;
      void onRefreshRelationsRef.current();
    }, 4200);
  }, []);

  const syncLiveInlineFromJson = useCallback((json: unknown) => {
    if (!collabStateRef.current?.isServerSynced && !collabStateRef.current?.isServerDisconnected) return;
    const nextMap = extractInlineEntitiesFromJSON(json);
    const nextSig = buildLiveInlineSignature(nextMap);
    if (nextSig === liveInlineSigRef.current) return;
    liveInlineSigRef.current = nextSig;
    setLiveInlineMap(nextMap);
  }, []);

  const effectiveRelations = useMemo(
    () =>
      previewVersion
        ? relations
        : mergeServerAndLiveInlineRelations(relations, liveInlineMap, entityMetaCtx?.getEntityMeta, projectId),
    [entityMetaCtx?.getEntityMeta, liveInlineMap, previewVersion, projectId, relations]
  );

  // 弹窗重命名（侧栏或顶栏「重命名」）后同步写入协同标题编辑器，防止 Y.Doc 回写旧标题
  useEffect(() => {
    const nextName = page.name ?? "";
    if (prevPageNameRef.current.pageId !== pageId) {
      prevPageNameRef.current = { pageId, name: nextName };
      return;
    }
    if (prevPageNameRef.current.name === nextName) return;
    prevPageNameRef.current = { pageId, name: nextName };
    if (!isEditorReady || !isEditable || !titleEditorRef.current) return;
    const escaped = nextName
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
    const expectedHtml = `<h1>${escaped}</h1>`;
    const currentHtml = titleEditorRef.current.getDocument?.()?.html ?? "";
    if (currentHtml !== expectedHtml) {
      titleEditorRef.current.setEditorValue(expectedHtml);
    }
  }, [pageId, page.name, isEditorReady, isEditable]);

  // 订阅标题大纲与字符统计
  useEffect(() => {
    if (!isEditorReady) {
      setHeadings([]);
      setDocInfo({ characters: 0, paragraphs: 0, words: 0 });
      return;
    }
    const api = editorRef.current;
    if (!api) return;
    setHeadings(api.getHeadings?.() ?? []);
    setDocInfo(api.getDocumentInfo?.() ?? { characters: 0, paragraphs: 0, words: 0 });

    const unsubHeadings = api.onHeadingChange?.((next) => setHeadings(next));
    const unsubInfo = api.onDocumentInfoChange?.((info) => setDocInfo(info));
    return () => {
      unsubHeadings?.();
      unsubInfo?.();
    };
  }, [isEditorReady, pageId]);

  // 附件增删后刷新正文内嵌卡片状态
  useEffect(() => {
    if (isEditorReady) {
      editorRef.current?.refreshAttachmentNodes?.();
    }
  }, [attachments, isEditorReady]);

  // 点击外部收起浮层
  useEffect(() => {
    if (!openHeaderPopover) return;
    const close = (e: MouseEvent) => {
      if (headerPopoverRef.current && !headerPopoverRef.current.contains(e.target as Node)) {
        setOpenHeaderPopover(null);
      }
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [openHeaderPopover]);

  useEffect(() => {
    if (!isInfoOpen) return;
    const close = (e: MouseEvent) => {
      if (infoPopoverRef.current && !infoPopoverRef.current.contains(e.target as Node)) {
        setIsInfoOpen(false);
      }
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [isInfoOpen]);

  // 订阅实时在线协作者 Awareness 与服务端超限/强制断连广播事件
  useEffect(() => {
    const api = editorRef.current;
    if (!api || !isEditorReady) return;

    const unsubUsers = api.onCollaboratorsChange?.((users) => {
      setCollaborators(users);
    });

    const unsubRemoteAttachments = api.onRemoteAttachmentsChange?.(() => {
      void onRefreshAttachments();
    });

    const listener = api.listenToRealTimeUpdate?.();
    const handleStateless = (event: { payload: string }) => {
      try {
        const parsed = JSON.parse(event.payload);
        if (parsed?.action === "document_stored") {
          if (saveTimerRef.current) {
            window.clearTimeout(saveTimerRef.current);
            saveTimerRef.current = null;
          }
          setSaveState("saved");
          setLastSavedAt(typeof parsed?.timestamp === "string" ? parsed.timestamp : new Date().toISOString());
          void onRefreshRelationsRef.current();
          return;
        }
        const isErrorEvent = parsed?.action === "error" || parsed?.type === "error";
        const errorCode = parsed?.data?.error_code ?? parsed?.data?.errorCode;
        const errorMessage = parsed?.data?.error_message ?? parsed?.data?.message;
        if (isErrorEvent && errorCode === "content_too_large") {
          setShowContentTooLarge(true);
        }
        if (isErrorEvent && (errorCode || errorMessage)) {
          const translatedTitle = translatePageErrorCode(tRef.current, errorCode, errorMessage);
          if (translatedTitle) {
            setToast({
              type: TOAST_TYPE.ERROR,
              title: translatedTitle,
            });
          }
        }
      } catch {
        // 非 JSON 状态消息忽略
      }
    };
    listener?.on("stateless", handleStateless);

    return () => {
      unsubUsers?.();
      unsubRemoteAttachments?.();
      listener?.off("stateless", handleStateless);
    };
  }, [isEditorReady, pageId, onRefreshAttachments]);

  // WebSocket 实时协同连接配置
  const realtimeConfig: TRealtimeConfig | undefined = useMemo(() => {
    if (typeof window === "undefined" || !pageId) return undefined;
    try {
      const base = LIVE_BASE_URL?.trim() || window.location.origin;
      const wsUrl = new URL(base);
      wsUrl.protocol = window.location.protocol === "https:" ? "wss" : "ws";
      wsUrl.pathname = `${LIVE_BASE_PATH}/collaboration`;
      wsUrl.searchParams.set("documentType", "project_page");
      wsUrl.searchParams.set("projectId", projectId);
      wsUrl.searchParams.set("workspaceSlug", workspaceSlug);
      return { url: wsUrl.toString() };
    } catch {
      return undefined;
    }
  }, [pageId, projectId, workspaceSlug]);

  const userConfig = useMemo(
    () => ({
      id: currentUser?.id ?? "",
      name: currentUser?.display_name ?? "项目成员",
      color: getDocAvatarColor(currentUser?.id ?? currentUser?.display_name ?? "user"),
    }),
    [currentUser?.id, currentUser?.display_name]
  );

  const serverHandler: TServerHandler = useMemo(
    () => ({
      onStateChange: (nextState) => {
        setCollabState(nextState);
        if (
          nextState.stage.kind === "disconnected" &&
          nextState.stage.error.type === "forced-close" &&
          nextState.stage.error.code === 4001
        ) {
          setShowContentTooLarge(true);
        }
      },
    }),
    []
  );

  // 离线断连时 CRDT 合并兜底
  const isOfflineDisconnected = collabState?.stage.kind === "disconnected";
  const handleOfflineFallbackSave = useCallback(async () => {
    if (!isOfflineDisconnected || !isEditable || !pageId) return;
    const api = editorRef.current;
    if (!api) return;
    try {
      const remoteBuf = await pageService.fetchDescriptionBinary(workspaceSlug, projectId, pageId);
      let remoteBytes: Uint8Array;
      if (remoteBuf && remoteBuf.byteLength > 0) {
        remoteBytes = new Uint8Array(remoteBuf);
      } else {
        remoteBytes = getBinaryDataFromDocumentEditorHTMLString(page.description_html ?? "<p></p>", page.name);
      }
      api.setProviderDocument(remoteBytes);
      const { binary, html, json } = api.getDocument();
      if (!binary || !json) return;
      await pageService.updateDescription(workspaceSlug, projectId, pageId, {
        description_binary: convertBinaryDataToBase64String(binary),
        description_html: html,
        description_json: json,
      });
    } catch {
      // 离线兜底静默失败，下次周期重试
    }
  }, [isOfflineDisconnected, isEditable, pageId, workspaceSlug, projectId, page.description_html, page.name]);

  useAutoSave(handleOfflineFallbackSave);

  const handleCollaborativeUploadAttachment = useCallback(
    async (file: File): Promise<TPageAttachment | null> => {
      const uploaded = await onUploadAttachment(file);
      if (uploaded) {
        editorRef.current?.notifyAttachmentsChanged?.();
      }
      return uploaded;
    },
    [onUploadAttachment]
  );

  const handleCollaborativeRemoveAttachment = useCallback(
    async (assetId: string): Promise<boolean> => {
      const ok = await onRemoveAttachment(assetId);
      if (ok) {
        editorRef.current?.refreshAttachmentNodes?.();
        editorRef.current?.notifyAttachmentsChanged?.();
      }
      return ok;
    },
    [onRemoveAttachment]
  );

  const isEditableRef = useRef(isEditable);
  isEditableRef.current = isEditable;
  const viewPermissionsRef = useRef(relations.view_permissions);
  viewPermissionsRef.current = relations.view_permissions;
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  const uploadAttachmentRef = useRef(handleCollaborativeUploadAttachment);
  uploadAttachmentRef.current = handleCollaborativeUploadAttachment;
  const previewAttachmentRef = useRef(onPreviewAttachment);
  previewAttachmentRef.current = onPreviewAttachment;

  const handleDownloadAttachment = useCallback(
    (att: { id: string; name: string; is_restricted?: boolean }) => {
      const matched = attachmentsRef.current.find((a) => a.id === att.id);
      const isRestricted = att.is_restricted ?? matched?.is_restricted ?? false;
      if (isRestricted) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: "当前网络环境下不允许下载该文件",
        });
        return;
      }
      const url = getAttachmentDownloadUrl(att.id);
      if (url) window.open(url, "_blank", "noopener,noreferrer");
    },
    [getAttachmentDownloadUrl]
  );

  const downloadAttachmentRef = useRef(handleDownloadAttachment);
  downloadAttachmentRef.current = handleDownloadAttachment;

  // 编辑器文件处理器（图片 + 正文附件卡片；通过 ref 读取最新可编辑态与附件列表，避免协同保活后闭包陈旧）
  const editorFileHandler = useMemo(() => {
    const baseHandler = getEditorFileHandlers({
      projectId,
      workspaceId,
      workspaceSlug,
      uploadFile: async (blockId, file) => {
        const { asset_id } = await uploadEditorAsset({
          blockId,
          data: {
            entity_identifier: pageId,
            entity_type: EFileAssetType.PAGE_DESCRIPTION,
          },
          file,
          projectId,
          workspaceSlug,
        });
        return asset_id;
      },
      duplicateFile: async (assetId: string) => {
        const { asset_id } = await duplicateEditorAsset({
          assetId,
          entityId: pageId,
          entityType: EFileAssetType.PAGE_DESCRIPTION,
          projectId,
          workspaceSlug,
        });
        return asset_id;
      },
    });

    return {
      ...baseHandler,
      uploadAttachment: async (file: File) => {
        if (!isEditableRef.current) {
          throw new Error(tRef.current("project_page.toasts.not_editable"));
        }
        const uploaded = await uploadAttachmentRef.current(file);
        if (!uploaded) throw new Error("上传附件失败");
        return {
          assetId: uploaded.id,
          name: uploaded.name,
          size: uploaded.size,
          mimeType: uploaded.mime_type,
        };
      },
      onPreviewAttachment: (payload: { assetId: string; name: string; size: number; mimeType: string }) => {
        const matched = attachmentsRef.current.find((a) => a.id === payload.assetId);
        previewAttachmentRef.current(
          matched ?? {
            id: payload.assetId,
            name: payload.name,
            size: payload.size,
            mime_type: payload.mimeType,
            asset_url: (getAttachmentUrl ?? getAttachmentDownloadUrl)(payload.assetId),
            is_restricted: false,
            created_at: "",
            created_by: "",
          }
        );
      },
      onDownloadAttachment: (payload: { assetId: string; name: string }) => {
        downloadAttachmentRef.current({ id: payload.assetId, name: payload.name });
      },
      checkAttachmentRemoved,
      getAttachmentLabels: () => ({
        removedTitle: (name: string) => tRef.current("project_page.states.attachment_removed_title", { name }),
        removedDescription: tRef.current("project_page.states.attachment_removed_desc"),
        removeReferenceTooltip: tRef.current("project_page.states.attachment_remove_ref_tooltip"),
      }),
    };
  }, [
    getEditorFileHandlers,
    projectId,
    workspaceId,
    workspaceSlug,
    uploadEditorAsset,
    duplicateEditorAsset,
    pageId,
    getAttachmentUrl,
    getAttachmentDownloadUrl,
    checkAttachmentRemoved,
  ]);

  const displayConfig: TDisplayConfig = useMemo(
    () => ({
      fontSize: "large-font",
      fontStyle: "sans-serif",
      lineSpacing: "regular",
      wideLayout: isFullWidth,
    }),
    [isFullWidth]
  );

  const handleExecuteRestoreVersion = async () => {
    if (!pendingRestoreVersion) return;
    const restoredHtml = await onRestoreVersionById(pendingRestoreVersion.id);
    if (restoredHtml) {
      setPendingRestoreVersion(null);
      setActiveSidePanel(null);
      if (editorRef.current) {
        editorRef.current.clearEditor(true);
        editorRef.current.setEditorValue(restoredHtml, true);
      }
      setLiveInlineMap(null);
      liveInlineSigRef.current = null;
      void onRefreshRelations();
    }
  };

  const handleSubmitNamedVersionModal = async (payload: { version_name: string; version_note: string }) => {
    if (!namedVersionModalTarget) return false;
    if (namedVersionModalTarget.mode === "create") {
      const liveDoc = editorRef.current?.getDocument?.();
      const created = await onCreateNamedVersion({
        version_name: payload.version_name,
        version_note: payload.version_note,
        description_html: liveDoc?.html,
        description_json: liveDoc?.json ?? undefined,
        description_binary: liveDoc?.binary ? convertBinaryDataToBase64String(liveDoc.binary) : undefined,
      });
      return Boolean(created);
    }
    const updated = await onUpdateVersionMeta(namedVersionModalTarget.version.id, {
      is_named: true,
      version_name: payload.version_name,
      version_note: payload.version_note,
    });
    return Boolean(updated);
  };

  const previewDiff = useMemo(() => {
    if (!previewVersion || !showVersionDiff) return null;
    return computeDocumentHtmlDiff(
      previewVersion.previous_version?.description_html ?? "",
      previewVersion.description_html ?? "<p></p>",
      t("project_page.blank_diff")
    );
  }, [previewVersion, showVersionDiff, t]);

  const previewBaselineLabel = useMemo(() => {
    const prev = previewVersion?.previous_version;
    if (!prev) return t("project_page.initial_blank");
    const who = prev.owned_by_detail?.display_name || "项目成员";
    const timeText = prev.last_saved_at ? formatDocDateTimeCompact(prev.last_saved_at) : "";
    if (prev.is_named && prev.version_name) {
      return `${prev.version_name}${timeText ? `（${timeText}）` : ""} · ${who}`;
    }
    return `${timeText}${timeText ? " · " : ""}${who}`;
  }, [previewVersion, t]);

  const handleInsertAttachmentToEditor = (att: TPageAttachment) => {
    editorRef.current?.insertUploadedAttachmentCard?.({
      assetId: att.id,
      name: att.name,
      size: att.size,
      mimeType: att.mime_type,
    });
    setToast({ type: TOAST_TYPE.SUCCESS, title: "已在正文当前位置插入附件卡片" });
  };

  const pageTitleText = page.name?.trim() || t("project_page.untitled");
  const documentPath = useMemo(() => {
    const rootLabel =
      (page.access ?? 0) === EPageAccess.PRIVATE
        ? t("project_page.sections.private")
        : t("project_page.sections.public");
    const ancestorNames = ancestors.map(
      (a) => a.name?.trim() || (a.is_folder ? t("project_page.untitled_folder") : t("project_page.untitled"))
    );
    return [rootLabel, ...ancestorNames, pageTitleText].join(" › ");
  }, [page.access, ancestors, pageTitleText, t]);
  const visibleHeadings = useMemo(
    () => headings.filter((h) => h.level <= 4 && h.text.trim().length > 0),
    [headings]
  );
  const hasVisibleOutline = !previewVersion && visibleHeadings.length > 0;
  const effectiveUpdatedAt = lastSavedAt ?? page.updated_at;

  const updateOutlineScrollSpy = useCallback(() => {
    const container = canvasScrollRef.current;
    if (!container || visibleHeadings.length === 0) return;
    const containerTop = container.getBoundingClientRect().top;
    const headingEls = Array.from(container.querySelectorAll<HTMLElement>("h1, h2, h3, h4")).filter(
      (el) => !el.closest(".page-title-editor") && (el.textContent?.trim().length ?? 0) > 0
    );
    if (headingEls.length === 0) return;

    let activeIdx = 0;
    const count = Math.min(headingEls.length, visibleHeadings.length);
    for (let i = 0; i < count; i += 1) {
      const topOffset = headingEls[i].getBoundingClientRect().top - containerTop;
      if (topOffset <= 120) {
        activeIdx = i;
      } else {
        break;
      }
    }
    const target = visibleHeadings[activeIdx];
    if (target) {
      const nextKey = `${target.level}-${target.sequence}-${activeIdx}`;
      setActiveOutlineKey((prev) => (prev === nextKey ? prev : nextKey));
    }
  }, [visibleHeadings]);
  const authorName = page.owned_by_detail?.display_name || "项目成员";
  const authorAvatarColor = getDocAvatarColor(page.owned_by || authorName);
  const namedVersionCount = useMemo(() => versions.filter((v) => Boolean(v.is_named)).length, [versions]);

  const onlineUsers = useMemo(() => {
    if (collaborators.length > 0) return collaborators;
    return [
      {
        clientId: 0,
        id: userConfig.id,
        name: userConfig.name,
        color: userConfig.color,
      },
    ];
  }, [collaborators, userConfig]);

  const syncStatusText = useMemo(() => {
    if (isOfflineDisconnected) {
      return { text: "离线自动缓存", isWarn: true };
    }
    if (!collabState?.isServerSynced) {
      return { text: "正在连接协同...", isWarn: false };
    }
    if (saveState === "saving") {
      return { text: "正在保存...", isWarn: false };
    }
    if (saveState === "saved") {
      return { text: "刚刚已保存", isWarn: false };
    }
    return {
      text: effectiveUpdatedAt ? `最近修改: ${formatDocRelativeTime(effectiveUpdatedAt)}` : "所有更改已自动保存",
      isWarn: false,
    };
  }, [collabState?.isServerSynced, isOfflineDisconnected, saveState, effectiveUpdatedAt]);

  const titleBylineNode = useMemo(
    () => (
      <div className="mt-2.5 mb-6 flex flex-wrap items-center gap-2 text-[13px] text-tertiary">
        <span className="inline-flex items-center gap-1.5 text-secondary">
          <span
            style={{ backgroundColor: authorAvatarColor }}
            className="grid size-4.5 shrink-0 place-items-center rounded-full text-[10px] font-semibold text-white"
          >
            {getDocAvatarChar(authorName)}
          </span>
          <span>{authorName}</span>
        </span>
        {effectiveUpdatedAt && (
          <>
            <span>·</span>
            <span>{formatDocDateTimeFull(effectiveUpdatedAt)} 修改</span>
          </>
        )}
        {effectiveRelations.total_count > 0 && (
          <>
            <span>·</span>
            <button
              type="button"
              onClick={() => {
                if (previewVersion) onSelectVersion(null);
                setActiveSidePanel("relations");
              }}
              className="inline-flex h-[22px] items-center gap-1 rounded-full bg-[#3370FF]/10 px-2 text-[12px] font-medium text-[#245BDB] transition-colors hover:bg-[#3370FF]/16 dark:bg-[#5B8CFF]/16 dark:text-[#8FB0FF]"
            >
              关联 {effectiveRelations.total_count} 个研发项
            </button>
          </>
        )}
      </div>
    ),
    [authorAvatarColor, authorName, effectiveRelations.total_count, effectiveUpdatedAt, onSelectVersion, previewVersion]
  );

  const openInfoPopover = useCallback(() => {
    setIsInfoOpen(true);
    if (pageId && versions.length === 0 && !isVersionsLoading) {
      void onFetchVersions();
    }
  }, [pageId, versions.length, isVersionsLoading, onFetchVersions]);

  const toggleInfoPopover = useCallback(() => {
    setIsInfoOpen((prev) => {
      const next = !prev;
      if (next && pageId && versions.length === 0 && !isVersionsLoading) {
        void onFetchVersions();
      }
      return next;
    });
  }, [pageId, versions.length, isVersionsLoading, onFetchVersions]);

  const handleToggleHistoryPanel = () => {
    if (activeSidePanel === "history") {
      setActiveSidePanel(null);
      if (previewVersion) onSelectVersion(null);
    } else {
      setActiveSidePanel("history");
    }
  };

  const handleToggleAttachPanel = () => {
    if (activeSidePanel === "attachments") {
      setActiveSidePanel(null);
    } else {
      if (previewVersion) onSelectVersion(null);
      setActiveSidePanel("attachments");
    }
  };

  const handleToggleRelationsPanel = () => {
    if (activeSidePanel === "relations") {
      setActiveSidePanel(null);
    } else {
      if (previewVersion) onSelectVersion(null);
      setActiveSidePanel("relations");
    }
  };

  const entityEmbedHandler = useMemo<TEntityEmbedHandler>(
    () => ({
      renderComponent: (embedProps) => <EditorEntityEmbedCard {...embedProps} />,
      // 始终传入稳定回调，内部读取 ref 避免首帧权限未就绪时协同编辑器保活导致斜杠命令永久缺失
      onOpenPicker: (kind, onInsert) => {
        if (!isEditableRef.current) return;
        const perms = viewPermissionsRef.current;
        const allowed =
          kind === "requirement"
            ? Boolean(perms.requirement || perms.customer_requirement)
            : Boolean(perms[kind]);
        if (!allowed) {
          setToast({
            type: TOAST_TYPE.ERROR,
            title: "您没有查看该类研发项的权限",
          });
          return;
        }
        setEntityPickerState({ mode: "embed", kind, onInsert });
      },
    }),
    []
  );

  const readOnlyEntityEmbedHandler = useMemo<TEntityEmbedHandler>(
    () => ({
      renderComponent: (embedProps) => <EditorEntityEmbedCard {...embedProps} editable={false} />,
    }),
    []
  );

  const resolveMentionDisplayDetails = useCallback(
    (entityId: string, entityName?: TSearchEntities) => {
      if (!entityName || entityName === "user_mention") {
        return { display_name: getUserDetails(entityId)?.display_name ?? "" };
      }
      if (
        entityName === "issue" ||
        entityName === "requirement" ||
        entityName === "customer_requirement" ||
        entityName === "cycle" ||
        entityName === "release"
      ) {
        const meta = entityMetaCtx?.getEntityMeta(entityName, entityId);
        if (meta) {
          return { display_name: [meta.code, meta.title].filter(Boolean).join(" ").trim() };
        }
      }
      return undefined;
    },
    [entityMetaCtx, getUserDetails]
  );

  const mentionSearchCallback = useCallback(
    async (q: string): Promise<TMentionSection[]> => {
      const res = await fetchEntityCallback({
        count: 8,
        query: q,
        query_type: ["user_mention", "issue", "requirement", "customer_requirement", "cycle", "release"],
      });

      const perms = relations.view_permissions;
      const sections: TMentionSection[] = [];

      const users = (res?.user_mention ?? []).filter((u) => Boolean(u.member__id));
      sections.push({
        key: "user_mention",
        title: "项目成员",
        shortTitle: "成员",
        emptyText: "暂无匹配成员",
        items: users.map((u) => ({
          id: u.member__id,
          entity_identifier: u.member__id,
          entity_name: "user_mention" as const,
          entity_title: u.member__display_name || "项目成员",
          title: u.member__display_name || "项目成员",
          icon: <UserRound className="size-3.5 text-tertiary" />,
        })),
      });

      const issues = res?.issue ?? [];
      if (perms.issue || issues.length > 0) {
        sections.push({
          key: "issue",
          title: "工作项",
          shortTitle: "工作项",
          emptyText: "当前项目暂无匹配工作项",
          items: issues.map((issue) => {
            const code = `${issue.project__identifier}-${issue.sequence_id}`;
            entityMetaCtx?.registerOptimisticMeta({
              entity_type: "issue",
              entity_id: issue.id,
              code,
              title: issue.name,
              status_label: issue.state__name || "",
              status_color: issue.state__color || "#64748b",
              status_group: issue.state__group || "",
              type_name: issue.type__name || "工作项",
              assignee_name: "",
              assignee_ids: [],
              project_id: issue.project_id,
              product_id: null,
              is_archived: false,
            });
            return {
              id: issue.id,
              entity_identifier: issue.id,
              entity_name: "issue" as const,
              entity_code: code,
              entity_title: issue.name,
              subTitle: code,
              title: issue.name,
              icon: <CheckSquare className="size-3.5 text-[#3370FF]" />,
            };
          }),
        });
      }

      const reqs = res?.requirement ?? [];
      if (perms.requirement || reqs.length > 0) {
        sections.push({
          key: "requirement",
          title: "研发需求",
          shortTitle: "研发需求",
          emptyText: "当前项目暂无关联研发需求",
          items: reqs.map((req) => {
            entityMetaCtx?.registerOptimisticMeta({
              entity_type: "requirement",
              entity_id: req.id,
              code: req.display_id,
              title: req.title,
              status_label: "",
              status_color: "",
              status_group: req.status || "",
              type_name: req.type_name || "研发需求",
              assignee_name: req.assignee_name || "",
              assignee_ids: [],
              project_id: req.project_id || projectId,
              product_id: req.product_id,
              is_archived: false,
            });
            return {
              id: req.id,
              entity_identifier: req.id,
              entity_name: "requirement" as const,
              entity_code: req.display_id,
              entity_title: req.title,
              subTitle: req.display_id,
              title: req.title,
              icon: <FileText className="size-3.5 text-[#722ED1]" />,
            };
          }),
        });
      }

      const crs = res?.customer_requirement ?? [];
      if (perms.customer_requirement || crs.length > 0) {
        sections.push({
          key: "customer_requirement",
          title: "客户需求",
          shortTitle: "客户需求",
          emptyText: "当前项目暂无客户需求",
          items: crs.map((cr) => {
            entityMetaCtx?.registerOptimisticMeta({
              entity_type: "customer_requirement",
              entity_id: cr.id,
              code: cr.code,
              title: cr.title,
              status_label: "",
              status_color: "",
              status_group: cr.status || "",
              type_name: "客户需求",
              assignee_name: cr.owner_name || "",
              assignee_ids: [],
              project_id: cr.project_id || projectId,
              product_id: null,
              is_archived: false,
            });
            return {
              id: cr.id,
              entity_identifier: cr.id,
              entity_name: "customer_requirement" as const,
              entity_code: cr.code,
              entity_title: cr.title,
              subTitle: cr.code,
              title: cr.title,
              icon: <FileText className="size-3.5 text-[#FF7D00]" />,
            };
          }),
        });
      }

      const cycles = res?.cycle ?? [];
      if (perms.cycle || cycles.length > 0) {
        sections.push({
          key: "cycle",
          title: "迭代",
          shortTitle: "迭代",
          emptyText: "当前项目暂无进行中/未归档迭代",
          items: cycles.map((cycle) => {
            entityMetaCtx?.registerOptimisticMeta({
              entity_type: "cycle",
              entity_id: cycle.id,
              code: "",
              title: cycle.name,
              status_label: cycle.status || "",
              status_color: "",
              status_group: cycle.status || "",
              type_name: "迭代",
              assignee_name: cycle.owned_by__display_name || "",
              assignee_ids: [],
              project_id: cycle.project_id || projectId,
              product_id: null,
              is_archived: false,
            });
            return {
              id: cycle.id,
              entity_identifier: cycle.id,
              entity_name: "cycle" as const,
              entity_code: "",
              entity_title: cycle.name,
              title: cycle.name,
              icon: <RefreshCw className="size-3.5 text-[#00A870]" />,
            };
          }),
        });
      }

      const releases = res?.release ?? [];
      if (perms.release || releases.length > 0) {
        sections.push({
          key: "release",
          title: "发布",
          shortTitle: "发布",
          emptyText: "当前项目暂无未归档发布",
          items: releases.map((rel) => {
            entityMetaCtx?.registerOptimisticMeta({
              entity_type: "release",
              entity_id: rel.id,
              code: "",
              title: rel.name,
              status_label: rel.status_label || rel.status || "",
              status_color: "",
              status_group: rel.status || "",
              type_name: "发布",
              assignee_name: rel.lead_name || "",
              assignee_ids: [],
              project_id: rel.project_id || projectId,
              product_id: rel.product_id ?? null,
              is_archived: false,
            });
            return {
              id: rel.id,
              entity_identifier: rel.id,
              entity_name: "release" as const,
              entity_code: "",
              entity_title: rel.name,
              title: rel.name,
              icon: <Rocket className="size-3.5 text-[#0EA5E9]" />,
            };
          }),
        });
      }

      return sections;
    },
    [entityMetaCtx, fetchEntityCallback, projectId, relations.view_permissions]
  );

  const handleSubmitPickedIssues = async (rows: ISearchIssueResponse[]) => {
    if (!entityPickerState || rows.length === 0) return;
    if (entityPickerState.mode === "link") {
      try {
        await onAddManualRelations(
          "issue",
          rows.map((r) => r.id)
        );
        setToast({ type: TOAST_TYPE.SUCCESS, title: `已关联 ${rows.length} 个工作项` });
      } catch (err: unknown) {
        const errPayload = err as { error?: string; detail?: string } | undefined;
        setToast({
          type: TOAST_TYPE.ERROR,
          title: "关联工作项失败",
          message: errPayload?.error || errPayload?.detail || "请稍后重试",
        });
        throw err;
      }
      return;
    }
    const payloads: TEntityEmbedInsertPayload[] = rows.map((row) => {
      const code = row.project__identifier ? `${row.project__identifier}-${row.sequence_id}` : String(row.sequence_id);
      entityMetaCtx?.registerOptimisticMeta({
        entity_type: "issue",
        entity_id: row.id,
        code,
        title: row.name,
        status_label: row.state__name || "",
        status_color: row.state__color || "#64748b",
        status_group: row.state__group || "",
        type_name: "工作项",
        assignee_name: "",
        assignee_ids: [],
        project_id: row.project_id || projectId,
        product_id: null,
        is_archived: false,
      });
      return {
        entity_identifier: row.id,
        entity_name: "issue",
        project_identifier: projectId,
        workspace_identifier: workspaceSlug,
        entity_code: code,
        entity_title: row.name,
      };
    });
    entityPickerState.onInsert?.(payloads);
    markLocalEditing();
  };

  const handleSubmitPickedRequirements = async (items: TDocumentPickedRequirement[]) => {
    if (!entityPickerState || items.length === 0) return;
    if (entityPickerState.mode === "link") {
      const devIds = items.filter((i) => i.kind === "requirement").map((i) => i.id);
      const crIds = items.filter((i) => i.kind === "customer_requirement").map((i) => i.id);
      if (devIds.length > 0) await onAddManualRelations("requirement", devIds);
      if (crIds.length > 0) await onAddManualRelations("customer_requirement", crIds);
      setToast({ type: TOAST_TYPE.SUCCESS, title: `已关联 ${items.length} 项需求` });
      return;
    }
    const payloads: TEntityEmbedInsertPayload[] = items.map((item) => {
      entityMetaCtx?.registerOptimisticMeta({
        entity_type: item.kind,
        entity_id: item.id,
        code: item.code,
        title: item.title,
        status_label: "",
        status_color: "",
        status_group: "",
        type_name: item.kind === "requirement" ? "研发需求" : "客户需求",
        assignee_name: "",
        assignee_ids: [],
        project_id: projectId,
        product_id: item.productId ?? null,
        is_archived: false,
      });
      return {
        entity_identifier: item.id,
        entity_name: item.kind,
        project_identifier: projectId,
        workspace_identifier: workspaceSlug,
        entity_code: item.code,
        entity_title: item.title,
      };
    });
    entityPickerState.onInsert?.(payloads);
    markLocalEditing();
  };

  const handleSubmitPickedCycles = async (cycles: ICycle[]) => {
    if (!entityPickerState || cycles.length === 0) return;
    if (entityPickerState.mode === "link") {
      await onAddManualRelations(
        "cycle",
        cycles.map((c) => c.id)
      );
      setToast({ type: TOAST_TYPE.SUCCESS, title: `已关联 ${cycles.length} 个迭代` });
      return;
    }
    const payloads: TEntityEmbedInsertPayload[] = cycles.map((cycle) => {
      entityMetaCtx?.registerOptimisticMeta({
        entity_type: "cycle",
        entity_id: cycle.id,
        code: "",
        title: cycle.name,
        status_label: cycle.status || "",
        status_color: "",
        status_group: cycle.status || "",
        type_name: "迭代",
        assignee_name: "",
        assignee_ids: cycle.owned_by_id ? [cycle.owned_by_id] : [],
        project_id: projectId,
        product_id: null,
        is_archived: false,
      });
      return {
        entity_identifier: cycle.id,
        entity_name: "cycle",
        project_identifier: projectId,
        workspace_identifier: workspaceSlug,
        entity_code: "",
        entity_title: cycle.name,
      };
    });
    entityPickerState.onInsert?.(payloads);
    markLocalEditing();
  };

  const handleSubmitPickedReleases = async (releases: IRelease[]) => {
    if (!entityPickerState || releases.length === 0) return;
    if (entityPickerState.mode === "link") {
      await onAddManualRelations(
        "release",
        releases.map((r) => r.id)
      );
      setToast({ type: TOAST_TYPE.SUCCESS, title: `已关联 ${releases.length} 个发布` });
      return;
    }
    const payloads: TEntityEmbedInsertPayload[] = releases.map((release) => {
      entityMetaCtx?.registerOptimisticMeta({
        entity_type: "release",
        entity_id: release.id,
        code: "",
        title: release.name,
        status_label: release.status || "",
        status_color: "",
        status_group: release.status || "",
        type_name: "发布",
        assignee_name: "",
        assignee_ids: release.lead_id ? [release.lead_id] : [],
        project_id: projectId,
        product_id: release.product_id ?? null,
        is_archived: false,
      });
      return {
        entity_identifier: release.id,
        entity_name: "release",
        project_identifier: projectId,
        workspace_identifier: workspaceSlug,
        entity_code: "",
        entity_title: release.name,
      };
    });
    entityPickerState.onInsert?.(payloads);
    markLocalEditing();
  };

  const mentionSearchCallbackRef = useRef(mentionSearchCallback);
  mentionSearchCallbackRef.current = mentionSearchCallback;

  const resolveMentionDisplayDetailsRef = useRef(resolveMentionDisplayDetails);
  resolveMentionDisplayDetailsRef.current = resolveMentionDisplayDetails;

  const handleExitHistoryMode = () => {
    onSelectVersion(null);
    setActiveSidePanel(null);
  };

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-surface-1">
      {/* 飞书原生单行 52px 顶栏（常态与历史预览态自动切换，彻底移除常驻格式化工具栏） */}
      {previewVersion ? (
        <header className="flex h-[52px] shrink-0 items-center justify-between gap-3 border-b border-subtle bg-surface-1 px-4.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={handleExitHistoryMode}
              className="h-7.5 shrink-0 rounded-md bg-surface-2 px-3 text-[13px] font-medium text-primary transition-colors hover:bg-layer-1 whitespace-nowrap"
            >
              {t("project_page.actions.back")}
            </button>

            <span
              className={`text-[11.5px] ${cn(
                "inline-flex h-5.5 shrink-0 items-center rounded px-2 font-semibold whitespace-nowrap",
                previewVersion.is_named
                  ? "bg-[#3370FF]/12 text-[#3370FF] dark:bg-[#5B8CFF]/20 dark:text-[#7BA4FF]"
                  : "bg-surface-2 text-secondary"
              )}`}
            >
              {previewVersion.is_named ? "命名版本" : "自动记录"}
            </span>

            <span className="truncate text-[13.5px] font-semibold text-primary">
              {previewVersion.is_named
                ? previewVersion.version_name
                : formatDocDateTimeCompact(previewVersion.last_saved_at)}
            </span>

            <span className="hidden truncate text-[12.5px] text-tertiary md:inline">
              {previewVersion.owned_by_detail?.display_name || "项目成员"}
              {previewVersion.is_named ? ` · ${formatDocDateTimeCompact(previewVersion.last_saved_at)}` : ""}
            </span>

            {showVersionDiff && previewDiff && (previewDiff.addedCount > 0 || previewDiff.removedCount > 0) && (
              <span className="inline-flex h-5.5 shrink-0 items-center gap-1.5 rounded bg-surface-2 px-2 text-[12px] font-semibold whitespace-nowrap">
                {previewDiff.addedCount > 0 && (
                  <span className="text-success-primary">+{previewDiff.addedCount}</span>
                )}
                {previewDiff.removedCount > 0 && (
                  <span className="text-danger-primary">-{previewDiff.removedCount}</span>
                )}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <label className="inline-flex cursor-pointer items-center gap-2 select-none whitespace-nowrap">
              <button
                type="button"
                role="switch"
                aria-checked={showVersionDiff}
                onClick={() => setShowVersionDiff((prev) => !prev)}
                className={cn(
                  "relative inline-flex h-[18px] w-[32px] shrink-0 items-center rounded-full p-[2px] transition-colors",
                  showVersionDiff ? "bg-[#3370FF]" : "bg-layer-3 ring-1 ring-strong"
                )}
              >
                <span
                  className={cn(
                    "size-[14px] rounded-full bg-surface-1 shadow-sm transition-transform",
                    showVersionDiff ? "translate-x-[14px]" : "translate-x-0"
                  )}
                />
              </button>
              <span className="text-[13px] text-secondary">显示更改</span>
            </label>

            {canCreate && (
              <button
                type="button"
                onClick={() => setPendingCopyVersion(previewVersion)}
                className="h-7.5 shrink-0 rounded-md border border-strong bg-surface-1 px-3 text-[13px] font-medium text-primary transition-colors hover:bg-layer-1 whitespace-nowrap"
              >
                另存为副本
              </button>
            )}
            {canEdit && !page.is_locked && !page.archived_at && (
              <button
                type="button"
                disabled={isRestoringVersion}
                onClick={() => setPendingRestoreVersion(previewVersion)}
                className="h-7.5 shrink-0 rounded-md bg-[#3370FF] px-3.5 text-[13px] font-medium text-white transition-colors hover:bg-[#245BDB] disabled:opacity-50 whitespace-nowrap"
              >
                {isRestoringVersion ? "还原中..." : "还原此版本"}
              </button>
            )}
          </div>
        </header>
      ) : (
        <header
          className={cn(
            "z-20 flex h-[52px] shrink-0 items-center justify-between gap-4 bg-surface-1 pr-4.5 pl-3.5 transition-shadow",
            isScrolled && "border-b border-subtle"
          )}
        >
          {/* 顶栏左：展开目录（折叠时）+ 面包屑 + 收藏星标 + 极淡保存状态 */}
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {isTreeCollapsed && (
              <button
                type="button"
                onClick={onToggleTree}
                title="展开目录"
                className="grid size-7.5 shrink-0 place-items-center rounded-md text-secondary transition-colors hover:bg-layer-1 hover:text-primary"
              >
                <ChevronsRight className="size-4" />
              </button>
            )}

            <nav
              className="flex min-w-0 items-center gap-1 text-[13.5px]"
              aria-label={t("project_page.labels.hierarchy_aria")}
            >
              <button
                type="button"
                onClick={onNavigateHome}
                className="shrink-0 rounded px-1.5 py-0.5 text-secondary transition-colors hover:bg-layer-1 hover:text-primary"
              >
                {t("project_page.sections.all")}
              </button>

              {ancestors.map((anc) => (
                <span key={anc.id} className="flex min-w-0 items-center gap-1">
                  <span className="text-placeholder">/</span>
                  <button
                    type="button"
                    onClick={() => {
                      if (!anc.id) return;
                      if (anc.is_folder) onSelectFolder(anc.id);
                      else onSelectDocument(anc.id);
                    }}
                    className="max-w-[150px] truncate rounded px-1.5 py-0.5 text-secondary transition-colors hover:bg-layer-1 hover:text-primary"
                  >
                    {anc.name?.trim() ||
                      (anc.is_folder ? t("project_page.untitled_folder") : t("project_page.untitled"))}
                  </button>
                </span>
              ))}

              <span className="text-placeholder">/</span>
              <span className="max-w-[260px] truncate px-1 font-medium text-primary" title={pageTitleText}>
                {pageTitleText}
              </span>
            </nav>

            <button
              type="button"
              onClick={() => void onToggleFavorite(page)}
              title={page.is_favorite ? "取消收藏" : t("project_page.actions.favorite")}
              className={cn(
                "grid size-7 shrink-0 place-items-center rounded-md transition-colors hover:bg-layer-1",
                page.is_favorite ? "text-[#FFAB00]" : "text-tertiary hover:text-primary"
              )}
            >
              <Star className={cn("size-4", page.is_favorite && "fill-current")} />
            </button>

            <span
              className={`text-[12px] ${cn(
                "ml-1 shrink-0 whitespace-nowrap",
                syncStatusText.isWarn ? "inline text-warning-primary" : "hidden text-tertiary xl:inline"
              )}`}
              title={
                isOfflineDisconnected
                  ? "协同连接已断开，已启用离线自动缓存"
                  : collabState?.isServerSynced
                    ? "实时协同已同步"
                    : "正在建立实时协同连接"
              }
            >
              {syncStatusText.text}
            </span>

            {page.is_locked && (
              <span className="ml-1 inline-flex h-5 shrink-0 items-center rounded bg-warning-subtle px-1.5 text-[11.5px] font-medium text-warning-primary">
                已锁定
              </span>
            )}
          </div>

          {/* 顶栏右：在线协作者 + 飞书蓝主按钮「分享」+ 历史 / 附件 / 更多 */}
          <div ref={headerPopoverRef} className="relative flex shrink-0 items-center gap-2">
            {/* 叠放协作者彩环头像组 */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenHeaderPopover((cur) => (cur === "collab" ? null : "collab"))}
                title={`当前 ${onlineUsers.length} 人在线协同`}
                className="flex items-center -space-x-1.5 rounded-full px-1.5 py-1 transition-colors hover:bg-layer-1"
              >
                {onlineUsers.slice(0, 5).map((u) => {
                  const avatarBg = getDocAvatarColor(u.id || u.name);
                  return (
                    <span
                      key={`${u.clientId}-${u.id}`}
                      style={{ backgroundColor: avatarBg }}
                      className="relative grid size-6.5 place-items-center rounded-full border-2 border-surface-1 text-[10.5px] font-semibold text-white"
                    >
                      {getDocAvatarChar(u.name)}
                      <span className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full border border-surface-1 bg-success-primary" />
                    </span>
                  );
                })}
              </button>
              {openHeaderPopover === "collab" && (
                <CollaboratorsPopover users={onlineUsers} currentUserId={currentUser?.id} />
              )}
            </div>

            {/* 飞书招牌主蓝按钮：分享（纯文字无图标） */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenHeaderPopover((cur) => (cur === "share" ? null : "share"))}
                className="h-7.5 rounded-md bg-[#3370FF] px-3.5 text-[13px] font-medium text-white transition-colors hover:bg-[#245BDB] whitespace-nowrap"
              >
                分享
              </button>
              {openHeaderPopover === "share" && (
                <ShareAccessPopover
                  page={page}
                  canEdit={canEdit}
                  canManageAccess={canManageAccess}
                  onSelectAccess={() => {
                    setOpenHeaderPopover(null);
                    onRequestToggleAccess(page);
                  }}
                  onCopyLink={() => {
                    setOpenHeaderPopover(null);
                    void copyTextToClipboard(window.location.href).then(
                      () => setToast({ type: TOAST_TYPE.SUCCESS, title: t("project_page.toasts.link_copied") }),
                      () => setToast({ type: TOAST_TYPE.ERROR, title: t("project_page.toasts.link_copy_failed") })
                    );
                  }}
                  onOpenExport={() => {
                    setOpenHeaderPopover(null);
                    setIsExportModalOpen(true);
                  }}
                />
              )}
            </div>

            {/* 历史记录图标 */}
            <button
              type="button"
              onClick={handleToggleHistoryPanel}
              title="历史记录"
              className={cn(
                "grid size-7.5 place-items-center rounded-md transition-colors",
                activeSidePanel === "history"
                  ? "bg-[#3370FF]/10 text-[#3370FF] dark:bg-[#5B8CFF]/16 dark:text-[#7BA4FF]"
                  : "text-secondary hover:bg-layer-1 hover:text-primary"
              )}
            >
              <History className="size-[17px]" />
            </button>

            {/* 笔记附件图标 + 数字角标 */}
            <button
              type="button"
              onClick={handleToggleAttachPanel}
              title={t("project_page.labels.attachments")}
              className={cn(
                "relative grid size-7.5 place-items-center rounded-md transition-colors",
                activeSidePanel === "attachments"
                  ? "bg-[#3370FF]/10 text-[#3370FF] dark:bg-[#5B8CFF]/16 dark:text-[#7BA4FF]"
                  : "text-secondary hover:bg-layer-1 hover:text-primary"
              )}
            >
              <Paperclip className="size-[17px]" />
              {attachments.length > 0 && (
                <span className="absolute -top-0.5 -right-0.5 grid h-3.5 min-w-3.5 place-items-center rounded-full border border-surface-1 bg-[#3370FF] px-1 text-[9.5px] leading-none font-semibold text-white">
                  {attachments.length}
                </span>
              )}
            </button>

            {/* 关联研发项图标 + 数字角标 */}
            <button
              type="button"
              onClick={handleToggleRelationsPanel}
              title="关联研发项"
              className={cn(
                "relative grid size-7.5 place-items-center rounded-md transition-colors",
                activeSidePanel === "relations"
                  ? "bg-[#3370FF]/10 text-[#3370FF] dark:bg-[#5B8CFF]/16 dark:text-[#7BA4FF]"
                  : "text-secondary hover:bg-layer-1 hover:text-primary"
              )}
            >
              <Link2 className="size-[17px]" />
              {effectiveRelations.total_count > 0 && (
                <span className="absolute -top-0.5 -right-0.5 grid h-3.5 min-w-3.5 place-items-center rounded-full border border-surface-1 bg-[#3370FF] px-1 text-[9.5px] leading-none font-semibold text-white">
                  {effectiveRelations.total_count}
                </span>
              )}
            </button>

            {/* 更多操作富面板 */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenHeaderPopover((cur) => (cur === "more" ? null : "more"))}
                title="更多操作"
                className={cn(
                  "grid size-7.5 place-items-center rounded-md transition-colors",
                  openHeaderPopover === "more"
                    ? "bg-layer-1 text-primary"
                    : "text-secondary hover:bg-layer-1 hover:text-primary"
                )}
              >
                <MoreHorizontal className="size-[17px]" />
              </button>
              {openHeaderPopover === "more" && (
                <MoreActionsRichPopover
                  page={page}
                  isFullWidth={isFullWidth}
                  canEdit={canEdit}
                  canCreate={canCreate}
                  onUpdateFullWidth={(fw) => {
                    setOpenHeaderPopover(null);
                    onUpdateFullWidth(pageId, fw);
                  }}
                  onOpenExport={() => {
                    setOpenHeaderPopover(null);
                    setIsExportModalOpen(true);
                  }}
                  onCopyMarkdown={() => {
                    setOpenHeaderPopover(null);
                    try {
                      editorRef.current?.copyMarkdownToClipboard();
                      setToast({ type: TOAST_TYPE.SUCCESS, title: "已复制为 Markdown 文本" });
                    } catch (error) {
                      console.error("Failed to copy markdown:", error);
                      setToast({ type: TOAST_TYPE.ERROR, title: "复制 Markdown 失败" });
                    }
                  }}
                  onOpenRename={() => {
                    setOpenHeaderPopover(null);
                    onOpenRenameModal(page);
                  }}
                  onOpenMove={() => {
                    setOpenHeaderPopover(null);
                    onOpenMoveModal(page);
                  }}
                  onDuplicate={() => {
                    setOpenHeaderPopover(null);
                    void onDuplicateDocument(pageId);
                  }}
                  onToggleLock={() => {
                    setOpenHeaderPopover(null);
                    void onToggleLock(pageId, !page.is_locked);
                  }}
                  onOpenInfo={() => {
                    setOpenHeaderPopover(null);
                    openInfoPopover();
                  }}
                  onArchive={() => {
                    setOpenHeaderPopover(null);
                    void onArchiveDocument(pageId);
                  }}
                />
              )}
            </div>
          </div>
        </header>
      )}

      {/* 超大文档 10MB 告警横幅 */}
      {showContentTooLarge && (
        <ContentLimitBanner className="mx-8 mt-2" onDismiss={() => setShowContentTooLarge(false)} />
      )}

      {/* 主画布舞台：飞书左置目录 + 纯白编辑纸面 + 右下角轻悬浮钮 + 按需右侧独立面板 */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* 飞书左置目录（历史版本预览态隐藏，避免点击跳转到被隐藏的协同画布） */}
        {!previewVersion && (
          <DocumentOutlineRail
            key={pageId}
            headings={headings}
            activeHeadingKey={activeOutlineKey}
            isPinned={isOutlinePinned}
            onPinChange={setIsOutlinePinned}
            onJumpHeading={(h, key) => {
              setActiveOutlineKey(key);
              editorRef.current?.scrollSummary(h);
            }}
          />
        )}

        {/* 纯白飞书纸面滚动区 */}
        <div
          ref={canvasScrollRef}
          onScroll={(e) => {
            const scrolled = e.currentTarget.scrollTop > 8;
            if (scrolled !== isScrolled) setIsScrolled(scrolled);
            if (!previewVersion && visibleHeadings.length > 0 && !scrollSpyRafRef.current) {
              scrollSpyRafRef.current = window.requestAnimationFrame(() => {
                scrollSpyRafRef.current = null;
                updateOutlineScrollSpy();
              });
            }
          }}
          className={cn(
            "vertical-scrollbar scrollbar-md relative flex-1 overflow-x-hidden overflow-y-auto px-10 pt-10 pb-28 sm:px-16",
            isFullWidth && hasVisibleOutline && !isOutlinePinned && "lg:pl-24"
          )}
        >
          <div
            className={cn(
              "feishu-doc-editor mx-auto w-full transition-all duration-200",
              isFullWidth ? "max-w-none" : "max-w-[820px]"
            )}
          >
            {/* 历史版本只读预览 / 红删绿增差异对比层 */}
            {previewVersion && (
              <div className="pb-6 select-text">
                <h1 className="text-[32px] leading-[1.32] font-bold tracking-[-0.015em] text-primary">
                  {pageTitleText}
                </h1>
                {titleBylineNode}

                {showVersionDiff && (
                  <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-surface-2 px-3.5 py-2 text-[12.5px] text-secondary">
                    <div className="min-w-0 truncate">
                      对比基准：<strong className="font-semibold text-primary">{previewBaselineLabel}</strong>
                    </div>
                    <div className="flex shrink-0 items-center gap-3 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="inline-block size-2.5 rounded-[3px] border border-[#4ade80] bg-[#bbf7d0]" />
                        新增内容
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="inline-block size-2.5 rounded-[3px] border border-[#f87171] bg-[#fecaca]" />
                        删除内容
                      </span>
                    </div>
                  </div>
                )}

                {isPreviewVersionLoading ? (
                  <div className="py-12 text-center text-[13px] text-tertiary">正在加载版本内容...</div>
                ) : showVersionDiff && previewDiff ? (
                  <>
                    {!previewDiff.hasChanges && (
                      <div className="mb-4 rounded-lg bg-surface-2 px-3.5 py-2.5 text-[12.5px] text-tertiary">
                        该版本与上一版本正文文字无差异（可能仅调整了排版格式）
                      </div>
                    )}
                    <div className="doc-diff-root" dangerouslySetInnerHTML={{ __html: previewDiff.html }} />
                  </>
                ) : (
                  <DocumentEditorWithRef
                    key={`version-clean-${previewVersion.id}`}
                    id={`version-preview-${previewVersion.id}`}
                    editable={false}
                    value={previewVersion.description_html || "<p></p>"}
                    fileHandler={editorFileHandler}
                    displayConfig={displayConfig}
                    disabledExtensions={["ai", "slash-commands", "collaboration-cursor"]}
                    flaggedExtensions={[]}
                    getEditorMetaData={getEditorMetaData}
                    mentionHandler={{
                      searchCallback: async () => [],
                      renderComponent: (mProps) => <EditorMentionsRoot {...mProps} />,
                      getMentionedEntityDetails: (id, name) => resolveMentionDisplayDetailsRef.current(id, name),
                    }}
                    entityEmbedHandler={readOnlyEntityEmbedHandler}
                    extendedEditorProps={extendedEditorProps}
                  />
                )}
              </div>
            )}

            {/* 实时协同块编辑层（历史预览态仅隐藏不卸载，保活 WebSocket 与瞬时还原能力） */}
            {realtimeConfig && (
              <div className={cn(previewVersion && "hidden")}>
                <CollaborativeDocumentEditorWithRef
                  key={`${pageId}-${wsSessionEpoch}`}
                  id={pageId}
                  editable={isEditable}
                  ref={editorRef}
                  titleRef={titleEditorRef}
                  titlePlaceholder={t("project_page.untitled")}
                  titleFooter={titleBylineNode}
                  handleEditorReady={setIsEditorReady}
                  containerClassName="p-0 pb-10"
                  displayConfig={displayConfig}
                  fileHandler={editorFileHandler}
                  getEditorMetaData={getEditorMetaData}
                  mentionHandler={{
                    searchCallback: (q) => mentionSearchCallbackRef.current(q),
                    renderComponent: (mProps) => <EditorMentionsRoot {...mProps} />,
                    getMentionedEntityDetails: (id, name) => resolveMentionDisplayDetailsRef.current(id, name),
                  }}
                  entityEmbedHandler={entityEmbedHandler}
                  onChange={(json, _html, meta) => {
                    if (!meta?.isMigrationUpdate) {
                      syncLiveInlineFromJson(json);
                      if (isEditableRef.current) {
                        markLocalEditing();
                      }
                    }
                  }}
                  updatePageProperties={(targetId, _event, propsPatch) => {
                    if (typeof propsPatch?.name === "string") {
                      prevPageNameRef.current = { pageId: targetId, name: propsPatch.name };
                      onLocalTitleChange(targetId, propsPatch.name);
                      if (isEditableRef.current) markLocalEditing();
                    }
                  }}
                  realtimeConfig={realtimeConfig}
                  serverHandler={serverHandler}
                  user={userConfig}
                  disabledExtensions={documentEditorExtensions.disabled}
                  flaggedExtensions={documentEditorExtensions.flagged}
                  extendedEditorProps={extendedEditorProps}
                />
              </div>
            )}

            {/* 飞书文末：下级子文档快捷卡片（彻底告别粗糙的四列附件管理表） */}
            {!previewVersion && directSubDocs.length > 0 && (
              <section className="mt-12 border-t border-subtle pt-6">
                <div className="mb-3 text-[12.5px] font-medium text-tertiary">
                  {t("project_page.labels.sub_notes_count", { count: directSubDocs.length })}
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {directSubDocs.map((sd) => {
                    const sdTitle = sd.name?.trim() || t("project_page.untitled");
                    const sdAuthor = sd.owned_by_detail?.display_name || "项目成员";
                    return (
                      <button
                        key={sd.id}
                        type="button"
                        onClick={() => sd.id && onSelectDocument(sd.id)}
                        className="flex items-center gap-3 rounded-lg border border-subtle bg-surface-2/60 px-3.5 py-3 text-left transition-colors hover:border-[#3370FF]/70 hover:bg-surface-1"
                      >
                        <FileText className="size-4.5 shrink-0 text-[#3370FF] dark:text-[#5B8CFF]" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13.5px] font-medium text-primary">{sdTitle}</div>
                          <div className="mt-0.5 text-[12px] text-tertiary">
                            {sdAuthor} · {formatDocRelativeTime(sd.updated_at)}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        </div>

        {/* 右下角极轻飞书圆形悬浮钮（文档信息浮卡 + 回到顶部） */}
        <div
          ref={infoPopoverRef}
          className={cn(
            "absolute bottom-5 z-20 flex flex-col gap-2 transition-all duration-200",
            activeSidePanel ? "right-[344px]" : "right-5"
          )}
        >
          <div className="relative">
            <button
              type="button"
              onClick={toggleInfoPopover}
              title={t("project_page.actions.info_stats")}
              className={cn(
                "grid size-8.5 place-items-center rounded-full border border-subtle bg-surface-1 text-secondary shadow-raised-100 transition-all hover:-translate-y-0.5 hover:border-[#3370FF] hover:text-[#3370FF]",
                isInfoOpen && "border-[#3370FF] text-[#3370FF]"
              )}
            >
              <Info className="size-4" />
            </button>
            {isInfoOpen && (
              <DocumentInfoPopover
                page={effectiveUpdatedAt ? { ...page, updated_at: effectiveUpdatedAt } : page}
                docInfo={docInfo}
                namedVersionCount={namedVersionCount}
                subDocumentCount={subDocumentCount}
                documentPath={documentPath}
              />
            )}
          </div>

          <button
            type="button"
            onClick={() => canvasScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
            title="回到顶部"
            className="grid size-8.5 place-items-center rounded-full border border-subtle bg-surface-1 text-secondary shadow-raised-100 transition-all hover:-translate-y-0.5 hover:border-[#3370FF] hover:text-[#3370FF]"
          >
            <ChevronUp className="size-4" />
          </button>
        </div>

        {/* 右侧按需独立面板（历史记录 / 文档附件） */}
        <DocumentRightDrawer
          activePanel={activeSidePanel}
          onClose={() => {
            setActiveSidePanel(null);
            if (previewVersion) onSelectVersion(null);
          }}
          page={page}
          isEditable={isEditable}
          canEdit={canEdit}
          canCreate={canCreate}
          attachments={attachments}
          isUploadingAttachment={isUploadingAttachment}
          onUploadAttachment={handleCollaborativeUploadAttachment}
          onPreviewAttachment={onPreviewAttachment}
          onDownloadAttachment={(att) => handleDownloadAttachment(att)}
          onInsertAttachmentCard={handleInsertAttachmentToEditor}
          onRequestDeleteAttachment={(att) => setPendingDeleteAtt(att)}
          versions={versions}
          isVersionsLoading={isVersionsLoading}
          activePreviewVersionId={previewVersion?.id ?? null}
          onFetchVersions={onFetchVersions}
          onSelectVersion={onSelectVersion}
          onOpenCreateNamedVersion={() => setNamedVersionModalTarget({ mode: "create" })}
          onOpenEditNamedVersion={(ver) =>
            setNamedVersionModalTarget({ mode: ver.is_named ? "rename" : "mark", version: ver })
          }
          onRequestRestoreVersion={(ver) => setPendingRestoreVersion(ver)}
          onRequestCopyVersion={(ver) => setPendingCopyVersion(ver)}
          onRequestUnmarkNamedVersion={(ver) => setPendingUnmarkVersion(ver)}
          relations={effectiveRelations}
          isRelationsLoading={isRelationsLoading}
          onFetchRelations={onRefreshRelations}
          onOpenRelationPicker={(kind) => setEntityPickerState({ mode: "link", kind })}
          onUnlinkRelation={onRemoveManualRelation}
          onClickRelationEntity={(item) => entityMetaCtx?.openEntity(item.entity_type, item.entity_id, item)}
        />
      </div>

      {/* 关联工作项 / 正文插入工作项卡片弹窗 */}
      <AddWorkItemsModal
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        kind="page"
        targetId={entityPickerState?.mode === "link" ? pageId : undefined}
        title={entityPickerState?.mode === "embed" ? "插入工作项卡片" : "关联工作项"}
        targetLabel={pageTitleText}
        submitLabel={
          entityPickerState?.mode === "embed"
            ? (count) => (count > 0 ? `插入 ${count} 张卡片` : "插入卡片")
            : undefined
        }
        isOpen={entityPickerState?.kind === "issue"}
        handleClose={() => setEntityPickerState(null)}
        handleOnSubmit={handleSubmitPickedIssues}
      />

      {/* 关联需求（研发需求 / 客户需求切换） / 正文插入需求卡片弹窗 */}
      <DocumentRequirementPickerModal
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        isOpen={entityPickerState?.kind === "requirement"}
        title={entityPickerState?.mode === "embed" ? "插入需求卡片" : "关联需求"}
        targetLabel={pageTitleText}
        canViewRequirement={relations.view_permissions.requirement}
        canViewCustomerRequirement={relations.view_permissions.customer_requirement}
        excludeRequirementIds={
          entityPickerState?.mode === "link" ? effectiveRelations.requirements.map((r) => r.entity_id) : []
        }
        excludeCustomerRequirementIds={
          entityPickerState?.mode === "link" ? effectiveRelations.customer_requirements.map((r) => r.entity_id) : []
        }
        submitLabel={
          entityPickerState?.mode === "embed"
            ? (count) => (count > 0 ? `插入 ${count} 张卡片` : "插入卡片")
            : undefined
        }
        onClose={() => setEntityPickerState(null)}
        onSubmit={handleSubmitPickedRequirements}
      />

      {/* 关联迭代 / 正文插入迭代卡片弹窗 */}
      <DocumentCyclePickerModal
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        isOpen={entityPickerState?.kind === "cycle"}
        title={entityPickerState?.mode === "embed" ? "插入迭代卡片" : "关联迭代"}
        targetLabel={pageTitleText}
        excludeCycleIds={entityPickerState?.mode === "link" ? effectiveRelations.cycles.map((c) => c.entity_id) : []}
        submitLabel={
          entityPickerState?.mode === "embed"
            ? (count) => (count > 0 ? `插入 ${count} 张卡片` : "插入卡片")
            : undefined
        }
        onClose={() => setEntityPickerState(null)}
        onSubmit={handleSubmitPickedCycles}
      />

      {/* 关联发布 / 正文插入发布卡片弹窗 */}
      <DocumentReleasePickerModal
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        isOpen={entityPickerState?.kind === "release"}
        title={entityPickerState?.mode === "embed" ? "插入发布卡片" : "关联发布"}
        targetLabel={pageTitleText}
        excludeReleaseIds={
          entityPickerState?.mode === "link" ? (effectiveRelations.releases ?? []).map((r) => r.entity_id) : []
        }
        submitLabel={
          entityPickerState?.mode === "embed"
            ? (count) => (count > 0 ? `插入 ${count} 张卡片` : "插入卡片")
            : undefined
        }
        onClose={() => setEntityPickerState(null)}
        onSubmit={handleSubmitPickedReleases}
      />

      {/* 创建版本 / 标记为命名版本 / 编辑版本信息弹窗 */}
      <NamedVersionFormModal
        isOpen={Boolean(namedVersionModalTarget)}
        target={namedVersionModalTarget}
        onClose={() => setNamedVersionModalTarget(null)}
        onSubmit={handleSubmitNamedVersionModal}
      />

      {/* 历史版本另存为副本弹窗 */}
      <CopyVersionModal
        isOpen={Boolean(pendingCopyVersion)}
        defaultName={
          pendingCopyVersion
            ? `${pageTitleText}（${
                pendingCopyVersion.is_named && pendingCopyVersion.version_name
                  ? pendingCopyVersion.version_name
                  : formatDocDateTimeCompact(pendingCopyVersion.last_saved_at)
              } 副本）`
            : ""
        }
        onClose={() => setPendingCopyVersion(null)}
        onSubmit={async (copyName) => {
          if (!pendingCopyVersion) return false;
          const created = await onCopyVersionAsDocument(pendingCopyVersion.id, copyName);
          return Boolean(created);
        }}
      />

      {/* 还原此版本二次确认弹窗 */}
      <AlertModalCore
        isOpen={Boolean(pendingRestoreVersion)}
        handleClose={() => setPendingRestoreVersion(null)}
        handleSubmit={handleExecuteRestoreVersion}
        isSubmitting={isRestoringVersion}
        variant="primary"
        hideIcon
        title="还原此版本"
        content={
          pendingRestoreVersion
            ? t("project_page.states.restore_version_confirm", {
                version:
                  pendingRestoreVersion.is_named && pendingRestoreVersion.version_name
                    ? `${pendingRestoreVersion.version_name}（${formatDocDateTimeCompact(pendingRestoreVersion.last_saved_at)}）`
                    : formatDocDateTimeCompact(pendingRestoreVersion.last_saved_at),
              })
            : ""
        }
        primaryButtonText={{ loading: "还原中", default: "确认还原" }}
        secondaryButtonText="取消"
      />

      {/* 取消命名版本确认弹窗 */}
      <AlertModalCore
        isOpen={Boolean(pendingUnmarkVersion)}
        handleClose={() => setPendingUnmarkVersion(null)}
        handleSubmit={async () => {
          if (!pendingUnmarkVersion) return;
          setIsUnmarkingVersion(true);
          try {
            const updated = await onUpdateVersionMeta(pendingUnmarkVersion.id, { is_named: false });
            if (updated) setPendingUnmarkVersion(null);
          } finally {
            setIsUnmarkingVersion(false);
          }
        }}
        isSubmitting={isUnmarkingVersion}
        variant="danger"
        hideIcon
        title="取消命名版本"
        content={`确认取消「${pendingUnmarkVersion?.version_name || ""}」的命名版本标记？该时间点的历史快照仍会保留在全部记录中。`}
        primaryButtonText={{ loading: "处理中", default: "确定" }}
        secondaryButtonText="取消"
      />

      {/* 导出 PDF / Markdown 弹窗 */}
      <ExportPageModal
        editorRef={editorRef.current}
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        pageTitle={pageTitleText}
      />

      {/* 删除附件确认弹窗 */}
      <AlertModalCore
        isOpen={Boolean(pendingDeleteAtt)}
        handleClose={() => setPendingDeleteAtt(null)}
        handleSubmit={async () => {
          if (!pendingDeleteAtt) return;
          setIsDeletingAtt(true);
          try {
            const ok = await handleCollaborativeRemoveAttachment(pendingDeleteAtt.id);
            if (ok) setPendingDeleteAtt(null);
          } finally {
            setIsDeletingAtt(false);
          }
        }}
        isSubmitting={isDeletingAtt}
        title={`删除附件「${pendingDeleteAtt?.name ?? ""}」？`}
        content="删除后正文内引用该文件的附件卡片将转为已移除状态。"
        primaryButtonText={{ loading: "删除中", default: "删除" }}
      />
    </div>
  );
}
