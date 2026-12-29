"use client";

import React, { useCallback, useMemo, useState } from "react";
import { Modal, Typography } from "antd";
import {
  UniversalAttachmentPanel,
  isAttachmentImage,
  type TUniversalAttachmentItem,
} from "@/components/common/custom-attachment";
import { useMember } from "@/hooks/store/use-member";

type AttachmentsPanelProps = {
  attachmentsLoading: boolean;
  canEdit?: boolean;
  caseAttachments: any[];
  fileInputRef: React.RefObject<HTMLInputElement>;
  onFilesChosen: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onUploadFile?: (file: File, onProgress: (percent: number) => void) => Promise<void>;
  onUploadBatchComplete?: () => Promise<void> | void;
  onUpdateMeta?: (id: string, patch: { name: string; description: string }) => Promise<void>;
  onDownloadAttachment: (attachment: any) => void;
  onRemoveCaseAttachment: (id: string) => Promise<void> | void;
  getPreviewUrl?: (attachment: any) => Promise<string | null>;
};

export function AttachmentsPanel(props: AttachmentsPanelProps) {
  const {
    attachmentsLoading,
    canEdit = true,
    caseAttachments,
    fileInputRef,
    onFilesChosen,
    onUploadFile,
    onUploadBatchComplete,
    onUpdateMeta,
    onDownloadAttachment,
    onRemoveCaseAttachment,
    getPreviewUrl,
  } = props;
  const { getUserDetails } = useMember();
  const [imagePreview, setImagePreview] = useState<{ src: string; name: string; description?: string } | null>(null);

  const attachmentMap = useMemo(
    () => new Map((caseAttachments ?? []).map((record: any) => [String(record?.id ?? ""), record])),
    [caseAttachments]
  );

  const items: TUniversalAttachmentItem[] = useMemo(
    () =>
      (caseAttachments ?? []).map((record: any) => {
        const uid = record?.created_by ? String(record.created_by) : null;
        const member = uid ? getUserDetails(uid) : undefined;
        const uploaderName =
          record?.created_by_name ||
          member?.display_name ||
          `${member?.first_name ?? ""} ${member?.last_name ?? ""}`.trim() ||
          "";
        return {
          id: String(record?.id ?? ""),
          name: String(record?.attributes?.name ?? record?.filename ?? "附件"),
          description: String(record?.description ?? ""),
          size: Number(record?.attributes?.size ?? record?.size ?? 0),
          type: String(record?.attributes?.type ?? ""),
          created_by: uid,
          created_by_name: uploaderName,
          created_at: record?.created_at ?? null,
          updated_at: record?.updated_at ?? record?.created_at ?? null,
          can_download: record?.can_download,
        };
      }),
    [caseAttachments, getUserDetails]
  );

  const handlePreview = useCallback(
    async (item: TUniversalAttachmentItem) => {
      if (!getPreviewUrl) return;
      const record = attachmentMap.get(item.id);
      if (!record) return;
      const url = await getPreviewUrl(record);
      if (url) {
        setImagePreview({ src: url, name: item.name, description: item.description });
      }
    },
    [attachmentMap, getPreviewUrl]
  );

  const resolveThumbnailUrl = useCallback(
    async (item: TUniversalAttachmentItem) => {
      if (!getPreviewUrl) return null;
      const record = attachmentMap.get(item.id);
      if (!record) return null;
      return getPreviewUrl(record);
    },
    [attachmentMap, getPreviewUrl]
  );

  return (
    <section aria-label="附件" aria-busy={attachmentsLoading} className="pt-2">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        style={{ display: "none" }}
        aria-hidden="true"
        onChange={onFilesChosen}
      />

      <UniversalAttachmentPanel
        items={items}
        isLoading={attachmentsLoading}
        canUpload={canEdit}
        canEditMeta={canEdit && Boolean(onUpdateMeta)}
        canDelete={canEdit}
        onUploadFile={onUploadFile}
        onUploadBatchComplete={onUploadBatchComplete}
        onUpdateMeta={onUpdateMeta}
        onDelete={(item) => onRemoveCaseAttachment(item.id)}
        canPreviewItem={(item) => Boolean(getPreviewUrl) && isAttachmentImage({ name: item.name, type: item.type ?? "" })}
        onPreview={(item) => void handlePreview(item)}
        onDownload={(item) => {
          const record = attachmentMap.get(item.id);
          if (record) onDownloadAttachment(record);
        }}
        resolveThumbnailUrl={getPreviewUrl ? resolveThumbnailUrl : undefined}
        confirmDelete
      />

      <Modal
        open={Boolean(imagePreview)}
        onCancel={() => setImagePreview(null)}
        footer={null}
        zIndex={1260}
        width="100vw"
        style={{ top: 0, paddingBottom: 0 }}
        styles={{ body: { padding: 0 } }}
        destroyOnHidden
        title={
          <Typography.Text strong style={{ marginTop: -16, marginBottom: -16 }}>
            {`预览：${imagePreview?.name ?? ""}`}
          </Typography.Text>
        }
      >
        <div
          className="flex flex-col items-center justify-center gap-3 overflow-auto bg-surface-2 p-4"
          style={{ height: "calc(100vh - 56px)" }}
        >
          {imagePreview && (
            <>
              <img
                src={imagePreview.src}
                alt={imagePreview.name}
                className="max-h-[calc(100vh-130px)] max-w-full object-contain"
              />
              {imagePreview.description && (
                <div className="max-w-3xl text-center text-[13px] text-secondary">{imagePreview.description}</div>
              )}
            </>
          )}
        </div>
      </Modal>
    </section>
  );
}
