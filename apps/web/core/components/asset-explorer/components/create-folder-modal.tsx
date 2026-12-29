import { useEffect, useState } from "react";
import { AppModal as Modal } from "@/components/common/app-modal";

type TCreateFolderModalProps = {
  open: boolean;
  title?: string;
  loading?: boolean;
  onCancel: () => void;
  onSubmit: (folderName: string) => Promise<void> | void;
};

export const CreateFolderModal = ({
  open,
  title = "新建文件夹",
  loading,
  onCancel,
  onSubmit,
}: TCreateFolderModalProps) => {
  const [folderName, setFolderName] = useState("");

  useEffect(() => {
    if (!open) setFolderName("");
  }, [open]);

  const handleOk = async () => {
    const trimmed = folderName.trim();
    if (!trimmed) return;
    await onSubmit(trimmed);
    setFolderName("");
  };

  const handleCancel = () => {
    setFolderName("");
    onCancel();
  };

  return (
    <Modal
      open={open}
      title={title}
      onCancel={handleCancel}
      onOk={() => void handleOk()}
      okText="确定"
      cancelText="取消"
      confirmLoading={loading}
      okButtonProps={{ disabled: !folderName.trim() }}
      width={420}
    >
      <div className="flex flex-col gap-1.5 pt-1 pb-1">
        <label className="text-[13px] font-medium text-primary">
          文件夹名称<span className="ml-0.5 text-danger-primary">*</span>
        </label>
        <input
          autoFocus
          value={folderName}
          onChange={(e) => setFolderName(e.target.value)}
          maxLength={255}
          placeholder="请输入文件夹名称"
          onKeyDown={(e) => {
            if (e.key === "Enter") void handleOk();
          }}
          className="h-9 w-full rounded-md border border-subtle bg-transparent px-3 text-[13px] text-primary placeholder:text-placeholder transition focus:border-accent-strong focus:outline-none focus:ring-2 focus:ring-accent-subtle"
        />
      </div>
    </Modal>
  );
};
