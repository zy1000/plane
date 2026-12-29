import { useCallback, useState, type ReactNode } from "react";
import { Modal, Typography } from "antd";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TCustomAttachmentItem } from "@plane/types";
import { XmindPreviewModal } from "@/components/filestore/xmind-preview-modal";
import { OnlyOfficePreviewModal } from "@/components/onlyoffice/onlyoffice-preview-modal";
import { canDownloadFile } from "@/helpers/network-zone.helper";
import { isOnlyOfficeSupported, isXmindSupported } from "@/utils/onlyoffice";
import { buildAttachmentDownloadUrl, buildAttachmentViewUrl, isAttachmentImage } from "./utils";

export const useCustomAttachmentPreview = ({
  workspaceSlug,
  projectId,
}: {
  workspaceSlug: string;
  projectId?: string;
}) => {
  const { t } = useTranslation();
  const [officeAsset, setOfficeAsset] = useState<TCustomAttachmentItem | null>(null);
  const [officeOpen, setOfficeOpen] = useState(false);
  const [xmindAsset, setXmindAsset] = useState<TCustomAttachmentItem | null>(null);
  const [imageAsset, setImageAsset] = useState<TCustomAttachmentItem | null>(null);

  const requestPreview = useCallback(
    (asset: TCustomAttachmentItem) => {
      if (!canDownloadFile(asset) && (isXmindSupported(asset.name) || isOnlyOfficeSupported(asset.name))) {
        setToast({ type: TOAST_TYPE.ERROR, title: t("network_zone.view_denied") });
        return;
      }
      if (isXmindSupported(asset.name)) {
        setXmindAsset(asset);
        return;
      }
      if (isOnlyOfficeSupported(asset.name)) {
        setOfficeAsset(asset);
        setOfficeOpen(true);
        return;
      }
      if (isAttachmentImage(asset)) {
        setImageAsset(asset);
        return;
      }
      setToast({
        type: TOAST_TYPE.INFO,
        title: "暂不支持在线预览该类型文件，请下载查看",
      });
    },
    [t]
  );

  const previewModals: ReactNode = (
    <>
      {officeAsset && (
        <OnlyOfficePreviewModal
          open={officeOpen}
          onClose={() => setOfficeOpen(false)}
          afterOpenChange={(visible) => {
            if (!visible) setOfficeAsset(null);
          }}
          workspaceSlug={workspaceSlug}
          projectId={projectId}
          assetId={officeAsset.asset_id}
          fileName={officeAsset.name}
        />
      )}
      <XmindPreviewModal
        open={Boolean(xmindAsset)}
        asset={xmindAsset ? { id: xmindAsset.asset_id, name: xmindAsset.name } : null}
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        onClose={() => setXmindAsset(null)}
        getFileURL={
          xmindAsset
            ? () =>
                Promise.resolve(
                  buildAttachmentDownloadUrl({
                    workspaceSlug,
                    projectId,
                    assetId: xmindAsset.asset_id,
                    filename: xmindAsset.name,
                  })
                )
            : undefined
        }
        hideOpenInNewTab
      />
      <Modal
        open={Boolean(imageAsset)}
        onCancel={() => setImageAsset(null)}
        footer={null}
        zIndex={1260}
        modalRender={(modal) => <div data-prevent-outside-click>{modal}</div>}
        width="100vw"
        style={{ top: 0, paddingBottom: 0 }}
        styles={{ body: { padding: 0 } }}
        destroyOnHidden
        title={
          <Typography.Text strong style={{ marginTop: -16, marginBottom: -16 }}>
            {`预览：${imageAsset?.name ?? ""}`}
          </Typography.Text>
        }
      >
        <div
          className="flex flex-col items-center justify-center gap-3 overflow-auto bg-surface-2 p-4"
          style={{ height: "calc(100vh - 56px)" }}
        >
          {imageAsset && (
            <>
              <img
                src={buildAttachmentViewUrl({ workspaceSlug, projectId, assetId: imageAsset.asset_id })}
                alt={imageAsset.name}
                className="max-h-[calc(100vh-130px)] max-w-full object-contain"
              />
              {imageAsset.description && (
                <div className="max-w-3xl text-center text-[13px] text-secondary">{imageAsset.description}</div>
              )}
            </>
          )}
        </div>
      </Modal>
    </>
  );

  return { requestPreview, previewModals };
};
