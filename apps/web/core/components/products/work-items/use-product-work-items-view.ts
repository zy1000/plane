/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSWRConfig } from "swr";
import type { TStateGroups, TWorkItemFilterExpression } from "@plane/types";
import { usePagedRecordNavigation } from "@/hooks/use-detail-record-navigation";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { getProductWorkItemsKey, useProductWorkItems } from "@/hooks/store/use-product-work-items";
import type { TDetailNavItem } from "@/lib/detail-nav-context";
import { ProductService } from "@/services/product.service";
import type { TProductWorkItem } from "@/types/product-work-items";
import { useProductWorkItemsFilter } from "./filters/use-product-work-items-filter";
import { useProductWorkItemsFiltersConfig } from "./filters/use-product-work-items-filters-config";
import { usePeekProjectPools } from "./use-peek-project-pools";

const DEFAULT_PER_PAGE = 20;
const productService = new ProductService();

const toProductWorkItemNav = (row: TProductWorkItem): TDetailNavItem => ({
  id: row.id,
  identifier: `${row.project_identifier}-${row.sequence_id}`,
  title: row.name,
  projectId: row.project_id,
});

const serializeExpression = (expression: TWorkItemFilterExpression) =>
  expression && Object.keys(expression).length > 0 ? JSON.stringify(expression) : undefined;

/**
 * 产品工作项页的视图状态：状态组 / 搜索 / 富筛选 / 分页 → 接口参数，
 * 以及点行开详情抽屉、抽屉关上后重拉本页（抽屉里改过的状态、负责人等要回显）。
 */
export const useProductWorkItemsView = ({ workspaceSlug, productId }: { workspaceSlug: string; productId: string }) => {
  const [stateGroup, setStateGroup] = useState<TStateGroups | null>(null);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<string | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(DEFAULT_PER_PAGE);

  const { data, isLoading, hasError, mutate } = useProductWorkItems({
    workspaceSlug: workspaceSlug || undefined,
    productId: productId || undefined,
    query: { page, per_page: perPage, state_group: stateGroup ?? undefined, search: search || undefined, filters },
  });

  const configs = useProductWorkItemsFiltersConfig({ workspaceSlug, productId, facets: data?.facets });
  const filter = useProductWorkItemsFilter({
    instanceKey: `${workspaceSlug}:${productId}`,
    configs,
    onExpressionChange: (expression) => {
      setFilters(serializeExpression(expression));
      setPage(1);
    },
  });

  // 换产品时回到初始视图
  useEffect(() => {
    setStateGroup(null);
    setSearch("");
    setFilters(undefined);
    setPage(1);
  }, [workspaceSlug, productId]);

  const selectStateGroup = useCallback((group: TStateGroups | null) => {
    setStateGroup(group);
    setPage(1);
  }, []);

  const changeSearch = useCallback((value: string) => {
    setSearch(value);
    setPage(1);
  }, []);

  const changePerPage = useCallback((value: number) => {
    setPerPage(value);
    setPage(1);
  }, []);

  const { peekIssue, setPeekIssue } = useIssueDetail();
  const openRow = useCallback(
    (row: TProductWorkItem) => setPeekIssue({ workspaceSlug, projectId: row.project_id, issueId: row.id }),
    [setPeekIssue, workspaceSlug]
  );

  const navItems = useMemo(() => (data?.results ?? []).map(toProductWorkItemNav), [data?.results]);
  const totalCount = data?.total ?? 0;

  const { mutate: globalMutate } = useSWRConfig();

  const loadTargetPage = useCallback(
    async (targetPage: number): Promise<TDetailNavItem[] | null> => {
      if (!workspaceSlug || !productId || targetPage < 1) return null;
      const nextQuery = {
        page: targetPage,
        per_page: perPage,
        state_group: stateGroup ?? undefined,
        search: search || undefined,
        filters,
      };
      const res = await productService.getWorkItems(workspaceSlug, productId, nextQuery);
      const nextKey = getProductWorkItemsKey(workspaceSlug, productId, nextQuery);
      if (nextKey) {
        await globalMutate(nextKey, res, { revalidate: false });
      }
      setPage(targetPage);
      return (res?.results ?? []).map(toProductWorkItemNav);
    },
    [filters, globalMutate, perPage, productId, search, stateGroup, workspaceSlug]
  );

  const recordNavigation = usePagedRecordNavigation({
    items: navItems,
    activeId: peekIssue?.issueId,
    totalCount,
    pageOffset: (page - 1) * perPage,
    hasPrevPage: page > 1,
    hasNextPage: page * perPage < totalCount,
    onLoadPrevPage: () => loadTargetPage(page - 1),
    onLoadNextPage: () => loadTargetPage(page + 1),
    onSelect: (item) => {
      if (!item.projectId) return;
      setPeekIssue({ workspaceSlug, projectId: item.projectId, issueId: item.id });
    },
  });

  usePeekProjectPools(workspaceSlug, peekIssue?.projectId);

  const wasPeekOpen = useRef(false);
  useEffect(() => {
    const isOpen = !!peekIssue;
    if (wasPeekOpen.current && !isOpen) void mutate();
    wasPeekOpen.current = isOpen;
  }, [peekIssue, mutate]);

  return {
    data,
    isLoading,
    hasError,
    retry: () => void mutate(),
    filter,
    stateGroup,
    selectStateGroup,
    search,
    changeSearch,
    page,
    setPage,
    perPage,
    changePerPage,
    hasQuery: !!search || !!filters,
    openRow,
    recordNavigation,
  };
};
