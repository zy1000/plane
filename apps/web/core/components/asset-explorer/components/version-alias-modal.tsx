import { useEffect, useMemo, useState } from "react";
import { AppModal as Modal } from "@/components/common/app-modal";
import { Pencil } from "lucide-react";
import type { TAssetFileVersion } from "@/services/asset-explorer.service";
import { resolveVersionItemDisplay } from "./display-dropdown";

type TVersionAliasModalProps = {
  open: boolean;
  version: TAssetFileVersion | null;
  assetName?: string | null;
  loading?: boolean;
  onCancel: () => void;
  onSubmit: (alias: string) => Promise<void> | void;
};

export const VersionAliasModal = ({
  open,
  version,
  assetName,
  loading,
  onCancel,
  onSubmit,
}: TVersionAliasModalProps) => {
  const [alias, setAlias] = useState("");
  const verInfo = useMemo(
    () => resolveVersionItemDisplay(version, { assetName }),
    [assetName, version]
  );

  useEffect(() => {
    setAlias(verInfo.customAlias);
  }, [open, verInfo.customAlias]);

  const trimmedAlias = alias.trim();
  const isUnchanged = trimmedAlias === verInfo.customAlias;

  const handleOk = async () => {
    if (!version || isUnchanged) return;
    await onSubmit(trimmedAlias);
  };

  return (
    <Modal
      open={open}
      title={null}
      closable={false}
      onCancel={onCancel}
      onOk={() => void handleOk()}
      okText="保存"
      cancelText="取消"
      confirmLoading={loading}
      okButtonProps={{ disabled: isUnchanged }}
      width={420}
    >
      <div className="flex flex-col gap-4 pb-1">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent-primary/10 text-accent-primary">
            <Pencil className="size-4" />
          </div>
          <div className="flex min-w-0 flex-col">
            <span className="text-[15px] font-semibold tracking-tight text-primary">修改版本别名</span>
            <span className="truncate text-[12px] text-tertiary" title={verInfo.text}>
              当前显示：{verInfo.text}
            </span>
          </div>
        </div>

        <input
          autoFocus
          value={alias}
          placeholder={`输入版本别名（留空则显示 V${verInfo.seq}）`}
          onChange={(e) => setAlias(e.target.value)}
          maxLength={255}
          onKeyDown={(e) => {
            if (e.key === "Enter") void handleOk();
          }}
          className="h-9 w-full rounded-md border border-subtle bg-layer-1 px-3 text-[13px] text-primary placeholder:text-placeholder transition focus:border-accent-strong focus:outline-none focus:ring-2 focus:ring-accent-subtle"
        />
      </div>
    </Modal>
  );
};
