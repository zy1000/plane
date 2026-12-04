/**
 * 「关联客户需求」表格弹窗的数据。客户需求列表本来就是全量返回、前端筛选分页（同列表页），
 * 这里一次拉本项目的客户需求、模块树和字典，筛选 / 排序 / 分页都在本地做。
 * 候选 = 本项目未关闭、且还没关联到对方（excludeIds）的客户需求。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { TDataDictionaryItem, TRequirementModule } from "@plane/types";
import useDebounce from "@/hooks/use-debounce";
import { CustomerRequirementService } from "@/services/customer-requirement.service";
import type { TCustomerRequirement } from "@/types/customer-requirement";

export const CUSTOMER_REQUIREMENT_PICKER_PAGE_SIZE = 50;

export type TCustomerRequirementPickerOrderBy = "sequence_id" | "created_at" | "updated_at";
export type TCustomerRequirementPickerSort = { orderBy: TCustomerRequirementPickerOrderBy; order: "asc" | "desc" };

export type TCustomerRequirementPickerFilterKey = "moduleIds" | "statuses" | "reviews" | "priorityIds" | "ownerIds";
export type TCustomerRequirementPickerFilters = Record<TCustomerRequirementPickerFilterKey, string[]>;

const EMPTY_FILTERS: TCustomerRequirementPickerFilters = {
  moduleIds: [],
  statuses: [],
  reviews: [],
  priorityIds: [],
  ownerIds: [],
};

const service = new CustomerRequirementService();

/** 模块树拍平成「id → 带路径的名字」，下拉和列里都用路径，同名子模块分得清 */
const flattenModules = (modules: TRequirementModule[], prefix = ""): { id: string; name: string }[] =>
  modules.flatMap((module) => {
    const name = prefix ? `${prefix} / ${module.name}` : module.name;
    return [{ id: module.id, name }, ...flattenModules(module.children ?? [], name)];
  });

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const useCustomerRequirementPicker = (args: {
  workspaceSlug: string;
  projectId: string;
  excludeIds: string[];
}) => {
  const { workspaceSlug, projectId, excludeIds } = args;
  const [all, setAll] = useState<TCustomerRequirement[]>([]);
  const [modules, setModules] = useState<{ id: string; name: string }[]>([]);
  const [priorityItems, setPriorityItems] = useState<TDataDictionaryItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);

  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<TCustomerRequirementPickerFilters>(EMPTY_FILTERS);
  const [sort, setSort] = useState<TCustomerRequirementPickerSort>({ orderBy: "created_at", order: "desc" });
  const [pageState, setPageState] = useState({ key: "", page: 1 });
  const [selected, setSelected] = useState<Map<string, TCustomerRequirement>>(() => new Map());
  const debouncedSearch: string = useDebounce(search.trim(), 250);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setHasError(false);
    Promise.all([
      service.list(workspaceSlug, projectId),
      service.listModules(workspaceSlug, projectId).catch(() => null),
      service.options(workspaceSlug, projectId).catch(() => null),
    ])
      .then(([rows, tree, options]) => {
        if (cancelled) return;
        setAll(rows);
        setModules(flattenModules(tree?.modules ?? []));
        setPriorityItems(options?.priority?.items ?? []);
      })
      .catch(() => {
        if (!cancelled) setHasError(true);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, workspaceSlug]);

  const excluded = useMemo(() => new Set(excludeIds), [excludeIds]);
  const moduleNameById = useMemo(() => new Map(modules.map((module) => [module.id, module.name])), [modules]);

  const matching = useMemo(() => {
    const query = debouncedSearch.toLowerCase();
    const has = (values: string[], value: string | null) => values.length === 0 || (!!value && values.includes(value));
    const rows = all.filter(
      (row) =>
        row.status !== "closed" &&
        !excluded.has(row.id) &&
        (!query || row.code.toLowerCase().includes(query) || row.title.toLowerCase().includes(query)) &&
        has(filters.moduleIds, row.module_id) &&
        has(filters.statuses, row.status) &&
        has(filters.reviews, row.review_status) &&
        has(filters.priorityIds, row.priority_id) &&
        has(filters.ownerIds, row.owner_id)
    );
    const key = sort.orderBy === "sequence_id" ? "code" : sort.orderBy;
    const direction = sort.order === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => compare(a[key], b[key]) * direction);
  }, [all, debouncedSearch, excluded, filters, sort]);

  const queryKey = JSON.stringify([debouncedSearch, filters, sort]);
  const page = pageState.key === queryKey ? pageState.page : 1;
  const setPage = useCallback((next: number) => setPageState({ key: queryKey, page: next }), [queryKey]);
  const rows = useMemo(
    () =>
      matching.slice((page - 1) * CUSTOMER_REQUIREMENT_PICKER_PAGE_SIZE, page * CUSTOMER_REQUIREMENT_PICKER_PAGE_SIZE),
    [matching, page]
  );

  const isSelected = useCallback((id: string) => selected.has(id), [selected]);
  const toggleRow = useCallback((row: TCustomerRequirement) => {
    setSelected((current) => {
      const next = new Map(current);
      if (next.has(row.id)) next.delete(row.id);
      else next.set(row.id, row);
      return next;
    });
  }, []);
  const pageSelection: "none" | "some" | "all" = useMemo(() => {
    const count = rows.filter((row) => selected.has(row.id)).length;
    if (count === 0) return "none";
    return count === rows.length ? "all" : "some";
  }, [rows, selected]);
  const togglePage = useCallback(() => {
    const removing = rows.length > 0 && rows.every((row) => selected.has(row.id));
    setSelected((current) => {
      const next = new Map(current);
      rows.forEach((row) => (removing ? next.delete(row.id) : next.set(row.id, row)));
      return next;
    });
  }, [rows, selected]);
  const clearSelection = useCallback(() => setSelected(new Map()), []);

  const setFilter = useCallback((key: TCustomerRequirementPickerFilterKey, value: string[]) => {
    setFilters((current) => ({ ...current, [key]: value }));
  }, []);
  const clearFilters = useCallback(() => setFilters(EMPTY_FILTERS), []);
  const hasFilters = Object.values(filters).some((values) => values.length > 0);
  const toggleSortColumn = useCallback((orderBy: TCustomerRequirementPickerOrderBy) => {
    setSort((current) =>
      current.orderBy === orderBy
        ? { orderBy, order: current.order === "desc" ? "asc" : "desc" }
        : { orderBy, order: "desc" }
    );
  }, []);
  const selectedRows = useMemo(() => Array.from(selected.values()), [selected]);

  return {
    search,
    setSearch,
    debouncedSearch,
    filters,
    setFilter,
    clearFilters,
    hasFilters,
    sort,
    setSort,
    toggleSortColumn,
    page,
    setPage,
    rows,
    total: matching.length,
    modules,
    moduleNameById,
    priorityItems,
    isLoading,
    hasError,
    selectedRows,
    selectedCount: selected.size,
    isSelected,
    toggleRow,
    pageSelection,
    togglePage,
    clearSelection,
  };
};

export type TCustomerRequirementPicker = ReturnType<typeof useCustomerRequirementPicker>;
