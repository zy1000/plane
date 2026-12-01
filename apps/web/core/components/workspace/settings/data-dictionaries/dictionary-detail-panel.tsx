import { useCallback, useState } from "react";
import { useTranslation } from "@plane/i18n";
import type {
  TBulkCreateDataDictionaryItemsResponse,
  TCreateDataDictionaryItemPayload,
  TDataDictionary,
  TDataDictionaryCategory,
  TDataDictionaryItem,
  TUpdateDataDictionaryItemPayload,
  TUpdateDataDictionaryPayload,
} from "@plane/types";
import { cn } from "@plane/utils";
import type { useDictionaryUsage } from "@/hooks/store/use-dictionary-usage";
import { DictionaryBulkAddModal } from "./dictionary-bulk-add-modal";
import { DictionaryCategoriesPanel } from "./dictionary-categories-panel";
import { DictionaryEditModal } from "./dictionary-edit-modal";
import { DictionaryHeader } from "./dictionary-header";
import type { TDictionaryItemFormValue } from "./dictionary-item-form";
import { DictionaryItemsBulkBar } from "./dictionary-items-bulk-bar";
import { DictionaryItemsTable } from "./dictionary-items-table";
import { DictionaryItemsToolbar } from "./dictionary-items-toolbar";
import { DictionarySetCategoryModal } from "./dictionary-set-category-modal";
import { useDictionaryItemSelection } from "./use-dictionary-item-selection";
import {
  CATEGORY_FILTER_ALL,
  CATEGORY_FILTER_UNCATEGORIZED,
  useDictionaryItemsView,
} from "./use-dictionary-items-view";

type Props = {
  dictionary: TDataDictionary;
  canEdit: boolean;
  usage: ReturnType<typeof useDictionaryUsage>;
  onUpdate: (dictionaryId: string, payload: TUpdateDataDictionaryPayload) => Promise<TDataDictionary>;
  onDelete: (dictionary: TDataDictionary) => void;
  onCreateItem: (dictionaryId: string, payload: TCreateDataDictionaryItemPayload) => Promise<TDataDictionaryItem>;
  onUpdateItem: (
    dictionaryId: string,
    itemId: string,
    payload: TUpdateDataDictionaryItemPayload
  ) => Promise<TDataDictionaryItem>;
  onDeleteItem: (item: TDataDictionaryItem) => void;
  onBulkCreateItems: (
    dictionaryId: string,
    labels: string[],
    categoryId: string | null
  ) => Promise<TBulkCreateDataDictionaryItemsResponse>;
  /** 打开批量删除确认；删掉的值从 items 里消失后自动不再算选中 */
  onBulkDeleteItems: (items: TDataDictionaryItem[]) => void;
  /** 批量设置分类；categoryId 为 null = 设为未分类 */
  onBulkSetItemCategory: (dictionaryId: string, itemIds: string[], categoryId: string | null) => Promise<unknown>;
  onCreateCategory: (dictionaryId: string, name: string) => Promise<unknown>;
  onUpdateCategory: (dictionaryId: string, categoryId: string, name: string) => Promise<unknown>;
  /** 打开删除分类确认 */
  onDeleteCategory: (category: TDataDictionaryCategory) => void;
  onReorderCategories: (dictionaryId: string, categoryIds: string[]) => Promise<unknown>;
  isExporting: boolean;
  onExport: (dictionary: TDataDictionary) => void;
  onReorder: (
    dictionaryId: string,
    orderedItems: TDataDictionaryItem[],
    movedItem: TDataDictionaryItem
  ) => Promise<void>;
};

const I18N = "workspace_settings.settings.data_dictionaries";

/**
 * 右栏：头部 / 页签（字典值 · 分类）/ 工具栏 / 表格。调用方用 key={dictionary.id} 挂载，切换字典时靠重新挂载把
 * 页签、搜索、分页、编辑态归零。编辑行与新增行互斥，同一时刻只有一个。
 */
