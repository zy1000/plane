import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Check, FileText, Loader2, Pencil, X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { EPageAccess } from "@plane/types";
import type { TPage } from "@plane/types";
import { EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import { ModuleTreeResizeHandle, useModuleTreeResize } from "@/components/qa/module-tree";
import { convertMarkdownToDocumentHtml, formatDocFileSize } from "../markdown-import.helper";
import {
  DocumentLocationIcon,
  DocumentLocationTree,
  resolveDocumentLocationMeta,
} from "./document-location-picker";

type TImportItemStatus = "pending" | "importing" | "success" | "failed";
type TStageTab = "queue" | "preview";

type TImportQueueItem = {
  id: string;
  fileKey: string;
  fileName: string;
  fileSize: number;
  charCount: number;
  docName: string;
  markdownContent: string;
  previewHtml: string;
  status: TImportItemStatus;
};

type Props = {
  isOpen: boolean;
  nodes: TPage[];
  defaultLocation?: string;
  onClose: () => void;
  onImportOne: (payload: {
    name: string;
    description_html: string;
    parent: string | null;
    access: EPageAccess;
  }) => Promise<TPage | null>;
  onBatchFinished?: (result: {
    createdPages: TPage[];
    targetParentId: string | null;
    targetNode: TPage | null;
  }) => void;
};

const SUPPORTED_EXT_RE = /\.(md|markdown|txt)$/i;

function countReadableChars(markdown: string): number {
  return (markdown || "").replace(/[#*`~>\-\[\]()!|\s]/g, "").length;
}

/** 飞书风格多层次文档叠卡视觉图（空态拖放舞台主视觉） */
function MarkdownStackIllustration(props: { active: boolean }) {
  const { active } = props;
  return (
    <div
      className={cn(
        "relative mb-5 h-[84px] w-[112px] transition-transform duration-200 select-none",
        active ? "-translate-y-1.5 scale-105" : "group-hover:-translate-y-1"
      )}
    >
      {/* 柔和底层氛围光斑 */}
      <div
        className={cn(
          "absolute inset-x-3 bottom-1 h-8 rounded-full blur-xl transition-opacity duration-200",
          active ? "bg-[#3370FF]/30 opacity-100" : "bg-[#3370FF]/16 opacity-80"
        )}
      />

      {/* 左侧后排倾角文档页 */}
      <div
        className={cn(
          "absolute top-2.5 left-2 h-[64px] w-[52px] -rotate-[12deg] rounded-xl border border-[#DCE3F0] bg-[#F4F7FC] shadow-xs transition-transform duration-200 dark:border-subtle dark:bg-surface-2",
          active && "-translate-x-1 -rotate-[16deg]"
        )}
      >
        <div className="mt-3.5 space-y-1.5 px-2.5">
          <div className="h-1.5 w-6 rounded-full bg-[#C9D6EE] dark:bg-layer-3" />
          <div className="h-1 w-full rounded-full bg-[#DCE4F2] dark:bg-layer-2" />
          <div className="h-1 w-4/5 rounded-full bg-[#DCE4F2] dark:bg-layer-2" />
        </div>
      </div>

      {/* 右侧后排倾角文档页 */}
      <div
        className={cn(
          "absolute top-2.5 right-2 h-[64px] w-[52px] rotate-[12deg] rounded-xl border border-[#D4E2FF] bg-[#EEF4FF] shadow-xs transition-transform duration-200 dark:border-[#5B8CFF]/30 dark:bg-[#5B8CFF]/10",
          active && "translate-x-1 rotate-[16deg]"
        )}
      >
        <div className="mt-3.5 space-y-1.5 px-2.5">
          <div className="h-1.5 w-5 rounded-full bg-[#9BB9FF]/70" />
          <div className="h-1 w-full rounded-full bg-[#C7D9FF]/80" />
          <div className="h-1 w-3/4 rounded-full bg-[#C7D9FF]/80" />
        </div>
      </div>

      {/* 居中主文档卡（带 MD 标识与模拟排版行） */}
      <div className="absolute top-0.5 left-1/2 h-[74px] w-[62px] -translate-x-1/2 rounded-xl border border-[#D6E3FF] bg-surface-1 p-2.5 shadow-[0_8px_20px_rgba(51,112,255,0.14),0_2px_6px_rgba(15,23,42,0.06)] dark:border-[#5B8CFF]/40">
        <div className="flex items-center justify-between">
          <span className="inline-flex h-4 items-center rounded bg-[#3370FF] px-1.5 text-[9px] font-bold tracking-wider text-white">
            MD
          </span>
          <span className="size-1.5 rounded-full bg-[#3370FF]/35" />
        </div>
        <div className="mt-2.5 space-y-1.5">
          <div className="h-1.5 w-8 rounded-full bg-[#1F2329]/75 dark:bg-primary/70" />
          <div className="h-1 w-full rounded-full bg-[#DEE0E3] dark:bg-layer-3" />
          <div className="h-1 w-5/6 rounded-full bg-[#DEE0E3] dark:bg-layer-3" />
          <div className="h-1 w-2/3 rounded-full bg-[#E8EAED] dark:bg-layer-2" />
        </div>
      </div>
    </div>
  );
}

/** 飞书知识库风格：左右双栏导入工作台弹窗（左栏常驻目录树直选 + 右栏插画拖放舞台 / 批量文档队列 / 所见即所得正文预览） */
export function ImportMarkdownModal(props: Props) {
  const { isOpen, nodes, defaultLocation, onClose, onImportOne, onBatchFinished } = props;
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef<number>(0);

  const [locationValue, setLocationValue] = useState<string>("root:public");
  const [items, setItems] = useState<TImportQueueItem[]>([]);
  const [stageTab, setStageTab] = useState<TStageTab>("queue");
  const [previewItemId, setPreviewItemId] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const { width: treeWidth, isResizing: isResizingTree, startResize: startResizeTree } = useModuleTreeResize({
    defaultWidth: 272,
    minWidth: 200,
    maxWidth: 420,
  });

  useEffect(() => {
    if (!isOpen) return;
    setLocationValue(defaultLocation || "root:public");
    setItems([]);
    setStageTab("queue");
    setPreviewItemId(null);
    setIsDragOver(false);
    dragDepthRef.current = 0;
    setFormError(null);
    setProgress(null);
  }, [isOpen, defaultLocation]);

  const selectedLocationMeta = useMemo(
    () => resolveDocumentLocationMeta(nodes, locationValue, t),
    [nodes, locationValue, t]
  );

  // 确保预览选中项有效
  const activePreviewItem = useMemo(() => {
    if (items.length === 0) return null;
    return items.find((it) => it.id === previewItemId) ?? items[0];
  }, [items, previewItemId]);

  const handleFilesPicked = async (fileList?: FileList | File[] | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);

    const validFiles: File[] = [];
    let ignoredCount = 0;
    for (const file of files) {
      if (SUPPORTED_EXT_RE.test(file.name)) {
        validFiles.push(file);
      } else {
        ignoredCount += 1;
      }
    }

    if (validFiles.length === 0) {
      setFormError("请选择 .md / .markdown / .txt 格式文件");
      return;
    }

    const existingKeys = new Set(items.map((it) => it.fileKey));
    const added: TImportQueueItem[] = [];
    let readFailed = 0;

    for (const file of validFiles) {
      const fileKey = `${file.name}__${file.size}__${file.lastModified}`;
      if (existingKeys.has(fileKey)) continue;
      existingKeys.add(fileKey);

      try {
        const text = await file.text();
        const { extractedTitle, html } = convertMarkdownToDocumentHtml(text);
        const fallbackName = file.name.replace(SUPPORTED_EXT_RE, "");
        added.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          fileKey,
          fileName: file.name,
          fileSize: file.size,
          charCount: countReadableChars(text),
          docName: (extractedTitle || fallbackName).slice(0, 255),
          markdownContent: text,
          previewHtml: html,
          status: "pending",
        });
      } catch {
        readFailed += 1;
      }
    }

    if (added.length > 0) {
      setItems((prev) => [...prev, ...added]);
      if (!previewItemId) setPreviewItemId(added[0].id);
    }

    const notices: string[] = [];
    if (ignoredCount > 0) notices.push(`已忽略 ${ignoredCount} 个非 Markdown 格式文件`);
    if (readFailed > 0) notices.push(`${readFailed} 个文件读取失败`);
    setFormError(notices.length > 0 ? notices.join("；") : null);
  };

  const handleRemoveItem = (id: string) => {
    if (isSubmitting) return;
    setItems((prev) => {
      const next = prev.filter((it) => it.id !== id);
      if (next.length === 0) {
        setStageTab("queue");
        setPreviewItemId(null);
      } else if (previewItemId === id) {
        setPreviewItemId(next[0].id);
      }
      return next;
    });
    if (formError) setFormError(null);
  };

  const handleChangeItemName = (id: string, nextName: string) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, docName: nextName } : it)));
    if (formError) setFormError(null);
  };

  const handleClearAll = () => {
    if (isSubmitting) return;
    setItems([]);
    setStageTab("queue");
    setPreviewItemId(null);
    setFormError(null);
  };

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    dragDepthRef.current += 1;
    setIsDragOver(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragOver(false);
    if (!isSubmitting) void handleFilesPicked(e.dataTransfer.files);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const runnableItems = items.filter((it) => it.status !== "success");
    if (runnableItems.length === 0) {
      setFormError("请先选择要导入的 Markdown 文件");
      return;
    }

    const hasEmptyName = runnableItems.some((it) => !it.docName.trim());
    if (hasEmptyName) {
      setStageTab("queue");
      setFormError(t("project_page.states.import_missing_names"));
      return;
    }

    let access = EPageAccess.PUBLIC;
    let parent: string | null = null;
    let targetNode: TPage | null = null;
    if (locationValue === "root:private") {
      access = EPageAccess.PRIVATE;
    } else if (locationValue !== "root:public") {
      const matched = nodes.find((n) => n.id === locationValue) ?? null;
      if (matched?.id) {
        parent = matched.id;
        access = (matched.access as EPageAccess) ?? EPageAccess.PUBLIC;
        targetNode = matched;
      }
    }

    setStageTab("queue");
    setFormError(null);
    setIsSubmitting(true);
    setProgress({ done: 0, total: runnableItems.length });

    const createdPages: TPage[] = [];
    let failedCount = 0;

    try {
      for (let idx = 0; idx < runnableItems.length; idx += 1) {
        const item = runnableItems[idx];
        setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, status: "importing" } : it)));

        const trimmedName = item.docName.trim();
        const created = await onImportOne({
          name: trimmedName,
          description_html: item.previewHtml,
          parent,
          access,
        });

        if (created) {
          createdPages.push(created);
          setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, status: "success" } : it)));
        } else {
          failedCount += 1;
          setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, status: "failed" } : it)));
        }

        setProgress({ done: idx + 1, total: runnableItems.length });
      }

      if (failedCount === 0) {
        if (createdPages.length === 1) {
          setToast({
            type: TOAST_TYPE.SUCCESS,
            title: t("project_page.toasts.imported_one", {
              name: createdPages[0].name || t("project_page.untitled"),
            }),
          });
        } else {
          setToast({
            type: TOAST_TYPE.SUCCESS,
            title: t("project_page.toasts.imported_many", { count: createdPages.length }),
          });
        }
        onBatchFinished?.({ createdPages, targetParentId: parent, targetNode });
        onClose();
      } else {
        setItems((prev) => prev.filter((it) => it.status === "failed"));
        if (createdPages.length > 0) {
          setToast({
            type: TOAST_TYPE.ERROR,
            title: `已导入 ${createdPages.length} 篇，${failedCount} 篇失败`,
          });
          setFormError(`剩余 ${failedCount} 篇导入失败，请检查权限或内容后重试`);
        } else {
          setToast({
            type: TOAST_TYPE.ERROR,
            title:
              failedCount === 1
                ? t("project_page.toasts.import_failed_one")
                : t("project_page.toasts.import_failed_many", { count: failedCount }),
          });
          setFormError("导入失败，请检查当前项目权限后重试");
        }
      }
    } finally {
      setIsSubmitting(false);
      setProgress(null);
    }
  };

  const pendingCount = items.filter((it) => it.status !== "success").length;
  const totalSize = useMemo(() => items.reduce((acc, it) => acc + it.fileSize, 0), [items]);
  const progressPercent = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

  const submitLabel = isSubmitting
    ? progress && progress.total > 1
      ? `导入中（${progress.done}/${progress.total}）`
      : "导入中"
    : pendingCount > 1
      ? `批量导入（${pendingCount}）`
      : "开始导入";

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={() => {
        if (!isSubmitting) onClose();
      }}
      position={EModalPosition.CENTER}
      width={EModalWidth.XXXXL}
      className="overflow-hidden rounded-2xl border border-subtle/80 shadow-[0_24px_64px_rgba(15,23,42,0.18),0_4px_16px_rgba(15,23,42,0.06)] sm:max-w-[860px]"
    >
      <form
        onSubmit={handleSubmit}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className="flex h-[560px] flex-col bg-surface-1 sm:flex-row"
      >
        {/* 隐藏的多文件选择器 */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".md,.markdown,.txt"
          className="hidden"
          onChange={(e) => {
            void handleFilesPicked(e.target.files);
            e.target.value = "";
          }}
        />

        {/* 左侧栏：飞书知识库常驻目录树直选区（告别憋屈下拉框） */}
        <aside
          style={{ "--md-import-tree-width": `${treeWidth}px` } as CSSProperties}
          className="relative flex w-full shrink-0 flex-col border-b border-subtle bg-[#F7F8FA] sm:w-[var(--md-import-tree-width)] sm:border-r sm:border-b-0 dark:bg-surface-2/80"
        >
          <div className="px-4 pt-5 pb-3">
            <span className="flex items-center text-[13px] font-semibold text-primary">
              存放位置
              <span className="ml-0.5 text-danger-primary">*</span>
            </span>
          </div>

          <DocumentLocationTree
            value={locationValue}
            nodes={nodes}
            disabled={isSubmitting}
            searchBarClassName="mx-3 mb-1.5 rounded-lg border border-subtle bg-surface-1 px-2.5 py-1.5"
            listClassName="px-2.5 pb-3"
            onSelect={setLocationValue}
          />
          <ModuleTreeResizeHandle
            onMouseDown={startResizeTree}
            isResizing={isResizingTree}
            className="hidden sm:block"
          />
        </aside>

        {/* 右侧主舞台：顶栏 + 拖放/队列/预览区 + 底部路径操作栏 */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface-1">
          {/* 右侧顶栏 */}
          <div className="flex shrink-0 items-center justify-between px-6 pt-5 pb-3.5">
            <h2 className="text-[16.5px] font-semibold tracking-[-0.01em] text-primary">
              {t("project_page.actions.import_markdown")}
            </h2>
            <button
              type="button"
              className="grid size-7.5 place-items-center rounded-lg text-tertiary transition-colors hover:bg-layer-1 hover:text-primary disabled:opacity-40"
              onClick={onClose}
              disabled={isSubmitting}
              aria-label="关闭"
            >
              <X className="size-4" />
            </button>
          </div>

          {/* 右侧核心内容区 */}
          <div className="flex min-h-0 flex-1 flex-col px-6 pb-4">
            {items.length === 0 ? (
              /* 状态 A：插画级通透拖放舞台 */
              <div
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (!isSubmitting) fileInputRef.current?.click();
                }}
                onKeyDown={(e) => {
                  if (!isSubmitting && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={cn(
                  "group relative flex flex-1 cursor-pointer flex-col items-center justify-center rounded-2xl border-[1.5px] border-dashed px-6 text-center transition-all duration-200",
                  isDragOver
                    ? "border-[#3370FF] bg-[#3370FF]/[0.06] ring-4 ring-[#3370FF]/10 dark:border-[#5B8CFF] dark:bg-[#5B8CFF]/12"
                    : "border-[#D5DBE6] bg-gradient-to-b from-[#FAFBFD] to-[#F4F6FA]/70 hover:border-[#3370FF]/70 hover:from-[#F6F9FF] hover:to-[#EEF4FF]/60 dark:border-subtle-1 dark:from-surface-2/30 dark:to-surface-2/60"
                )}
              >
                <MarkdownStackIllustration active={isDragOver} />

                <div className="text-[15px] font-semibold text-primary">
                  {isDragOver ? "松开鼠标即可添加到导入队列" : "拖放 Markdown 文件到这里"}
                </div>

                <span
                  className={`text-[13px] ${cn(
                    "mt-4 inline-flex h-8.5 items-center rounded-lg border px-4 font-medium transition-all",
                    isDragOver
                      ? "border-[#3370FF] bg-[#3370FF] text-white"
                      : "border-strong bg-surface-1 text-primary shadow-[0_1px_2px_rgba(15,23,42,0.05)] group-hover:border-[#3370FF] group-hover:text-[#3370FF]"
                  )}`}
                >
                  选择本地文件
                </span>

                <div className="mt-5 flex flex-wrap items-center justify-center gap-1.5">
                  <span className="rounded-md bg-surface-1 px-2 py-0.5 text-[11px] font-medium text-secondary ring-1 ring-subtle">
                    .md
                  </span>
                  <span className="rounded-md bg-surface-1 px-2 py-0.5 text-[11px] font-medium text-secondary ring-1 ring-subtle">
                    .markdown
                  </span>
                  <span className="rounded-md bg-surface-1 px-2 py-0.5 text-[11px] font-medium text-secondary ring-1 ring-subtle">
                    .txt
                  </span>
                  <span className="ml-1 text-[12px] text-tertiary">支持一次多选批量导入</span>
                </div>
              </div>
            ) : (
              /* 状态 B：文件列表 & 所见即所得效果预览双视图 */
              <div className="flex min-h-0 flex-1 flex-col">
                {/* 分段切换 + 快捷操作 */}
                <div className="mb-3 flex shrink-0 items-center justify-between gap-3">
                  <div className="inline-flex items-center rounded-lg bg-layer-3 p-0.5">
                    <button
                      type="button"
                      onClick={() => setStageTab("queue")}
                      className={`text-[12.5px] ${cn(
                        "rounded-md px-3 py-1 transition-all",
                        stageTab === "queue"
                          ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                          : "font-medium text-secondary hover:text-primary"
                      )}`}
                    >
                      待导入列表（{items.length}）
                    </button>
                    <button
                      type="button"
                      onClick={() => setStageTab("preview")}
                      className={`text-[12.5px] ${cn(
                        "rounded-md px-3 py-1 transition-all",
                        stageTab === "preview"
                          ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                          : "font-medium text-secondary hover:text-primary"
                      )}`}
                    >
                      效果预览
                    </button>
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => fileInputRef.current?.click()}
                      className="text-[12.5px] font-medium text-[#3370FF] transition-colors hover:text-[#245BDB] disabled:opacity-40 dark:text-[#7BA4FF]"
                    >
                      添加文件
                    </button>
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={handleClearAll}
                      className="text-[12.5px] text-tertiary transition-colors hover:text-danger-primary disabled:opacity-40"
                    >
                      清空
                    </button>
                  </div>
                </div>

                {stageTab === "queue" ? (
                  <div
                    className={cn(
                      "flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border transition-all",
                      isDragOver
                        ? "border-[#3370FF] bg-[#3370FF]/[0.04] ring-4 ring-[#3370FF]/10 dark:border-[#5B8CFF]"
                        : "border-subtle bg-[#F9FAFC] dark:bg-surface-2/40"
                    )}
                  >
                    {/* 批量导入丝滑进度条 */}
                    {isSubmitting && progress && (
                      <div className="h-[2.5px] w-full shrink-0 bg-[#3370FF]/12">
                        <div
                          className="h-full bg-[#3370FF] transition-all duration-200 ease-out"
                          style={{ width: `${Math.max(8, progressPercent)}%` }}
                        />
                      </div>
                    )}

                    <div
                      data-modal-wheel-scroll
                      className="vertical-scrollbar scrollbar-sm flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2.5"
                    >
                      {items.map((item) => {
                        const isNameEmpty = !item.docName.trim();
                        const isSuccess = item.status === "success";
                        const isFailed = item.status === "failed";
                        const isImporting = item.status === "importing";

                        return (
                          <div
                            key={item.id}
                            className={cn(
                              "group flex items-center gap-3 rounded-xl border bg-surface-1 px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all",
                              isFailed
                                ? "border-danger-subtle bg-danger-subtle/20"
                                : isNameEmpty && formError
                                  ? "border-danger-strong"
                                  : "border-subtle/80 hover:border-[#3370FF]/45"
                            )}
                          >
                            <div
                              className={cn(
                                "grid size-9 shrink-0 place-items-center rounded-lg transition-colors",
                                isSuccess
                                  ? "bg-success-subtle text-success-primary"
                                  : isFailed
                                    ? "bg-danger-subtle text-danger-primary"
                                    : "bg-[#3370FF]/[0.08] text-[#3370FF] dark:bg-[#5B8CFF]/16 dark:text-[#7BA4FF]"
                              )}
                            >
                              {isImporting ? (
                                <Loader2 className="size-4 animate-spin" />
                              ) : isSuccess ? (
                                <Check className="size-4" strokeWidth={2.2} />
                              ) : (
                                <FileText className="size-4" />
                              )}
                            </div>

                            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                              <div className="relative flex items-center">
                                <input
                                  type="text"
                                  maxLength={255}
                                  disabled={isSubmitting || isSuccess}
                                  value={item.docName}
                                  placeholder={t("project_page.placeholders.enter_name")}
                                  onChange={(e) => handleChangeItemName(item.id, e.target.value)}
                                  className={`text-[13.5px] font-medium ${cn(
                                    "-ml-1.5 h-6.5 w-full rounded-md border border-transparent bg-transparent px-1.5 pr-6 text-primary outline-none transition-all placeholder:font-normal placeholder:text-placeholder hover:bg-layer-1/80 focus:border-[#3370FF] focus:bg-surface-1 focus:ring-2 focus:ring-[#3370FF]/10",
                                    isNameEmpty && formError && "border-danger-strong bg-surface-1",
                                    isSuccess && "pointer-events-none text-secondary"
                                  )}`}
                                />
                                {!isSubmitting && !isSuccess && (
                                  <Pencil className="pointer-events-none absolute right-1.5 size-3 text-placeholder opacity-0 transition-opacity group-hover:opacity-100" />
                                )}
                              </div>

                              <div className="flex items-center gap-1.5 text-[11.5px] text-tertiary">
                                <span className="truncate" title={item.fileName}>
                                  {item.fileName}
                                </span>
                                <span className="shrink-0 text-placeholder">·</span>
                                <span className="shrink-0 tabular-nums">{formatDocFileSize(item.fileSize)}</span>
                                <span className="shrink-0 text-placeholder">·</span>
                                <span className="shrink-0 tabular-nums">{item.charCount} 字</span>
                                {isFailed && (
                                  <>
                                    <span className="shrink-0 text-placeholder">·</span>
                                    <span className="shrink-0 font-medium text-danger-primary">导入失败</span>
                                  </>
                                )}
                                {isSuccess && (
                                  <>
                                    <span className="shrink-0 text-placeholder">·</span>
                                    <span className="shrink-0 font-medium text-success-primary">已导入</span>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                disabled={isSubmitting}
                                onClick={() => {
                                  setPreviewItemId(item.id);
                                  setStageTab("preview");
                                }}
                                className="rounded-md px-2 py-1 text-[12px] text-secondary transition-colors hover:bg-[#3370FF]/10 hover:text-[#3370FF] disabled:opacity-30"
                              >
                                预览
                              </button>
                              <button
                                type="button"
                                disabled={isSubmitting}
                                onClick={() => handleRemoveItem(item.id)}
                                aria-label={`移除 ${item.fileName}`}
                                className="grid size-7 place-items-center rounded-md text-tertiary transition-colors hover:bg-layer-1 hover:text-danger-primary disabled:opacity-30"
                              >
                                <X className="size-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => fileInputRef.current?.click()}
                      className="flex shrink-0 items-center justify-center border-t border-dashed border-subtle bg-surface-1/75 py-2.5 text-[12px] text-tertiary transition-colors hover:bg-[#3370FF]/[0.04] hover:text-[#3370FF] disabled:pointer-events-none disabled:opacity-40"
                    >
                      {isDragOver ? "松开鼠标即可追加文件" : "点击或继续拖入 .md 文件追加"}
                    </button>
                  </div>
                ) : (
                  /* 所见即所得飞书纸面效果预览 */
                  <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-subtle bg-surface-1">
                    {items.length > 1 && (
                      <div className="horizontal-scrollbar flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-subtle bg-[#F9FAFC] px-3 py-2 dark:bg-surface-2/60">
                        {items.map((item) => {
                          const isActive = activePreviewItem?.id === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => setPreviewItemId(item.id)}
                              className={`text-[12px] ${cn(
                                "max-w-[160px] shrink-0 truncate rounded-md px-2.5 py-1 transition-colors",
                                isActive
                                  ? "bg-[#3370FF]/10 font-medium text-[#3370FF] dark:bg-[#5B8CFF]/18 dark:text-[#7BA4FF]"
                                  : "text-secondary hover:bg-layer-1 hover:text-primary"
                              )}`}
                              title={item.docName || item.fileName}
                            >
                              {item.docName.trim() || item.fileName}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {activePreviewItem && (
                      <div
                        data-modal-wheel-scroll
                        className="vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-y-auto px-6 py-5"
                      >
                        <h3 className="mb-3 border-b border-subtle pb-2.5 text-[20px] leading-snug font-bold text-primary">
                          {activePreviewItem.docName.trim() || t("project_page.untitled")}
                        </h3>
                        <div
                          className="feishu-doc-editor pointer-events-none text-[13.5px] leading-[1.75] text-primary [&_blockquote]:my-2.5 [&_blockquote]:border-l-[3px] [&_blockquote]:border-[#3370FF]/50 [&_blockquote]:pl-3 [&_blockquote]:text-secondary [&_code]:rounded [&_code]:bg-layer-2 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-[12px] [&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:text-[18px] [&_h1]:font-bold [&_h2]:mt-4 [&_h2]:mb-1.5 [&_h2]:text-[16px] [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:mb-1 [&_h3]:text-[14.5px] [&_h3]:font-semibold [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1.5 [&_pre]:my-2.5 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-layer-2 [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_table]:my-3 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-subtle [&_td]:px-2.5 [&_td]:py-1.5 [&_th]:border [&_th]:border-subtle [&_th]:bg-surface-2 [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5"
                          dangerouslySetInnerHTML={{ __html: activePreviewItem.previewHtml }}
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {formError && <p className="mt-2 shrink-0 text-[12px] text-danger-primary">{formError}</p>}
          </div>

          {/* 底部操作栏：完整路径面包屑 + 取消 / 开始导入 */}
          <div className="flex shrink-0 items-center justify-between gap-4 border-t border-subtle bg-[#F9FAFC] px-6 py-3.5 dark:bg-surface-2/60">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-[12.5px]">
              <DocumentLocationIcon kind={selectedLocationMeta.kind} className="size-3.5" />
              <div className="flex min-w-0 items-center overflow-hidden">
                {selectedLocationMeta.isRoot ? (
                  <span className="truncate font-medium text-secondary">
                    {selectedLocationMeta.targetLabel}（根目录）
                  </span>
                ) : (
                  <>
                    {selectedLocationMeta.ancestors.map((seg, idx) => (
                      <Fragment key={`${seg}-${idx}`}>
                        <span className="max-w-[84px] shrink-0 truncate text-tertiary">{seg}</span>
                        <span className="mx-1 shrink-0 text-placeholder">/</span>
                      </Fragment>
                    ))}
                    <span className="min-w-0 truncate font-medium text-primary">
                      {selectedLocationMeta.targetLabel}
                    </span>
                  </>
                )}
              </div>
              {items.length > 0 && (
                <span className="ml-1 shrink-0 text-[12px] text-tertiary tabular-nums">
                  · {items.length} 篇（{formatDocFileSize(totalSize)}）
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="h-8.5 rounded-lg border border-strong bg-surface-1 px-4 text-[13px] font-medium text-primary transition-colors hover:bg-layer-1 disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={pendingCount === 0 || isSubmitting}
                className="h-8.5 rounded-lg bg-[#3370FF] px-4.5 text-[13px] font-medium text-white shadow-[0_1px_2px_rgba(51,112,255,0.28)] transition-colors hover:bg-[#245BDB] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {submitLabel}
              </button>
            </div>
          </div>
        </section>
      </form>
    </ModalCore>
  );
}
