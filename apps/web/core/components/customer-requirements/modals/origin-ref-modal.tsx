import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TCustomerRequirementOriginRef } from "@plane/types";
import { EModalPosition, EModalWidth, ModalCore } from "@plane/ui";

const INPUT_CLASS =
  "h-8 w-full rounded-md border border-subtle bg-surface-1 px-2.5 text-13 text-primary outline-none transition-colors placeholder:text-placeholder focus:border-accent-strong focus:ring-2 focus:ring-accent-subtle";

type TProps = {
  isOpen: boolean;
  initialValue?: TCustomerRequirementOriginRef | null;
  isSaving?: boolean;
  onClose: () => void;
  onSave: (next: TCustomerRequirementOriginRef) => Promise<unknown>;
};

export function OriginRefModal({
  isOpen,
  initialValue,
  isSaving = false,
  onClose,
  onSave,
}: TProps) {
  const [doc, setDoc] = useState("");
  const [section, setSection] = useState("");
  const [linkUrl, setLinkUrl] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    setDoc(initialValue?.doc ?? "");
    setSection(initialValue?.section ?? "");
    setLinkUrl(initialValue?.link_url ?? "");
  }, [initialValue, isOpen]);

  const handleConfirm = async () => {
    if (!doc.trim()) {
      setToast({ type: TOAST_TYPE.WARNING, title: "请填写原始文件名称" });
      return;
    }
    await onSave({
      doc: doc.trim(),
      section: section.trim(),
      link_url: linkUrl.trim(),
    });
    onClose();
  };

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={onClose}
      position={EModalPosition.CENTER}
      width={EModalWidth.LG}
      className="sm:max-w-[540px]"
    >
      <div className="flex flex-col">
        <div className="flex items-center justify-between border-b border-subtle px-5 py-4">
          <h3 className="text-14 font-semibold text-primary">编辑原始需求出处</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="grid size-7 place-items-center rounded-md text-tertiary transition-colors hover:bg-layer-1-hover hover:text-primary"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex flex-col gap-3.5 px-5 py-4">
          <div>
            <label className="mb-1.5 flex items-center text-13 font-medium text-secondary">
              <span>来源文档名称</span>
              <span className="ml-0.5 text-danger-primary">*</span>
            </label>
            <input
              type="text"
              value={doc}
              onChange={(e) => setDoc(e.target.value)}
              placeholder="例如：KF13A658 客户技术规范书 V2.1.pdf"
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label className="mb-1.5 flex items-center text-13 font-medium text-secondary">
              <span>章节或页码</span>
            </label>
            <input
              type="text"
              value={section}
              onChange={(e) => setSection(e.target.value)}
              placeholder="例如：第 4.3.2 节 · 掉电通信恢复"
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label className="mb-1.5 flex items-center text-13 font-medium text-secondary">
              <span>文档链接</span>
            </label>
            <input
              type="url"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="https://..."
              className={INPUT_CLASS}
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-subtle bg-layer-1 px-5 py-3">
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="inline-flex h-8 items-center justify-center rounded-md border border-subtle bg-surface-1 px-3 text-13 font-medium text-primary transition-colors hover:border-strong hover:bg-layer-1-hover"
          >
            取消
          </button>
          <button
            type="button"
            disabled={!doc.trim() || isSaving}
            onClick={() => void handleConfirm()}
            className="inline-flex h-8 items-center justify-center rounded-md border border-accent-strong bg-accent-primary px-3.5 text-13 font-medium text-on-color transition-colors hover:bg-accent-primary-hover disabled:opacity-45"
          >
            {isSaving ? "保存中..." : "保存"}
          </button>
        </div>
      </div>
    </ModalCore>
  );
}
