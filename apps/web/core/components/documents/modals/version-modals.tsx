import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import type { TPageVersion } from "@plane/types";
import { EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";

const INPUT_CLASS =
  "h-10 w-full rounded-lg border border-subtle-1 bg-layer-2 px-3 text-14 text-primary outline-none transition-colors placeholder:text-placeholder focus:border-accent-strong";

const TEXTAREA_CLASS =
  "w-full rounded-lg border border-subtle-1 bg-layer-2 px-3 py-2.5 text-14 text-primary outline-none transition-colors placeholder:text-placeholder focus:border-accent-strong resize-y";

export type TNamedVersionModalTarget =
  | { mode: "create" }
  | { mode: "mark"; version: TPageVersion }
  | { mode: "rename"; version: TPageVersion };

type NamedVersionModalProps = {
  isOpen: boolean;
  target: TNamedVersionModalTarget | null;
  onClose: () => void;
  onSubmit: (payload: { version_name: string; version_note: string }) => Promise<boolean>;
};

export function NamedVersionFormModal(props: NamedVersionModalProps) {
  const { isOpen, target, onClose, onSubmit } = props;
  const [versionName, setVersionName] = useState("");
  const [versionNote, setVersionNote] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen || !target) return;
    setNameError(null);
    if (target.mode === "create") {
      setVersionName("");
      setVersionNote("");
    } else {
      setVersionName(target.version.version_name || "");
      setVersionNote(target.version.version_note || "");
    }
  }, [isOpen, target]);

  const title =
    target?.mode === "rename" ? "编辑版本信息" : target?.mode === "mark" ? "标记为命名版本" : "创建版本";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = versionName.trim();
    if (!trimmed) {
      setNameError("请输入版本名称");
      return;
    }
    setIsSubmitting(true);
    try {
      const ok = await onSubmit({
        version_name: trimmed,
        version_note: versionNote.trim(),
      });
      if (ok) onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalCore isOpen={isOpen} handleClose={onClose} position={EModalPosition.TOP} width={EModalWidth.XL}>
      <div className="flex items-center justify-between border-b border-subtle px-5 py-4">
        <h2 className="text-18 font-semibold text-primary">{title}</h2>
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
        <div className="flex flex-col gap-1.5">
          <label className="flex items-center text-14 font-medium text-primary" htmlFor="doc-version-name">
            版本名称
            <span className="ml-0.5 text-danger-primary">*</span>
          </label>
          <input
            id="doc-version-name"
            type="text"
            maxLength={120}
            autoFocus
            value={versionName}
            placeholder="例如：V1.0 评审通过版"
            onChange={(e) => {
              setVersionName(e.target.value);
              if (nameError) setNameError(null);
            }}
            className={cn(INPUT_CLASS, nameError && "border-danger-strong focus:border-danger-strong")}
          />
          {nameError && <p className="text-12 text-danger-primary">{nameError}</p>}
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="flex items-center text-14 font-medium text-primary" htmlFor="doc-version-note">
            版本说明
          </label>
          <textarea
            id="doc-version-note"
            rows={3}
            value={versionNote}
            placeholder="输入本次定版的主要变更说明"
            onChange={(e) => setVersionNote(e.target.value)}
            className={TEXTAREA_CLASS}
          />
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

type CopyVersionModalProps = {
  isOpen: boolean;
  defaultName: string;
  onClose: () => void;
  onSubmit: (name: string) => Promise<boolean>;
};

export function CopyVersionModal(props: CopyVersionModalProps) {
  const { isOpen, defaultName, onClose, onSubmit } = props;
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setName(defaultName);
    setNameError(null);
  }, [isOpen, defaultName]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError("请输入副本名称");
      return;
    }
    setIsSubmitting(true);
    try {
      const ok = await onSubmit(trimmed);
      if (ok) onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalCore isOpen={isOpen} handleClose={onClose} position={EModalPosition.TOP} width={EModalWidth.XL}>
      <div className="flex items-center justify-between border-b border-subtle px-5 py-4">
        <h2 className="text-18 font-semibold text-primary">另存为副本</h2>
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
        <div className="flex flex-col gap-1.5">
          <label className="flex items-center text-14 font-medium text-primary" htmlFor="doc-copy-version-name">
            副本名称
            <span className="ml-0.5 text-danger-primary">*</span>
          </label>
          <input
            id="doc-copy-version-name"
            type="text"
            maxLength={255}
            autoFocus
            value={name}
            placeholder={t("project_page.placeholders.enter_new_name")}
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
