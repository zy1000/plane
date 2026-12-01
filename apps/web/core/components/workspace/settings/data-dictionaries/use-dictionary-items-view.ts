import { useCallback, useEffect, useMemo, useState } from "react";
import type { TDataDictionaryCategory, TDataDictionaryItem, TDataDictionaryItemsSort } from "@plane/types";

export const PAGE_SIZE_OPTIONS = [50, 100, 200] as const;
/** 分类筛选的两个固定取值；其余取值是分类 id */
export const CATEGORY_FILTER_ALL = "__all__";
export const CATEGORY_FILTER_UNCATEGORIZED = "__uncategorized__";
const HIGHLIGHT_MS = 1500;

type Options = {
  /** 该字典的分类：筛选着的分类被删掉时回到「全部分类」 */
  categories: TDataDictionaryCategory[];
  canEdit: boolean;
  /** 有行在编辑（或新增行打开）时不允许拖拽 */
  isEditing: boolean;
};

/**
 * 值表格的搜索 / 分类筛选 / 排序 / 分页派生层。全部本地计算（items 由列表接口一次带回且已按 sort_order 排好），
 * 越界回退靠 currentPage = min(page, pageCount) 的派生而不是 effect。
 */
export const useDictionaryItemsView = (items: TDataDictionaryItem[], options: Options) => {
  const { categories, canEdit, isEditing } = options;
  const [search, setSearchState] = useState("");
  const [categoryFilterState, setCategoryFilterState] = useState(CATEGORY_FILTER_ALL);
  const [sort, setSortState] = useState<TDataDictionaryItemsSort>("manual");
  const [pageSize, setPageSizeState] = useState<number>(PAGE_SIZE_OPTIONS[0]);
  const [page, setPage] = useState(1);
  const [pendingRevealId, setPendingRevealId] = useState<string | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);

  const query = search.trim().toLowerCase();
  const categoryFilter =
    categoryFilterState === CATEGORY_FILTER_UNCATEGORIZED ||
    categories.some((category) => category.id === categoryFilterState)
      ? categoryFilterState
      : CATEGORY_FILTER_ALL;

  const sorted = useMemo(() => {
    const matchesCategory = (item: TDataDictionaryItem) =>
      categoryFilter === CATEGORY_FILTER_ALL ||
      (categoryFilter === CATEGORY_FILTER_UNCATEGORIZED ? !item.category_id : item.category_id === categoryFilter);
    const filtered =
      query || categoryFilter !== CATEGORY_FILTER_ALL
        ? items.filter((item) => matchesCategory(item) && (!query || item.label.toLowerCase().includes(query)))
        : items;
    if (sort === "name")
      return [...filtered].sort((a, b) => a.label.localeCompare(b.label, "zh-CN") || a.sort_order - b.sort_order);
    if (sort === "recent")
      return [...filtered].sort(
        (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.sort_order - a.sort_order
      );
    // manual：items 本身就是 sort_order 序
    return filtered;
  }, [items, query, categoryFilter, sort]);

  const total = sorted.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageOffset = (currentPage - 1) * pageSize;
  const pageItems = useMemo(() => sorted.slice(pageOffset, pageOffset + pageSize), [sorted, pageOffset, pageSize]);

  const setSearch = useCallback((value: string) => {
    setSearchState(value);
    setPage(1);
  }, []);
  const setCategoryFilter = useCallback((value: string) => {
    setCategoryFilterState(value);
    setPage(1);
  }, []);
  const setSort = useCallback((value: TDataDictionaryItemsSort) => {
    setSortState(value);
    setPage(1);
  }, []);
  const setPageSize = useCallback((value: number) => {
    setPageSizeState(value);
    setPage(1);
  }, []);

  const dragDisabledReason: "search" | "category" | "sort" | null = query
    ? "search"
    : categoryFilter !== CATEGORY_FILTER_ALL
      ? "category"
      : sort !== "manual"
        ? "sort"
        : null;
  const canDrag = canEdit && !isEditing && dragDisabledReason === null;

  /** 新增 / 批量新增后定位到该值所在页并短暂高亮；搜索词或分类筛选挡住它时先清掉 */
  const revealItem = useCallback(
    (item: TDataDictionaryItem) => {
      if (query && !item.label.toLowerCase().includes(query)) setSearchState("");
      const inCategory =
        categoryFilter === CATEGORY_FILTER_ALL ||
        (categoryFilter === CATEGORY_FILTER_UNCATEGORIZED ? !item.category_id : item.category_id === categoryFilter);
      if (!inCategory) setCategoryFilterState(CATEGORY_FILTER_ALL);
      setPendingRevealId(item.id);
    },
    [query, categoryFilter]
  );

  useEffect(() => {
    if (!pendingRevealId) return;
    const index = sorted.findIndex((item) => item.id === pendingRevealId);
    if (index === -1) return;
    setPage(Math.floor(index / pageSize) + 1);
    setHighlightId(pendingRevealId);
    setPendingRevealId(null);
  }, [pendingRevealId, sorted, pageSize]);

  useEffect(() => {
    if (!highlightId) return;
    const timer = setTimeout(() => setHighlightId(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlightId]);

  /**
   * 当页拖完后 splice 回整字典的顺序。前提是 canDrag：手动顺序且无搜索、无分类筛选时，当页正是整表按 sort_order 的连续切片，
   * reorderItem 需要的是整字典的完整有序列表（否则它的归一化兜底会破坏其它页）。
   */
  const toFullOrder = useCallback(
    (pageOrdered: TDataDictionaryItem[]) => {
      const full = [...items];
      full.splice(pageOffset, pageOrdered.length, ...pageOrdered);
      return full;
    },
    [items, pageOffset]
  );

  return {
    search,
    setSearch,
    categoryFilter,
    setCategoryFilter,
    sort,
    setSort,
    pageSize,
    setPageSize,
    page: currentPage,
    setPage,
    pageCount,
    total,
    pageOffset,
    pageItems,
    canDrag,
    dragDisabledReason,
    highlightId,
    revealItem,
    toFullOrder,
  };
};
