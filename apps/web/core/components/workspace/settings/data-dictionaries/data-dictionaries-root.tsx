import { useCallback, useState } from "react";
import { useSearchParams } from "next/navigation";
import { BookText } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  TBulkCreateDataDictionaryItemsResponse,
  TBulkDeleteDataDictionaryItemsResponse,
  TCreateDataDictionaryItemPayload,
  TCreateDataDictionaryPayload,
  TDataDictionary,
  TDataDictionaryCategory,
  TDataDictionaryItem,
  TUpdateDataDictionaryItemPayload,
  TUpdateDataDictionaryPayload,
} from "@plane/types";
import { AlertModalCore, Loader } from "@plane/ui";
import { downloadBlob } from "@/components/issues/export/utils";
import {
  ModuleTreeResizeHandle,
  TEMPLATE_LIST_SIDEBAR_WIDTH_STORAGE_KEY,
  useModuleTreeResize,
} from "@/components/qa/module-tree";
import { TemplatePageHeader, TemplatePageSearch } from "@/components/template-management/template-page-header";
import { useDictionaryUsage } from "@/hooks/store/use-dictionary-usage";
import { DictionaryCreateModal } from "./dictionary-create-modal";
import { DictionaryDetailPanel } from "./dictionary-detail-panel";
import { DictionarySidebar } from "./dictionary-sidebar";
import {
  extractDataDictionaryErrorCode,
  getDataDictionaryErrorI18nKey,
  isDataDictionaryFieldErrorCode,
} from "./helpers";

type Props = {
  workspaceSlug: string;
  canEdit: boolean;
  dictionaries: TDataDictionary[];
  isLoading: boolean;
  error: string | null;
  fetchDictionaries: () => Promise<TDataDictionary[]>;
  createDictionary: (payload: TCreateDataDictionaryPayload) => Promise<TDataDictionary>;
  updateDictionary: (dictionaryId: string, payload: TUpdateDataDictionaryPayload) => Promise<TDataDictionary>;
  deleteDictionary: (dictionaryId: string) => Promise<void>;
  createItem: (dictionaryId: string, payload: TCreateDataDictionaryItemPayload) => Promise<TDataDictionaryItem>;
  /** 插到 orderedItems（整字典完整顺序）的 index 处 */
  insertItem: (
    dictionaryId: string,
    payload: TCreateDataDictionaryItemPayload,
    orderedItems: TDataDictionaryItem[],
    index: number
  ) => Promise<TDataDictionaryItem>;
  updateItem: (
    dictionaryId: string,
    itemId: string,
    payload: TUpdateDataDictionaryItemPayload
  ) => Promise<TDataDictionaryItem>;
  deleteItem: (dictionaryId: string, itemId: string) => Promise<void>;
  bulkCreateItems: (
    dictionaryId: string,
    labels: string[],
    categoryId?: string | null
  ) => Promise<TBulkCreateDataDictionaryItemsResponse>;
  bulkDeleteItems: (dictionaryId: string, itemIds: string[]) => Promise<TBulkDeleteDataDictionaryItemsResponse>;
  bulkSetItemCategory: (dictionaryId: string, itemIds: string[], categoryId: string | null) => Promise<unknown>;
  createCategory: (dictionaryId: string, name: string) => Promise<TDataDictionaryCategory>;
  updateCategory: (dictionaryId: string, categoryId: string, name: string) => Promise<TDataDictionaryCategory>;
  deleteCategory: (dictionaryId: string, categoryId: string) => Promise<void>;
  reorderCategories: (dictionaryId: string, categoryIds: string[]) => Promise<TDataDictionaryCategory[]>;
  exportItems: (dictionaryId: string) => Promise<Blob>;
  exportAllDictionaries: () => Promise<Blob>;
  /** 保存「调整顺序」的草稿：orderedItems 是整字典新顺序，baseItems 是调整前的值 */
  saveItemOrder: (
    dictionaryId: string,
    orderedItems: TDataDictionaryItem[],
    baseItems: TDataDictionaryItem[]
  ) => Promise<void>;
};

const I18N = "workspace_settings.settings.data_dictionaries";

/**
 * 模板中心「数据字典」页：页头（标题 / 搜索字典 / 新建字典）+ 贴边目录栏 + 右栏字典详情。
 * 纯受控，数据与 mutation 来自页面层的 useDataDictionaries。
 */
