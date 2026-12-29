import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Eye, LayoutGrid, List, Maximize2, Pencil, Trash2, UploadCloud } from "lucide-react";
import { useDropzone } from "react-dropzone";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Tooltip } from "@plane/propel/tooltip";
import type { TCustomAttachmentItem } from "@plane/types";
import { getFileIcon } from "@/components/icons/attachment";
import { canDownloadFile } from "@/helpers/network-zone.helper";
import { AttachmentDescriptionModal, type TAttachmentDescriptionTarget } from "./attachment-description-modal";
import { AttachmentEditModal } from "./attachment-edit-modal";
import { AttachmentUploader } from "./attachment-uploader";
import { useCustomAttachmentPreview } from "./use-custom-attachment-preview";
import {
  type TAttachmentViewMode,
  buildAttachmentDownloadUrl,
  buildAttachmentViewUrl,
  formatAttachmentDate,
  formatAttachmentSize,
  formatAttachmentTime,
  getAttachmentExt,
  getDocBadgeClasses,
  isAttachmentBaseNameBlank,
  isAttachmentImage,
  isAttachmentPreviewable,
  normalizeFileIconKey,
  readAttachmentViewMode,
  registerCustomAttachmentUpload,
  saveAttachmentViewMode,
  splitAttachmentFilename,
  unregisterCustomAttachmentUpload,
} from "./utils";

type TUploadTask = {
  id: string;
  name: string;
  size: number;
  progress: number;
  done?: boolean;
  error?: string;
};

export type TCustomAttachmentFieldProps = {
  value: TCustomAttachmentItem[];
  onChange?: (next: TCustomAttachmentItem[]) => void;
  readOnly?: boolean;
  disabled?: boolean;
  /** 弹窗紧凑布局：列表精简为「文件名称 / 文件描述 / 大小 / 操作」 */
  compact?: boolean;
  workspaceSlug: string;
  /** 工作项场景传 projectId，需求场景不传 */
  projectId?: string;
  /** 单文件上传回调（返回已规范化的附件项） */
  onUploadFile?: (file: File, onProgress: (percent: number) => void) => Promise<TCustomAttachmentItem>;
  /** 单个删除时的附加回调（例如新建弹窗清理未提交孤儿资产） */
  onRemoveAsset?: (assetId: string) => void;
  hasError?: boolean;
};

