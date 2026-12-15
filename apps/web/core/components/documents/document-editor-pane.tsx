import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronsRight,
  ChevronUp,
  FileText,
  History,
  Info,
  MoreHorizontal,
  Paperclip,
  Star,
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
  TRealtimeConfig,
  TServerHandler,
} from "@plane/editor";
import {
  CollaborativeDocumentEditorWithRef,
  DocumentEditorWithRef,
  convertBinaryDataToBase64String,
  getBinaryDataFromDocumentEditorHTMLString,
} from "@plane/editor";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { EFileAssetType, EPageAccess } from "@plane/types";
import type { TPage, TPageAttachment, TPageVersion, TSearchEntityRequestPayload } from "@plane/types";
import { AlertModalCore } from "@plane/ui";
import { cn, copyTextToClipboard } from "@plane/utils";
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
import { WorkspaceService } from "@/services/workspace.service";
import {
  CollaboratorsPopover,
  DocumentInfoPopover,
  MoreActionsRichPopover,
  ShareAccessPopover,
} from "./document-header-popovers";
import { DocumentOutlineRail } from "./document-outline-rail";
import type { TDocumentSidePanel } from "./document-right-drawer";
import { DocumentRightDrawer } from "./document-right-drawer";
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
  } = props;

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
    saveTimerRef.current = window.setTimeout(() => {
      setSaveState("saved");
      setLastSavedAt(new Date().toISOString());
      saveTimerRef.current = null;
    }, 2600);
  }, []);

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
        const isErrorEvent = parsed?.action === "error" || parsed?.type === "error";
        const errorCode = parsed?.data?.error_code ?? parsed?.data?.errorCode;
        const errorMessage = parsed?.data?.error_message ?? parsed?.data?.message;
        if (isErrorEvent && errorCode === "content_too_large") {
          setShowContentTooLarge(true);
        }
        if (isErrorEvent && errorMessage) {
          setToast({
            type: TOAST_TYPE.ERROR,
            title: errorMessage,
          });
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
          throw new Error("当前文档不可编辑");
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
      previewVersion.description_html ?? "<p></p>"
    );
  }, [previewVersion, showVersionDiff]);

  const previewBaselineLabel = useMemo(() => {
    const prev = previewVersion?.previous_version;
    if (!prev) return "初始空白文档";
    const who = prev.owned_by_detail?.display_name || "项目成员";
    const timeText = prev.last_saved_at ? formatDocDateTimeCompact(prev.last_saved_at) : "";
    if (prev.is_named && prev.version_name) {
      return `${prev.version_name}${timeText ? `（${timeText}）` : ""} · ${who}`;
    }
    return `${timeText}${timeText ? " · " : ""}${who}`;
  }, [previewVersion]);

  const handleInsertAttachmentToEditor = (att: TPageAttachment) => {
    editorRef.current?.insertUploadedAttachmentCard?.({
      assetId: att.id,
      name: att.name,
      size: att.size,
      mimeType: att.mime_type,
    });
    setToast({ type: TOAST_TYPE.SUCCESS, title: "已在正文当前位置插入附件卡片" });
  };

  const pageTitleText = page.name?.trim() || "无标题文档";
  const documentPath = useMemo(() => {
    const rootLabel = (page.access ?? 0) === EPageAccess.PRIVATE ? "私有文档" : "公开文档";
    const ancestorNames = ancestors.map((a) => a.name?.trim() || (a.is_folder ? "未命名文件夹" : "无标题文档"));
    return [rootLabel, ...ancestorNames, pageTitleText].join(" › ");
  }, [page.access, ancestors, pageTitleText]);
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
      </div>
    ),
    [authorAvatarColor, authorName, effectiveUpdatedAt]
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
              返回文档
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

            <nav className="flex min-w-0 items-center gap-1 text-[13.5px]" aria-label="文档层级路径">
              <button
                type="button"
                onClick={onNavigateHome}
                className="shrink-0 rounded px-1.5 py-0.5 text-secondary transition-colors hover:bg-layer-1 hover:text-primary"
              >
                全部文档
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
                    {anc.name?.trim() || (anc.is_folder ? "未命名文件夹" : "无标题文档")}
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
              title={page.is_favorite ? "取消收藏" : "收藏文档"}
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
                      () => setToast({ type: TOAST_TYPE.SUCCESS, title: "文档链接已复制" }),
                      () => setToast({ type: TOAST_TYPE.ERROR, title: "复制文档链接失败" })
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

            {/* 文档附件图标 + 数字角标 */}
            <button
              type="button"
              onClick={handleToggleAttachPanel}
              title="文档附件"
              className={cn(
                "relative grid size-7.5 place-items-center rounded-md transition-colors",
                activeSidePanel === "attachments"
                  ? "bg-[#3370FF]/10 text-[#3370FF] dark:bg-[#5B8CFF]/16 dark:text-[#7BA4FF]"
                  : "text-secondary hover:bg-layer-1 hover:text-primary"
              )}
            >
              <Paperclip className="size-[17px]" />
              {attachments.length > 0 && (
                <span className="absolute top-0.5 right-0 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-[#3370FF] px-1 text-[9.5px] leading-none font-semibold text-white">
                  {attachments.length}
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
                      getMentionedEntityDetails: (uid: string) => ({
                        display_name: getUserDetails(uid)?.display_name ?? "",
                      }),
                    }}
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
                  titleFooter={titleBylineNode}
                  handleEditorReady={setIsEditorReady}
                  containerClassName="p-0 pb-10"
                  displayConfig={displayConfig}
                  fileHandler={editorFileHandler}
                  getEditorMetaData={getEditorMetaData}
                  mentionHandler={{
                    searchCallback: async (q) => {
                      const res = await fetchEntityCallback({
                        count: 10,
                        query: q,
                        query_type: ["user_mention"],
                      });
                      return [
                        {
                          key: "user_mention",
                          title: "项目成员",
                          items: (res?.user_mention ?? []).map((u) => ({
                            id: u.id,
                            entity_identifier: u.id,
                            entity_name: "user_mention" as const,
                            title: u.display_name,
                            icon: null,
                          })),
                        },
                      ];
                    },
                    renderComponent: (mProps) => <EditorMentionsRoot {...mProps} />,
                    getMentionedEntityDetails: (uid: string) => ({
                      display_name: getUserDetails(uid)?.display_name ?? "",
                    }),
                  }}
                  onChange={(_json, _html, meta) => {
                    if (!meta?.isMigrationUpdate && isEditable) {
                      markLocalEditing();
                    }
                  }}
                  updatePageProperties={(targetId, _event, propsPatch) => {
                    if (typeof propsPatch?.name === "string") {
                      prevPageNameRef.current = { pageId: targetId, name: propsPatch.name };
                      onLocalTitleChange(targetId, propsPatch.name);
                      if (isEditable) markLocalEditing();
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
                  下级子文档（{directSubDocs.length}）
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {directSubDocs.map((sd) => {
                    const sdTitle = sd.name?.trim() || "无标题文档";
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
              title="文档信息与字数统计"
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
        />
      </div>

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
            ? `确认将文档内容还原至「${
                pendingRestoreVersion.is_named && pendingRestoreVersion.version_name
                  ? `${pendingRestoreVersion.version_name}（${formatDocDateTimeCompact(pendingRestoreVersion.last_saved_at)}）`
                  : formatDocDateTimeCompact(pendingRestoreVersion.last_saved_at)
              }」？还原前系统会自动将当前最新内容保存为一条新的历史记录，可随时撤回。`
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
