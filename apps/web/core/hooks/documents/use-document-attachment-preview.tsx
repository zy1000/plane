/**
 * 文档附件预览 Hook：Office / PDF 走 OnlyOffice 只读预览，XMind 走思维导图弹窗，图片放大预览。
 */
import { useCallback, useState, type ReactNode } from "react";
import { AppModal as Modal } from "@/components/common/app-modal";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TPageAttachment } from "@plane/types";
import { XmindPreviewModal } from "@/components/filestore/xmind-preview-modal";
import { OnlyOfficePreviewModal } from "@/components/onlyoffice/onlyoffice-preview-modal";
import { isImageSupported, isOnlyOfficeSupported, isXmindSupported } from "@/utils/onlyoffice";

export type TPreviewableDocAttachment = Pick<TPageAttachment, "id" | "name"> & {
  is_restricted?: boolean;
};

export const useDocumentAttachmentPreview = ({
  workspaceSlug,
  projectId,
  getFileURL,
}: {
  workspaceSlug: string;
  projectId: string;
  getFileURL: (assetId: string) => string;
}) => {
  const { t } = useTranslation();
  const [officeAsset, setOfficeAsset] = useState<TPreviewableDocAttachment | null>(null);
  const [officeOpen, setOfficeOpen] = useState(false);
  const [xmindAsset, setXmindAsset] = useState<TPreviewableDocAttachment | null>(null);
  const [image, setImage] = useState<{ src: string; name: string } | null>(null);

  const requestPreview = useCallback(
    (asset: TPreviewableDocAttachment) => {
      if (asset.is_restricted && (isXmindSupported(asset.name) || isOnlyOfficeSupported(asset.name))) {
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
      if (isImageSupported(asset.name)) {
        const src = getFileURL(asset.id);
        setImage({ src, name: asset.name });
        return;
      }
      setToast({
        type: TOAST_TYPE.INFO,
        title: "当前文件格式暂不支持在线预览，请下载后查看",
      });
    },
    [getFileURL, t]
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
          assetId={officeAsset.id}
          fileName={officeAsset.name}
        />
      )}
      <XmindPreviewModal
        open={Boolean(xmindAsset)}
        asset={xmindAsset ? { id: xmindAsset.id, name: xmindAsset.name } : null}
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        onClose={() => setXmindAsset(null)}
        getFileURL={xmindAsset ? async () => getFileURL(xmindAsset.id) : undefined}
        hideOpenInNewTab
      />
      <Modal
        open={Boolean(image)}
        onCancel={() => setImage(null)}
        footer={null}
        modalRender={(modal) => <div data-prevent-outside-click>{modal}</div>}
        width="88vw"
        centered
      >
        {image && (
          <div className="flex max-h-[82vh] flex-col items-center justify-center p-4">
            <img src={image.src} alt={image.name} className="max-h-[75vh] max-w-full object-contain" />
            <div className="mt-2 text-12 text-secondary">{image.name}</div>
          </div>
        )}
      </Modal>
    </>
  );

  return { requestPreview, previewModals };
};