export function DataDictionariesRoot(props: Props) {
  const {
    workspaceSlug,
    canEdit,
    dictionaries,
    isLoading,
    error,
    fetchDictionaries,
    createDictionary,
    updateDictionary,
    deleteDictionary,
    createItem,
    insertItem,
    updateItem,
    deleteItem,
    bulkCreateItems,
    bulkDeleteItems,
    bulkSetItemCategory,
    createCategory,
    updateCategory,
    deleteCategory,
    reorderCategories,
    exportItems,
    exportAllDictionaries,
    saveItemOrder,
  } = props;
  const { t } = useTranslation();
  const searchParams = useSearchParams();
  // ?dictionary=<id>：字段表单的「前往数据字典」带着引用的字典过来，打开就停在它上面
  const [selectedId, setSelectedId] = useState<string | null>(() => searchParams.get("dictionary"));
  const [sidebarSearch, setSidebarSearch] = useState("");
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [pendingDeleteDictionary, setPendingDeleteDictionary] = useState<TDataDictionary | null>(null);
  const [pendingDeleteItem, setPendingDeleteItem] = useState<TDataDictionaryItem | null>(null);
  const [pendingBulkDelete, setPendingBulkDelete] = useState<TDataDictionaryItem[] | null>(null);
  const [pendingDeleteCategory, setPendingDeleteCategory] = useState<TDataDictionaryCategory | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isExportingAll, setIsExportingAll] = useState(false);
  const { width: sidebarWidth, isResizing: isResizingSidebar, startResize: startResizeSidebar } = useModuleTreeResize({
    defaultWidth: 220,
    minWidth: 180,
    maxWidth: 480,
    storageKey: TEMPLATE_LIST_SIDEBAR_WIDTH_STORAGE_KEY,
  });

  // 选中项被删或还没选过时回落到第一个，不用 effect 追着列表改
  const selectedDictionary = dictionaries.find((dictionary) => dictionary.id === selectedId) ?? dictionaries[0] ?? null;
  const usage = useDictionaryUsage(workspaceSlug, selectedDictionary?.id);

  /**
   * 成功统一 toast；字段级错误交给表单就地显示，其余错误这里 toast。
   * 错误总会继续抛出，让调用方的表单能收尾（清 loading、保留输入）。
   */
  const runMutation = useCallback(
    async <T,>(action: () => Promise<T>, successKey: string): Promise<T> => {
      try {
        const result = await action();
        setToast({ type: TOAST_TYPE.SUCCESS, title: t("success"), message: t(`${I18N}.toast.${successKey}`) });
        return result;
      } catch (requestError) {
        const code = extractDataDictionaryErrorCode(requestError);
        if (!isDataDictionaryFieldErrorCode(code)) {
          const i18nKey = getDataDictionaryErrorI18nKey(code);
          const payload = requestError as { error?: string } | null;
          setToast({
            type: TOAST_TYPE.ERROR,
            title: t("error"),
            message: i18nKey ? t(i18nKey) : (payload?.error ?? t(`${I18N}.toast.failed`)),
          });
        }
        throw requestError;
      }
    },
    [t]
  );

  const handleCreate = useCallback(
    async (payload: TCreateDataDictionaryPayload) => {
      const created = await runMutation(() => createDictionary(payload), "created");
      // 左栏搜索有值时新字典会被过滤掉却是选中态，一并清掉
      setSidebarSearch("");
      setSelectedId(created.id);
      return created;
    },
    [createDictionary, runMutation]
  );

  const handleUpdate = useCallback(
    (dictionaryId: string, payload: TUpdateDataDictionaryPayload) =>
      runMutation(() => updateDictionary(dictionaryId, payload), "updated"),
    [runMutation, updateDictionary]
  );

  const handleCreateItem = useCallback(
    (dictionaryId: string, payload: TCreateDataDictionaryItemPayload) =>
      runMutation(() => createItem(dictionaryId, payload), "item_created"),
    [createItem, runMutation]
  );

  const handleInsertItem = useCallback(
    (
      dictionaryId: string,
      payload: TCreateDataDictionaryItemPayload,
      orderedItems: TDataDictionaryItem[],
      index: number
    ) => runMutation(() => insertItem(dictionaryId, payload, orderedItems, index), "item_created"),
    [insertItem, runMutation]
  );

  const handleUpdateItem = useCallback(
    (dictionaryId: string, itemId: string, payload: TUpdateDataDictionaryItemPayload) =>
      runMutation(() => updateItem(dictionaryId, itemId, payload), "item_updated"),
    [runMutation, updateItem]
  );

  const handleBulkCreateItems = useCallback(
    async (dictionaryId: string, labels: string[], categoryId: string | null) => {
      try {
        const response = await bulkCreateItems(dictionaryId, labels, categoryId);
        const { summary } = response;
        setToast({
          type: TOAST_TYPE.SUCCESS,
          title: t("success"),
          message: t(`${I18N}.toast.items_bulk_created`, {
            created: summary.created,
            skipped: summary.skipped_existing + summary.skipped_blank + summary.skipped_too_long,
          }),
        });
        return response;
      } catch (requestError) {
        setToast({ type: TOAST_TYPE.ERROR, title: t("error"), message: t(`${I18N}.toast.failed`) });
        throw requestError;
      }
    },
    [bulkCreateItems, t]
  );

  const handleBulkSetItemCategory = useCallback(
    (dictionaryId: string, itemIds: string[], categoryId: string | null) =>
      runMutation(() => bulkSetItemCategory(dictionaryId, itemIds, categoryId), "items_category_set"),
    [bulkSetItemCategory, runMutation]
  );

  const handleCreateCategory = useCallback(
    (dictionaryId: string, name: string) =>
      runMutation(() => createCategory(dictionaryId, name), "category_created"),
    [createCategory, runMutation]
  );

  const handleUpdateCategory = useCallback(
    (dictionaryId: string, categoryId: string, name: string) =>
      runMutation(() => updateCategory(dictionaryId, categoryId, name), "category_updated"),
    [runMutation, updateCategory]
  );

  const handleReorderCategories = useCallback(
    (dictionaryId: string, categoryIds: string[]) =>
      runMutation(() => reorderCategories(dictionaryId, categoryIds), "reordered"),
    [reorderCategories, runMutation]
  );

  const handleSaveOrder = useCallback(
    (dictionaryId: string, orderedItems: TDataDictionaryItem[], baseItems: TDataDictionaryItem[]) =>
      runMutation(() => saveItemOrder(dictionaryId, orderedItems, baseItems), "reordered"),
    [runMutation, saveItemOrder]
  );

  const handleConfirmDeleteDictionary = async () => {
    if (!pendingDeleteDictionary) return;
    setIsDeleting(true);
    try {
      await runMutation(() => deleteDictionary(pendingDeleteDictionary.id), "deleted");
    } catch {
      // 已 toast
    } finally {
      setIsDeleting(false);
      setPendingDeleteDictionary(null);
    }
  };

  const handleConfirmDeleteItem = async () => {
    if (!pendingDeleteItem) return;
    setIsDeleting(true);
    try {
      await runMutation(() => deleteItem(pendingDeleteItem.dictionary, pendingDeleteItem.id), "item_deleted");
    } catch {
      // 已 toast；被 409 挡住说明引用数据过期，重拉纠正 blocking
      usage.refresh();
    } finally {
      setIsDeleting(false);
      setPendingDeleteItem(null);
    }
  };

  const handleConfirmDeleteCategory = async () => {
    if (!pendingDeleteCategory) return;
    setIsDeleting(true);
    try {
      await runMutation(
        () => deleteCategory(pendingDeleteCategory.dictionary, pendingDeleteCategory.id),
        "category_deleted"
      );
    } catch {
      // 已 toast
    } finally {
      setIsDeleting(false);
      setPendingDeleteCategory(null);
    }
  };

  const handleConfirmBulkDelete = async () => {
    if (!pendingBulkDelete?.length) return;
    setIsDeleting(true);
    try {
      const { deleted, skipped } = await bulkDeleteItems(
        pendingBulkDelete[0].dictionary,
        pendingBulkDelete.map((item) => item.id)
      );
      setToast({
        type: TOAST_TYPE.SUCCESS,
        title: t("success"),
        message:
          skipped.length > 0
            ? t(`${I18N}.toast.items_bulk_deleted_partial`, { deleted: deleted.length, skipped: skipped.length })
            : t(`${I18N}.toast.items_bulk_deleted`, { count: deleted.length }),
      });
      // 有值被跳过说明引用数据过期，重拉纠正 blocking
      if (skipped.length > 0) usage.refresh();
    } catch (requestError) {
      const i18nKey = getDataDictionaryErrorI18nKey(extractDataDictionaryErrorCode(requestError));
      setToast({ type: TOAST_TYPE.ERROR, title: t("error"), message: t(i18nKey ?? `${I18N}.toast.failed`) });
      usage.refresh();
    } finally {
      setIsDeleting(false);
      setPendingBulkDelete(null);
    }
  };

  const bulkDeleteBlockedCount =
    pendingBulkDelete?.filter((item) => usage.usage?.get(item.id)?.blocking).length ?? 0;
  const pendingDeleteCategoryValueCount = pendingDeleteCategory
    ? (selectedDictionary?.items.filter((item) => item.category_id === pendingDeleteCategory.id).length ?? 0)
    : 0;

  const handleExport = async (dictionary: TDataDictionary) => {
    setIsExporting(true);
    try {
      const blob = await exportItems(dictionary.id);
      downloadBlob(blob, `${dictionary.name}.xlsx`);
    } catch {
      setToast({ type: TOAST_TYPE.ERROR, title: t("error"), message: t(`${I18N}.toast.export_failed`) });
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportAll = async () => {
    setIsExportingAll(true);
    try {
      const blob = await exportAllDictionaries();
      downloadBlob(blob, `${t(`${I18N}.title`)}.xlsx`);
    } catch {
      setToast({ type: TOAST_TYPE.ERROR, title: t("error"), message: t(`${I18N}.toast.export_failed`) });
    } finally {
      setIsExportingAll(false);
    }
  };

  const renderBody = () => {
    if (isLoading && dictionaries.length === 0) {
      return (
        <Loader className="flex min-h-0 w-full flex-1 gap-4 px-7 pt-5">
          <Loader.Item height="420px" width="200px" />
          <Loader.Item height="420px" width="100%" className="flex-1" />
        </Loader>
      );
    }

    if (error && dictionaries.length === 0) {
      return (
        <div className="m-7 rounded-lg border border-subtle p-10 text-center">
          <p className="text-13 font-medium text-primary">{t(`${I18N}.toast.load_failed`)}</p>
          <p className="mt-1 text-12 text-secondary">{error}</p>
          <Button className="mt-3" variant="secondary" onClick={() => void fetchDictionaries().catch(() => undefined)}>
            {t("retry")}
          </Button>
        </div>
      );
    }

    return (
      <div className="flex min-h-0 w-full flex-1">
        <div className="relative min-h-0 shrink-0 border-r border-subtle" style={{ width: sidebarWidth }}>
          <DictionarySidebar
            dictionaries={dictionaries}
            selectedId={selectedDictionary?.id ?? null}
            search={sidebarSearch}
            onSelect={setSelectedId}
          />
          <ModuleTreeResizeHandle onMouseDown={startResizeSidebar} isResizing={isResizingSidebar} />
        </div>
        {/* 宽屏下限宽：值列是唯一的弹性列，不限宽时值和右侧「引用 / 添加时间」之间会拉出几百像素空白 */}
        <div className="flex min-h-0 w-full max-w-280 min-w-0 flex-1 flex-col px-7 py-5">
          {selectedDictionary ? (
            <DictionaryDetailPanel
              // 切换字典靠重新挂载重置搜索 / 分页 / 编辑态
              key={`${workspaceSlug}-${selectedDictionary.id}`}
              dictionary={selectedDictionary}
              canEdit={canEdit}
              usage={usage}
              onUpdate={handleUpdate}
              onDelete={setPendingDeleteDictionary}
              onCreateItem={handleCreateItem}
              onInsertItem={handleInsertItem}
              onUpdateItem={handleUpdateItem}
              onDeleteItem={setPendingDeleteItem}
              onBulkCreateItems={handleBulkCreateItems}
              onBulkDeleteItems={setPendingBulkDelete}
              onBulkSetItemCategory={handleBulkSetItemCategory}
              onCreateCategory={handleCreateCategory}
              onUpdateCategory={handleUpdateCategory}
              onDeleteCategory={setPendingDeleteCategory}
              onReorderCategories={handleReorderCategories}
              isExporting={isExporting}
              onExport={(dictionary) => void handleExport(dictionary)}
              onSaveOrder={handleSaveOrder}
            />
          ) : (
            <div className="flex h-full min-h-60 flex-col items-center justify-center rounded-lg border border-dashed border-subtle px-6 py-12 text-center">
              <span className="grid size-10 place-items-center rounded-lg bg-layer-2 text-secondary">
                <BookText className="size-5" />
              </span>
              <p className="mt-3 text-12 text-secondary">{t(`${I18N}.list.empty`)}</p>
              {canEdit && (
                <Button className="mt-3" variant="secondary" onClick={() => setIsCreateOpen(true)}>
                  {t(`${I18N}.list.create`)}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <TemplatePageHeader
        title={t(`${I18N}.title`)}
        count={isLoading && dictionaries.length === 0 ? undefined : dictionaries.length}
      >
        <TemplatePageSearch
          value={sidebarSearch}
          onChange={setSidebarSearch}
          placeholder={t(`${I18N}.list.search_placeholder`)}
        />
        <Button
          variant="secondary"
          size="xl"
          className="px-3"
          loading={isExportingAll}
          disabled={dictionaries.length === 0}
          onClick={() => void handleExportAll()}
        >
          {t(`${I18N}.list.export_all`)}
        </Button>
        {canEdit && (
          <Button variant="primary" size="xl" className="px-3" onClick={() => setIsCreateOpen(true)}>
            {t(`${I18N}.list.create`)}
          </Button>
        )}
      </TemplatePageHeader>
      {renderBody()}

      <DictionaryCreateModal isOpen={isCreateOpen} onClose={() => setIsCreateOpen(false)} onSubmit={handleCreate} />

      <AlertModalCore
        isOpen={Boolean(pendingDeleteDictionary)}
        handleClose={() => setPendingDeleteDictionary(null)}
        handleSubmit={() => void handleConfirmDeleteDictionary()}
        isSubmitting={isDeleting}
        variant="danger"
        title={t(`${I18N}.delete_modal.title`)}
        content={t(`${I18N}.delete_modal.description`, { name: pendingDeleteDictionary?.name ?? "" })}
        secondaryButtonText={t("cancel")}
        primaryButtonText={{
          default: t(`${I18N}.delete_modal.confirm`),
          loading: t(`${I18N}.delete_modal.deleting`),
        }}
      />

      <AlertModalCore
        isOpen={Boolean(pendingDeleteItem)}
        handleClose={() => setPendingDeleteItem(null)}
        handleSubmit={() => void handleConfirmDeleteItem()}
        isSubmitting={isDeleting}
        variant="danger"
        title={t(`${I18N}.delete_item_modal.title`)}
        content={
          t(`${I18N}.delete_item_modal.description`, { label: pendingDeleteItem?.label ?? "" }) +
          // 字典被字段引用时说明对字段和已填工作项的影响
          (usage.fields.length > 0
            ? t(`${I18N}.delete_item_modal.field_impact`, { count: usage.fields.length })
            : "")
        }
        secondaryButtonText={t("cancel")}
        primaryButtonText={{
          default: t(`${I18N}.delete_modal.confirm`),
          loading: t(`${I18N}.delete_modal.deleting`),
        }}
      />

      <AlertModalCore
        isOpen={Boolean(pendingBulkDelete)}
        handleClose={() => setPendingBulkDelete(null)}
        handleSubmit={() => void handleConfirmBulkDelete()}
        isSubmitting={isDeleting}
        variant="danger"
        title={t(`${I18N}.bulk_delete_modal.title`)}
        content={
          t(`${I18N}.bulk_delete_modal.description`, { count: pendingBulkDelete?.length ?? 0 }) +
          // 被引用的值也能勾（为了批量设置分类），删除时后端会跳过，这里先说清楚
          (bulkDeleteBlockedCount > 0
            ? t(`${I18N}.bulk_delete_modal.blocked_note`, { count: bulkDeleteBlockedCount })
            : "") +
          (usage.fields.length > 0
            ? t(`${I18N}.bulk_delete_modal.field_impact`, { count: usage.fields.length })
            : "")
        }
        secondaryButtonText={t("cancel")}
        primaryButtonText={{
          default: t(`${I18N}.delete_modal.confirm`),
          loading: t(`${I18N}.delete_modal.deleting`),
        }}
      />

      <AlertModalCore
        isOpen={Boolean(pendingDeleteCategory)}
        handleClose={() => setPendingDeleteCategory(null)}
        handleSubmit={() => void handleConfirmDeleteCategory()}
        isSubmitting={isDeleting}
        variant="danger"
        title={t(`${I18N}.category.delete_title`)}
        content={
          t(`${I18N}.category.delete_description`, { name: pendingDeleteCategory?.name ?? "" }) +
          t(`${I18N}.category.delete_impact`, { count: pendingDeleteCategoryValueCount })
        }
        secondaryButtonText={t("cancel")}
        primaryButtonText={{
          default: t(`${I18N}.delete_modal.confirm`),
          loading: t(`${I18N}.delete_modal.deleting`),
        }}
      />
    </>
  );
}
