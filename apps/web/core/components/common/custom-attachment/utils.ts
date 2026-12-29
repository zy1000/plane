import type { TCustomAttachmentItem } from "@plane/types";
import { getEditorAssetDownloadSrc, getEditorAssetSrc } from "@plane/utils";
import { isImageSupported, isOnlyOfficeSupported, isXmindSupported } from "@/utils/onlyoffice";

export type TAttachmentViewMode = "list" | "grid";

const VIEW_MODE_STORAGE_KEY = "plane:custom-attachment:view-mode";

/** 当前正在上传中的自定义附件任务 ID 集合（用于详情页保存/新建弹窗提交前门禁） */
const activeUploadIds = new Set<string>();

export const registerCustomAttachmentUpload = (id: string) => {
  activeUploadIds.add(id);
};

export const unregisterCustomAttachmentUpload = (id: string) => {
  activeUploadIds.delete(id);
};

export const areCustomAttachmentUploadsDone = (): boolean => activeUploadIds.size === 0;

export const readAttachmentViewMode = (): TAttachmentViewMode => {
  if (typeof window === "undefined") return "list";
  try {
    const saved = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    return saved === "grid" ? "grid" : "list";
  } catch {
    return "list";
  }
};

export const saveAttachmentViewMode = (mode: TAttachmentViewMode): void => {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // 忽略受限环境存储异常
  }
};

export const getAttachmentExt = (name: string): string => {
  const idx = name.lastIndexOf(".");
  if (idx <= 0 || idx === name.length - 1) return "";
  return name.slice(idx + 1).toLowerCase();
};

/** 拆分主文件名与含点扩展名后缀（如 `报表.xlsx` -> `{ base: "报表", ext: ".xlsx" }`） */
export const splitAttachmentFilename = (fullName: string): { base: string; ext: string } => {
  const idx = fullName.lastIndexOf(".");
  if (idx <= 0 || idx === fullName.length - 1) return { base: fullName, ext: "" };
  return { base: fullName.slice(0, idx), ext: fullName.slice(idx) };
};

export const isAttachmentBaseNameBlank = (fullName: string): boolean => !splitAttachmentFilename(fullName).base.trim();

export const hasBlankAttachmentName = (items: unknown): boolean =>
  Array.isArray(items) &&
  items.some(
    (item) =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as TCustomAttachmentItem).asset_id === "string" &&
      isAttachmentBaseNameBlank(String((item as TCustomAttachmentItem).name ?? ""))
  );

export const normalizeFileIconKey = (name: string): string => {
  const ext = getAttachmentExt(name);
  if (ext === "xls") return "xlsx";
  if (ext === "docx" || ext === "rtf" || ext === "odt") return "doc";
  if (ext === "jpeg" || ext === "webp" || ext === "gif") return "jpg";
  if (ext === "7z") return "zip";
  return ext;
};

export const formatAttachmentSize = (bytes: number | undefined | null): string => {
  const size = Number(bytes ?? 0);
  if (!Number.isFinite(size) || size <= 0) return "0 B";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
};

export const formatAttachmentDate = (iso: string | null | undefined): string => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export const formatAttachmentTime = (iso: string | null | undefined): string => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export const isAttachmentImage = (item: Pick<TCustomAttachmentItem, "name" | "type">): boolean =>
  (item.type || "").startsWith("image/") || isImageSupported(item.name);

export const isAttachmentPreviewable = (item: Pick<TCustomAttachmentItem, "name" | "type">): boolean =>
  isAttachmentImage(item) || isOnlyOfficeSupported(item.name) || isXmindSupported(item.name);

export const buildAttachmentViewUrl = ({
  workspaceSlug,
  projectId,
  assetId,
}: {
  workspaceSlug: string;
  projectId?: string;
  assetId: string;
}): string => getEditorAssetSrc({ assetId, workspaceSlug, projectId }) ?? "";

export const buildAttachmentDownloadUrl = ({
  workspaceSlug,
  projectId,
  assetId,
  filename,
}: {
  workspaceSlug: string;
  projectId?: string;
  assetId: string;
  filename?: string;
}): string => {
  const base = getEditorAssetDownloadSrc({ assetId, workspaceSlug, projectId }) ?? "";
  if (!base || !filename) return base;
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}filename=${encodeURIComponent(filename)}`;
};

export const normalizeAttachmentArray = (value: unknown): TCustomAttachmentItem[] => {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is TCustomAttachmentItem =>
      Boolean(item && typeof item === "object" && typeof (item as TCustomAttachmentItem).asset_id === "string")
  );
};

export const getDocBadgeClasses = (name: string): string => {
  const ext = getAttachmentExt(name);
  if (["xls", "xlsx", "csv"].includes(ext)) return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
  if (["doc", "docx"].includes(ext)) return "bg-blue-500/15 text-blue-700 dark:text-blue-300";
  if (ext === "pdf") return "bg-red-500/15 text-red-700 dark:text-red-300";
  if (["ppt", "pptx"].includes(ext)) return "bg-orange-500/15 text-orange-700 dark:text-orange-300";
  if (["zip", "rar", "7z"].includes(ext)) return "bg-amber-500/15 text-amber-700 dark:text-amber-300";
  return "bg-layer-3 text-secondary";
};
