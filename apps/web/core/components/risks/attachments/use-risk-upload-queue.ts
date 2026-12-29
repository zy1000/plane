import { useCallback, useEffect, useRef, useState } from "react";
import type { FileRejection } from "react-dropzone";
import { useDropzone } from "react-dropzone";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { useFileSize } from "@/plane-web/hooks/use-file-size";

/**
 * - pending：新建弹窗里选了、还只在浏览器里（实体还没建，传不了；支持提前修改文件名与描述）
 * - queued / uploading：排队 / 正在传
 * - done / failed：传完（新建弹窗里留着显示结果，详情页 / 编辑弹窗传完就拿掉）
 */
export type TRiskUploadStatus = "pending" | "queued" | "uploading" | "done" | "failed";

export type TRiskUploadItem = {
  id: string;
  file: File;
  name: string;
  description: string;
  localPreviewUrl?: string;
  status: TRiskUploadStatus;
  progress: number;
};

export type TRiskUploadFn = (
  file: File,
  onProgress: (percentage: number) => void,
  meta?: { name: string; description: string }
) => Promise<unknown>;

let uploadSeq = 0;

const createPreviewUrl = (file: File): string | undefined =>
  file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined;

const revokePreviewUrl = (url?: string) => {
  if (url) URL.revokeObjectURL(url);
};

/** 附件上传队列：逐个上传，记录每个文件的进度、可编辑名称/描述与成败 */
export const useRiskUploadQueue = () => {
  const [items, setItems] = useState<TRiskUploadItem[]>([]);
  const itemsRef = useRef<TRiskUploadItem[]>([]);

  useEffect(
    () => () => {
      itemsRef.current.forEach((item) => revokePreviewUrl(item.localPreviewUrl));
    },
    []
  );

  const update = useCallback((updater: (current: TRiskUploadItem[]) => TRiskUploadItem[]) => {
    itemsRef.current = updater(itemsRef.current);
    setItems(itemsRef.current);
  }, []);

  const patchItem = useCallback(
    (id: string, next: Partial<TRiskUploadItem>) =>
      update((current) => current.map((item) => (item.id === id ? { ...item, ...next } : item))),
    [update]
  );

  const add = useCallback(
    (files: File[], status: "pending" | "queued") => {
      const created: TRiskUploadItem[] = files.map((file) => ({
        id: `risk-upload-${(uploadSeq += 1)}`,
        file,
        name: file.name,
        description: "",
        localPreviewUrl: status === "pending" ? createPreviewUrl(file) : undefined,
        status,
        progress: 0,
      }));
      update((current) => [...current, ...created]);
      return created;
    },
    [update]
  );

  const updateMeta = useCallback(
    (id: string, meta: { name: string; description: string }) => {
      patchItem(id, { name: meta.name, description: meta.description });
    },
    [patchItem]
  );

  const remove = useCallback(
    (id: string) =>
      update((current) => {
        const target = current.find((item) => item.id === id);
        if (target) revokePreviewUrl(target.localPreviewUrl);
        return current.filter((item) => item.id !== id);
      }),
    [update]
  );

  const clear = useCallback(
    () =>
      update((current) => {
        current.forEach((item) => revokePreviewUrl(item.localPreviewUrl));
        return [];
      }),
    [update]
  );

  const getItems = useCallback(() => itemsRef.current, []);

  /**
   * 逐个上传 `targets`，返回失败的文件名。
   * `removeSettled`：传完（成功或失败）就从队列里拿掉 —— 成功的已经出现在附件列表里了。
   */
  const run = useCallback(
    async (targets: TRiskUploadItem[], upload: TRiskUploadFn, { removeSettled = false } = {}) => {
      const failed: string[] = [];
      for (const item of targets) {
        const latest = itemsRef.current.find((row) => row.id === item.id) ?? item;
        patchItem(item.id, { status: "uploading", progress: 0 });
        try {
          await upload(
            latest.file,
            (progress) => patchItem(item.id, { progress }),
            { name: latest.name, description: latest.description }
          );
          if (removeSettled) remove(item.id);
          else patchItem(item.id, { status: "done", progress: 100 });
        } catch {
          failed.push(latest.name || latest.file.name);
          if (removeSettled) remove(item.id);
          else patchItem(item.id, { status: "failed" });
        }
      }
      return failed;
    },
    [patchItem, remove]
  );

  return { items, add, updateMeta, remove, clear, getItems, run };
};

/** 附件拖放：整块是落点，`open` 给「上传」按钮用；可多选，超过大小上限的弹 toast 跳过 */
export const useRiskAttachmentDrop = ({ disabled, onFiles }: { disabled: boolean; onFiles: (files: File[]) => void }) => {
  const { t } = useTranslation();
  const { maxFileSize } = useFileSize();

  const onDrop = useCallback(
    (acceptedFiles: File[], rejectedFiles: FileRejection[]) => {
      if (rejectedFiles.length > 0) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("toast.error"),
          message: t("attachment.file_size_limit", { size: maxFileSize / 1024 / 1024 }),
        });
      }
      if (acceptedFiles.length > 0) onFiles(acceptedFiles);
    },
    [maxFileSize, onFiles, t]
  );

  return useDropzone({
    onDrop,
    maxSize: maxFileSize,
    multiple: true,
    noClick: true,
    noKeyboard: true,
    disabled,
  });
};

/** 预签名下载地址带 Content-Disposition: attachment，当前页点一下只触发下载不离开页面 */
export const triggerFileDownload = (url: string) => {
  const link = document.createElement("a");
  link.href = url;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
};
