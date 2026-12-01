import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import type { TDataDictionaryCategory } from "@plane/types";
import { EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { DictionaryCategorySelect } from "./dictionary-category-select";

type Props = {
  isOpen: boolean;
  /** 已勾选的值数 */
  count: number;
  categories: TDataDictionaryCategory[];
  onClose: () => void;
  /** null = 设为未分类 */
  onSubmit: (categoryId: string | null) => Promise<unknown>;
};

const I18N = "workspace_settings.settings.data_dictionaries";

/** 批量设置分类：给勾选的值统一换一个分类，或设为未分类 */
export function DictionarySetCategoryModal(props: Props) {
  const { isOpen, count, categories, onClose, onSubmit } = props;
  const { t } = useTranslation();
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const firstCategoryId = categories[0]?.id ?? null;

  useEffect(() => {
    if (!isOpen) return;
    setCategoryId(firstCategoryId);
    setIsSubmitting(false);
  }, [isOpen, firstCategoryId]);

  const handleSubmit = async () => {
    setIsSubmitting(true);
    try {
      await onSubmit(categoryId);
      onClose();
    } catch {
      // root 已 toast
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalCore isOpen={isOpen} handleClose={onClose} position={EModalPosition.TOP} width={EModalWidth.XL}>
      <div className="flex items-center justify-between border-b border-subtle px-5 py-4">
        <h2 className="text-14 font-medium text-primary">{t(`${I18N}.category.set`)}</h2>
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

      <div className="flex flex-col gap-4 px-5 py-5">
        <p className="text-13 text-secondary">{t(`${I18N}.toolbar.selected_count`, { count })}</p>
        <div className="flex flex-col gap-1">
          <span className="text-12 font-medium text-secondary">{t(`${I18N}.table.col_category`)}</span>
          <DictionaryCategorySelect
            label={t(`${I18N}.table.col_category`)}
            categories={categories}
            value={categoryId}
            onChange={setCategoryId}
            disabled={isSubmitting}
          />
          {categories.length === 0 && (
            <p className="text-12 leading-5 text-tertiary">{t(`${I18N}.category.none_hint`)}</p>
          )}
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-subtle px-5 py-3">
        <Button variant="secondary" size="lg" onClick={onClose} disabled={isSubmitting}>
          {t("cancel")}
        </Button>
        <Button variant="primary" size="lg" onClick={() => void handleSubmit()} loading={isSubmitting}>
          {t(`${I18N}.category.submit`)}
        </Button>
      </div>
    </ModalCore>
  );
}
