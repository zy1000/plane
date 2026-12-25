/**
 * 「关联研发需求」表格弹窗的数据：查询条件 → 分页拉取（带总数）→ 跨页、跨筛选保留的选择。
 * 候选池 = 本项目「研发需求」页签里的需求（项目需求列表接口），不含已关闭的、已关联到对方的。
 * 弹窗关掉时整棵内容卸载，状态自然清空。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TProjectRequirement, TProjectRequirementFacets } from "@plane/types";
import useDebounce from "@/hooks/use-debounce";
import { RequirementService } from "@/services/requirement.service";

export const REQUIREMENT_PICKER_PAGE_SIZE = 50;

export type TRequirementPickerOrderBy = "priority" | "sequence_id" | "created_at" | "updated_at";
export type TRequirementPickerSort = { orderBy: TRequirementPickerOrderBy; order: "asc" | "desc" };

export type TRequirementPickerFilterKey = "productIds" | "statuses" | "priorities" | "assigneeIds";
export type TRequirementPickerFilters = Record<TRequirementPickerFilterKey, string[]>;

/** 排除哪一方已关联的行：工作项详情传 issueId，客户需求详情传 customerRequirementId */
export type TRequirementPickerExclude = { issueId?: string; customerRequirementId?: string };

const EMPTY_FILTERS: TRequirementPickerFilters = { productIds: [], statuses: [], priorities: [], assigneeIds: [] };

const requirementService = new RequirementService();

export const useRequirementPicker = (args: {
  workspaceSlug: string;
  projectId: string;
  exclude: TRequirementPickerExclude;
}) => {
  const { workspaceSlug, projectId, exclude } = args;
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<TRequirementPickerFilters>(EMPTY_FILTERS);
  const [sort, setSort] = useState<TRequirementPickerSort>({ orderBy: "priority", order: "desc" });
  /** 页码记在「哪组条件」下，条件一变自动回到第 1 页 */
  const [pageState, setPageState] = useState({ key: "", page: 1 });
  const [pageSize, setPageSizeState] = useState(REQUIREMENT_PICKER_PAGE_SIZE);

  const [rows, setRows] = useState<TProjectRequirement[]>([]);
  const [total, setTotal] = useState(0);
  const [products, setProducts] = useState<TProjectRequirementFacets["by_product"]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [selected, setSelected] = useState<Map<string, TProjectRequirement>>(() => new Map());

  const debouncedSearch: string = useDebounce(search.trim(), 400);
  const requestSeq = useRef(0);

  const baseParams = useMemo(() => {
    const csv = (values: string[]) => (values.length ? values.join(",") : undefined);
    return {
      search: debouncedSearch || undefined,
      searchIn: "id_title" as const,
      productId: csv(filters.productIds),
      status: csv(filters.statuses),
      priority: csv(filters.priorities),
      assigneeId: csv(filters.assigneeIds),
      excludeClosed: true,
      exclude_issue_id: exclude.issueId,
      exclude_customer_requirement_id: exclude.customerRequirementId,
      orderBy: sort.orderBy,
      order: sort.order,
    };
  }, [debouncedSearch, exclude.customerRequirementId, exclude.issueId, filters, sort]);
  const queryKey = useMemo(() => JSON.stringify(baseParams), [baseParams]);
  const page = pageState.key === queryKey ? pageState.page : 1;
  const setPage = useCallback((next: number) => setPageState({ key: queryKey, page: next }), [queryKey]);
  const setPageSize = useCallback(
    (nextSize: number) => {
      setPageSizeState(nextSize);
      setPageState({ key: queryKey, page: 1 });
    },
    [queryKey]
  );

  useEffect(() => {
    const seq = ++requestSeq.current;
    setIsLoading(true);
    setHasError(false);
    requirementService
      .listProjectRequirements(workspaceSlug, projectId, {
        ...baseParams,
        perPage: pageSize,
        cursor: `${pageSize}:${page - 1}:0`,
      })
      .then((response) => {
        if (seq !== requestSeq.current) return;
        setRows(response.results ?? []);
        setTotal(response.total_results ?? response.total_count ?? 0);
        // 产品筛选的选项：分面里「本项目关联的产品」，不随筛选变化
        const byProduct = response.extra_stats?.by_product;
        if (byProduct?.length) setProducts(byProduct);
      })
      .catch(() => {
        if (seq !== requestSeq.current) return;
        setRows([]);
        setTotal(0);
        setHasError(true);
      })
      .finally(() => {
        if (seq === requestSeq.current) setIsLoading(false);
      });
  }, [baseParams, page, pageSize, projectId, workspaceSlug]);

  const isSelected = useCallback((id: string) => selected.has(id), [selected]);

  const toggleRow = useCallback((row: TProjectRequirement) => {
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

  const setFilter = useCallback((key: TRequirementPickerFilterKey, value: string[]) => {
    setFilters((current) => ({ ...current, [key]: value }));
  }, []);
  const clearFilters = useCallback(() => setFilters(EMPTY_FILTERS), []);
  const hasFilters = Object.values(filters).some((values) => values.length > 0);

  /** 点列头：同一列切换方向，换列从降序开始 */
  const toggleSortColumn = useCallback((orderBy: TRequirementPickerOrderBy) => {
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
    pageSize,
    setPageSize,
    rows,
    total,
    products,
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

export type TRequirementPicker = ReturnType<typeof useRequirementPicker>;
