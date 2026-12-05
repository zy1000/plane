import { useCallback, useState } from "react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import type {
  TBulkCreateDataDictionaryItemsResponse,
  TCreateDataDictionaryItemPayload,
  TDataDictionary,
  TDataDictionaryCategory,
  TDataDictionaryItem,
  TUpdateDataDictionaryItemPayload,
  TUpdateDataDictionaryPayload,
} from "@plane/types";
import { TemplatePageTabs } from "@/components/template-management/template-page-header";
import { moveDictionaryItem } from "@/hooks/store/use-data-dictionaries";
import type { useDictionaryUsage } from "@/hooks/store/use-dictionary-usage";
import { DictionaryBulkAddModal } from "./dictionary-bulk-add-modal";
import { DictionaryCategoriesPanel } from "./dictionary-categories-panel";
import { DictionaryEditModal } from "./dictionary-edit-modal";
import { DictionaryHeader } from "./dictionary-header";
import type { TDictionaryItemFormValue } from "./dictionary-item-form";
import type { TDictionaryInsertAnchor, TDictionaryInsertPlacement } from "./dictionary-item-row";
import { DictionaryItemsBulkBar } from "./dictionary-items-bulk-bar";
import type { TDictionaryItemTableLayout } from "./dictionary-items-grid";
import { DictionaryItemsTable } from "./dictionary-items-table";
import { DictionaryItemsToolbar } from "./dictionary-items-toolbar";
import { DictionarySetCategoryModal } from "./dictionary-set-category-modal";
import { DictionarySortingNotice } from "./dictionary-sorting-notice";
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
  /** 插到 orderedItems（整字典完整顺序）的 index 处 */
  onInsertItem: (
    dictionaryId: string,
    payload: TCreateDataDictionaryItemPayload,
    orderedItems: TDataDictionaryItem[],
    index: number
  ) => Promise<TDataDictionaryItem>;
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
  /** 保存「调整顺序」的草稿：orderedItems 是整字典新顺序，baseItems 是调整前的值 */
  onSaveOrder: (
    dictionaryId: string,
    orderedItems: TDataDictionaryItem[],
    baseItems: TDataDictionaryItem[]
  ) => Promise<unknown>;
};

const I18N = "workspace_settings.settings.data_dictionaries";

const toCreatePayload = (value: TDictionaryItemFormValue, isColored: boolean): TCreateDataDictionaryItemPayload => {
  const payload: TCreateDataDictionaryItemPayload = { label: value.label };
  if (isColored && value.color) payload.color = value.color;
  if (value.categoryId) payload.category_id = value.categoryId;
  return payload;
};

/**
 * 右栏：头部 / 页签行（左页签，右当前页签的操作）/ 筛选行 / 表格。调用方用 key={dictionary.id} 挂载，切换字典时靠重新挂载把
 * 页签、搜索、分页、编辑态归零。编辑行、新增行、插入行三者互斥，同一时刻只有一个。
 * 排序是「调整顺序」进入的显式模式：拖拽只改草稿，「保存顺序」才提交。
 */
