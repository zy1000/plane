import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Eye, LayoutGrid, List, Maximize2, Pencil, Trash2, UploadCloud } from "lucide-react";
import { useDropzone } from "react-dropzone";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Tooltip } from "@plane/propel/tooltip";
import { AlertModalCore } from "@plane/ui";
import { getFileIcon } from "@/components/icons/attachment";
import { canDownloadFile } from "@/helpers/network-zone.helper";
import { AttachmentDescriptionModal, type TAttachmentDescriptionTarget } from "./attachment-description-modal";
import { AttachmentEditModal } from "./attachment-edit-modal";
import { AttachmentUploader } from "./attachment-uploader";
import {
  type TAttachmentViewMode,
  formatAttachmentDate,
  formatAttachmentSize,
  formatAttachmentTime,
  getAttachmentExt,
  getDocBadgeClasses,
  isAttachmentImage,
  isAttachmentPreviewable,
  normalizeFileIconKey,
  registerCustomAttachmentUpload,
  splitAttachmentFilename,
  unregisterCustomAttachmentUpload,
} from "./utils";

export type TUniversalAttachmentItem = {
  id: string;
  name: string;
  description?: string;
  size: number;
  type?: string;
  created_by?: string | null;
  created_by_name?: string;
  created_at?: string | null;
  updated_at?: string | null;
  can_download?: boolean;
  /** 表单暂存态（尚未上传到后端）的本地文件与预览 URL */
  pendingFile?: File;
  localPreviewUrl?: string;
  /** 服务端可直接访问的缩略图 URL（如有） */
  thumbnailUrl?: string;
};

export type TExternalUploadTask = {
  id: string;
  name: string;
  size: number;
  progress: number;
  done?: boolean;
  error?: string;
};

export type TUniversalAttachmentPanelHandle = {
  /** 唤起面板内置的系统文件选择框 */
  openFilePicker: () => void;
};

type TInternalUploadTask = TExternalUploadTask;

export type TUniversalAttachmentPanelProps = {
  items: TUniversalAttachmentItem[];
  /** 是否允许拖拽/选择上传文件 */
  canUpload?: boolean;
  /** 是否允许修改文件名称与文件描述（缺省跟随 canUpload） */
  canEditMeta?: boolean;
  /** 是否允许删除（全局开关，可配合 canDeleteItem 细化到单条） */
  canDelete?: boolean;
  /** 逐条删除权判断（如阶段评审普通参与者仅可删本人附件） */
  canDeleteItem?: (item: TUniversalAttachmentItem) => boolean;
  /** 逐条编辑权判断（缺省按 canEditMeta） */
  canEditItem?: (item: TUniversalAttachmentItem) => boolean;
  /** 弹窗紧凑模式：列表精简为「文件名称 / 文件描述 / 大小 / 操作」 */
  compact?: boolean;
  /** 锁定态（例如创建弹窗提交上传期间禁止继续操作） */
  locked?: boolean;
  /** 默认列表显示（可传 grid 覆盖，默认固定 list） */
  defaultViewMode?: TAttachmentViewMode;
  /** 方式 1：组件托管上传队列与进度（每选/拖一个文件并发调用） */
  onUploadFile?: (file: File, onProgress: (percent: number) => void) => Promise<void>;
  /** 方式 1 配套：整批文件全部上传结算后只回调一次（用于统一静默刷新列表，避免闪动） */
  onUploadBatchComplete?: (summary: { succeeded: number; failed: number }) => Promise<void> | void;
  /** 可选单文件大小上限（字节）；超限文件跳过并提示 */
  maxFileSize?: number;
  /** 方式 2：外部接管批量文件（如表单暂存或自定义队列） */
  onFilesSelected?: (files: File[]) => void;
  /** 外部托管队列时的上传进度展示 */
  externalUploads?: TExternalUploadTask[];
  /** 外部托管队列时的失败项移除回调 */
  onRemoveExternalUpload?: (id: string) => void;
  /** 修改文件名称与文件描述（列表中失焦/回车或缩略图弹窗点确定时触发） */
  onUpdateMeta?: (id: string, patch: { name: string; description: string }) => Promise<void> | void;
  /** 单个删除回调 */
  onDelete?: (item: TUniversalAttachmentItem) => Promise<void> | void;
  /** 删除前是否弹二次确认弹窗（详情页默认 true，暂存弹窗可设 false） */
  confirmDelete?: boolean;
  /** 预览回调与是否支持预览判定 */
  onPreview?: (item: TUniversalAttachmentItem) => void;
  canPreviewItem?: (item: TUniversalAttachmentItem) => boolean;
  /** 下载回调 */
  onDownload?: (item: TUniversalAttachmentItem) => void;
  /** 切到缩略图视图时按需获取图片缩略图 URL（适合走 download_url 接口的模块） */
  resolveThumbnailUrl?: (item: TUniversalAttachmentItem) => Promise<string | null>;
  /** 批量下载回调（传了即开启多选勾选框与批量下载按钮，保留需求/迭代/发布原有能力） */
  onBatchDownload?: (selectedIds: string[]) => Promise<void> | void;
  batchDownloading?: boolean;
  /** 加载中占位 */
  isLoading?: boolean;
  /** 空态提示文案（只读态无文件时） */
  emptyText?: string;
  /** 额外操作区插槽（例如工具栏右侧附加按钮） */
  toolbarExtra?: React.ReactNode;
  /** 命令式句柄（供外层快捷操作按钮在已有附件且已展开时直接唤起文件选择框） */
  panelRef?: React.MutableRefObject<TUniversalAttachmentPanelHandle | null>;
  /** 上传队列是否存在进行中/失败项的状态回调（供外层避免在上传期间误隐藏） */
  onActiveUploadsChange?: (hasUploads: boolean) => void;
};

