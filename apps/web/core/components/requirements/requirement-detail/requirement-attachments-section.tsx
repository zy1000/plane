/**
 * 需求级附件区（产品需求 / 项目研发需求 / 标准库 / 客户需求统一共用）。
 * 使用全站统一的 UniversalAttachmentPanel：默认列表展示、支持缩略图切换、
 * 整块拖放多文件批量上传、行内修改文件名称与文件描述、单个删除、在线预览及批量 ZIP 下载。
 */
import { useCallback, useMemo, type MutableRefObject, type RefObject } from "react";
import { Paperclip } from "lucide-react";
import { observer } from "mobx-react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TRequirementAssetRef, TRequirementEntityKind } from "@plane/types";
import {
  UniversalAttachmentPanel,
  buildAttachmentDownloadUrl,
  buildAttachmentViewUrl,
  type TExternalUploadTask,
  type TUniversalAttachmentItem,
  type TUniversalAttachmentPanelHandle,
} from "@/components/common/custom-attachment";
import { useAttachmentBatchDownload } from "@/hooks/use-attachment-batch-download";
import { useEditorAsset } from "@/hooks/store/use-editor-asset";
import { useMember } from "@/hooks/store/use-member";
import { RequirementService } from "@/services/requirement.service";
import { RequirementRelationCollapsible } from "./requirement-relation-collapsible";
import { useRequirementAttachmentPreview } from "./use-requirement-attachment-preview";
import type { TRequirementAttachmentUploads } from "./use-requirement-attachment-uploads";

const requirementService = new RequirementService();

type TProps = {
  workspaceSlug: string;
  entityId: string;
  entityKind: TRequirementEntityKind;
  requirementId: string;
  attachments: TRequirementAssetRef[];
  readOnly: boolean;
  onChange: (updater: (current: TRequirementAssetRef[]) => TRequirementAssetRef[]) => void;
  uploads: TRequirementAttachmentUploads;
  /** 0 附件时是否已通过上方快捷按钮手动展开 */
  isExpanded?: boolean;
  /** 折叠壳受控状态 */
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  sectionRef?: RefObject<HTMLDivElement | null>;
  panelRef?: MutableRefObject<TUniversalAttachmentPanelHandle | null>;
};

