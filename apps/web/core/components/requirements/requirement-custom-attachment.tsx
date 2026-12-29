import { useCallback, useMemo } from "react";
import { observer } from "mobx-react";
import { EFileAssetType, type TCustomAttachmentItem, type TRequirementAssetRef } from "@plane/types";
import {
  CustomAttachmentCellTrigger,
  CustomAttachmentField,
  normalizeAttachmentArray,
} from "@/components/common/custom-attachment";
import { useUser } from "@/hooks/store/user";
import { FileService } from "@/services/file.service";

const fileService = new FileService();

type TRequirementAttachmentVariant = "grid" | "compact" | "detail" | "modal";

export const RequirementCustomAttachmentView = ({
  fieldName,
  assets,
  workspaceSlug,
  variant,
}: {
  fieldName: string;
  assets: TRequirementAssetRef[];
  workspaceSlug: string;
  variant: TRequirementAttachmentVariant;
}) => {
  const normalized = useMemo(() => normalizeAttachmentArray(assets), [assets]);

  if (variant === "detail") {
    return <CustomAttachmentField value={normalized} readOnly workspaceSlug={workspaceSlug} />;
  }

  return (
    <CustomAttachmentCellTrigger
      fieldName={fieldName}
      value={normalized}
      readOnly
      workspaceSlug={workspaceSlug}
    />
  );
};

export const RequirementCustomAttachmentEditor = observer(function RequirementCustomAttachmentEditor({
  fieldName,
  assets,
  workspaceSlug,
  entityId,
  variant,
  onChange,
  onUpload,
  onRemoveAsset,
  onAssetUpload,
}: {
  fieldName: string;
  assets: TRequirementAssetRef[];
  workspaceSlug: string;
  entityId?: string;
  variant: TRequirementAttachmentVariant;
  onChange: (next: TRequirementAssetRef[]) => void;
  onUpload: (file: globalThis.File, imageOnly: boolean) => Promise<TRequirementAssetRef>;
  onRemoveAsset?: (assetId: string) => void;
  onAssetUpload?: (assetId: string) => void;
}) {
  const { data: currentUser } = useUser();
  const normalized = useMemo(() => normalizeAttachmentArray(assets), [assets]);

  const currentUserName = useMemo(() => {
    if (!currentUser) return "";
    const display = (currentUser.display_name || "").trim();
    if (display) return display;
    const full = `${currentUser.first_name || ""} ${currentUser.last_name || ""}`.trim();
    return full || currentUser.email || "";
  }, [currentUser]);

  const handleUploadFile = useCallback(
    async (file: File, onProgress: (percent: number) => void): Promise<TCustomAttachmentItem> => {
      const nowIso = new Date().toISOString();
      if (entityId && workspaceSlug) {
        const res = await fileService.uploadWorkspaceAsset(
          workspaceSlug,
          {
            entity_identifier: entityId,
            entity_type: EFileAssetType.REQUIREMENT_ATTACHMENT,
          },
          file,
          (event) => {
            if (event.total && event.total > 0) {
              onProgress(Math.round((event.loaded / event.total) * 100));
            }
          }
        );
        onAssetUpload?.(res.asset_id);
        return {
          asset_id: res.asset_id,
          name: file.name,
          description: "",
          type: file.type || "application/octet-stream",
          size: file.size,
          created_by: currentUser?.id ?? null,
          created_by_name: currentUserName,
          created_at: nowIso,
          updated_at: nowIso,
          can_download: true,
        };
      }

      onProgress(35);
      const uploaded = await onUpload(file, false);
      onProgress(100);
      return {
        ...uploaded,
        description: uploaded.description ?? "",
        created_by: uploaded.created_by ?? currentUser?.id ?? null,
        created_by_name: uploaded.created_by_name || currentUserName,
        created_at: uploaded.created_at ?? nowIso,
        updated_at: uploaded.updated_at ?? nowIso,
        can_download: uploaded.can_download ?? true,
      };
    },
    [currentUser?.id, currentUserName, entityId, onAssetUpload, onUpload, workspaceSlug]
  );

  if (variant === "grid" || variant === "compact") {
    return (
      <div className={variant === "grid" ? "px-page-x py-1" : "w-full min-w-0"}>
        <CustomAttachmentCellTrigger
          fieldName={fieldName}
          value={normalized}
          onChange={onChange}
          workspaceSlug={workspaceSlug}
          onUploadFile={handleUploadFile}
          onRemoveAsset={onRemoveAsset}
        />
      </div>
    );
  }

  return (
    <CustomAttachmentField
      value={normalized}
      onChange={onChange}
      compact={variant === "modal"}
      workspaceSlug={workspaceSlug}
      onUploadFile={handleUploadFile}
      onRemoveAsset={onRemoveAsset}
    />
  );
});
