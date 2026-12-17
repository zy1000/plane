import { useCallback, useEffect, useState } from "react";
import type {
  TBulkCreateDataDictionaryItemsResponse,
  TBulkDeleteDataDictionaryItemsResponse,
  TBulkSetDataDictionaryItemCategoryResponse,
  TCreateDataDictionaryItemPayload,
  TCreateDataDictionaryPayload,
  TDataDictionary,
  TDataDictionaryItem,
  TUpdateDataDictionaryItemPayload,
  TUpdateDataDictionaryPayload,
} from "@plane/types";
import { DataDictionaryService } from "@/services/data-dictionary.service";

const dataDictionaryService = new DataDictionaryService();

const inFlightBySlug = new Map<string, Promise<TDataDictionary[]>>();
const cachedDictionariesBySlug = new Map<string, TDataDictionary[]>();

/** 同一工作区的列表请求还没回来时复用它：开发模式下 effect 执行两遍、同一页多处调用都只发一次 */
const listDictionaries = (workspaceSlug: string) => {
  const pending = inFlightBySlug.get(workspaceSlug);
  if (pending) return pending;
  const request = dataDictionaryService
    .list(workspaceSlug)
    .then((res) => {
      cachedDictionariesBySlug.set(workspaceSlug, res);
      return res;
    })
    .finally(() => inFlightBySlug.delete(workspaceSlug));
  inFlightBySlug.set(workspaceSlug, request);
  return request;
};

/** 与 Label.sort_order 同一套步长：追加到末尾时 +10000，拖拽时取邻居中点 */
const SORT_ORDER_STEP = 10000;

const getErrorMessage = (error: unknown) => {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const payload = error as { error?: string; detail?: string };
    return payload.error ?? payload.detail ?? "Unable to load data dictionaries.";
  }
  return "Unable to load data dictionaries.";
};

const sortItems = (items: TDataDictionaryItem[]) => [...items].sort((a, b) => a.sort_order - b.sort_order);

/**
 * 严格介于两邻居之间的 sort_order（缺一边时往那一边留出空间）。
 * 返回 null 表示算不出来（邻居相等 / 浮点塌缩 / next 为 0），调用方应整体归一化。
 */
const sortOrderBetween = (prev: number | undefined, next: number | undefined): number | null => {
  let value: number;
  if (prev !== undefined && next !== undefined) value = (prev + next) / 2;
  else if (next !== undefined) value = next / 2;
  else if (prev !== undefined) value = prev + SORT_ORDER_STEP;
  else return null;
  const aboveLow = prev === undefined || value > prev;
  const belowHigh = next === undefined || value < next;
  return aboveLow && belowHigh ? value : null;
};

/** 拖拽后给被移动项算一个新的 sort_order；null 同 sortOrderBetween */
const computeMovedSortOrder = (orderedItems: TDataDictionaryItem[], movedId: string): number | null => {
  const index = orderedItems.findIndex((item) => item.id === movedId);
  if (index === -1) return null;
  if (orderedItems.length === 1) return orderedItems[index].sort_order;
  return sortOrderBetween(orderedItems[index - 1]?.sort_order, orderedItems[index + 1]?.sort_order);
};

/**
 * 「调整顺序」草稿里拖完一次：`orderedItems` 是拖完后的整字典顺序，给被拖项算新的 sort_order；
 * 中点算不出来时整字典按 (i+1)*STEP 归一化。纯函数，保存时再用 saveItemOrder 提交变化的值。
 */
export const moveDictionaryItem = (
  orderedItems: TDataDictionaryItem[],
  movedItem: TDataDictionaryItem
): TDataDictionaryItem[] => {
  const movedSortOrder = computeMovedSortOrder(orderedItems, movedItem.id);
  if (movedSortOrder === null)
    return orderedItems.map((item, index) => ({ ...item, sort_order: (index + 1) * SORT_ORDER_STEP }));
  return orderedItems.map((item) => (item.id === movedItem.id ? { ...item, sort_order: movedSortOrder } : item));
};

/** 后端模型把这个值当成「没给 sort_order」并追加到末尾（DataDictionaryItem.save），插入时不能用它 */
const BACKEND_DEFAULT_SORT_ORDER = 65535;

/** 新值插到 orderedItems 的 index 处（0 = 最前，length = 最后）时的 sort_order；null 时调用方先追加再归一化 */
const computeInsertSortOrder = (orderedItems: TDataDictionaryItem[], index: number): number | null => {
  const value = sortOrderBetween(orderedItems[index - 1]?.sort_order, orderedItems[index]?.sort_order);
  return value === BACKEND_DEFAULT_SORT_ORDER ? null : value;
};

type TUseDataDictionariesOptions = {
  /** 默认 true。产品弹窗查看态等只读场景传 false，避免无谓请求。 */
  autoFetch?: boolean;
};