export function DictionaryDetailPanel(props: Props) {
  const {
    dictionary,
    canEdit,
    usage,
    onUpdate,
    onDelete,
    onCreateItem,
    onInsertItem,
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
    onSaveOrder,
  } = props;
  const { t } = useTranslation();
  const [tab, setTab] = useState<"items" | "categories">("items");
  const [isSetCategoryOpen, setIsSetCategoryOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [addFocusToken, setAddFocusToken] = useState(0);
  const [insertAnchor, setInsertAnchor] = useState<TDictionaryInsertAnchor | null>(null);
  const [insertSession, setInsertSession] = useState(0);
  const [insertFocusToken, setInsertFocusToken] = useState(0);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isBulkOpen, setIsBulkOpen] = useState(false);
  // 非空 = 字典值正在调整顺序，值是整字典的草稿顺序
  const [orderDraft, setOrderDraft] = useState<TDataDictionaryItem[] | null>(null);
  const [isSavingOrder, setIsSavingOrder] = useState(false);
  // 分类页签自己管调整顺序，这里只记它在不在调整，用来锁页签和头部
  const [isSortingCategories, setIsSortingCategories] = useState(false);
  // 页签行右侧的操作区：分类页签的按钮 portal 进来
  const [tabActionsSlot, setTabActionsSlot] = useState<HTMLDivElement | null>(null);
  const isSortingItems = orderDraft !== null;
  const isSorting = isSortingItems || isSortingCategories;

  // 正在编辑的值可能被批量删掉：只认还在的行，否则剩下的行会一直被当成「有行在编辑」而不能拖拽
  const activeEditingId =
    editingId !== null && dictionary.items.some((item) => item.id === editingId) ? editingId : null;
  // 同理：插入所挨着的那一行被删掉了就当没在插入
  const activeInsertAnchor =
    insertAnchor !== null && dictionary.items.some((item) => item.id === insertAnchor.itemId) ? insertAnchor : null;
  const view = useDictionaryItemsView(orderDraft ?? dictionary.items, { categories: dictionary.categories });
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
    setInsertAnchor(null);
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

  const openAdd = useCallback(() => {
    if (isAdding) {
      setAddFocusToken((token) => token + 1);
      return;
    }
    setEditingId(null);
    setInsertAnchor(null);
    setIsAdding(true);
  }, [isAdding]);

  const createItem = useCallback(
    async (value: TDictionaryItemFormValue) => {
      const created = await onCreateItem(dictionary.id, toCreatePayload(value, dictionary.is_colored));
      revealItem(created);
    },
    [dictionary.id, dictionary.is_colored, onCreateItem, revealItem]
  );

  const startInsert = useCallback((item: TDataDictionaryItem, placement: TDictionaryInsertPlacement) => {
    setEditingId(null);
    setIsAdding(false);
    setInsertAnchor({ itemId: item.id, placement });
    setInsertSession((session) => session + 1);
  }, []);

  const insertValue = useCallback(
    async (value: TDictionaryItemFormValue) => {
      if (!activeInsertAnchor) return;
      const anchorIndex = dictionary.items.findIndex((item) => item.id === activeInsertAnchor.itemId);
      const index = activeInsertAnchor.placement === "above" ? anchorIndex : anchorIndex + 1;
      const created = await onInsertItem(
        dictionary.id,
        toCreatePayload(value, dictionary.is_colored),
        dictionary.items,
        index
      );
      // 连续录入：表单挪到刚插入的值下面，下一个接着往后排
      setInsertAnchor({ itemId: created.id, placement: "below" });
      setInsertFocusToken((token) => token + 1);
      revealItem(created);
    },
    [activeInsertAnchor, dictionary.id, dictionary.is_colored, dictionary.items, onInsertItem, revealItem]
  );

  const bulkCreate = useCallback(
    async (labels: string[], categoryId: string | null) => {
      const response = await onBulkCreateItems(dictionary.id, labels, categoryId);
      if (response.created[0]) revealItem(response.created[0]);
      return response;
    },
    [dictionary.id, onBulkCreateItems, revealItem]
  );

  const startSorting = () => {
    setEditingId(null);
    setIsAdding(false);
    setInsertAnchor(null);
    selection.clear();
    view.resetForSorting();
    setOrderDraft(dictionary.items);
  };

  const pageReorder = useCallback(
    (pageOrdered: TDataDictionaryItem[], moved: TDataDictionaryItem) => {
      setOrderDraft(moveDictionaryItem(toFullOrder(pageOrdered), moved));
    },
    [toFullOrder]
  );

  const saveOrder = async () => {
    if (!orderDraft) return;
    // 没拖动过就直接退出，不发请求也不提示「排序已更新」
    if (orderDraft.every((item, index) => item.id === dictionary.items[index]?.id)) {
      setOrderDraft(null);
      return;
    }
    setIsSavingOrder(true);
    try {
      await onSaveOrder(dictionary.id, orderDraft, dictionary.items);
    } catch {
      // root 已 toast，hook 已重新拉取回滚；退出调整免得草稿和数据对不上
    } finally {
      setIsSavingOrder(false);
      setOrderDraft(null);
    }
  };

  const layout: TDictionaryItemTableLayout = {
    selectable: canEdit && !isSortingItems,
    sorting: isSortingItems,
    showCategory: dictionary.categories.length > 0,
    showUsage: Boolean(usage.entity) || usage.isLoading,
    showActions: canEdit && !isSortingItems,
  };

  const renderItemsTabActions = () => {
    if (isSortingItems) {
      return (
        <>
          <Button
            variant="secondary"
            size="xl"
            className="px-3"
            onClick={() => setOrderDraft(null)}
            disabled={isSavingOrder}
          >
            {t("cancel")}
          </Button>
          <Button variant="primary" size="xl" className="px-3" onClick={() => void saveOrder()} loading={isSavingOrder}>
            {t(`${I18N}.category.save_order`)}
          </Button>
        </>
      );
    }
    return (
      <>
        {canEdit && dictionary.items.length > 1 && (
          <Button variant="secondary" size="xl" className="px-3" onClick={startSorting}>
            {t(`${I18N}.category.sort`)}
          </Button>
        )}
        <Button
          variant="secondary"
          size="xl"
          className="px-3"
          loading={isExporting}
          onClick={() => onExport(dictionary)}
        >
          {t(`${I18N}.toolbar.export`)}
        </Button>
        {canEdit && (
          <>
            <Button variant="secondary" size="xl" className="px-3" onClick={() => setIsBulkOpen(true)}>
              {t(`${I18N}.toolbar.bulk_add`)}
            </Button>
            <Button variant="primary" size="xl" className="px-3" onClick={openAdd}>
              {t(`${I18N}.detail.add_value`)}
            </Button>
          </>
        )}
      </>
    );
  };

  return (
    <section className="flex h-full min-h-0 flex-1 flex-col">
      <DictionaryHeader
        dictionary={dictionary}
        canEdit={canEdit}
        disabled={isSorting}
        fieldUsage={usage.fields}
        onToggleColored={(isColored) => onUpdate(dictionary.id, { is_colored: isColored })}
        onEdit={() => setIsEditModalOpen(true)}
        onDelete={() => onDelete(dictionary)}
      />
      <TemplatePageTabs
        className="mt-4 px-0"
        ariaLabel={dictionary.name}
        tabs={[
          { key: "items", label: t(`${I18N}.category.items_tab`), count: dictionary.items.length },
          { key: "categories", label: t(`${I18N}.category.tab`), count: dictionary.categories.length },
        ]}
        activeKey={tab}
        onChange={setTab}
        disabled={isSorting}
      >
        {tab === "items" ? (
          renderItemsTabActions()
        ) : (
          // 分类页签的按钮由 DictionaryCategoriesPanel portal 进来
          <div ref={setTabActionsSlot} className="flex items-center gap-2" />
        )}
      </TemplatePageTabs>

      <div className="mt-4 flex min-h-0 flex-1 flex-col gap-3">
        {tab === "categories" ? (
          <DictionaryCategoriesPanel
            dictionary={dictionary}
            canEdit={canEdit}
            onCreate={(name) => onCreateCategory(dictionary.id, name)}
            onRename={(category, name) => onUpdateCategory(dictionary.id, category.id, name)}
            onDelete={onDeleteCategory}
            onReorder={(categoryIds) => onReorderCategories(dictionary.id, categoryIds)}
            actionsContainer={tabActionsSlot}
            onSortingChange={setIsSortingCategories}
          />
        ) : (
          <>
            {isSortingItems ? (
              <DictionarySortingNotice />
            ) : (
              <DictionaryItemsToolbar
                search={view.search}
                onSearchChange={view.setSearch}
                categories={dictionary.categories}
                categoryFilter={view.categoryFilter}
                onCategoryFilterChange={view.setCategoryFilter}
                sort={view.sort}
                onSortChange={view.setSort}
              />
            )}
            <DictionaryItemsTable
              dictionary={dictionary}
              layout={layout}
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
              insertAnchor={activeInsertAnchor}
              insertSession={insertSession}
              insertFocusToken={insertFocusToken}
              highlightId={view.highlightId}
              defaultCategoryId={defaultCategoryId}
              selection={selection}
              bulkBar={
                canEdit && !isSortingItems ? (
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
              onDelete={onDeleteItem}
              onCreate={createItem}
              onCancelAdd={() => setIsAdding(false)}
              onStartInsert={canEdit && view.sort === "manual" ? startInsert : undefined}
              onInsert={insertValue}
              onCancelInsert={() => setInsertAnchor(null)}
              onPageReorder={pageReorder}
            />
          </>
        )}
      </div>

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
