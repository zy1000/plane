/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { CaseService } from "@/services/qa/case.service";

const caseService = new CaseService();

const PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 300;

export type TTimesheetPickerCase = {
  id: string;
  name: string;
  code: string;
  product_id: string | null;
  product_name: string | null;
};

type TOptions = {
  workspaceSlug: string | undefined;
  projectId: string | undefined;
  /** 只看某个关联产品的用例；null = 全部 */
  productId: string | null;
  query: string;
  enabled: boolean;
};

const parseCases = (result: any): TTimesheetPickerCase[] => {
  const list = Array.isArray(result) ? result : (result?.data ?? result?.results ?? []);
  return list.map((c: any) => ({
    id: String(c.id),
    name: String(c.name || ""),
    code: String(c.code ?? "").trim(),
    product_id: c.product_id ? String(c.product_id) : null,
    product_name: c.product_name ?? null,
  }));
};

/**
 * 工时「选择任务」右侧的测试用例列表：项目用例池（项目已关联产品的用例库），支持按产品筛选、搜索、滚动加载。
 * productCounts 是不含产品筛选的各产品条数，给产品胶囊上的数字用。
 */
export const useTimesheetPickerCases = ({ workspaceSlug, projectId, productId, query, enabled }: TOptions) => {
  const [items, setItems] = useState<TTimesheetPickerCase[]>([]);
  const [productCounts, setProductCounts] = useState<Record<string, number>>({});
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  const buildParams = useCallback(
    (nextPage: number) => ({
      project_id: projectId,
      page: nextPage,
      page_size: PAGE_SIZE,
      with_product_counts: true,
      ...(query.trim() ? { name__icontains: query.trim() } : {}),
      ...(productId ? { repository_product_id: productId } : {}),
    }),
    [projectId, productId, query]
  );

  useEffect(() => {
    if (!enabled || !workspaceSlug || !projectId) return;
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    setError(null);
    const timer = setTimeout(() => {
      caseService
        .getProjectCases(workspaceSlug, buildParams(1))
        .then((result) => {
          if (requestId !== requestIdRef.current) return;
          const list = parseCases(result);
          setItems(list);
          setPage(1);
          setTotalCount(result?.count ?? list.length);
          setProductCounts(result?.product_counts ?? {});
        })
        .catch(() => {
          if (requestId !== requestIdRef.current) return;
          setItems([]);
          setTotalCount(0);
          setProductCounts({});
          setError("加载测试用例失败");
        })
        .finally(() => {
          if (requestId === requestIdRef.current) setIsLoading(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [enabled, workspaceSlug, projectId, buildParams]);

  const hasMore = page * PAGE_SIZE < totalCount;

  const loadMore = useCallback(async () => {
    if (!workspaceSlug || !projectId || isLoading || isLoadingMore || !hasMore) return;
    const requestId = requestIdRef.current;
    const nextPage = page + 1;
    setIsLoadingMore(true);
    try {
      const result = await caseService.getProjectCases(workspaceSlug, buildParams(nextPage));
      if (requestId !== requestIdRef.current) return;
      const list = parseCases(result);
      setItems((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...list.filter((item) => !seen.has(item.id))];
      });
      setPage(nextPage);
    } catch {
      // 加载更多失败不清空已有列表，下次滚动到底会再试
    } finally {
      setIsLoadingMore(false);
    }
  }, [workspaceSlug, projectId, isLoading, isLoadingMore, hasMore, page, buildParams]);

  return { items, productCounts, totalCount, isLoading, isLoadingMore, error, hasMore, loadMore };
};
