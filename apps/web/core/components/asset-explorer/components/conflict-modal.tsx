import { Button } from "@plane/propel/button";
import { AppModal as Modal } from "@/components/common/app-modal";
import type { TMoveConflictItem } from "../types";
import { FileTypeIcon, FolderTypeIcon } from "./file-icon";

type TConflictModalProps = {
  open: boolean;
  mode?: "copy" | "move";
  conflicts: TMoveConflictItem[];
  onCancel: () => void;
  onOverwrite: () => void;
  onRename: () => void;
};

export const ConflictModal = ({
  open,
  mode = "move",
  conflicts,
  onCancel,
  onOverwrite,
  onRename,
}: TConflictModalProps) => {
  const hasFolderConflict = conflicts.some((item) => item.kind === "folder");
  const allowOverwrite = mode === "move" && !hasFolderConflict;

  return (
    <Modal
      open={open}
      title="目标位置存在同名项"
      onCancel={onCancel}
      width={520}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="secondary" size="lg" onClick={onCancel}>
            取消
          </Button>
          {allowOverwrite && (
            <Button type="button" variant="error-outline" size="lg" onClick={onOverwrite}>
              覆盖同名文件
            </Button>
          )}
          <Button type="button" variant="primary" size="lg" onClick={onRename}>
            自动重命名
          </Button>
        </div>
      }
    >
      <div className="pt-1 pb-1">
        <div className="vertical-scrollbar scrollbar-sm max-h-72 overflow-y-auto rounded-lg border border-subtle bg-surface-1">
          {conflicts.map((item, idx) => {
            const isFolder = item.kind === "folder";
            const originalName = item.name || item.filename || "未命名";
            const itemKey = isFolder
              ? `folder-${item.folder_id ?? idx}`
              : `file-${item.asset_id ?? idx}`;

            return (
              <div
                key={itemKey}
                className="flex items-start gap-2.5 border-b border-subtle/60 px-3.5 py-2.5 text-[13px] last:border-b-0"
              >
                <div className="mt-0.5 shrink-0">
                  {isFolder ? (
                    <FolderTypeIcon size="sm" className="!h-6 !w-6" />
                  ) : (
                    <FileTypeIcon filename={originalName} size="sm" className="!h-6 !w-6" />
                  )}
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex items-start gap-2">
                    <span className="min-w-0 flex-1 break-all font-medium leading-snug text-primary">
                      {originalName}
                    </span>
                    <span className="shrink-0 rounded bg-layer-1 px-1.5 py-0.5 text-[11px] text-tertiary">
                      {isFolder ? "文件夹" : "文件"}
                    </span>
                  </div>
                  {item.suggested_name && (
                    <div className="flex items-baseline gap-1.5 text-[12px] leading-snug">
                      <span className="shrink-0 text-tertiary">重命名为</span>
                      <span className="break-all font-medium text-accent-primary">
                        {item.suggested_name}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </Modal>
  );
};
