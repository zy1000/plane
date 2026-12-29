import { useCallback, useMemo } from "react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import {
  UniversalAttachmentPanel,
  type TExternalUploadTask,
  type TUniversalAttachmentItem,
} from "@/components/common/custom-attachment";
import { ModalFieldLabel } from "@/components/common/form-modal";
import { useFileSize } from "@/plane-web/hooks/use-file-size";
import { RISK_I18N } from "../constants";
import type { TRiskFormAttachments } from "./use-risk-form-attachments";

/**
 * 风险新建/编辑弹窗、需求澄清新建弹窗共用的附件表单组件：
 * 使用全站统一的 UniversalAttachmentPanel（默认列表显示、支持缩略图切换、
 * 直接拖拽多文件、新建暂存态提前改文件名与描述、单个删除）。
 */
export const RiskFormAttachments = ({
  state,
  locked,
  compact = true,
}: {
  state: TRiskFormAttachments;
  locked: boolean;
  compact?: boolean;
}) => {
  const { t } = useTranslation();
  const { maxFileSize } = useFileSize();

  const pendingItems: TUniversalAttachmentItem[] = useMemo(
    () =>
      state.items
        .filter((item) => item.status === "pending")
        .map((item) => ({
          id: item.id,
          name: item.name,
          description: item.description,
          size: item.file.size,
          type: item.file.type,
          pendingFile: item.file,
          localPreviewUrl: item.localPreviewUrl,
          can_download: false,
        })),
    [state.items]
  );

  const savedItems: TUniversalAttachmentItem[] = useMemo(
    () =>
      state.attachments.map((asset) => ({
        id: asset.id,
        name: asset.name,
        description: asset.description ?? "",
        size: asset.size,
        type: asset.type,
        created_by: asset.created_by_id,
        created_by_name:
          asset.created_by_detail?.display_name ||
          `${asset.created_by_detail?.first_name ?? ""} ${asset.created_by_detail?.last_name ?? ""}`.trim() ||
          "",
        created_at: asset.created_at,
        updated_at: asset.updated_at ?? asset.created_at,
        can_download: asset.can_download,
      })),
    [state.attachments]
  );

  const items = useMemo(() => [...savedItems, ...pendingItems], [savedItems, pendingItems]);

  const uploadingTasks: TExternalUploadTask[] = useMemo(
    () =>
      state.items
        .filter((item) => item.status === "queued" || item.status === "uploading" || item.status === "failed")
        .map((item) => ({
          id: item.id,
          name: item.name,
          size: item.file.size,
          progress: item.progress,
          error: item.status === "failed" ? "上传失败" : undefined,
        })),
    [state.items]
  );

  const savedMap = useMemo(() => new Map(state.attachments.map((a) => [a.id, a])), [state.attachments]);

  const handleFilesSelected = useCallback(
    (files: File[]) => {
      const valid: File[] = [];
      let rejected = 0;
      for (const file of files) {
        if (file.size > maxFileSize) rejected++;
        else valid.push(file);
      }
      if (rejected > 0) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("toast.error"),
          message: t("attachment.file_size_limit", { size: Math.round(maxFileSize / 1024 / 1024) }),
        });
      }
      if (valid.length > 0) state.addFiles(valid);
    },
    [maxFileSize, state, t]
  );

  const handleUpdateMeta = useCallback(
    async (id: string, patch: { name: string; description: string }) => {
      if (savedMap.has(id)) {
        await state.updateAttachmentMeta(id, patch);
      } else {
        state.updatePendingMeta(id, patch);
      }
    },
    [savedMap, state]
  );

  const handleDelete = useCallback(
    async (item: TUniversalAttachmentItem) => {
      const saved = savedMap.get(item.id);
      if (saved) {
        await state.deleteAttachment(saved);
      } else {
        state.removePending(item.id);
      }
    },
    [savedMap, state]
  );

  const handleDownload = useCallback(
    (item: TUniversalAttachmentItem) => {
      const saved = savedMap.get(item.id);
      if (saved) void state.downloadAttachment(saved);
    },
    [savedMap, state]
  );

  const count = items.length;

  return (
    <div className="min-w-0">
      <ModalFieldLabel note={count > 0 ? <span className="text-12 tabular-nums">{count}</span> : undefined}>
        {t(`${RISK_I18N}.form.attachments`)}
      </ModalFieldLabel>
      <div className="mt-1">
        <UniversalAttachmentPanel
          items={items}
          compact={compact}
          locked={locked}
          canUpload={!locked}
          canEditMeta={!locked}
          canDelete={!locked}
          onFilesSelected={handleFilesSelected}
          externalUploads={uploadingTasks}
          onRemoveExternalUpload={(id) => state.removePending(id)}
          onUpdateMeta={handleUpdateMeta}
          onDelete={handleDelete}
          onDownload={savedItems.length > 0 ? handleDownload : undefined}
          confirmDelete={savedItems.length > 0}
        />
      </div>
    </div>
  );
};
