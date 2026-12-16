/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { TimesheetService, type TTimesheetIssuePickerRow } from "@/services/issue/timesheet.service";

const timesheetService = new TimesheetService();

const PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 300;

export type TTimesheetPickerIssueScope = "mine" | "all";

type TOptions = {
  workspaceSlug: string | undefined;
  projectId: string | undefined;
  scope: TTimesheetPickerIssueScope;
  /** 只看某个工作项类型；null = 全部 */
  typeId: string | null;
  query: string;
  enabled: boolean;
};

/**
 * 工时「选择任务」右侧的工作项列表：按项目取，支持 与我相关 / 全部、类型筛选、搜索、滚动加载。
 * typeCounts 是不含类型筛选的各类型条数，给类型胶囊上的数字用。
 */
export const useTimesheetPickerIssues = ({ workspaceSlug, projectId, scope, typeId, query, enabled }: TOptions) => {
  const [items, setItems] = useState<TTimesheetIssuePickerRow[]>([]);
  const [typeCounts, setTypeCounts] = useState<Record<string, number>>({});
  const [totalCount, setTotalCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const requestIdRef = useRef(0);

  const buildParams = useCallback(
    (offset: number) => ({
      ...(query.trim() ? { search: query.trim() } : {}),
      ...(scope === "mine" ? { my_work_items: true } : {}),
      ...(typeId ? { type_ids: typeId } : {}),
      limit: PAGE_SIZE,
      offset,
    }),
    [query, scope, typeId]
  );

  useEffect(() => {
    if (!enabled || !workspaceSlug || !projectId) return;
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    setError(null);
    const timer = setTimeout(() => {
      timesheetService
        .issuePickerSearch(workspaceSlug, projectId, buildParams(0))
        .then((response) => {
          if (requestId !== requestIdRef.current) return;
          setItems(response?.results ?? []);
          setTotalCount(response?.total_count ?? 0);
          setTypeCounts(response?.type_counts ?? {});
        })
        .catch(() => {
          if (requestId !== requestIdRef.current) return;
          setItems([]);
          setTotalCount(0);
          setTypeCounts({});
          setError("加载工作项失败");
        })
        .finally(() => {
          if (requestId === requestIdRef.current) setIsLoading(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [enabled, workspaceSlug, projectId, buildParams, reloadKey]);

  const hasMore = items.length < totalCount;

  const loadMore = useCallback(async () => {
    if (!workspaceSlug || !projectId || isLoading || isLoadingMore || !hasMore) return;
    const requestId = requestIdRef.current;
    setIsLoadingMore(true);
    try {
      const response = await timesheetService.issuePickerSearch(workspaceSlug, projectId, buildParams(items.length));
      if (requestId !== requestIdRef.current) return;
      setItems((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...(response?.results ?? []).filter((item) => !seen.has(item.id))];
      });
    } catch {
      // 加载更多失败不清空已有列表，下次滚动到底会再试
    } finally {
      setIsLoadingMore(false);
    }
  }, [workspaceSlug, projectId, isLoading, isLoadingMore, hasMore, buildParams, items.length]);

  /** 新建工作项后重新拉第一页（新建的按创建时间排在最前） */
  const reload = useCallback(() => setReloadKey((key) => key + 1), []);

  return { items, typeCounts, totalCount, isLoading, isLoadingMore, error, hasMore, loadMore, reload };
};
