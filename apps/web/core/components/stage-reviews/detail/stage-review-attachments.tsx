import { useCallback, useMemo, useState, type RefObject } from "react";
import { useTranslation } from "@plane/i18n";
import type { TStageReviewAttachment } from "@plane/types";
import {
  type TUniversalAttachmentItem,
  UniversalAttachmentPanel,
  isAttachmentPreviewable,
} from "@/components/common/custom-attachment";
import { Block } from "./stage-review-content";
import { useStageReviewAttachmentPreview } from "./use-stage-review-attachment-preview";

const I18N = "stage_review";

/**
 * 评审附件区块：统一复用全站通用附件组件（默认列表展示 + 缩略图切换、拖拽批量上传、
 * 行内修改文件名称与文件描述、单个删除确认、Office/PDF/XMind/图片在线预览与下载）。
 * 保留逐条删除权（普通参与者仅可删除本人附件）与已定稿（editable=false）只读约束。
 */
export const StageReviewAttachments = ({
  workspaceSlug,
  projectId,
  attachments,
  editable,
  canDeleteAsset,
  isMutating,
  isRequested = false,
  onDismiss,
  sectionRef,
  onActiveUploadsChange,
  onUpload,
  onUploadBatchComplete,
  onUpdateMeta,
  onDownload,
  onDelete,
  getFileURL,
}: {
  workspaceSlug: string;
  projectId: string;
  attachments: TStageReviewAttachment[];
  editable: boolean;
  /** 逐条控制是否允许删除（未传时退回 editable）；审核人/负责人无 stage_review.edit 时仅可删本人附件 */
  canDeleteAsset?: (asset: TStageReviewAttachment) => boolean;
  isMutating: boolean;
  /** 0 附件时是否已从顶部「补充」条点开 */
  isRequested?: boolean;
  /** 0 附件且无上传任务时点击「收起」收回顶部「补充」条 */
  onDismiss?: () => void;
  sectionRef?: RefObject<HTMLDivElement | null>;
  onActiveUploadsChange?: (hasUploads: boolean) => void;
  onUpload: (file: File, onProgress: (percentage: number) => void) => Promise<unknown>;
  onUploadBatchComplete?: () => Promise<unknown> | void;
  onUpdateMeta: (assetId: string, patch: { name: string; description: string }) => Promise<unknown>;
  onDownload: (assetId: string) => void;
  onDelete: (assetId: string) => Promise<unknown>;
  getFileURL: (assetId: string) => Promise<string | undefined>;
}) => {
  const { t } = useTranslation();
  const [hasActiveUploads, setHasActiveUploads] = useState(false);
  const { requestPreview, previewModals } = useStageReviewAttachmentPreview({ workspaceSlug, projectId, getFileURL });

  const handleActiveUploadsChange = useCallback(
    (active: boolean) => {
      setHasActiveUploads(active);
      onActiveUploadsChange?.(active);
    },
    [onActiveUploadsChange]
  );

  const assetMap = useMemo(() => {
    const map = new Map<string, TStageReviewAttachment>();
    for (const asset of attachments) {
      map.set(asset.id, asset);
    }
    return map;
  }, [attachments]);

  const items = useMemo<TUniversalAttachmentItem[]>(
    () =>
      attachments.map((asset) => ({
        id: asset.id,
        name: asset.name,
        description: asset.description ?? "",
        size: Number(asset.size ?? 0),
        type: asset.type,
        created_by: asset.created_by_id,
        created_by_name: asset.created_by_name || asset.created_by_detail?.display_name || "",
        created_at: asset.created_at,
        updated_at: asset.updated_at ?? asset.created_at,
        can_download: asset.can_download,
      })),
    [attachments]
  );

  const canDeleteAny = useMemo(
    () => (canDeleteAsset ? editable || attachments.some((asset) => canDeleteAsset(asset)) : editable),
    [attachments, canDeleteAsset, editable]
  );

  const handleCanDeleteItem = useCallback(
    (item: TUniversalAttachmentItem) => {
      const asset = assetMap.get(item.id);
      if (!asset) return false;
      return canDeleteAsset ? canDeleteAsset(asset) : editable;
    },
    [assetMap, canDeleteAsset, editable]
  );

  const handlePreview = useCallback(
    (item: TUniversalAttachmentItem) => {
      const asset = assetMap.get(item.id);
      if (asset) void requestPreview(asset);
    },
    [assetMap, requestPreview]
  );

  const handleResolveThumbnailUrl = useCallback(
    async (item: TUniversalAttachmentItem) => (await getFileURL(item.id)) ?? null,
    [getFileURL]
  );

  // 0 附件且无上传任务时默认隐藏，点顶部「补充」条中的「附件」按钮后再按需展开
  if (attachments.length === 0 && !hasActiveUploads && (!editable || !isRequested)) return null;

  const dismissAction =
    attachments.length === 0 && !hasActiveUploads && editable && onDismiss ? (
      <button
        type="button"
        onClick={onDismiss}
        className="rounded-md px-2 py-1 text-12 text-tertiary transition-colors hover:bg-layer-2 hover:text-primary"
      >
        收起
      </button>
    ) : undefined;

  return (
    <div ref={sectionRef} className="min-w-0">
      <Block title={t(`${I18N}.detail.attachments_title`)} count={attachments.length} action={dismissAction}>
        {previewModals}
        <UniversalAttachmentPanel
          items={items}
          canUpload={editable}
          canEditMeta={editable}
          canDelete={canDeleteAny}
          canDeleteItem={handleCanDeleteItem}
          locked={isMutating}
          onUploadFile={async (file, onProgress) => {
            await onUpload(file, onProgress);
          }}
          onUploadBatchComplete={
            onUploadBatchComplete
              ? async () => {
                  await onUploadBatchComplete();
                }
              : undefined
          }
          onUpdateMeta={async (assetId, patch) => {
            await onUpdateMeta(assetId, patch);
          }}
          onDelete={async (item) => {
            await onDelete(item.id);
          }}
          confirmDelete
          onPreview={handlePreview}
          canPreviewItem={(item) => isAttachmentPreviewable({ name: item.name, type: item.type ?? "" })}
          onDownload={(item) => onDownload(item.id)}
          resolveThumbnailUrl={handleResolveThumbnailUrl}
          onActiveUploadsChange={handleActiveUploadsChange}
        />
      </Block>
    </div>
  );
};
