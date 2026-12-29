/**
 * 需求级附件的上传状态。从附件区里抽出来，因为上传入口不止一处：关联操作条上的
 * 「上传附件」按钮与附件列表的拖放区各开一个 dropzone，但「有哪些在飞」必须是同一份 ——
 * 列表为空时正是靠它把附件区（进度条）拉出来。
 *
 * 一次拖入/选择多个文件时并发上传，等整批全部结算后再一次性合并调用 onChange（只发 1 次 PATCH），
 * 避免每传完一个文件就触发一次整行刷新与闪动。
 */
import { useCallback, useState } from "react";
import type { FileRejection } from "react-dropzone";
import { v4 as uuidv4 } from "uuid";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TRequirementAssetRef } from "@plane/types";
import { useRequirementAssetUpload } from "@/components/requirements/use-requirement-asset-upload";
import { useUser } from "@/hooks/store/user";
import { useFileSize } from "@/plane-web/hooks/use-file-size";

export type TRequirementUploadItem = {
  blockId: string;
  name: string;
  size: number;
  done?: boolean;
};

export type TRequirementAttachmentUploads = {
  /** 上传中的 blockId */
  uploadingIds: string[];
  /** 当前批次正在上传/待统一提交的明细（用于单行汇总进度条显示已完成 X/N） */
  uploadingItems: TRequirementUploadItem[];
  maxFileSize: number;
  /** 直接接 useDropzone 的 onDrop：超限的先报错，其余整批并发上传并在结束后一次性提交 */
  onDrop: (acceptedFiles: File[], rejectedFiles: FileRejection[]) => void;
};

export const useRequirementAttachmentUploads = ({
  workspaceSlug,
  entityId,
  onChange,
}: {
  workspaceSlug: string;
  /** 资产的归属方：产品或标准库的 id */
  entityId: string;
  /** 整组替换；给更新函数而不是新数组，排队与冲突重放都按最新的行算 */
  onChange: (updater: (current: TRequirementAssetRef[]) => TRequirementAssetRef[]) => void;
}): TRequirementAttachmentUploads => {
  const { t } = useTranslation();
  const { maxFileSize } = useFileSize();
  const { data: currentUser } = useUser();
  const uploadAsset = useRequirementAssetUpload({ workspaceSlug, entityId });
  const [uploadingItems, setUploadingItems] = useState<TRequirementUploadItem[]>([]);

  const onDrop = useCallback(
    (acceptedFiles: File[], rejectedFiles: FileRejection[]) => {
      if (rejectedFiles.length) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("toast.error"),
          message: t("attachment.file_size_limit", { size: maxFileSize / 1024 / 1024 }),
        });
      }
      if (acceptedFiles.length === 0) return;

      const batch = acceptedFiles.map((file) => ({
        blockId: uuidv4(),
        file,
      }));
      const batchIdSet = new Set(batch.map((item) => item.blockId));

      setUploadingItems((current) => [
        ...current,
        ...batch.map((item) => ({
          blockId: item.blockId,
          name: item.file.name,
          size: item.file.size,
          done: false,
        })),
      ]);

      const userName =
        currentUser?.display_name?.trim() ||
        `${currentUser?.first_name ?? ""} ${currentUser?.last_name ?? ""}`.trim() ||
        currentUser?.email ||
        "";

      const uploadedRefs: TRequirementAssetRef[] = [];

      void Promise.allSettled(
        batch.map(async ({ blockId, file }) => {
          try {
            const ref = await uploadAsset(file, false, blockId);
            const nowIso = new Date().toISOString();
            uploadedRefs.push({
              ...ref,
              description: "",
              created_by: currentUser?.id ?? null,
              created_by_name: userName,
              created_at: nowIso,
              updated_at: nowIso,
              can_download: true,
            });
            setUploadingItems((current) =>
              current.map((item) => (item.blockId === blockId ? { ...item, done: true } : item))
            );
          } catch (error) {
            setToast({
              type: TOAST_TYPE.ERROR,
              title: t("requirement_detail.attachments.toast_upload_failed"),
              message: (error as { error?: string } | null)?.error ?? file.name,
            });
            throw error;
          }
        })
      ).finally(() => {
        if (uploadedRefs.length > 0) {
          onChange((current) => {
            const existing = new Set(current.map((item) => item.asset_id));
            const nextAdded = uploadedRefs.filter((item) => !existing.has(item.asset_id));
            return nextAdded.length > 0 ? [...current, ...nextAdded] : current;
          });
        }
        setUploadingItems((current) => current.filter((item) => !batchIdSet.has(item.blockId)));
      });
    },
    [
      currentUser?.display_name,
      currentUser?.email,
      currentUser?.first_name,
      currentUser?.id,
      currentUser?.last_name,
      maxFileSize,
      onChange,
      t,
      uploadAsset,
    ]
  );

  return {
    uploadingIds: uploadingItems.map((item) => item.blockId),
    uploadingItems,
    maxFileSize,
    onDrop,
  };
};
