import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { EPageAccess } from "@plane/types";
import type { TPage } from "@plane/types";
import { EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import { DocumentLocationPicker } from "./document-location-picker";

const INPUT_CLASS =
  "h-10 w-full rounded-lg border border-subtle-1 bg-surface-1 px-3 text-13 text-primary outline-none transition-all placeholder:text-placeholder focus:border-[#3370FF] focus:ring-2 focus:ring-[#3370FF]/12";

export type TFolderFormTarget =
  | { mode: "create"; defaultLocation?: string }
  | { mode: "rename"; node: TPage };

type Props = {
  isOpen: boolean;
  target: TFolderFormTarget | null;
  folders: TPage[];
  onClose: () => void;
  onCreateFolder: (payload: { name: string; parent: string | null; access: EPageAccess }) => Promise<unknown>;
  onRenameNode: (nodeId: string, name: string) => Promise<boolean>;
};

export function FolderFormModal(props: Props) {
  const { isOpen, target, folders, onClose, onCreateFolder, onRenameNode } = props;
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [locationValue, setLocationValue] = useState<string>("root:public");
  const [nameError, setNameError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isRename = target?.mode === "rename";
  const isRenamingFolder = isRename ? Boolean(target.node.is_folder) : true;

  useEffect(() => {
    if (!isOpen || !target) return;
    setNameError(null);
    if (target.mode === "rename") {
      setName(target.node.name || "");
    } else {
      setName("");
      setLocationValue(target.defaultLocation || "root:public");
    }
  }, [isOpen, target]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError(
        isRenamingFolder ? t("project_page.placeholders.enter_folder_name") : t("project_page.placeholders.enter_name")
      );
      return;
    }

    setIsSubmitting(true);
    try {
      if (target?.mode === "rename" && target.node.id) {
        const ok = await onRenameNode(target.node.id, trimmed);
        if (ok) onClose();
      } else {
        let access = EPageAccess.PUBLIC;
        let parent: string | null = null;
        if (locationValue === "root:private") {
          access = EPageAccess.PRIVATE;
        } else if (locationValue !== "root:public") {
          const matched = folders.find((f) => f.id === locationValue);
          if (matched && matched.id) {
            parent = matched.id;
            access = (matched.access as EPageAccess) ?? EPageAccess.PUBLIC;
          }
        }
        const created = await onCreateFolder({ name: trimmed, parent, access });
        if (created) onClose();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const modalTitle = isRename
    ? isRenamingFolder
      ? t("project_page.actions.rename_folder")
      : t("project_page.actions.rename")
    : "新建文件夹";
  const fieldLabel = isRenamingFolder ? t("project_page.labels.folder_name") : t("project_page.labels.name");

  return (
    <ModalCore isOpen={isOpen} handleClose={onClose} position={EModalPosition.TOP} width={EModalWidth.XL}>
      <div className="flex items-center justify-between border-b border-subtle px-5 py-4">
        <h2 className="text-18 font-semibold text-primary">{modalTitle}</h2>
        <button
          type="button"
          className="grid size-8 place-items-center rounded-md text-secondary transition-colors hover:bg-layer-transparent-hover disabled:opacity-50"
          onClick={onClose}
          disabled={isSubmitting}
          aria-label="关闭"
        >
          <X className="size-4" />
        </button>
      </div>

      <form className="flex flex-col gap-5 px-5 py-5" onSubmit={handleSubmit}>
        {!isRename && (
          <div className="flex flex-col gap-1.5">
            <label className="flex items-center text-14 font-medium text-primary" htmlFor="doc-folder-location">
              所属位置
              <span className="ml-0.5 text-danger-primary">*</span>
            </label>
            <DocumentLocationPicker
              id="doc-folder-location"
              value={locationValue}
              nodes={folders}
              foldersOnly
              disabled={isSubmitting}
              onChange={setLocationValue}
            />
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <label className="flex items-center text-14 font-medium text-primary" htmlFor="doc-folder-name">
            {fieldLabel}
            <span className="ml-0.5 text-danger-primary">*</span>
          </label>
          <input
            id="doc-folder-name"
            type="text"
            maxLength={255}
            autoFocus
            value={name}
            placeholder={`请输入${fieldLabel}`}
            onChange={(e) => {
              setName(e.target.value);
              if (nameError) setNameError(null);
            }}
            className={cn(INPUT_CLASS, nameError && "border-danger-strong focus:border-danger-strong")}
          />
          {nameError && <p className="text-12 text-danger-primary">{nameError}</p>}
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="secondary" size="lg" type="button" onClick={onClose} disabled={isSubmitting}>
            取消
          </Button>
          <Button variant="primary" size="lg" type="submit" loading={isSubmitting}>
            确定
          </Button>
        </div>
      </form>
    </ModalCore>
  );
}