export const RequirementAttachmentsSection = observer(function RequirementAttachmentsSection({
  workspaceSlug,
  entityId,
  entityKind,
  requirementId,
  attachments,
  readOnly,
  onChange,
  uploads,
  isExpanded = false,
  isOpen,
  onOpenChange,
  sectionRef,
  panelRef,
}: TProps) {
  const { t } = useTranslation();
  const { getAssetUploadStatusByEditorBlockId } = useEditorAsset();
  const { getUserDetails } = useMember();
  const { requestPreview, previewModals } = useRequirementAttachmentPreview({ workspaceSlug });

  const externalUploads: TExternalUploadTask[] = useMemo(
    () =>
      uploads.uploadingItems.map((item) => {
        const liveStatus = getAssetUploadStatusByEditorBlockId(item.blockId);
        return {
          id: item.blockId,
          name: liveStatus?.name ?? item.name,
          size: liveStatus?.size ?? item.size,
          progress: item.done ? 100 : (liveStatus?.progress ?? 5),
          done: item.done,
        };
      }),
    [getAssetUploadStatusByEditorBlockId, uploads.uploadingItems]
  );

  const { isBatchDownloading, batchDownload } = useAttachmentBatchDownload({
    filename: "requirement-attachments.zip",
    fetchZip: (assetIds) =>
      requirementService.batchDownloadRequirementAttachments(
        workspaceSlug,
        { kind: entityKind, id: entityId },
        requirementId,
        assetIds
      ),
    onError: (message) =>
      setToast({
        type: TOAST_TYPE.ERROR,
        title: t("requirement_detail.attachments.toast_batch_download_failed"),
        message,
      }),
    onSkipped: (count) => setToast({ type: TOAST_TYPE.WARNING, title: t("network_zone.skipped_files", { count }) }),
  });

  const items: TUniversalAttachmentItem[] = useMemo(
    () =>
      attachments.map((asset) => {
        const uploader = asset.created_by ? getUserDetails(asset.created_by) : undefined;
        const uploaderName =
          asset.created_by_name ||
          uploader?.display_name ||
          `${uploader?.first_name ?? ""} ${uploader?.last_name ?? ""}`.trim() ||
          "";
        return {
          id: asset.asset_id,
          name: asset.name,
          description: asset.description ?? "",
          size: asset.size,
          type: asset.type,
          created_by: asset.created_by ?? null,
          created_by_name: uploaderName,
          created_at: asset.created_at ?? null,
          updated_at: asset.updated_at ?? asset.created_at ?? null,
          can_download: asset.can_download,
          thumbnailUrl: buildAttachmentViewUrl({ workspaceSlug, assetId: asset.asset_id }),
        };
      }),
    [attachments, getUserDetails, workspaceSlug]
  );

  const assetMap = useMemo(() => new Map(attachments.map((a) => [a.asset_id, a])), [attachments]);

  const handleFilesSelected = useCallback(
    (files: File[]) => {
      const accepted: File[] = [];
      const rejected: any[] = [];
      for (const file of files) {
        if (file.size > uploads.maxFileSize) rejected.push({ file, errors: [] });
        else accepted.push(file);
      }
      uploads.onDrop(accepted, rejected);
    },
    [uploads]
  );

  const handleUpdateMeta = useCallback(
    (assetId: string, patch: { name: string; description: string }) => {
      const nowIso = new Date().toISOString();
      onChange((current) =>
        current.map((item) =>
          item.asset_id === assetId
            ? { ...item, name: patch.name, description: patch.description, updated_at: nowIso }
            : item
        )
      );
    },
    [onChange]
  );

  const handleDelete = useCallback(
    (item: TUniversalAttachmentItem) => {
      onChange((current) => current.filter((a) => a.asset_id !== item.id));
    },
    [onChange]
  );

  const handlePreview = useCallback(
    (item: TUniversalAttachmentItem) => {
      const ref = assetMap.get(item.id);
      if (ref) requestPreview(ref);
    },
    [assetMap, requestPreview]
  );

  const handleDownload = useCallback(
    (item: TUniversalAttachmentItem) => {
      const url = buildAttachmentDownloadUrl({
        workspaceSlug,
        assetId: item.id,
        filename: item.name,
      });
      if (url) window.open(url, "_blank", "noopener,noreferrer");
    },
    [workspaceSlug]
  );

  // 0 附件且无上传任务时默认隐藏，点击上方快捷「附件」按钮后再按需展开
  if (!attachments.length && !externalUploads.length && (readOnly || !isExpanded)) return null;

  return (
    <div ref={sectionRef} className="min-w-0">
      {previewModals}
      <RequirementRelationCollapsible
        title={t("requirement_detail.attachments.title")}
        icon={Paperclip}
        count={attachments.length}
        isOpen={isOpen}
        onOpenChange={onOpenChange}
      >
        <div className="pt-1">
          <UniversalAttachmentPanel
            items={items}
            canUpload={!readOnly}
            canEditMeta={!readOnly}
            canDelete={!readOnly}
            onFilesSelected={handleFilesSelected}
            externalUploads={externalUploads}
            onUpdateMeta={handleUpdateMeta}
            onDelete={handleDelete}
            onPreview={handlePreview}
            onDownload={handleDownload}
            onBatchDownload={(ids) => batchDownload(ids)}
            batchDownloading={isBatchDownloading}
            confirmDelete
            panelRef={panelRef}
          />
        </div>
      </RequirementRelationCollapsible>
    </div>
  );
});