export const CustomAttachmentField = ({
  value,
  onChange,
  readOnly = false,
  disabled = false,
  compact = false,
  workspaceSlug,
  projectId,
  onUploadFile,
  onRemoveAsset,
  hasError = false,
}: TCustomAttachmentFieldProps) => {
  const { t } = useTranslation();
  const editable = !readOnly && !disabled && Boolean(onChange);
  const [viewMode, setViewMode] = useState<TAttachmentViewMode>("list");
  const [uploads, setUploads] = useState<TUploadTask[]>([]);
  const [editingAsset, setEditingAsset] = useState<TCustomAttachmentItem | null>(null);
  const [expandingDescription, setExpandingDescription] = useState<TAttachmentDescriptionTarget | null>(null);

  // 持有最新 value 与回调，避免批量并发上传完成时闭包互相覆盖
  const latestValueRef = useRef<TCustomAttachmentItem[]>(value);
  latestValueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const mountedTaskIdsRef = useRef<Set<string>>(new Set());

  useEffect(
    () => () => {
      for (const taskId of mountedTaskIdsRef.current) {
        unregisterCustomAttachmentUpload(taskId);
      }
      mountedTaskIdsRef.current.clear();
    },
    []
  );

  const { requestPreview, previewModals } = useCustomAttachmentPreview({ workspaceSlug, projectId });

  const handleViewModeChange = (next: TAttachmentViewMode) => {
    setViewMode(next);
    saveAttachmentViewMode(next);
  };

  const handleFiles = useCallback(
    (files: File[]) => {
      if (!editable || !onUploadFile || files.length === 0) return;

      const tasks = files.map((file, idx) => ({
        id: `att_up_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
        file,
      }));
      const batchIdSet = new Set(tasks.map((task) => task.id));

      setUploads((prev) => [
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
        mountedTaskIdsRef.current.add(task.id);
        registerCustomAttachmentUpload(task.id);
      }

      const uploadedList: TCustomAttachmentItem[] = [];
      void Promise.allSettled(
        tasks.map((task) =>
          onUploadFile(task.file, (percent) => {
            setUploads((prev) =>
              prev.map((item) => (item.id === task.id ? { ...item, progress: Math.max(5, Math.min(99, percent)) } : item))
            );
          })
            .then((uploaded) => {
              uploadedList.push(uploaded);
              setUploads((prev) =>
                prev.map((item) => (item.id === task.id ? { ...item, progress: 100, done: true } : item))
              );
            })
            .catch((error: any) => {
              const msg = error?.error || error?.detail || error?.message || "上传失败";
              setUploads((prev) =>
                prev.map((item) => (item.id === task.id ? { ...item, progress: 0, done: false, error: String(msg) } : item))
              );
              setToast({ type: TOAST_TYPE.ERROR, title: `${task.file.name} 上传失败` });
              throw error;
            })
        )
      ).then(() => {
        for (const task of tasks) {
          mountedTaskIdsRef.current.delete(task.id);
          unregisterCustomAttachmentUpload(task.id);
        }
        if (uploadedList.length > 0) {
          const existingIds = new Set(latestValueRef.current.map((x) => x.asset_id));
          const deduped = uploadedList.filter((item) => !existingIds.has(item.asset_id));
          if (deduped.length > 0) {
            const next = [...latestValueRef.current, ...deduped];
            latestValueRef.current = next;
            onChangeRef.current?.(next);
          }
        }
        setUploads((prev) => prev.filter((item) => !(batchIdSet.has(item.id) && item.done)));
      });
    },
    [editable, onUploadFile]
  );

  const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
    disabled: !editable || !onUploadFile,
    multiple: true,
    noClick: true,
    noKeyboard: true,
    noDragEventsBubbling: true,
    onDropAccepted: handleFiles,
  });

  const handleRenameInline = (assetId: string, base: string, ext: string) => {
    if (!editable) return;
    const nowIso = new Date().toISOString();
    const next = latestValueRef.current.map((item) =>
      item.asset_id === assetId ? { ...item, name: `${base}${ext}`, updated_at: nowIso } : item
    );
    latestValueRef.current = next;
    onChange?.(next);
  };

  const handleDescriptionInline = (assetId: string, description: string) => {
    if (!editable) return;
    const nowIso = new Date().toISOString();
    const next = latestValueRef.current.map((item) =>
      item.asset_id === assetId ? { ...item, description, updated_at: nowIso } : item
    );
    latestValueRef.current = next;
    onChange?.(next);
  };

  const handleEditModalSave = (assetId: string, nextName: string, nextDescription: string) => {
    if (!editable) return;
    const nowIso = new Date().toISOString();
    const next = latestValueRef.current.map((item) =>
      item.asset_id === assetId
        ? { ...item, name: nextName, description: nextDescription, updated_at: nowIso }
        : item
    );
    latestValueRef.current = next;
    onChange?.(next);
  };

  const handleRemove = (assetId: string) => {
    if (!editable) return;
    const next = latestValueRef.current.filter((item) => item.asset_id !== assetId);
    latestValueRef.current = next;
    onChange?.(next);
    onRemoveAsset?.(assetId);
  };

  const handleDownload = (item: TCustomAttachmentItem) => {
    if (!canDownloadFile(item)) {
      setToast({ type: TOAST_TYPE.ERROR, title: t("network_zone.download_denied") });
      return;
    }
    const url = buildAttachmentDownloadUrl({
      workspaceSlug,
      projectId,
      assetId: item.asset_id,
      filename: item.name,
    });
    if (!url) return;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  // 查看态且无文件
  if (!editable && value.length === 0) {
    return (
      <div className="flex min-h-[42px] items-center rounded-md border border-dashed border-subtle px-3 text-[13px] text-placeholder">
        未上传附件
      </div>
    );
  }

  const hasItems = value.length > 0;
  const hasUploads = uploads.length > 0;

  return (
    <>
      <div
        {...getRootProps()}
        className={`relative w-full min-w-0 max-w-full overflow-hidden rounded-lg border bg-surface-1 transition-colors ${
          isDragActive
            ? "border-accent-strong ring-2 ring-accent-subtle"
            : hasError
              ? "border-danger-primary"
              : "border-subtle-1"
        }`}
      >
        <input {...getInputProps()} />

        {/* 拖入覆盖提示层 */}
        {isDragActive && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-surface-2/85 p-4 backdrop-blur-[1px]">
            <div className="flex flex-col items-center gap-1.5 rounded-[10px] border-[1.5px] border-dashed border-accent-strong bg-surface-1 px-7 py-4 shadow-sm">
              <UploadCloud className="size-7 text-accent-primary" />
              <span className="text-[14px] font-semibold text-accent-primary">释放鼠标即可批量上传文件</span>
            </div>
          </div>
        )}

        {/* 顶部工具栏：仅在有文件或上传任务时展示，0 附件空态保持简洁 */}
        {(hasItems || hasUploads) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle bg-surface-2 px-3 py-2">
            <div className="inline-flex items-center gap-0.5 rounded-[7px] bg-layer-3 p-0.5" role="tablist" aria-label="附件视图切换">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "list"}
                onClick={() => handleViewModeChange("list")}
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
                onClick={() => handleViewModeChange("grid")}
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
              {editable && onUploadFile && (hasItems || hasUploads) && (
                <button
                  type="button"
                  onClick={open}
                  className="rounded-md border border-subtle-1 bg-surface-1 px-2.5 py-1 text-[12px] font-medium text-accent-primary transition-colors hover:bg-layer-1"
                >
                  上传
                </button>
              )}
              <span className="text-[12px] text-tertiary tabular-nums">共 {value.length} 个文件</span>
            </div>
          </div>
        )}

        {/* 列表视图 */}
        {hasItems && viewMode === "list" && (
          <div className="w-full min-w-0 overflow-x-auto">
            <table className={`w-full table-fixed border-collapse ${compact ? "min-w-[440px]" : "min-w-[520px]"}`}>
              <colgroup>
                {compact ? (
                  <>
                    <col style={{ width: "calc((100% - 160px) * 0.54)" }} />
                    <col style={{ width: "calc((100% - 160px) * 0.46)" }} />
                    <col style={{ width: "68px" }} />
                    <col style={{ width: "92px" }} />
                  </>
                ) : (
                  <>
                    <col style={{ width: "calc((100% - 260px) * 0.54)" }} />
                    <col style={{ width: "calc((100% - 260px) * 0.46)" }} />
                    <col style={{ width: "84px" }} />
                    <col style={{ width: "84px" }} />
                    <col style={{ width: "92px" }} />
                  </>
                )}
              </colgroup>
              <thead>
                <tr className="border-b border-subtle bg-surface-2/60">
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
                {value.map((item) => {
                  const { base, ext } = splitAttachmentFilename(item.name);
                  const isBlankName = isAttachmentBaseNameBlank(item.name);
                  const previewable = isAttachmentPreviewable(item);
                  const downloadable = canDownloadFile(item);

                  return (
                    <tr key={item.asset_id} className="transition-colors hover:bg-surface-2/40">
                      <td className="px-2.5 py-2 align-middle">
                        {editable ? (
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="shrink-0">{getFileIcon(normalizeFileIconKey(item.name), 18)}</span>
                            <div
                              className={`flex h-[30px] min-w-0 flex-1 items-center overflow-hidden rounded-md border bg-layer-2 transition-colors focus-within:border-accent-strong ${
                                isBlankName ? "border-danger-primary ring-1 ring-danger-primary/20" : "border-subtle-1"
                              }`}
                            >
                              <input
                                type="text"
                                value={base}
                                onChange={(e) => handleRenameInline(item.asset_id, e.target.value, ext)}
                                placeholder="文件名称"
                                className="h-full min-w-0 flex-1 bg-transparent px-2 text-[13px] text-primary outline-none placeholder:text-placeholder"
                              />
                              {ext && (
                                <span className="inline-flex h-full shrink-0 items-center border-l border-subtle bg-surface-2 px-1.5 text-[12px] text-tertiary select-none">
                                  {ext}
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="flex min-w-0 items-center gap-2" title={item.name}>
                            <span className="shrink-0">{getFileIcon(normalizeFileIconKey(item.name), 18)}</span>
                            <button
                              type="button"
                              onClick={() => (previewable ? requestPreview(item) : handleDownload(item))}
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
                        {editable ? (
                          <div className="flex h-[30px] w-full items-center overflow-hidden rounded-md border border-subtle-1 bg-layer-2 transition-colors focus-within:border-accent-strong">
                            <input
                              type="text"
                              value={item.description ?? ""}
                              maxLength={500}
                              onChange={(e) => handleDescriptionInline(item.asset_id, e.target.value)}
                              placeholder="添加文件描述"
                              className="h-full min-w-0 flex-1 bg-transparent px-2.5 text-[13px] text-primary outline-none placeholder:text-placeholder"
                            />
                            <button
                              type="button"
                              title="放大编辑文件描述"
                              aria-label="放大编辑文件描述"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() =>
                                setExpandingDescription({
                                  id: item.asset_id,
                                  name: item.name,
                                  description: item.description ?? "",
                                  editable: true,
                                })
                              }
                              className="inline-flex h-full w-7 shrink-0 items-center justify-center border-l border-subtle text-tertiary transition-colors hover:bg-surface-2 hover:text-primary"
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
                                  id: item.asset_id,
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
                                onClick={() => requestPreview(item)}
                                className="inline-flex size-6 items-center justify-center rounded-md text-secondary transition-colors hover:bg-layer-2 hover:text-accent-primary"
                              >
                                <Eye className="size-3.5" strokeWidth={1.75} />
                              </button>
                            </Tooltip>
                          )}
                          {downloadable ? (
                            <Tooltip tooltipContent="下载">
                              <button
                                type="button"
                                aria-label="下载"
                                onClick={() => handleDownload(item)}
                                className="inline-flex size-6 items-center justify-center rounded-md text-secondary transition-colors hover:bg-layer-2 hover:text-primary"
                              >
                                <Download className="size-3.5" strokeWidth={1.75} />
                              </button>
                            </Tooltip>
                          ) : (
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
                          {editable && (
                            <Tooltip tooltipContent="删除">
                              <button
                                type="button"
                                aria-label="删除"
                                onClick={() => handleRemove(item.asset_id)}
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
          <div className="grid grid-cols-[repeat(auto-fill,minmax(215px,1fr))] gap-3 p-3.5">
            {value.map((item) => {
              const isImg = isAttachmentImage(item);
              const previewable = isAttachmentPreviewable(item);
              const downloadable = canDownloadFile(item);
              const ext = (getAttachmentExt(item.name) || "FILE").toUpperCase();
              const thumbUrl = isImg
                ? buildAttachmentViewUrl({ workspaceSlug, projectId, assetId: item.asset_id })
                : "";

              return (
                <div
                  key={item.asset_id}
                  className="flex flex-col overflow-hidden rounded-lg border border-subtle bg-surface-1 transition-all hover:border-strong hover:shadow-xs"
                >
                  <button
                    type="button"
                    onClick={() => (previewable ? requestPreview(item) : handleDownload(item))}
                    className="relative flex h-[118px] w-full items-center justify-center overflow-hidden border-b border-subtle bg-surface-2"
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
                    <span className="absolute right-2 bottom-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white tabular-nums">
                      {formatAttachmentSize(item.size)}
                    </span>
                  </button>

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
                      {(editable || item.description) && (
                        <button
                          type="button"
                          title={editable ? "放大编辑文件描述" : "查看完整文件描述"}
                          aria-label={editable ? "放大编辑文件描述" : "查看完整文件描述"}
                          onClick={() =>
                            setExpandingDescription({
                              id: item.asset_id,
                              name: item.name,
                              description: item.description ?? "",
                              editable,
                            })
                          }
                          className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded text-tertiary transition-colors hover:bg-layer-2 hover:text-primary"
                        >
                          <Maximize2 className="size-3" />
                        </button>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-0.5 text-[12px] text-tertiary tabular-nums">
                      <div className="min-w-0 flex-1">
                        <AttachmentUploader userId={item.created_by} fallbackName={item.created_by_name} />
                      </div>
                      <span className="shrink-0" title={formatAttachmentTime(item.created_at)}>
                        {formatAttachmentDate(item.created_at)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-subtle bg-surface-2/60 px-2.5 py-1.5">
                    <div className="flex items-center gap-1">
                      {editable && (
                        <Tooltip tooltipContent="编辑">
                          <button
                            type="button"
                            aria-label="编辑"
                            onClick={() => setEditingAsset(item)}
                            className="inline-flex size-6.5 items-center justify-center rounded-md text-secondary transition-colors hover:bg-layer-2 hover:text-accent-primary"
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
                            onClick={() => requestPreview(item)}
                            className="inline-flex size-6.5 items-center justify-center rounded-md text-secondary transition-colors hover:bg-layer-2 hover:text-accent-primary"
                          >
                            <Eye className="size-3.5" strokeWidth={1.75} />
                          </button>
                        </Tooltip>
                      )}
                      {downloadable ? (
                        <Tooltip tooltipContent="下载">
                          <button
                            type="button"
                            aria-label="下载"
                            onClick={() => handleDownload(item)}
                            className="inline-flex size-6.5 items-center justify-center rounded-md text-secondary transition-colors hover:bg-layer-2 hover:text-primary"
                          >
                            <Download className="size-3.5" strokeWidth={1.75} />
                          </button>
                        </Tooltip>
                      ) : (
                        <Tooltip tooltipContent={t("network_zone.download_denied")}>
                          <span className="inline-flex">
                            <button
                              type="button"
                              disabled
                              aria-label={t("network_zone.download_denied")}
                              className="inline-flex size-6.5 cursor-not-allowed items-center justify-center rounded-md text-placeholder opacity-45"
                            >
                              <Download className="size-3.5" strokeWidth={1.75} />
                            </button>
                          </span>
                        </Tooltip>
                      )}
                    </div>
                    {editable && (
                      <Tooltip tooltipContent="删除">
                        <button
                          type="button"
                          aria-label="删除"
                          onClick={() => handleRemove(item.asset_id)}
                          className="inline-flex size-6.5 items-center justify-center rounded-md text-secondary transition-colors hover:bg-danger-subtle hover:text-danger-primary"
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

        {/* 上传队列进度：位于文件区下方，进行中固定单行汇总避免批量上传高度反复跳动 */}
        {hasUploads && (
          <div className={`divide-y divide-subtle bg-accent-primary/5 ${hasItems ? "border-t border-subtle" : ""}`}>
            {(() => {
              const active = uploads.filter((task) => !task.error);
              if (active.length === 0) return null;
              const doneCount = active.filter((task) => task.done || task.progress >= 100).length;
              const avgPercent = Math.round(
                active.reduce((sum, task) => sum + (task.done ? 100 : Math.max(0, Math.min(100, task.progress))), 0) /
                  active.length
              );
              return (
                <div className="flex h-9 items-center justify-between gap-3 px-3.5 text-[13px]">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <UploadCloud className="size-4 shrink-0 text-accent-primary" />
                    {active.length === 1 ? (
                      <>
                        <span className="truncate font-medium text-primary">正在上传 {active[0].name}</span>
                        <span className="shrink-0 text-[12px] text-placeholder tabular-nums">
                          {formatAttachmentSize(active[0].size)}
                        </span>
                      </>
                    ) : (
                      <span className="truncate font-medium text-primary tabular-nums">
                        正在批量上传 {active.length} 个文件（已完成 {doneCount}/{active.length}）
                      </span>
                    )}
                  </div>
                  <div className="flex w-44 shrink-0 items-center gap-2">
                    <div className="h-[5px] flex-1 overflow-hidden rounded-full bg-layer-3">
                      <div
                        className="h-full rounded-full bg-accent-primary transition-all duration-150"
                        style={{ width: `${avgPercent}%` }}
                      />
                    </div>
                    <span className="w-9 text-right text-[12px] text-accent-primary tabular-nums">{avgPercent}%</span>
                  </div>
                </div>
              );
            })()}
            {uploads
              .filter((task) => Boolean(task.error))
              .map((task) => (
                <div key={task.id} className="flex items-center justify-between gap-3 px-3.5 py-2 text-[13px]">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="shrink-0">{getFileIcon(normalizeFileIconKey(task.name), 16)}</span>
                    <span className="truncate font-medium text-primary">{task.name}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5">
                    <span className="text-[12px] text-danger-primary">{task.error}</span>
                    <button
                      type="button"
                      onClick={() => setUploads((prev) => prev.filter((u) => u.id !== task.id))}
                      className="text-[12px] font-medium text-secondary hover:text-primary"
                    >
                      移除
                    </button>
                  </div>
                </div>
              ))}
          </div>
        )}

        {/* 底部拖拽上传区：无文件时展示完整拖拽框；有文件后沉底为轻量虚线提示条 */}
        {editable && onUploadFile && (
          <button
            type="button"
            onClick={open}
            className={`flex w-full items-center justify-center bg-surface-2/40 text-center transition-colors hover:bg-accent-primary/5 ${
              !hasItems && !hasUploads
                ? "flex-col gap-2 px-4 py-7"
                : "gap-2 border-t border-dashed border-subtle-1 px-4 py-2.5"
            }`}
          >
            <UploadCloud className={`${!hasItems && !hasUploads ? "size-7" : "size-4"} shrink-0 text-placeholder`} />
            <span className="text-[13px] text-secondary">
              将文件拖拽到此处上传，或<span className="ml-0.5 font-medium text-accent-primary">选择文件</span>
            </span>
            {!hasItems && !hasUploads && (
              <span className="text-[12px] text-placeholder">支持一次拖入或选择多个文件，自动读取文件名并支持修改描述</span>
            )}
          </button>
        )}
      </div>

      <AttachmentEditModal
        asset={editingAsset}
        onClose={() => setEditingAsset(null)}
        onSave={handleEditModalSave}
      />
      <AttachmentDescriptionModal
        target={expandingDescription}
        onClose={() => setExpandingDescription(null)}
        onSave={(assetId, nextDescription) => handleDescriptionInline(assetId, nextDescription)}
      />
      {previewModals}
    </>
  );
};
