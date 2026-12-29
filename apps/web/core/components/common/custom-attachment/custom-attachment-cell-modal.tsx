import { useEffect, useState } from "react";
import { Paperclip } from "lucide-react";
import { Modal } from "antd";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TCustomAttachmentItem } from "@plane/types";
import { CustomAttachmentField } from "./custom-attachment-field";
import { areCustomAttachmentUploadsDone, hasBlankAttachmentName } from "./utils";

type TCustomAttachmentCellModalProps = {
  fieldName: string;
  value: TCustomAttachmentItem[];
  onChange?: (next: TCustomAttachmentItem[]) => void;
  readOnly?: boolean;
  workspaceSlug: string;
  projectId?: string;
  onUploadFile?: (file: File, onProgress: (percent: number) => void) => Promise<TCustomAttachmentItem>;
  onRemoveAsset?: (assetId: string) => void;
};

/**
 * 窄表格单元格 / 子表单单元格里的自定义附件触发器：
 * 单元格内紧凑展示文件名胶囊与数量，点击弹出完整自定义附件弹窗（支持批量拖拽、列表/缩略图与名称描述编辑）。
 */
export const CustomAttachmentCellTrigger = ({
  fieldName,
  value,
  onChange,
  readOnly = false,
  workspaceSlug,
  projectId,
  onUploadFile,
  onRemoveAsset,
}: TCustomAttachmentCellModalProps) => {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<TCustomAttachmentItem[]>(value);
  const [showError, setShowError] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(value);
      setShowError(false);
    }
  }, [open, value]);

  const editable = !readOnly && Boolean(onChange);

  const handleConfirm = () => {
    if (!areCustomAttachmentUploadsDone()) {
      setToast({ type: TOAST_TYPE.WARNING, title: "有附件正在上传中，请稍候完成后再保存" });
      return;
    }
    if (hasBlankAttachmentName(draft)) {
      setShowError(true);
      setToast({ type: TOAST_TYPE.ERROR, title: "文件名称不能为空" });
      return;
    }
    onChange?.(draft);
    setOpen(false);
  };

  const previewItems = value.slice(0, 2);
  const extraCount = value.length - previewItems.length;

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        className="flex min-h-[28px] w-full flex-wrap items-center gap-1 rounded px-1 py-0.5 text-left transition-colors hover:bg-layer-1"
      >
        {value.length === 0 ? (
          <span className="text-[12px] text-placeholder">{editable ? "点击管理附件" : "—"}</span>
        ) : (
          <>
            {previewItems.map((item) => (
              <span
                key={item.asset_id}
                title={item.description ? `${item.name} — ${item.description}` : item.name}
                className="inline-flex max-w-[148px] items-center gap-1 rounded border border-subtle bg-layer-1 px-1.5 py-0.5 text-[12px] text-primary"
              >
                <Paperclip className="size-3 shrink-0 text-tertiary" />
                <span className="truncate">{item.name}</span>
              </span>
            ))}
            {extraCount > 0 && (
              <span className="rounded bg-layer-2 px-1.5 py-0.5 text-[11px] font-medium text-tertiary tabular-nums">
                +{extraCount}
              </span>
            )}
          </>
        )}
      </button>

      <Modal
        open={open}
        onCancel={() => setOpen(false)}
        title={fieldName || "附件"}
        width={920}
        zIndex={1250}
        destroyOnHidden
        modalRender={(node) => <div data-prevent-outside-click>{node}</div>}
        footer={
          editable ? (
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button variant="secondary" size="lg" onClick={() => setOpen(false)}>
                取消
              </Button>
              <Button variant="primary" size="lg" onClick={handleConfirm}>
                确定
              </Button>
            </div>
          ) : (
            <div className="flex items-center justify-end pt-1">
              <Button variant="secondary" size="lg" onClick={() => setOpen(false)}>
                关闭
              </Button>
            </div>
          )
        }
      >
        <div className="py-2">
          <CustomAttachmentField
            value={editable ? draft : value}
            onChange={editable ? setDraft : undefined}
            readOnly={!editable}
            workspaceSlug={workspaceSlug}
            projectId={projectId}
            onUploadFile={editable ? onUploadFile : undefined}
            onRemoveAsset={editable ? onRemoveAsset : undefined}
            hasError={showError}
          />
        </div>
      </Modal>
    </>
  );
};
