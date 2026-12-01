import { useCallback, useMemo, useState } from "react";
import { GripVertical } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import type { TDataDictionary, TDataDictionaryCategory } from "@plane/types";
import { Sortable } from "@plane/ui";
import { cn } from "@plane/utils";
import { DictionaryCategoryFormModal } from "./dictionary-category-form-modal";

type Props = {
  dictionary: TDataDictionary;
  canEdit: boolean;
  onCreate: (name: string) => Promise<unknown>;
  onRename: (category: TDataDictionaryCategory, name: string) => Promise<unknown>;
  /** 打开删除确认 */
  onDelete: (category: TDataDictionaryCategory) => void;
  /** 保存调整后的顺序：该字典全部分类的 id */
  onReorder: (categoryIds: string[]) => Promise<unknown>;
};

const I18N = "workspace_settings.settings.data_dictionaries";
/** 序号 · 分类名称 · 值数量 · 操作；调整顺序时最前面多一列拖柄 */
const ROW_GRID = "grid grid-cols-[56px_minmax(0,1fr)_120px_120px] items-center gap-2 px-3";
const ROW_GRID_SORTING = "grid grid-cols-[28px_56px_minmax(0,1fr)_120px_120px] items-center gap-2 px-3";
const TEXT_BUTTON = "rounded text-13 hover:underline focus-visible:outline-2 focus-visible:outline-accent-strong";
// 模块级常量：Sortable 的 effect 依赖它，每次渲染新建会重订阅
const keyExtractor = (category: TDataDictionaryCategory) => category.id;

/**
 * 「分类」页签：该字典的分类清单。新建 / 编辑走弹窗，排序是「调整顺序」进入的显式模式（拖完点保存才生效）。
 * 调用方用 key={dictionary.id} 挂载，切换字典时界面状态归零。
 */
export function DictionaryCategoriesPanel(props: Props) {
  const { dictionary, canEdit, onCreate, onRename, onDelete, onReorder } = props;
  const { t } = useTranslation();
  const categories = dictionary.categories;
  // category 为 null = 新建；关闭时保留 category，弹窗的关闭动画里标题不变
  const [form, setForm] = useState<{ isOpen: boolean; category: TDataDictionaryCategory | null }>({
    isOpen: false,
    category: null,
  });
  const openForm = (category: TDataDictionaryCategory | null) => setForm({ isOpen: true, category });
  // 非空 = 正在调整顺序，值是拖出来的草稿顺序
  const [sortingDraft, setSortingDraft] = useState<TDataDictionaryCategory[] | null>(null);
  const [isSavingOrder, setIsSavingOrder] = useState(false);
  const isSorting = sortingDraft !== null;

  const valueCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of dictionary.items)
      if (item.category_id) counts.set(item.category_id, (counts.get(item.category_id) ?? 0) + 1);
    return counts;
  }, [dictionary.items]);

  const isNameTaken = useCallback(
    (name: string, exceptId?: string) => categories.some((category) => category.id !== exceptId && category.name === name),
    [categories]
  );

  const handleSortChange = useCallback((data: TDataDictionaryCategory[]) => setSortingDraft(data), []);

  const saveOrder = async () => {
    if (!sortingDraft) return;
    setIsSavingOrder(true);
    try {
      await onReorder(sortingDraft.map((category) => category.id));
      setSortingDraft(null);
    } catch {
      // root 已 toast；分类清单已重新拉取，退出排序模式免得草稿和清单对不上
      setSortingDraft(null);
    } finally {
      setIsSavingOrder(false);
    }
  };

  const renderRow = (category: TDataDictionaryCategory, index: number) => (
    <div
      key={category.id}
      role="row"
      className={cn(isSorting ? ROW_GRID_SORTING : ROW_GRID, "h-10 border-b border-subtle text-13")}
    >
      {isSorting && (
        <span className="flex justify-center">
          <GripVertical
            data-sortable-drag-handle
            className="size-3.5 cursor-grab text-placeholder active:cursor-grabbing"
            aria-label={t(`${I18N}.detail.drag_hint`)}
          />
        </span>
      )}
      <span className="text-12 tabular-nums text-tertiary">{index + 1}</span>
      <span className="min-w-0 truncate font-medium text-primary">{category.name}</span>
      <span className="text-12 tabular-nums text-secondary">{valueCounts.get(category.id) ?? 0}</span>
      <span className="flex items-center gap-4">
        {canEdit && !isSorting && (
          <>
            <button type="button" className={cn(TEXT_BUTTON, "text-accent-primary")} onClick={() => openForm(category)}>
              {t("edit")}
            </button>
            <button type="button" className={cn(TEXT_BUTTON, "text-danger-primary")} onClick={() => onDelete(category)}>
              {t("delete")}
            </button>
          </>
        )}
      </span>
    </div>
  );

  return (
    <>
      {canEdit && (
        <div className="flex min-h-8 flex-wrap items-center gap-2">
          {isSorting && <span className="text-12 text-secondary">{t(`${I18N}.category.sorting_hint`)}</span>}
          <div className="flex-1" />
          {isSorting ? (
            <>
              <Button variant="secondary" size="base" onClick={() => setSortingDraft(null)} disabled={isSavingOrder}>
                {t("cancel")}
              </Button>
              <Button variant="primary" size="base" onClick={() => void saveOrder()} loading={isSavingOrder}>
                {t(`${I18N}.category.save_order`)}
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="secondary"
                size="base"
                onClick={() => setSortingDraft(categories)}
                disabled={categories.length < 2}
              >
                {t(`${I18N}.category.sort`)}
              </Button>
              <Button variant="primary" size="base" onClick={() => openForm(null)}>
                {t(`${I18N}.category.create`)}
              </Button>
            </>
          )}
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-subtle bg-surface-1">
        <div className="vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-auto">
          <div role="table" aria-label={t(`${I18N}.category.tab`)} className="flex min-w-[480px] flex-col">
            <div
              role="row"
              className={cn(
                isSorting ? ROW_GRID_SORTING : ROW_GRID,
                "sticky top-0 z-10 h-9 border-b border-subtle bg-layer-1 text-11 font-medium text-tertiary"
              )}
            >
              {isSorting && <span />}
              <span>{t(`${I18N}.table.col_index`)}</span>
              <span>{t(`${I18N}.category.name_label`)}</span>
              <span>{t(`${I18N}.category.col_value_count`)}</span>
              <span>{canEdit && t(`${I18N}.category.col_actions`)}</span>
            </div>
            {categories.length === 0 ? (
              <p className="px-3 py-10 text-center text-12 text-placeholder">{t(`${I18N}.category.empty`)}</p>
            ) : sortingDraft ? (
              <Sortable
                id={`dictionary-categories-${dictionary.id}`}
                data={sortingDraft}
                keyExtractor={keyExtractor}
                onChange={handleSortChange}
                render={renderRow}
              />
            ) : (
              categories.map(renderRow)
            )}
          </div>
        </div>
      </div>

      <DictionaryCategoryFormModal
        isOpen={form.isOpen}
        category={form.category}
        isNameTaken={isNameTaken}
        onClose={() => setForm((current) => ({ ...current, isOpen: false }))}
        onSubmit={(name) => (form.category ? onRename(form.category, name) : onCreate(name))}
      />
    </>
  );
}