export const useDataDictionaries = (workspaceSlug: string | undefined, options?: TUseDataDictionariesOptions) => {
  const autoFetch = options?.autoFetch ?? true;
  const [dictionaries, setDictionaries] = useState<TDataDictionary[]>(() =>
    workspaceSlug ? (cachedDictionariesBySlug.get(workspaceSlug) ?? []) : []
  );
  const [isLoading, setIsLoading] = useState(
    Boolean(workspaceSlug && autoFetch && !cachedDictionariesBySlug.has(workspaceSlug))
  );
  const [isMutating, setIsMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const updateDictionariesState = useCallback(
    (updater: TDataDictionary[] | ((current: TDataDictionary[]) => TDataDictionary[])) => {
      setDictionaries((current) => {
        const next = typeof updater === "function" ? updater(current) : updater;
        if (workspaceSlug) cachedDictionariesBySlug.set(workspaceSlug, next);
        return next;
      });
    },
    [workspaceSlug]
  );

  const fetchDictionaries = useCallback(async () => {
    if (!workspaceSlug) return [];
    if (!cachedDictionariesBySlug.has(workspaceSlug)) setIsLoading(true);
    setError(null);
    try {
      const response = await listDictionaries(workspaceSlug);
      updateDictionariesState(response);
      return response;
    } catch (requestError) {
      setError(getErrorMessage(requestError));
      throw requestError;
    } finally {
      setIsLoading(false);
    }
  }, [updateDictionariesState, workspaceSlug]);

  useEffect(() => {
    if (!autoFetch) return;
    void fetchDictionaries().catch(() => undefined);
  }, [autoFetch, fetchDictionaries]);

  const getDictionaryByKey = useCallback(
    (key: string) => dictionaries.find((dictionary) => dictionary.key === key),
    [dictionaries]
  );

  const patchDictionary = useCallback(
    (dictionaryId: string, patch: (dictionary: TDataDictionary) => TDataDictionary) => {
      updateDictionariesState((current) =>
        current.map((dictionary) => (dictionary.id === dictionaryId ? patch(dictionary) : dictionary))
      );
    },
    [updateDictionariesState]
  );

  const createDictionary = useCallback(
    async (payload: TCreateDataDictionaryPayload) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsMutating(true);
      try {
        const response = await dataDictionaryService.create(workspaceSlug, payload);
        updateDictionariesState((current) => [...current, response]);
        return response;
      } finally {
        setIsMutating(false);
      }
    },
    [updateDictionariesState, workspaceSlug]
  );

  const updateDictionary = useCallback(
    async (dictionaryId: string, payload: TUpdateDataDictionaryPayload) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsMutating(true);
      try {
        const response = await dataDictionaryService.update(workspaceSlug, dictionaryId, payload);
        // 更新接口也会带 items / categories 回来；万一没带，保留本地的
        patchDictionary(dictionaryId, (dictionary) => ({
          ...dictionary,
          ...response,
          items: response.items ?? dictionary.items,
          categories: response.categories ?? dictionary.categories,
        }));
        return response;
      } finally {
        setIsMutating(false);
      }
    },
    [patchDictionary, workspaceSlug]
  );

  const deleteDictionary = useCallback(
    async (dictionaryId: string) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsMutating(true);
      try {
        await dataDictionaryService.deleteDictionary(workspaceSlug, dictionaryId);
        updateDictionariesState((current) => current.filter((dictionary) => dictionary.id !== dictionaryId));
      } finally {
        setIsMutating(false);
      }
    },
    [updateDictionariesState, workspaceSlug]
  );

  const createItem = useCallback(
    async (dictionaryId: string, payload: TCreateDataDictionaryItemPayload) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsMutating(true);
      try {
        const response = await dataDictionaryService.createItem(workspaceSlug, dictionaryId, payload);
        patchDictionary(dictionaryId, (dictionary) => ({ ...dictionary, items: sortItems([...dictionary.items, response]) }));
        return response;
      } finally {
        setIsMutating(false);
      }
    },
    [patchDictionary, workspaceSlug]
  );

  const updateItem = useCallback(
    async (dictionaryId: string, itemId: string, payload: TUpdateDataDictionaryItemPayload) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsMutating(true);
      try {
        const response = await dataDictionaryService.updateItem(workspaceSlug, dictionaryId, itemId, payload);
        patchDictionary(dictionaryId, (dictionary) => ({
          ...dictionary,
          items: sortItems(dictionary.items.map((item) => (item.id === itemId ? response : item))),
        }));
        return response;
      } finally {
        setIsMutating(false);
      }
    },
    [patchDictionary, workspaceSlug]
  );

  const deleteItem = useCallback(
    async (dictionaryId: string, itemId: string) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsMutating(true);
      try {
        await dataDictionaryService.deleteItem(workspaceSlug, dictionaryId, itemId);
        patchDictionary(dictionaryId, (dictionary) => ({
          ...dictionary,
          items: dictionary.items.filter((item) => item.id !== itemId),
        }));
      } finally {
        setIsMutating(false);
      }
    },
    [patchDictionary, workspaceSlug]
  );

  const bulkCreateItems = useCallback(
    async (
      dictionaryId: string,
      labels: string[],
      categoryId?: string | null
    ): Promise<TBulkCreateDataDictionaryItemsResponse> => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsMutating(true);
      try {
        const response = await dataDictionaryService.bulkCreateItems(workspaceSlug, dictionaryId, labels, categoryId);
        // 后端回查出来的 created 可能含并发单条插入的同名项：按 id 去重再合并
        patchDictionary(dictionaryId, (dictionary) => {
          const known = new Set(dictionary.items.map((item) => item.id));
          return {
            ...dictionary,
            items: sortItems([...dictionary.items, ...response.created.filter((item) => !known.has(item.id))]),
          };
        });
        return response;
      } finally {
        setIsMutating(false);
      }
    },
    [patchDictionary, workspaceSlug]
  );

  const bulkDeleteItems = useCallback(
    async (dictionaryId: string, itemIds: string[]): Promise<TBulkDeleteDataDictionaryItemsResponse> => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsMutating(true);
      try {
        const response = await dataDictionaryService.bulkDeleteItems(workspaceSlug, dictionaryId, itemIds);
        const deleted = new Set(response.deleted);
        patchDictionary(dictionaryId, (dictionary) => ({
          ...dictionary,
          items: dictionary.items.filter((item) => !deleted.has(item.id)),
        }));
        return response;
      } finally {
        setIsMutating(false);
      }
    },
    [patchDictionary, workspaceSlug]
  );

  const bulkSetItemCategory = useCallback(
    async (
      dictionaryId: string,
      itemIds: string[],
      categoryId: string | null
    ): Promise<TBulkSetDataDictionaryItemCategoryResponse> => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsMutating(true);
      try {
        const response = await dataDictionaryService.bulkSetItemCategory(workspaceSlug, dictionaryId, itemIds, categoryId);
        const updated = new Set(response.updated);
        patchDictionary(dictionaryId, (dictionary) => ({
          ...dictionary,
          items: dictionary.items.map((item) =>
            updated.has(item.id) ? { ...item, category_id: response.category_id } : item
          ),
        }));
        return response;
      } finally {
        setIsMutating(false);
      }
    },
    [patchDictionary, workspaceSlug]
  );

  const createCategory = useCallback(
    async (dictionaryId: string, name: string) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsMutating(true);
      try {
        const response = await dataDictionaryService.createCategory(workspaceSlug, dictionaryId, name);
        patchDictionary(dictionaryId, (dictionary) => ({
          ...dictionary,
          categories: [...(dictionary.categories ?? []), response],
        }));
        return response;
      } finally {
        setIsMutating(false);
      }
    },
    [patchDictionary, workspaceSlug]
  );

  const updateCategory = useCallback(
    async (dictionaryId: string, categoryId: string, name: string) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsMutating(true);
      try {
        const response = await dataDictionaryService.updateCategory(workspaceSlug, dictionaryId, categoryId, name);
        patchDictionary(dictionaryId, (dictionary) => ({
          ...dictionary,
          categories: (dictionary.categories ?? []).map((category) => (category.id === categoryId ? response : category)),
        }));
        return response;
      } finally {
        setIsMutating(false);
      }
    },
    [patchDictionary, workspaceSlug]
  );

  /** 删除分类：其下的值回到未分类 */
  const deleteCategory = useCallback(
    async (dictionaryId: string, categoryId: string) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsMutating(true);
      try {
        await dataDictionaryService.deleteCategory(workspaceSlug, dictionaryId, categoryId);
        patchDictionary(dictionaryId, (dictionary) => ({
          ...dictionary,
          categories: (dictionary.categories ?? []).filter((category) => category.id !== categoryId),
          items: dictionary.items.map((item) => (item.category_id === categoryId ? { ...item, category_id: null } : item)),
        }));
      } finally {
        setIsMutating(false);
      }
    },
    [patchDictionary, workspaceSlug]
  );

  /** 「调整顺序」保存：传该字典全部分类调整后的顺序；对不上（期间有人增删了分类）时重新拉取 */
  const reorderCategories = useCallback(
    async (dictionaryId: string, categoryIds: string[]) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsMutating(true);
      try {
        const response = await dataDictionaryService.reorderCategories(workspaceSlug, dictionaryId, categoryIds);
        patchDictionary(dictionaryId, (dictionary) => ({ ...dictionary, categories: response }));
        return response;
      } catch (requestError) {
        await fetchDictionaries().catch(() => undefined);
        throw requestError;
      } finally {
        setIsMutating(false);
      }
    },
    [fetchDictionaries, patchDictionary, workspaceSlug]
  );

  const exportItems = useCallback(
    async (dictionaryId: string) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      return dataDictionaryService.exportItems(workspaceSlug, dictionaryId);
    },
    [workspaceSlug]
  );

  const exportAllDictionaries = useCallback(async () => {
    if (!workspaceSlug) throw new Error("Workspace is required.");
    return dataDictionaryService.exportAll(workspaceSlug);
  }, [workspaceSlug]);

  /**
   * 拖拽排序：`orderedItems` 是拖完后的完整顺序，`movedItem` 是被拖的那一项（Sortable.onChange 的两个参数原样传入）。
   * 乐观更新本地顺序；中点算不出来时对整个字典按 (i+1)*STEP 归一化；失败则重新拉取回滚。
   */
  const reorderItem = useCallback(
    async (dictionaryId: string, orderedItems: TDataDictionaryItem[], movedItem: TDataDictionaryItem) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      const movedSortOrder = computeMovedSortOrder(orderedItems, movedItem.id);
      const optimisticItems =
        movedSortOrder === null
          ? orderedItems.map((item, index) => ({ ...item, sort_order: (index + 1) * SORT_ORDER_STEP }))
          : orderedItems.map((item) => (item.id === movedItem.id ? { ...item, sort_order: movedSortOrder } : item));
      patchDictionary(dictionaryId, (dictionary) => ({ ...dictionary, items: optimisticItems }));
      setIsMutating(true);
      try {
        if (movedSortOrder === null) {
          await Promise.all(
            optimisticItems.map((item) =>
              dataDictionaryService.updateItem(workspaceSlug, dictionaryId, item.id, { sort_order: item.sort_order })
            )
          );
        } else {
          await dataDictionaryService.updateItem(workspaceSlug, dictionaryId, movedItem.id, {
            sort_order: movedSortOrder,
          });
        }
      } catch (requestError) {
        await fetchDictionaries().catch(() => undefined);
        throw requestError;
      } finally {
        setIsMutating(false);
      }
    },
    [fetchDictionaries, patchDictionary, workspaceSlug]
  );

  /**
   * 保存「调整顺序」的草稿：`orderedItems` 是用 moveDictionaryItem 拖出来的整字典顺序，`baseItems` 是进入调整前的值；
   * 只提交 sort_order 变了的值。乐观更新，失败则重新拉取回滚。
   */
  const saveItemOrder = useCallback(
    async (dictionaryId: string, orderedItems: TDataDictionaryItem[], baseItems: TDataDictionaryItem[]) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      const baseSortOrders = new Map(baseItems.map((item) => [item.id, item.sort_order]));
      const changedItems = orderedItems.filter((item) => baseSortOrders.get(item.id) !== item.sort_order);
      if (changedItems.length === 0) return;
      patchDictionary(dictionaryId, (dictionary) => ({ ...dictionary, items: orderedItems }));
      setIsMutating(true);
      try {
        await Promise.all(
          changedItems.map((item) =>
            dataDictionaryService.updateItem(workspaceSlug, dictionaryId, item.id, { sort_order: item.sort_order })
          )
        );
      } catch (requestError) {
        await fetchDictionaries().catch(() => undefined);
        throw requestError;
      } finally {
        setIsMutating(false);
      }
    },
    [fetchDictionaries, patchDictionary, workspaceSlug]
  );

  /**
   * 在 `orderedItems`（整字典按 sort_order 的完整顺序）的 `index` 处插入新值：sort_order 取前后邻居的中点。
   * 中点算不出来（连续插在同一处把间隔分到浮点精度以下等）时先追加到末尾，再按拖拽同样的方式归一化整字典。
   */
  const insertItem = useCallback(
    async (
      dictionaryId: string,
      payload: TCreateDataDictionaryItemPayload,
      orderedItems: TDataDictionaryItem[],
      index: number
    ) => {
      const sortOrder = computeInsertSortOrder(orderedItems, index);
      if (sortOrder !== null) return createItem(dictionaryId, { ...payload, sort_order: sortOrder });
      const created = await createItem(dictionaryId, payload);
      await reorderItem(
        dictionaryId,
        [...orderedItems.slice(0, index), created, ...orderedItems.slice(index)],
        created
      );
      return created;
    },
    [createItem, reorderItem]
  );

  return {
    dictionaries,
    isLoading,
    isMutating,
    error,
    fetchDictionaries,
    getDictionaryByKey,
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
    reorderItem,
    saveItemOrder,
  };
};