type TDraftRow = {
  base: string;
  ext: string;
  description: string;
  saving?: boolean;
  invalid?: boolean;
};

export const UniversalAttachmentPanel = ({
  items,
  canUpload = false,
  canEditMeta,
  canDelete = false,
  canDeleteItem,
  canEditItem,
  compact = false,
  locked = false,
  defaultViewMode = "list",
  onUploadFile,
  onUploadBatchComplete,
  maxFileSize,
  onFilesSelected,
  externalUploads,
  onRemoveExternalUpload,
  onUpdateMeta,
  onDelete,
  confirmDelete = true,
  onPreview,
  canPreviewItem,
  onDownload,
  resolveThumbnailUrl,
  onBatchDownload,
  batchDownloading = false,
  isLoading = false,
  emptyText = "暂无附件",
  toolbarExtra,
  panelRef,
  onActiveUploadsChange,
}: TUniversalAttachmentPanelProps) => {
  const { t } = useTranslation();
  const effectiveCanUpload = canUpload && !locked && Boolean(onUploadFile || onFilesSelected);
  const effectiveCanEditMeta = (canEditMeta ?? canUpload) && !locked && Boolean(onUpdateMeta);
  const effectiveCanDelete = canDelete && !locked && Boolean(onDelete);
  const showBatchSelect = Boolean(onBatchDownload);

  // 默认就列表显示（按用户要求）
  const [viewMode, setViewMode] = useState<TAttachmentViewMode>(defaultViewMode);
  const [internalUploads, setInternalUploads] = useState<TInternalUploadTask[]>([]);
  const [drafts, setDrafts] = useState<Record<string, TDraftRow>>({});
  const [editingItem, setEditingItem] = useState<TUniversalAttachmentItem | null>(null);
  const [expandingDescription, setExpandingDescription] = useState<TAttachmentDescriptionTarget | null>(null);
  const [deletingItem, setDeletingItem] = useState<TUniversalAttachmentItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [thumbCache, setThumbCache] = useState<Record<string, string>>({});

  const mountedUploadIdsRef = useRef<Set<string>>(new Set());
  const loadingThumbsRef = useRef<Set<string>>(new Set());

  useEffect(
    () => () => {
      for (const id of mountedUploadIdsRef.current) {
        unregisterCustomAttachmentUpload(id);
      }
      mountedUploadIdsRef.current.clear();
    },
    []
  );

  // 同步外部 items 变化到未处于编辑焦点的草稿，清理已删除项的选中态与草稿
  useEffect(() => {
    const idSet = new Set(items.map((item) => item.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (idSet.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
    setDrafts((prev) => {
      let changed = false;
      const next: Record<string, TDraftRow> = {};
      for (const [id, row] of Object.entries(prev)) {
        if (idSet.has(id)) next[id] = row;
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [items]);

  // 切到缩略图视图时，按需懒加载没有直接 URL 的图片缩略图
  useEffect(() => {
    if (viewMode !== "grid" || !resolveThumbnailUrl) return;
    let cancelled = false;

    for (const item of items) {
      if (!isAttachmentImage({ name: item.name, type: item.type ?? "" })) continue;
      if (item.localPreviewUrl || item.thumbnailUrl || thumbCache[item.id]) continue;
      if (loadingThumbsRef.current.has(item.id)) continue;

      loadingThumbsRef.current.add(item.id);
      void resolveThumbnailUrl(item)
        .then((url) => {
          if (!cancelled && url) {
            setThumbCache((prev) => ({ ...prev, [item.id]: url }));
          }
        })
        .catch(() => {
          // 加载失败保留默认图标卡片
        })
        .finally(() => {
          loadingThumbsRef.current.delete(item.id);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [items, resolveThumbnailUrl, thumbCache, viewMode]);

  const handleFiles = useCallback(
    (files: File[]) => {
      if (!effectiveCanUpload || files.length === 0) return;

      let acceptedFiles = files;
      if (maxFileSize && maxFileSize > 0) {
        const valid: File[] = [];
        let rejected = 0;
        for (const file of files) {
          if (file.size > maxFileSize) rejected += 1;
          else valid.push(file);
        }
        if (rejected > 0) {
          setToast({
            type: TOAST_TYPE.ERROR,
            title: t("toast.error"),
            message: t("attachment.file_size_limit", { size: Math.round(maxFileSize / 1024 / 1024) }),
          });
        }
        acceptedFiles = valid;
        if (acceptedFiles.length === 0) return;
      }

      if (onFilesSelected) {
        onFilesSelected(acceptedFiles);
        return;
      }
      if (!onUploadFile) return;

      const tasks = acceptedFiles.map((file, idx) => ({
        id: `uatt_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
        file,
      }));
      const batchIdSet = new Set(tasks.map((task) => task.id));

      setInternalUploads((prev) => [
        ...prev,
        ...tasks.map((task) => ({
          id: task.id,
          name: task.file.name,
          size: task.file.size,
          progress: 5,
          done: false,
        })),
      ]);

      for (const task of tasks) {
        mountedUploadIdsRef.current.add(task.id);
        registerCustomAttachmentUpload(task.id);
      }

      // 整批并发上传，期间只推进进度并标 done，全部结算后统一刷新一次列表再清除进度条，避免逐条闪动
      void Promise.allSettled(
        tasks.map((task) =>
          onUploadFile(task.file, (percent) => {
            setInternalUploads((prev) =>
              prev.map((row) =>
                row.id === task.id ? { ...row, progress: Math.max(5, Math.min(99, percent)) } : row
              )
            );
          })
            .then(() => {
              setInternalUploads((prev) =>
                prev.map((row) => (row.id === task.id ? { ...row, progress: 100, done: true } : row))
              );
            })
            .catch((error: any) => {
              const msg = error?.error || error?.detail || error?.message || "上传失败";
              setInternalUploads((prev) =>
                prev.map((row) => (row.id === task.id ? { ...row, progress: 0, done: false, error: String(msg) } : row))
              );
              setToast({ type: TOAST_TYPE.ERROR, title: `${task.file.name} 上传失败` });
              throw error;
            })
        )
      ).then(async (results) => {
        const succeeded = results.filter((r) => r.status === "fulfilled").length;
        const failed = results.length - succeeded;
        try {
          if (succeeded > 0 && onUploadBatchComplete) {
            await onUploadBatchComplete({ succeeded, failed });
          }
        } finally {
          for (const task of tasks) {
            mountedUploadIdsRef.current.delete(task.id);
            unregisterCustomAttachmentUpload(task.id);
          }
          setInternalUploads((prev) => prev.filter((row) => !(batchIdSet.has(row.id) && row.done)));
        }
      });
    },
    [effectiveCanUpload, maxFileSize, onFilesSelected, onUploadBatchComplete, onUploadFile, t]
  );

  const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
    disabled: !effectiveCanUpload,
    multiple: true,
    noClick: true,
    noKeyboard: true,
    noDragEventsBubbling: true,
    onDropAccepted: handleFiles,
  });

  useEffect(() => {
    if (!panelRef) return;
    panelRef.current = { openFilePicker: open };
    return () => {
      panelRef.current = null;
    };
  }, [open, panelRef]);

  const getRowDraft = (item: TUniversalAttachmentItem): TDraftRow => {
    const existing = drafts[item.id];
    if (existing) return existing;
    const parts = splitAttachmentFilename(item.name);
    return {
      base: parts.base,
      ext: parts.ext,
      description: item.description ?? "",
    };
  };

  const setRowDraft = (item: TUniversalAttachmentItem, patch: Partial<TDraftRow>) => {
    setDrafts((prev) => {
      const current = prev[item.id] ?? {
        ...splitAttachmentFilename(item.name),
        description: item.description ?? "",
      };
      return {
        ...prev,
        [item.id]: { ...current, ...patch },
      };
    });
  };

  const commitRowDraft = useCallback(
    async (item: TUniversalAttachmentItem, override?: TDraftRow) => {
      if (!onUpdateMeta) return;
      const draft = override ?? drafts[item.id];
      if (!draft || draft.saving) return;

      const trimmedBase = draft.base.trim();
      if (!trimmedBase) {
        setToast({ type: TOAST_TYPE.ERROR, title: "文件名称不能为空" });
        setDrafts((prev) => {
          const next = { ...prev };
          delete next[item.id];
          return next;
        });
        return;
      }

      const nextName = `${trimmedBase}${draft.ext}`;
      const nextDesc = draft.description.trim();
      const origDesc = (item.description ?? "").trim();
      if (nextName === item.name && nextDesc === origDesc) {
        setDrafts((prev) => {
          const next = { ...prev };
          delete next[item.id];
          return next;
        });
        return;
      }

      setRowDraft(item, { saving: true, invalid: false });
      try {
        await onUpdateMeta(item.id, { name: nextName, description: nextDesc });
        setDrafts((prev) => {
          const next = { ...prev };
          delete next[item.id];
          return next;
        });
      } catch (error: any) {
        const msg = error?.error || error?.detail || error?.message || "保存附件信息失败";
        setToast({ type: TOAST_TYPE.ERROR, title: String(msg) });
        setDrafts((prev) => {
          const next = { ...prev };
          delete next[item.id];
          return next;
        });
      }
    },
    [drafts, onUpdateMeta]
  );

  const handleEditModalSave = async (assetId: string, nextName: string, nextDescription: string) => {
    if (!onUpdateMeta) return;
    try {
      await onUpdateMeta(assetId, { name: nextName, description: nextDescription });
    } catch (error: any) {
      const msg = error?.error || error?.detail || error?.message || "保存附件信息失败";
      setToast({ type: TOAST_TYPE.ERROR, title: String(msg) });
    }
  };

  const handleDescriptionModalSave = async (assetId: string, nextDescription: string) => {
    if (!onUpdateMeta) return;
    const item = items.find((row) => row.id === assetId);
    if (!item) return;
    const draft = drafts[assetId];
    const trimmedBase = draft?.base.trim();
    const nextName = trimmedBase ? `${trimmedBase}${draft.ext}` : item.name;
    const origDesc = (item.description ?? "").trim();
    if (nextName === item.name && nextDescription === origDesc) {
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[assetId];
        return next;
      });
      return;
    }
    try {
      await onUpdateMeta(assetId, { name: nextName, description: nextDescription });
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[assetId];
        return next;
      });
    } catch (error: any) {
      const msg = error?.error || error?.detail || error?.message || "保存文件描述失败";
      setToast({ type: TOAST_TYPE.ERROR, title: String(msg) });
      throw error;
    }
  };

  const requestDelete = (item: TUniversalAttachmentItem) => {
    if (!onDelete) return;
    if (confirmDelete && !item.pendingFile) {
      setDeletingItem(item);
      return;
    }
    void Promise.resolve(onDelete(item)).catch((error: any) => {
      const msg = error?.error || error?.detail || error?.message || "删除附件失败";
      setToast({ type: TOAST_TYPE.ERROR, title: String(msg) });
    });
  };

  const confirmDeleteAction = async () => {
    if (!deletingItem || !onDelete) return;
    setIsDeleting(true);
    try {
      await onDelete(deletingItem);
      setDeletingItem(null);
    } catch (error: any) {
      const msg = error?.error || error?.detail || error?.message || "删除附件失败";
      setToast({ type: TOAST_TYPE.ERROR, title: String(msg) });
    } finally {
      setIsDeleting(false);
    }
  };

  const allUploads = useMemo(
    () => [...(externalUploads ?? []), ...internalUploads],
    [externalUploads, internalUploads]
  );
  const activeUploads = useMemo(() => allUploads.filter((task) => !task.error), [allUploads]);
  const failedUploads = useMemo(() => allUploads.filter((task) => Boolean(task.error)), [allUploads]);
  const uploadBatchSummary = useMemo(() => {
    const total = activeUploads.length;
    if (total === 0) return null;
    const doneCount = activeUploads.filter((task) => task.done || task.progress >= 100).length;
    const avgPercent = Math.round(
      activeUploads.reduce((sum, task) => sum + (task.done ? 100 : Math.max(0, Math.min(100, task.progress))), 0) /
        total
    );
    return {
      total,
      doneCount,
      avgPercent,
      singleName: total === 1 ? activeUploads[0].name : "",
      singleSize: total === 1 ? activeUploads[0].size : 0,
    };
  }, [activeUploads]);

  const downloadableItems = useMemo(
    () => items.filter((item) => !item.pendingFile && canDownloadFile(item)),
    [items]
  );
  const allDownloadableSelected =
    downloadableItems.length > 0 && downloadableItems.every((item) => selectedIds.has(item.id));

  const toggleSelectAll = () => {
    if (allDownloadableSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(downloadableItems.map((item) => item.id)));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const checkPreviewable = (item: TUniversalAttachmentItem): boolean => {
    if (!onPreview) return false;
    if (canPreviewItem) return canPreviewItem(item);
    return isAttachmentPreviewable({ name: item.name, type: item.type ?? "" });
  };

  const checkEditable = (item: TUniversalAttachmentItem): boolean => {
    if (!effectiveCanEditMeta) return false;
    return canEditItem ? canEditItem(item) : true;
  };

  const checkDeletable = (item: TUniversalAttachmentItem): boolean => {
    if (!effectiveCanDelete) return false;
    return canDeleteItem ? canDeleteItem(item) : true;
  };

  const hasItems = items.length > 0;
  const hasUploads = allUploads.length > 0;
  const showToolbar = hasItems || hasUploads || Boolean(toolbarExtra);

  const onActiveUploadsChangeRef = useRef(onActiveUploadsChange);
  onActiveUploadsChangeRef.current = onActiveUploadsChange;
  useEffect(() => {
    onActiveUploadsChangeRef.current?.(hasUploads);
    return () => {
      if (hasUploads) onActiveUploadsChangeRef.current?.(false);
    };
  }, [hasUploads]);

  // 只读态且无任何附件时的轻量展示
  if (!effectiveCanUpload && !hasItems && !hasUploads && !isLoading) {
    return (
      <div className="flex min-h-[42px] items-center rounded-md border border-dashed border-subtle px-3 text-[13px] text-placeholder">
        {emptyText}
      </div>
    );
  }

  return (
    <>
      <div
        {...getRootProps()}
        className={`relative w-full min-w-0 max-w-full overflow-hidden rounded-lg border bg-surface-1 transition-colors ${
          isDragActive ? "border-accent-strong ring-2 ring-accent-subtle" : "border-subtle-1"
        }`}
      >
        <input {...getInputProps()} />

        {/* 整块拖入覆盖提示层 */}
        {isDragActive && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-surface-2/85 p-4 backdrop-blur-[1px]">
            <div className="flex flex-col items-center gap-1.5 rounded-[10px] border-[1.5px] border-dashed border-accent-strong bg-surface-1 px-7 py-4 shadow-sm">
              <UploadCloud className="size-7 text-accent-primary" />
              <span className="text-[14px] font-semibold text-accent-primary">释放鼠标即可批量上传文件</span>
            </div>
          </div>
        )}

        {/* 顶部工具栏：仅在有文件 / 上传任务 / 额外工具项时展示，0 附件空态保持简洁 */}
        {showToolbar && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle bg-surface-2 px-3 py-2">
            <div
              className="inline-flex items-center gap-0.5 rounded-[7px] bg-layer-3 p-0.5"
              role="tablist"
              aria-label="附件视图切换"
            >
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "list"}
                onClick={() => setViewMode("list")}
                className={`inline-flex h-[26px] items-center gap-1.5 rounded-[5px] px-2.5 text-[12px] transition-all ${
                  viewMode === "list"
                    ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                    : "font-medium text-secondary hover:text-primary"
                }`}
              >
                <List className="size-3.5" />
                列表
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "grid"}
                onClick={() => setViewMode("grid")}
                className={`inline-flex h-[26px] items-center gap-1.5 rounded-[5px] px-2.5 text-[12px] transition-all ${
                  viewMode === "grid"
                    ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                    : "font-medium text-secondary hover:text-primary"
                }`}
              >
                <LayoutGrid className="size-3.5" />
                缩略图
              </button>
            </div>

            <div className="flex items-center gap-2.5">
              {showBatchSelect && selectedIds.size > 0 && (
                <button
                  type="button"
                  disabled={batchDownloading}
                  onClick={() => void onBatchDownload?.(Array.from(selectedIds))}
                  className="rounded-md border border-subtle-1 bg-surface-1 px-2.5 py-1 text-[12px] font-medium text-accent-primary transition-colors hover:bg-layer-1 disabled:opacity-50"
                >
                  {batchDownloading ? "打包中..." : `批量下载 (${selectedIds.size})`}
                </button>
              )}
              {effectiveCanUpload && (hasItems || hasUploads) && (
                <button
                  type="button"
                  onClick={open}
                  className="rounded-md border border-subtle-1 bg-surface-1 px-2.5 py-1 text-[12px] font-medium text-accent-primary transition-colors hover:bg-layer-1"
                >
                  上传
                </button>
              )}
              {toolbarExtra}
              <span className="text-[12px] text-tertiary tabular-nums">共 {items.length} 个文件</span>
            </div>
          </div>
        )}

        {/* 加载中 */}
        {isLoading && !hasItems && (
          <div className="px-4 py-6 text-center text-[13px] text-tertiary">正在加载附件...</div>
        )}

        {/* 列表视图（默认） */}
        {hasItems && viewMode === "list" && (
          <div className="w-full min-w-0 overflow-x-auto">
            <table
              className={`w-full table-fixed border-collapse ${
                compact ? "min-w-[440px]" : showBatchSelect ? "min-w-[560px]" : "min-w-[520px]"
              }`}
            >
              <colgroup>
                {showBatchSelect && <col style={{ width: "32px" }} />}
                {compact ? (
                  <>
                    <col style={{ width: "calc((100% - 160px) * 0.54)" }} />
                    <col style={{ width: "calc((100% - 160px) * 0.46)" }} />
                    <col style={{ width: "68px" }} />
                    <col style={{ width: "92px" }} />
                  </>
                ) : (
                  <>
                    <col
                      style={{
                        width: showBatchSelect ? "calc((100% - 292px) * 0.54)" : "calc((100% - 260px) * 0.54)",
                      }}
                    />
                    <col
                      style={{
                        width: showBatchSelect ? "calc((100% - 292px) * 0.46)" : "calc((100% - 260px) * 0.46)",
                      }}
                    />
                    <col style={{ width: "84px" }} />
                    <col style={{ width: "84px" }} />
                    <col style={{ width: "92px" }} />
                  </>
                )}
              </colgroup>
              <thead>
                <tr className="border-b border-subtle bg-surface-2/60">
                  {showBatchSelect && (
                    <th className="py-2 pl-2.5 pr-1 text-left">
                      <input
                        type="checkbox"
                        checked={allDownloadableSelected}
                        disabled={downloadableItems.length === 0}
                        onChange={toggleSelectAll}
                        aria-label="全选"
                        className="size-3.5 cursor-pointer rounded border-subtle-1 accent-accent-primary"
                      />
                    </th>
                  )}
                  <th className="px-2.5 py-2 text-left text-[12px] font-medium text-tertiary">文件名称</th>
                  <th className="px-2 py-2 text-left text-[12px] font-medium text-tertiary">文件描述</th>
                  {compact ? (
                    <th className="px-2 py-2 text-left text-[12px] font-medium text-tertiary">大小</th>
                  ) : (
                    <>
                      <th className="px-1.5 py-2 text-left text-[12px] font-medium text-tertiary">上传人</th>
                      <th className="px-1.5 py-2 text-left text-[12px] font-medium text-tertiary">上传时间</th>
                    </>
                  )}
                  <th className="px-1.5 py-2 text-left text-[12px] font-medium text-tertiary">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {items.map((item) => {
                  const rowEditable = checkEditable(item);
                  const rowDeletable = checkDeletable(item);
                  const previewable = checkPreviewable(item);
                  const downloadable = !item.pendingFile && Boolean(onDownload) && canDownloadFile(item);
                  const draft = getRowDraft(item);
                  const isBlankName = !draft.base.trim();

                  return (
                    <tr key={item.id} className="transition-colors hover:bg-surface-2/40">
                      {showBatchSelect && (
                        <td className="py-2 pl-2.5 pr-1 align-middle">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(item.id)}
                            disabled={Boolean(item.pendingFile) || !canDownloadFile(item)}
                            onChange={() => toggleSelectOne(item.id)}
                            aria-label={`选择 ${item.name}`}
                            className="size-3.5 cursor-pointer rounded border-subtle-1 accent-accent-primary disabled:cursor-not-allowed disabled:opacity-40"
                          />
                        </td>
                      )}

                      <td className="px-2.5 py-2 align-middle">
                        {rowEditable ? (
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="shrink-0">{getFileIcon(normalizeFileIconKey(item.name), 18)}</span>
                            <div
                              className={`flex h-[30px] min-w-0 flex-1 items-center overflow-hidden rounded-md border bg-layer-2 transition-colors focus-within:border-accent-strong ${
                                isBlankName || draft.invalid
                                  ? "border-danger-primary ring-1 ring-danger-primary/20"
                                  : "border-subtle-1"
                              }`}
                            >
                              <input
                                type="text"
                                value={draft.base}
                                disabled={draft.saving}
                                onChange={(e) => {
                                  const nextBase = e.target.value;
                                  setRowDraft(item, { base: nextBase, invalid: false });
                                  if (item.pendingFile && nextBase.trim() && onUpdateMeta) {
                                    void onUpdateMeta(item.id, {
                                      name: `${nextBase.trim()}${draft.ext}`,
                                      description: draft.description.trim(),
                                    });
                                  }
                                }}
                                onBlur={() => void commitRowDraft(item)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    (e.currentTarget as HTMLInputElement).blur();
                                  }
                                }}
                                placeholder="文件名称"
                                className="h-full min-w-0 flex-1 bg-transparent px-2 text-[13px] text-primary outline-none placeholder:text-placeholder"
                              />
                              {draft.ext && (
                                <span className="inline-flex h-full shrink-0 items-center border-l border-subtle bg-surface-2 px-1.5 text-[12px] text-tertiary select-none">
                                  {draft.ext}
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="flex min-w-0 items-center gap-2" title={item.name}>
                            <span className="shrink-0">{getFileIcon(normalizeFileIconKey(item.name), 18)}</span>
                            <button
                              type="button"
                              onClick={() => {
                                if (previewable) onPreview?.(item);
                                else if (downloadable) onDownload?.(item);
                              }}
                              className="min-w-0 truncate text-left text-[13px] font-medium text-primary hover:text-accent-primary"
                            >
                              {item.name}
                            </button>
                            <span className="shrink-0 text-[12px] text-placeholder tabular-nums">
                              {formatAttachmentSize(item.size)}
                            </span>
                          </div>
                        )}
                      </td>

                      <td className="px-2 py-2 align-middle">
                        {rowEditable ? (
                          <div className="flex h-[30px] w-full items-center overflow-hidden rounded-md border border-subtle-1 bg-layer-2 transition-colors focus-within:border-accent-strong">
                            <input
                              type="text"
                              value={draft.description}
                              maxLength={500}
                              disabled={draft.saving}
                              onChange={(e) => {
                                const nextDesc = e.target.value;
                                setRowDraft(item, { description: nextDesc });
                                if (item.pendingFile && draft.base.trim() && onUpdateMeta) {
                                  void onUpdateMeta(item.id, {
                                    name: `${draft.base.trim()}${draft.ext}`,
                                    description: nextDesc.trim(),
                                  });
                                }
                              }}
                              onBlur={() => void commitRowDraft(item)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  (e.currentTarget as HTMLInputElement).blur();
                                }
                              }}
                              placeholder="添加文件描述"
                              className="h-full min-w-0 flex-1 bg-transparent px-2.5 text-[13px] text-primary outline-none placeholder:text-placeholder"
                            />
                            <button
                              type="button"
                              disabled={draft.saving}
                              title="放大编辑文件描述"
                              aria-label="放大编辑文件描述"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() =>
                                setExpandingDescription({
                                  id: item.id,
                                  name: draft.base.trim() ? `${draft.base.trim()}${draft.ext}` : item.name,
                                  description: draft.description,
                                  editable: true,
                                })
                              }
                              className="inline-flex h-full w-7 shrink-0 items-center justify-center border-l border-subtle text-tertiary transition-colors hover:bg-surface-2 hover:text-primary disabled:opacity-40"
                            >
                              <Maximize2 className="size-3.5" />
                            </button>
                          </div>
                        ) : item.description ? (
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="min-w-0 flex-1 truncate text-[13px] text-secondary" title={item.description}>
                              {item.description}
                            </span>
                            <button
                              type="button"
                              title="查看完整文件描述"
                              aria-label="查看完整文件描述"
                              onClick={() =>
                                setExpandingDescription({
                                  id: item.id,
                                  name: item.name,
                                  description: item.description ?? "",
                                  editable: false,
                                })
                              }
                              className="inline-flex size-6 shrink-0 items-center justify-center rounded text-tertiary transition-colors hover:bg-layer-2 hover:text-primary"
                            >
                              <Maximize2 className="size-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[13px] text-placeholder">—</span>
                        )}
                      </td>

                      {compact ? (
                        <td className="overflow-hidden px-2 py-2 align-middle text-[12px] text-tertiary tabular-nums whitespace-nowrap">
                          {formatAttachmentSize(item.size)}
                        </td>
                      ) : (
                        <>
                          <td className="overflow-hidden px-1.5 py-2 align-middle whitespace-nowrap">
                            <AttachmentUploader userId={item.created_by} fallbackName={item.created_by_name} />
                          </td>
                          <td
                            className="overflow-hidden px-1.5 py-2 align-middle text-[12px] text-tertiary tabular-nums whitespace-nowrap"
                            title={formatAttachmentTime(item.created_at)}
                          >
                            {formatAttachmentDate(item.created_at)}
                          </td>
                        </>
                      )}

                      <td className="px-1.5 py-2 align-middle whitespace-nowrap">
                        <div className="flex items-center gap-0.5">
                          {previewable && (
                            <Tooltip tooltipContent="预览">
                              <button
                                type="button"
                                aria-label="预览"
                                onClick={() => onPreview?.(item)}
                                className="inline-flex size-6 items-center justify-center rounded-md text-secondary transition-colors hover:bg-layer-2 hover:text-accent-primary"
                              >
                                <Eye className="size-3.5" strokeWidth={1.75} />
                              </button>
                            </Tooltip>
                          )}
                          {downloadable && (
                            <Tooltip tooltipContent="下载">
                              <button
                                type="button"
                                aria-label="下载"
                                onClick={() => onDownload?.(item)}
                                className="inline-flex size-6 items-center justify-center rounded-md text-secondary transition-colors hover:bg-layer-2 hover:text-primary"
                              >
                                <Download className="size-3.5" strokeWidth={1.75} />
                              </button>
                            </Tooltip>
                          )}
                          {!downloadable && !item.pendingFile && onDownload && !canDownloadFile(item) && (
                            <Tooltip tooltipContent={t("network_zone.download_denied")}>
                              <span className="inline-flex">
                                <button
                                  type="button"
                                  disabled
                                  aria-label={t("network_zone.download_denied")}
                                  className="inline-flex size-6 cursor-not-allowed items-center justify-center rounded-md text-placeholder opacity-45"
                                >
                                  <Download className="size-3.5" strokeWidth={1.75} />
                                </button>
                              </span>
                            </Tooltip>
                          )}
                          {rowDeletable && (
                            <Tooltip tooltipContent="删除">
                              <button
                                type="button"
                                aria-label="删除"
                                onClick={() => requestDelete(item)}
                                className="inline-flex size-6 items-center justify-center rounded-md text-secondary transition-colors hover:bg-danger-subtle hover:text-danger-primary"
                              >
                                <Trash2 className="size-3.5" strokeWidth={1.75} />
                              </button>
                            </Tooltip>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* 缩略图视图 */}
        {hasItems && viewMode === "grid" && (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3 p-3.5">
            {items.map((item) => {
              const rowEditable = checkEditable(item);
              const rowDeletable = checkDeletable(item);
              const previewable = checkPreviewable(item);
              const downloadable = !item.pendingFile && Boolean(onDownload) && canDownloadFile(item);
              const isImg = isAttachmentImage({ name: item.name, type: item.type ?? "" });
              const thumbUrl = item.localPreviewUrl || item.thumbnailUrl || thumbCache[item.id] || "";
              const ext = (getAttachmentExt(item.name) || "FILE").toUpperCase();

              return (
                <div
                  key={item.id}
                  className="flex flex-col overflow-hidden rounded-lg border border-subtle bg-surface-1 transition-all hover:border-strong hover:shadow-xs"
                >
                  <div className="relative h-[116px] w-full overflow-hidden border-b border-subtle bg-surface-2">
                    {showBatchSelect && !item.pendingFile && (
                      <label
                        className="absolute top-2 left-2 z-10 flex size-5 cursor-pointer items-center justify-center rounded bg-surface-1/90 shadow-xs"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={selectedIds.has(item.id)}
                          disabled={!canDownloadFile(item)}
                          onChange={() => toggleSelectOne(item.id)}
                          className="size-3.5 cursor-pointer accent-accent-primary"
                        />
                      </label>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (previewable) onPreview?.(item);
                        else if (downloadable) onDownload?.(item);
                      }}
                      className="flex size-full items-center justify-center"
                    >
                      {isImg && thumbUrl ? (
                        <img src={thumbUrl} alt={item.name} className="size-full object-cover" loading="lazy" />
                      ) : (
                        <div className="flex flex-col items-center gap-1.5">
                          {getFileIcon(normalizeFileIconKey(item.name), 44)}
                          <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${getDocBadgeClasses(item.name)}`}>
                            {ext}
                          </span>
                        </div>
                      )}
                    </button>
                    <span className="pointer-events-none absolute right-2 bottom-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white tabular-nums">
                      {formatAttachmentSize(item.size)}
                    </span>
                  </div>

                  <div className="flex min-w-0 flex-1 flex-col gap-1 px-3 py-2.5">
                    <div className="truncate text-[13px] font-semibold text-primary" title={item.name}>
                      {item.name}
                    </div>
                    <div className="flex items-start gap-1">
                      <div
                        className={`line-clamp-2 min-h-[34px] min-w-0 flex-1 text-[12px] leading-[1.45] ${
                          item.description ? "text-secondary" : "text-placeholder"
                        }`}
                        title={item.description || undefined}
                      >
                        {item.description || "暂无文件描述"}
                      </div>
                      {(rowEditable || item.description) && (
                        <button
                          type="button"
                          title={rowEditable ? "放大编辑文件描述" : "查看完整文件描述"}
                          aria-label={rowEditable ? "放大编辑文件描述" : "查看完整文件描述"}
                          onClick={() =>
                            setExpandingDescription({
                              id: item.id,
                              name: item.name,
                              description: item.description ?? "",
                              editable: rowEditable,
                            })
                          }
                          className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded text-tertiary transition-colors hover:bg-layer-2 hover:text-primary"
                        >
                          <Maximize2 className="size-3" />
                        </button>
                      )}
                    </div>
                    {!compact && (
                      <div className="flex items-center justify-between gap-2 pt-0.5 text-[12px] text-tertiary tabular-nums">
                        <div className="min-w-0 flex-1">
                          <AttachmentUploader userId={item.created_by} fallbackName={item.created_by_name} />
                        </div>
                        <span className="shrink-0" title={formatAttachmentTime(item.created_at)}>
                          {formatAttachmentDate(item.created_at)}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-subtle bg-surface-2/60 px-2.5 py-1.5">
                    <div className="flex items-center gap-1">
                      {rowEditable && (
                        <Tooltip tooltipContent="编辑">
                          <button
                            type="button"
                            aria-label="编辑"
                            onClick={() => setEditingItem(item)}
                            className="inline-flex size-6 items-center justify-center rounded-md text-secondary transition-colors hover:bg-layer-2 hover:text-accent-primary"
                          >
                            <Pencil className="size-3.5" strokeWidth={1.75} />
                          </button>
                        </Tooltip>
                      )}
                      {previewable && (
                        <Tooltip tooltipContent="预览">
                          <button
                            type="button"
                            aria-label="预览"
                            onClick={() => onPreview?.(item)}
                            className="inline-flex size-6 items-center justify-center rounded-md text-secondary transition-colors hover:bg-layer-2 hover:text-accent-primary"
                          >
                            <Eye className="size-3.5" strokeWidth={1.75} />
                          </button>
                        </Tooltip>
                      )}
                      {downloadable && (
                        <Tooltip tooltipContent="下载">
                          <button
                            type="button"
                            aria-label="下载"
                            onClick={() => onDownload?.(item)}
                            className="inline-flex size-6 items-center justify-center rounded-md text-secondary transition-colors hover:bg-layer-2 hover:text-primary"
                          >
                            <Download className="size-3.5" strokeWidth={1.75} />
                          </button>
                        </Tooltip>
                      )}
                      {!downloadable && !item.pendingFile && onDownload && !canDownloadFile(item) && (
                        <Tooltip tooltipContent={t("network_zone.download_denied")}>
                          <span className="inline-flex">
                            <button
                              type="button"
                              disabled
                              aria-label={t("network_zone.download_denied")}
                              className="inline-flex size-6 cursor-not-allowed items-center justify-center rounded-md text-placeholder opacity-45"
                            >
                              <Download className="size-3.5" strokeWidth={1.75} />
                            </button>
                          </span>
                        </Tooltip>
                      )}
                    </div>
                    {rowDeletable && (
                      <Tooltip tooltipContent="删除">
                        <button
                          type="button"
                          aria-label="删除"
                          onClick={() => requestDelete(item)}
                          className="inline-flex size-6 items-center justify-center rounded-md text-secondary transition-colors hover:bg-danger-subtle hover:text-danger-primary"
                        >
                          <Trash2 className="size-3.5" strokeWidth={1.75} />
                        </button>
                      </Tooltip>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 上传队列进度：位于文件区下方，进行中固定单行汇总避免批量上传时高度反复跳动 */}
        {hasUploads && (
          <div
            className={`divide-y divide-subtle bg-accent-primary/5 ${hasItems ? "border-t border-subtle" : ""}`}
          >
            {uploadBatchSummary && (
              <div className="flex h-9 items-center justify-between gap-3 px-3.5 text-[13px]">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <UploadCloud className="size-4 shrink-0 text-accent-primary" />
                  {uploadBatchSummary.total === 1 ? (
                    <>
                      <span className="truncate font-medium text-primary">
                        正在上传 {uploadBatchSummary.singleName}
                      </span>
                      <span className="shrink-0 text-[12px] text-placeholder tabular-nums">
                        {formatAttachmentSize(uploadBatchSummary.singleSize)}
                      </span>
                    </>
                  ) : (
                    <span className="truncate font-medium text-primary tabular-nums">
                      正在批量上传 {uploadBatchSummary.total} 个文件（已完成 {uploadBatchSummary.doneCount}/
                      {uploadBatchSummary.total}）
                    </span>
                  )}
                </div>
                <div className="flex w-44 shrink-0 items-center gap-2">
                  <div className="h-[5px] flex-1 overflow-hidden rounded-full bg-layer-3">
                    <div
                      className="h-full rounded-full bg-accent-primary transition-all duration-150"
                      style={{ width: `${uploadBatchSummary.avgPercent}%` }}
                    />
                  </div>
                  <span className="w-9 text-right text-[12px] text-accent-primary tabular-nums">
                    {uploadBatchSummary.avgPercent}%
                  </span>
                </div>
              </div>
            )}

            {failedUploads.map((task) => {
              const isExternal = externalUploads?.some((u) => u.id === task.id);
              return (
                <div key={task.id} className="flex items-center justify-between gap-3 px-3.5 py-2 text-[13px]">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="shrink-0">{getFileIcon(normalizeFileIconKey(task.name), 16)}</span>
                    <span className="truncate font-medium text-primary">{task.name}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5">
                    <span className="text-[12px] text-danger-primary">{task.error}</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (isExternal) onRemoveExternalUpload?.(task.id);
                        else setInternalUploads((prev) => prev.filter((u) => u.id !== task.id));
                      }}
                      className="text-[12px] font-medium text-secondary hover:text-primary"
                    >
                      移除
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 底部拖拽上传区：无文件时展示完整拖拽框；有文件后沉底为轻量虚线提示条 */}
        {effectiveCanUpload && !(isLoading && !hasItems) && (
          <button
            type="button"
            onClick={open}
            className={`flex w-full items-center justify-center bg-surface-2/40 text-center transition-colors hover:bg-accent-primary/5 ${
              !hasItems && !hasUploads
                ? "flex-col gap-1.5 px-4 py-6"
                : "gap-2 border-t border-dashed border-subtle-1 px-4 py-2.5"
            }`}
          >
            <UploadCloud className={`${!hasItems && !hasUploads ? "size-6" : "size-4"} shrink-0 text-placeholder`} />
            <span className="text-[13px] text-secondary">
              将文件拖拽到此处上传，或<span className="ml-0.5 font-medium text-accent-primary">选择文件</span>
            </span>
            {!hasItems && !hasUploads && (
              <span className="text-[12px] text-placeholder">支持一次拖入或选择多个文件，自动填入文件名并支持修改描述</span>
            )}
          </button>
        )}
      </div>

      {/* 缩略图编辑弹窗 */}
      <AttachmentEditModal
        asset={
          editingItem
            ? {
                asset_id: editingItem.id,
                name: editingItem.name,
                description: editingItem.description ?? "",
                type: editingItem.type ?? "",
                size: editingItem.size,
              }
            : null
        }
        onClose={() => setEditingItem(null)}
        onSave={(assetId, nextName, nextDescription) => {
          void handleEditModalSave(assetId, nextName, nextDescription);
        }}
      />

      {/* 文件描述放大查看/编辑弹窗 */}
      <AttachmentDescriptionModal
        target={expandingDescription}
        onClose={() => setExpandingDescription(null)}
        onSave={handleDescriptionModalSave}
      />

      {/* 删除确认弹窗 */}
      <AlertModalCore
        isOpen={Boolean(deletingItem)}
        handleClose={() => {
          if (!isDeleting) setDeletingItem(null);
        }}
        handleSubmit={() => void confirmDeleteAction()}
        isSubmitting={isDeleting}
        title="删除附件"
        content={
          <span>
            确定要删除附件 <strong className="font-medium text-primary">{deletingItem?.name}</strong> 吗？
          </span>
        }
        primaryButtonText={{ default: "删除", loading: "删除中..." }}
      />
    </>
  );
};
