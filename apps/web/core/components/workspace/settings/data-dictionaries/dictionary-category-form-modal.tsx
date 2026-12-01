import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import type { TDataDictionaryCategory } from "@plane/types";
import { EModalPosition, EModalWidth, Input, ModalCore } from "@plane/ui";
import { getDataDictionaryFieldErrorI18nKey } from "./helpers";

type Props = {
  isOpen: boolean;
  /** 正在编辑的分类；null = 新建 */
  category: TDataDictionaryCategory | null;
  /** 本地重名预检（编辑态排除自己） */
  isNameTaken: (name: string, exceptId?: string) => boolean;
  onClose: () => void;
  onSubmit: (name: string) => Promise<unknown>;
};

const I18N = "workspace_settings.settings.data_dictionaries";
const INPUT_ID = "data-dictionary-category-name";

/** 新建 / 编辑分类：只有一个名称 */
export function DictionaryCategoryFormModal(props: Props) {
  const { isOpen, category, isNameTaken, onClose, onSubmit } = props;
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const initialName = category?.name ?? "";

  useEffect(() => {
    if (!isOpen) return;
    setName(initialName);
    setError(null);
    setIsSubmitting(false);
    setTimeout(() => inputRef.current?.select(), 80);
  }, [isOpen, initialName]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const normalized = name.trim();
    if (!normalized) {
      setError(t(`${I18N}.errors.category_name_required`));
      return;
    }
    if (category && normalized === category.name) {
      onClose();
      return;
    }
    if (isNameTaken(normalized, category?.id)) {
      setError(t(`${I18N}.errors.category_already_exists`));
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await onSubmit(normalized);
      onClose();
    } catch (requestError) {
      // 字段级错误就地显示；其它错误 root 已 toast
      const i18nKey = getDataDictionaryFieldErrorI18nKey(requestError);
      if (i18nKey) setError(t(i18nKey));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalCore isOpen={isOpen} handleClose={onClose} position={EModalPosition.TOP} width={EModalWidth.XL}>
      <div className="flex items-center justify-between border-b border-subtle px-5 py-4">
        <h2 className="text-14 font-medium text-primary">
          {t(category ? `${I18N}.category.edit_title` : `${I18N}.category.create`)}
        </h2>
        <button
          type="button"
          onClick={onClose}
          disabled={isSubmitting}
          className="grid size-8 place-items-center rounded-md text-secondary hover:bg-layer-transparent-hover disabled:opacity-50"
          aria-label={t("close")}
        >
          <X className="size-4" />
        </button>
      </div>

      <form onSubmit={(event) => void handleSubmit(event)}>
        <div className="flex flex-col gap-1 px-5 py-5">
          <label className="text-12 font-medium text-secondary" htmlFor={INPUT_ID}>
            {t(`${I18N}.category.name_label`)}
            <span className="ml-0.5 text-danger-primary">*</span>
          </label>
          <Input
            ref={inputRef}
            id={INPUT_ID}
            value={name}
            maxLength={255}
            hasError={Boolean(error)}
            placeholder={t(`${I18N}.category.name_placeholder`)}
            onChange={(event) => {
              setName(event.target.value);
              if (error) setError(null);
            }}
            className="w-full"
          />
          {error && <p className="text-10 leading-4 text-danger-primary">{error}</p>}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-subtle px-5 py-3">
          <Button variant="secondary" size="lg" type="button" onClick={onClose} disabled={isSubmitting}>
            {t("cancel")}
          </Button>
          <Button variant="primary" size="lg" type="submit" loading={isSubmitting}>
            {t(`${I18N}.category.submit`)}
          </Button>
        </div>
      </form>
    </ModalCore>
  );
}
