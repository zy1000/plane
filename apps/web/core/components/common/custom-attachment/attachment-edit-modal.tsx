import { useEffect, useState } from "react";
import { Modal } from "antd";
import { Button } from "@plane/propel/button";
import type { TCustomAttachmentItem } from "@plane/types";
import { splitAttachmentFilename } from "./utils";

type TAttachmentEditModalProps = {
  asset: TCustomAttachmentItem | null;
  onClose: () => void;
  onSave: (assetId: string, nextName: string, nextDescription: string) => void;
};

export const AttachmentEditModal = ({ asset, onClose, onSave }: TAttachmentEditModalProps) => {
  const [baseName, setBaseName] = useState("");
  const [ext, setExt] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!asset) return;
    const parts = splitAttachmentFilename(asset.name);
    setBaseName(parts.base);
    setExt(parts.ext);
    setDescription(asset.description ?? "");
    setError("");
  }, [asset]);

  const handleConfirm = () => {
    if (!asset) return;
    const trimmed = baseName.trim();
    if (!trimmed) {
      setError("请输入文件名称");
      return;
    }
    onSave(asset.asset_id, `${trimmed}${ext}`, description.trim());
    onClose();
  };

  return (
    <Modal
      open={Boolean(asset)}
      onCancel={onClose}
      title="编辑附件信息"
      width={480}
      zIndex={1250}
      destroyOnHidden
      modalRender={(node) => <div data-prevent-outside-click>{node}</div>}
      footer={
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="secondary" size="lg" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" size="lg" onClick={handleConfirm}>
            确定
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4 py-2">
        <div className="flex flex-col gap-1.5">
          <label className="text-[13px] font-medium text-secondary">
            文件名称<span className="ml-0.5 text-danger-primary">*</span>
          </label>
          <div
            className={`flex h-9 items-center overflow-hidden rounded-md border bg-layer-2 transition-colors focus-within:border-accent-strong ${
              error ? "border-danger-primary" : "border-subtle-1"
            }`}
          >
            <input
              type="text"
              value={baseName}
              onChange={(e) => {
                setBaseName(e.target.value);
                if (error && e.target.value.trim()) setError("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleConfirm();
                }
              }}
              placeholder="请输入文件名称"
              className="h-full min-w-0 flex-1 bg-transparent px-2.5 text-[14px] text-primary outline-none placeholder:text-placeholder"
            />
            {ext && (
              <span className="inline-flex h-full shrink-0 items-center border-l border-subtle bg-surface-2 px-2.5 text-[12px] text-tertiary select-none">
                {ext}
              </span>
            )}
          </div>
          {error && <span className="text-[12px] text-danger-primary">{error}</span>}
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-[13px] font-medium text-secondary">文件描述</label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={500}
            rows={5}
            placeholder="输入文件描述"
            className="w-full resize-y rounded-md border border-subtle-1 bg-layer-2 px-2.5 py-2 text-[14px] leading-relaxed text-primary outline-none transition-colors placeholder:text-placeholder focus:border-accent-strong"
          />
          <div className="flex items-center justify-end text-[12px] text-placeholder tabular-nums">
            {description.length} / 500
          </div>
        </div>
      </div>
    </Modal>
  );
};