export function DictionaryDetailPanel(props: Props) {
  const {
    dictionary,
    canEdit,
    usage,
    onUpdate,
    onDelete,
    onCreateItem,
    onUpdateItem,
    onDeleteItem,
    onBulkCreateItems,
    onBulkDeleteItems,
    onBulkSetItemCategory,
    onCreateCategory,
    onUpdateCategory,
    onDeleteCategory,
    onReorderCategories,
    isExporting,
    onExport,
    onReorder,
  } = props;
  const { t } = useTranslation();
  const [tab, setTab] = useState<"items" | "categories">("items");
  const [isSetCategoryOpen, setIsSetCategoryOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [addFocusToken, setAddFocusToken] = useState(0);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isBulkOpen, setIsBulkOpen] = useState(false);

  // 正在编辑的值可能被批量删掉：只认还在的行，否则剩下的行会一直被当成「有行在编辑」而不能拖拽
  const activeEditingId =
    editingId !== null && dictionary.items.some((item) => item.id === editingId) ? editingId : null;
  const view = useDictionaryItemsView(dictionary.items, {
    categories: dictionary.categories,
    canEdit,
    isEditing: activeEditingId !== null || isAdding,
  });
  // view 每次渲染都是新对象，回调只依赖用到的两个稳定方法，免得表格里的 Sortable 反复重订阅
  const { revealItem, toFullOrder } = view;
  const selection = useDictionaryItemSelection(dictionary.items, view.pageItems);
  // 正在按某个分类筛选时，新增的值默认归到它
  const defaultCategoryId =
    view.categoryFilter === CATEGORY_FILTER_ALL || view.categoryFilter === CATEGORY_FILTER_UNCATEGORIZED
      ? null
      : view.categoryFilter;

  const isLabelTaken = useCallback(
    (label: string, exceptId?: string) => dictionary.items.some((item) => item.id !== exceptId && item.label === label),
    [dictionary.items]
  );

  const startEdit = useCallback((item: TDataDictionaryItem) => {
    setIsAdding(false);
    setEditingId(item.id);
  }, []);

  const saveEdit = useCallback(
    async (item: TDataDictionaryItem, value: TDictionaryItemFormValue) => {
      const payload: TUpdateDataDictionaryItemPayload = { label: value.label };
      if (dictionary.is_colored) payload.color = value.color;
      if (value.categoryId !== item.category_id) payload.category_id = value.categoryId;
      await onUpdateItem(dictionary.id, item.id, payload);
      setEditingId(null);
    },
    [dictionary.id, dictionary.is_colored, onUpdateItem]
  );

  const changeColor = useCallback(
    (item: TDataDictionaryItem, color: string) => onUpdateItem(dictionary.id, item.id, { color }),
    [dictionary.id, onUpdateItem]
  );

  const openAdd = useCallback(() => {
    if (isAdding) {
      setAddFocusToken((token) => token + 1);
      return;
    }
    setEditingId(null);
    setIsAdding(true);
  }, [isAdding]);

  const createItem = useCallback(
    async (value: TDictionaryItemFormValue) => {
      const payload: TCreateDataDictionaryItemPayload = { label: value.label };
      if (dictionary.is_colored && value.color) payload.color = value.color;
      if (value.categoryId) payload.category_id = value.categoryId;
      const created = await onCreateItem(dictionary.id, payload);
      revealItem(created);
    },
    [dictionary.id, dictionary.is_colored, onCreateItem, revealItem]
  );

  const bulkCreate = useCallback(
    async (labels: string[], categoryId: string | null) => {
      const response = await onBulkCreateItems(dictionary.id, labels, categoryId);
      if (response.created[0]) revealItem(response.created[0]);
      return response;
    },
    [dictionary.id, onBulkCreateItems, revealItem]
  );

  const pageReorder = useCallback(
    (pageOrdered: TDataDictionaryItem[], moved: TDataDictionaryItem) => {
      void onReorder(dictionary.id, toFullOrder(pageOrdered), moved);
    },
    [dictionary.id, onReorder, toFullOrder]
  );

  return (
    <section className="flex h-full min-h-0 flex-1 flex-col gap-4">
      <DictionaryHeader
        dictionary={dictionary}
        canEdit={canEdit}
        fieldUsage={usage.fields}
        onToggleColored={(isColored) => onUpdate(dictionary.id, { is_colored: isColored })}
        onEdit={() => setIsEditModalOpen(true)}
        onDelete={() => onDelete(dictionary)}
      />
      <div role="tablist" className="flex shrink-0 gap-7 border-b border-subtle">
        {(
          [
            { key: "items", label: t(`${I18N}.category.items_tab`), count: dictionary.items.length },
            { key: "categories", label: t(`${I18N}.category.tab`), count: dictionary.categories.length },
          ] as const
        ).map((option) => (
          <button
            key={option.key}
            type="button"
            role="tab"
            aria-selected={tab === option.key}
            onClick={() => setTab(option.key)}
            className={cn(
              "-mb-px flex items-center gap-1.5 border-b-2 px-0.5 pb-2.5 text-14 transition-colors",
              tab === option.key
                ? "border-accent-strong font-semibold text-primary"
                : "border-transparent text-secondary hover:text-primary"
            )}
          >
            {option.label}
            <span className="text-12 font-normal tabular-nums text-tertiary">{option.count}</span>
          </button>
        ))}
      </div>

      {tab === "categories" ? (
        <DictionaryCategoriesPanel
          dictionary={dictionary}
          canEdit={canEdit}
          onCreate={(name) => onCreateCategory(dictionary.id, name)}
          onRename={(category, name) => onUpdateCategory(dictionary.id, category.id, name)}
          onDelete={onDeleteCategory}
          onReorder={(categoryIds) => onReorderCategories(dictionary.id, categoryIds)}
        />
      ) : (
        <>
          <DictionaryItemsToolbar
            search={view.search}
            onSearchChange={view.setSearch}
            categories={dictionary.categories}
            categoryFilter={view.categoryFilter}
            onCategoryFilterChange={view.setCategoryFilter}
            sort={view.sort}
            onSortChange={view.setSort}
            canEdit={canEdit}
            dragDisabledReason={view.dragDisabledReason}
            onAdd={openAdd}
            onBulkAdd={() => setIsBulkOpen(true)}
            isExporting={isExporting}
            onExport={() => onExport(dictionary)}
          />
          <DictionaryItemsTable
            dictionary={dictionary}
            canEdit={canEdit}
            canDrag={view.canDrag}
            pageItems={view.pageItems}
            pageOffset={view.pageOffset}
            total={view.total}
            page={view.page}
            pageCount={view.pageCount}
            pageSize={view.pageSize}
            onPageChange={view.setPage}
            onPageSizeChange={view.setPageSize}
            editingId={activeEditingId}
            isAdding={isAdding}
            addFocusToken={addFocusToken}
            highlightId={view.highlightId}
            defaultCategoryId={defaultCategoryId}
            selection={selection}
            bulkBar={
              canEdit ? (
                <DictionaryItemsBulkBar
                  selectedCount={selection.selectedItems.length}
                  onClearSelection={selection.clear}
                  onSetCategory={() => setIsSetCategoryOpen(true)}
                  onDelete={() => onBulkDeleteItems(selection.selectedItems)}
                />
              ) : undefined
            }
            usage={usage.usage}
            usageEntity={usage.entity}
            usageLoading={usage.isLoading}
            usageError={usage.error}
            isLabelTaken={isLabelTaken}
            onStartEdit={startEdit}
            onCancelEdit={() => setEditingId(null)}
            onSaveEdit={saveEdit}
            onChangeColor={changeColor}
            onDelete={onDeleteItem}
            onCreate={createItem}
            onCancelAdd={() => setIsAdding(false)}
            onPageReorder={pageReorder}
          />
        </>
      )}

      <DictionaryEditModal
        isOpen={isEditModalOpen}
        dictionary={dictionary}
        onClose={() => setIsEditModalOpen(false)}
        onSubmit={(payload) => onUpdate(dictionary.id, payload)}
      />
      <DictionaryBulkAddModal
        isOpen={isBulkOpen}
        dictionary={dictionary}
        defaultCategoryId={defaultCategoryId}
        onClose={() => setIsBulkOpen(false)}
        onSubmit={bulkCreate}
      />
      <DictionarySetCategoryModal
        isOpen={isSetCategoryOpen}
        count={selection.selectedItems.length}
        categories={dictionary.categories}
        onClose={() => setIsSetCategoryOpen(false)}
        onSubmit={async (categoryId) => {
          await onBulkSetItemCategory(
            dictionary.id,
            selection.selectedItems.map((item) => item.id),
            categoryId
          );
          selection.clear();
        }}
      />
    </section>
  );
}
