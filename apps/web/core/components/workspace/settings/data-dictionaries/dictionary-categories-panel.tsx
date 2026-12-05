import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { GripVertical } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import type { TDataDictionary, TDataDictionaryCategory } from "@plane/types";
import { Sortable } from "@plane/ui";
import { cn } from "@plane/utils";
import { DictionaryCategoryFormModal } from "./dictionary-category-form-modal";
import { DictionarySortingNotice } from "./dictionary-sorting-notice";

type Props = {
  dictionary: TDataDictionary;
  canEdit: boolean;
  onCreate: (name: string) => Promise<unknown>;
  onRename: (category: TDataDictionaryCategory, name: string) => Promise<unknown>;
  /** 打开删除确认 */
  onDelete: (category: TDataDictionaryCategory) => void;
  /** 保存调整后的顺序：该字典全部分类的 id */
  onReorder: (categoryIds: string[]) => Promise<unknown>;
  /** 页签行右侧的操作区：「调整顺序 / 新建分类」或「取消 / 保存顺序」渲染进去 */
  actionsContainer: HTMLElement | null;
  /** 进出调整顺序时通知外层（调整期间页签和头部操作置灰） */
  onSortingChange: (isSorting: boolean) => void;
};

const I18N = "workspace_settings.settings.data_dictionaries";
/** 序号 · 分类名称 · 值数量 · 操作；调整顺序时最前面多一列拖柄（列宽与字典值表格对齐） */
const ROW_GRID = "grid grid-cols-[48px_minmax(0,1fr)_120px_136px] items-center gap-3 px-4";
const ROW_GRID_SORTING = "grid grid-cols-[20px_48px_minmax(0,1fr)_120px_136px] items-center gap-3 px-4";
const TEXT_BUTTON = "rounded text-13 hover:underline focus-visible:outline-2 focus-visible:outline-accent-strong";
// 模块级常量：Sortable 的 effect 依赖它，每次渲染新建会重订阅
const keyExtractor = (category: TDataDictionaryCategory) => category.id;

/**
 * 「分类」页签：该字典的分类清单。新建 / 编辑走弹窗，排序是「调整顺序」进入的显式模式（拖完点保存才生效）。
 * 调用方用 key={dictionary.id} 挂载，切换字典时界面状态归零。
 */
export function DictionaryCategoriesPanel(props: Props) {
  const { dictionary, canEdit, onCreate, onRename, onDelete, onReorder, actionsContainer, onSortingChange } = props;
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

  useEffect(() => {
    onSortingChange(isSorting);
  }, [isSorting, onSortingChange]);
  // 卸载（切到字典值页签）时一定已退出调整：保存 / 取消之外不能离开，这里兜底复位外层
  useEffect(() => () => onSortingChange(false), [onSortingChange]);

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
      className={cn(isSorting ? ROW_GRID_SORTING : ROW_GRID, "h-11 border-t border-subtle bg-surface-1 text-14")}
    >
      {isSorting && (
        <span className="flex justify-center text-tertiary">
          <GripVertical
            data-sortable-drag-handle
            className="size-4 cursor-grab active:cursor-grabbing"
            aria-label={t(`${I18N}.detail.drag_hint`)}
          />
        </span>
      )}
      <span className="text-13 tabular-nums text-tertiary">{index + 1}</span>
      <span className="min-w-0 truncate text-primary">{category.name}</span>
      <span className="text-13 tabular-nums text-primary">{valueCounts.get(category.id) ?? 0}</span>
      <span className="flex items-center justify-end gap-4">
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

  const actions = canEdit && (
    <>
      {isSorting ? (
        <>
          <Button
            variant="secondary"
            size="xl"
            className="px-3"
            onClick={() => setSortingDraft(null)}
            disabled={isSavingOrder}
          >
            {t("cancel")}
          </Button>
          <Button variant="primary" size="xl" className="px-3" onClick={() => void saveOrder()} loading={isSavingOrder}>
            {t(`${I18N}.category.save_order`)}
          </Button>
        </>
      ) : (
        <>
          {categories.length > 1 && (
            <Button variant="secondary" size="xl" className="px-3" onClick={() => setSortingDraft(categories)}>
              {t(`${I18N}.category.sort`)}
            </Button>
          )}
          <Button variant="primary" size="xl" className="px-3" onClick={() => openForm(null)}>
            {t(`${I18N}.category.create`)}
          </Button>
        </>
      )}
    </>
  );

  return (
    <>
      {actionsContainer && actions && createPortal(actions, actionsContainer)}
      {isSorting && <DictionarySortingNotice />}

      <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-subtle bg-surface-1">
        <div className="vertical-scrollbar scrollbar-sm min-h-0 overflow-auto">
          <div role="table" aria-label={t(`${I18N}.category.tab`)} className="flex min-w-[480px] flex-col">
            <div
              role="row"
              className={cn(
                isSorting ? ROW_GRID_SORTING : ROW_GRID,
                "sticky top-0 z-10 h-10 bg-surface-2 text-13 font-medium text-secondary"
              )}
            >
              {isSorting && <span />}
              <span>{t(`${I18N}.table.col_index`)}</span>
              <span>{t(`${I18N}.category.name_label`)}</span>
              <span>{t(`${I18N}.category.col_value_count`)}</span>
              <span className="text-right">{canEdit && !isSorting && t(`${I18N}.category.col_actions`)}</span>
            </div>
            {categories.length === 0 ? (
              <p className="border-t border-subtle px-4 py-12 text-center text-13 text-placeholder">
                {t(`${I18N}.category.empty`)}
              </p>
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
