import { useCallback, useMemo, useState, type MutableRefObject, type RefObject } from "react";
import { useTranslation } from "@plane/i18n";
import type { TRiskAttachment } from "@plane/types";
import {
  UniversalAttachmentPanel,
  type TUniversalAttachmentItem,
  type TUniversalAttachmentPanelHandle,
} from "@/components/common/custom-attachment";
import { useFileSize } from "@/plane-web/hooks/use-file-size";
import { RISK_I18N } from "../constants";
import { RiskCollapsibleHeader } from "./risk-collapsible-header";
import { useRiskAttachmentPreview } from "./use-risk-attachment-preview";

/**
 * 风险详情 / 需求澄清详情共用的附件区：
 * 默认列表展示，支持切换缩略图、拖拽多文件批量上传（整批完成后统一刷新一次）、
 * 行内编辑文件名称与文件描述、单个删除、在线预览与下载。
 */
export const RiskAttachments = ({
  workspaceSlug,
  projectId,
  attachments,
  editable,
  isOpen: controlledOpen,
  onOpenChange,
  sectionRef,
  panelRef,
  onActiveUploadsChange,
  onUpload,
  onBatchComplete,
  onUpdateMeta,
  onDownload,
  onDelete,
  getFileURL,
}: {
  workspaceSlug: string;
  projectId: string;
  attachments: TRiskAttachment[];
  editable: boolean;
  /** 受控折叠态（不传则使用内部 state） */
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  sectionRef?: RefObject<HTMLDivElement | null>;
  panelRef?: MutableRefObject<TUniversalAttachmentPanelHandle | null>;
  onActiveUploadsChange?: (hasUploads: boolean) => void;
  onUpload: (file: File, onProgress: (percentage: number) => void) => Promise<unknown>;
  /** 整批上传结算后统一静默刷新列表（避免每传一个文件闪动一次） */
  onBatchComplete?: () => Promise<unknown> | void;
  onUpdateMeta?: (assetId: string, patch: { name: string; description: string }) => Promise<unknown>;
  onDownload: (assetId: string) => void;
  onDelete: (assetId: string) => Promise<unknown>;
  getFileURL: (assetId: string) => Promise<string | undefined>;
}) => {
  const { t } = useTranslation();
  const { maxFileSize } = useFileSize();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(true);
  const isOpen = controlledOpen ?? uncontrolledOpen;
  const handleToggle = () => {
    const next = !isOpen;
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };
  const { requestPreview, previewModals } = useRiskAttachmentPreview({ workspaceSlug, projectId, getFileURL });

  const items: TUniversalAttachmentItem[] = useMemo(
    () =>
      attachments.map((asset) => ({
        id: asset.id,
        name: asset.name,
        description: asset.description ?? "",
        size: asset.size,
        type: asset.type,
        created_by: asset.created_by_id,
        created_by_name:
          asset.created_by_name ||
          asset.created_by_detail?.display_name ||
          `${asset.created_by_detail?.first_name ?? ""} ${asset.created_by_detail?.last_name ?? ""}`.trim() ||
          "",
        created_at: asset.created_at,
        updated_at: asset.updated_at ?? asset.created_at,
        can_download: asset.can_download,
      })),
    [attachments]
  );

  const assetMap = useMemo(() => new Map(attachments.map((a) => [a.id, a])), [attachments]);

  const handlePreview = useCallback(
    (item: TUniversalAttachmentItem) => {
      const asset = assetMap.get(item.id);
      if (asset) void requestPreview(asset);
    },
    [assetMap, requestPreview]
  );

  const resolveThumbnailUrl = useCallback(
    async (item: TUniversalAttachmentItem) => {
      try {
        const url = await getFileURL(item.id);
        return url ?? null;
      } catch {
        return null;
      }
    },
    [getFileURL]
  );

  return (
    <div ref={sectionRef} className="min-w-0">
      <section className="flex min-w-0 flex-col">
        {previewModals}
        <RiskCollapsibleHeader
          title={t(`${RISK_I18N}.detail.attachments`)}
          count={attachments.length}
          isOpen={isOpen}
          onToggle={handleToggle}
        />
        {isOpen && (
          <div className="min-w-0 pt-1.5">
            <UniversalAttachmentPanel
              items={items}
              canUpload={editable}
              canEditMeta={editable && Boolean(onUpdateMeta)}
              canDelete={editable}
              maxFileSize={maxFileSize}
              onUploadFile={async (file, onProgress) => {
                await onUpload(file, onProgress);
              }}
              onUploadBatchComplete={
                onBatchComplete
                  ? async () => {
                      await onBatchComplete();
                    }
                  : undefined
              }
              onUpdateMeta={onUpdateMeta ? (id, patch) => onUpdateMeta(id, patch).then(() => undefined) : undefined}
              onDelete={(item) => onDelete(item.id).then(() => undefined)}
              onPreview={handlePreview}
              onDownload={(item) => onDownload(item.id)}
              resolveThumbnailUrl={resolveThumbnailUrl}
              confirmDelete
              panelRef={panelRef}
              onActiveUploadsChange={onActiveUploadsChange}
            />
          </div>
        )}
      </section>
    </div>
  );
};
