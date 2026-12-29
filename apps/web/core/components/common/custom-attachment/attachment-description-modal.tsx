import { useEffect, useRef, useState } from "react";
import { Modal } from "antd";
import { Button } from "@plane/propel/button";
import { getFileIcon } from "@/components/icons/attachment";
import { normalizeFileIconKey } from "./utils";

export type TAttachmentDescriptionTarget = {
  id: string;
  name: string;
  description: string;
  editable: boolean;
};

type TAttachmentDescriptionModalProps = {
  target: TAttachmentDescriptionTarget | null;
  onClose: () => void;
  onSave?: (id: string, nextDescription: string) => Promise<void> | void;
};

const MAX_DESCRIPTION_LENGTH = 500;

export const AttachmentDescriptionModal = ({ target, onClose, onSave }: TAttachmentDescriptionModalProps) => {
  const [value, setValue] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!target) return;
    setValue(target.description ?? "");
    setIsSaving(false);
    if (target.editable) {
      // 打开后自动聚焦并将光标放到末尾，便于继续输入
      const timer = setTimeout(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }, 30);
      return () => clearTimeout(timer);
    }
  }, [target]);

  const handleConfirm = async () => {
    if (!target || !target.editable || !onSave) {
      onClose();
      return;
    }
    setIsSaving(true);
    try {
      await onSave(target.id, value.trim());
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      open={Boolean(target)}
      onCancel={() => {
        if (!isSaving) onClose();
      }}
      title="文件描述"
      width={560}
      zIndex={1260}
      destroyOnHidden
      modalRender={(node) => <div data-prevent-outside-click>{node}</div>}
      footer={
        target?.editable ? (
          <div className="flex items-center justify-end gap-2 pt-1">
            <Button variant="secondary" size="lg" disabled={isSaving} onClick={onClose}>
              取消
            </Button>
            <Button variant="primary" size="lg" loading={isSaving} onClick={() => void handleConfirm()}>
              确定
            </Button>
          </div>
        ) : (
          <div className="flex items-center justify-end pt-1">
            <Button variant="secondary" size="lg" onClick={onClose}>
              关闭
            </Button>
          </div>
        )
      }
    >
      {target && (
        <div className="flex flex-col gap-3 py-2">
          <div className="flex items-center gap-2 rounded-md border border-subtle bg-layer-1 px-3 py-2">
            <span className="shrink-0">{getFileIcon(normalizeFileIconKey(target.name), 16)}</span>
            <span className="min-w-0 truncate text-[13px] font-medium text-primary" title={target.name}>
              {target.name}
            </span>
          </div>

          {target.editable ? (
            <div className="flex flex-col gap-1.5">
              <textarea
                ref={textareaRef}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    void handleConfirm();
                  }
                }}
                maxLength={MAX_DESCRIPTION_LENGTH}
                rows={7}
                disabled={isSaving}
                placeholder="输入文件描述"
                className="w-full resize-y rounded-md border border-subtle-1 bg-layer-2 px-3 py-2 text-[14px] leading-relaxed text-primary outline-none transition-colors placeholder:text-placeholder focus:border-accent-strong"
              />
              <div className="flex items-center justify-end text-[12px] text-placeholder tabular-nums">
                {value.length} / {MAX_DESCRIPTION_LENGTH}
              </div>
            </div>
          ) : (
            <div className="max-h-[360px] min-h-[120px] overflow-y-auto rounded-md border border-subtle bg-layer-1 px-3 py-2.5 text-[14px] leading-relaxed whitespace-pre-wrap break-words text-primary">
              {target.description || <span className="text-placeholder">暂无文件描述</span>}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
};
