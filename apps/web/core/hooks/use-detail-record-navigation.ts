import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TDetailNavItem } from "@/lib/detail-nav-context";
import { loadDetailNavContext, saveDetailNavContext } from "@/lib/detail-nav-context";
import type { TAdjacentRecordsResponse } from "@/services/adjacent-record.service";

export type TDetailNavDirection = "prev" | "next";

export type TDetailRecordNavController = {
  positionLabel?: string;
  prevItem: TDetailNavItem | null;
  nextItem: TDetailNavItem | null;
  hasPrev: boolean;
  hasNext: boolean;
  loadingDirection: TDetailNavDirection | null;
  onPrev: () => void;
  onNext: () => void;
  /** 点「独立页打开」前调用，把当前可见顺序带到独立详情页 */
  persistForFullPage?: (contextKey: string, mapHref?: (item: TDetailNavItem) => string) => void;
};

type TPagedNavigationOptions = {
  items: TDetailNavItem[];
  activeId: string | null | undefined;
  totalCount?: number;
  /** 当前页第一条在全部结果中的 0-based 偏移量，未分页传 0 */
  pageOffset?: number;
  hasPrevPage?: boolean;
  hasNextPage?: boolean;
  /** 加载上一页并返回上一页的新列表 */
  onLoadPrevPage?: () => Promise<TDetailNavItem[] | null | undefined>;
  /** 加载下一页并返回下一页（或合并后）的列表 */
  onLoadNextPage?: () => Promise<TDetailNavItem[] | null | undefined>;
  onSelect: (item: TDetailNavItem) => void;
};

/**
 * 列表 / 抽屉场景的统一上一条/下一条控制器：
 * - 页内直接按 items 顺序切换；
 * - 触及当前页首尾且存在上一页/下一页时自动加载并无缝切入；
 * - 同时兼容「游标换页」和「增量追加」两种分页模式。
 */
export function usePagedRecordNavigation(options: TPagedNavigationOptions): TDetailRecordNavController {
  const {
    items,
    activeId,
    totalCount,
    pageOffset = 0,
    hasPrevPage = false,
    hasNextPage = false,
    onLoadPrevPage,
    onLoadNextPage,
    onSelect,
  } = options;

  const [loadingDirection, setLoadingDirection] = useState<TDetailNavDirection | null>(null);
  const loadingRef = useRef(false);
  const mountedRef = useRef(true);
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const currentIndex = useMemo(() => {
    if (!activeId) return -1;
    return items.findIndex((item) => item.id === activeId);
  }, [activeId, items]);

  const inList = currentIndex >= 0;
  const prevItem = inList && currentIndex > 0 ? items[currentIndex - 1] : null;
  const nextItem = inList && currentIndex < items.length - 1 ? items[currentIndex + 1] : null;

  const canLoadPrev = inList && currentIndex === 0 && hasPrevPage && Boolean(onLoadPrevPage);
  const canLoadNext = inList && currentIndex === items.length - 1 && hasNextPage && Boolean(onLoadNextPage);

  const hasPrev = Boolean(prevItem || canLoadPrev);
  const hasNext = Boolean(nextItem || canLoadNext);

  const resolvedTotal = useMemo(() => {
    if (!inList) return undefined;
    if (typeof totalCount === "number" && totalCount > 0) {
      return Math.max(totalCount, pageOffset + items.length);
    }
    return pageOffset + items.length;
  }, [inList, items.length, pageOffset, totalCount]);

  const positionLabel = useMemo(() => {
    if (!inList || !resolvedTotal) return undefined;
    return `${pageOffset + currentIndex + 1}/${resolvedTotal}`;
  }, [currentIndex, inList, pageOffset, resolvedTotal]);

  const onPrev = useCallback(() => {
    if (loadingRef.current || !inList) return;
    if (prevItem) {
      onSelect(prevItem);
      return;
    }
    if (!canLoadPrev || !onLoadPrevPage) return;

    loadingRef.current = true;
    setLoadingDirection("prev");
    const originId = activeIdRef.current;
    void Promise.resolve(onLoadPrevPage())
      .then((loaded) => {
        if (!mountedRef.current || !loaded || loaded.length === 0) return;
        const originIdx = originId ? loaded.findIndex((item) => item.id === originId) : -1;
        const target = originIdx > 0 ? loaded[originIdx - 1] : loaded[loaded.length - 1];
        if (target && target.id !== originId) onSelect(target);
      })
      .finally(() => {
        loadingRef.current = false;
        if (mountedRef.current) setLoadingDirection(null);
      });
  }, [canLoadPrev, inList, onLoadPrevPage, onSelect, prevItem]);

  const onNext = useCallback(() => {
    if (loadingRef.current || !inList) return;
    if (nextItem) {
      onSelect(nextItem);
      return;
    }
    if (!canLoadNext || !onLoadNextPage) return;

    loadingRef.current = true;
    setLoadingDirection("next");
    const originId = activeIdRef.current;
    void Promise.resolve(onLoadNextPage())
      .then((loaded) => {
        if (!mountedRef.current || !loaded || loaded.length === 0) return;
        const originIdx = originId ? loaded.findIndex((item) => item.id === originId) : -1;
        const target =
          originIdx >= 0 ? (originIdx + 1 < loaded.length ? loaded[originIdx + 1] : null) : loaded[0];
        if (target && target.id !== originId) onSelect(target);
      })
      .finally(() => {
        loadingRef.current = false;
        if (mountedRef.current) setLoadingDirection(null);
      });
  }, [canLoadNext, inList, nextItem, onLoadNextPage, onSelect]);

  const persistForFullPage = useCallback(
    (contextKey: string, mapHref?: (item: TDetailNavItem) => string) => {
      if (items.length === 0) return;
      saveDetailNavContext({
        key: contextKey,
        items: mapHref ? items.map((item) => ({ ...item, href: item.href ?? mapHref(item) })) : items,
        totalCount: resolvedTotal,
        baseOffset: pageOffset,
      });
    },
    [items, pageOffset, resolvedTotal]
  );

  return useMemo(
    () => ({
      positionLabel,
      prevItem,
      nextItem,
      hasPrev,
      hasNext,
      loadingDirection,
      onPrev,
      onNext,
      persistForFullPage,
    }),
    [hasNext, hasPrev, loadingDirection, nextItem, onNext, onPrev, persistForFullPage, positionLabel, prevItem]
  );
}

type TStandaloneNavigationOptions = {
  contextKey: string | null | undefined;
  activeId: string | null | undefined;
  /** 直链进入或滑出暂存上下文边界时调用后端 adjacent 接口 */
  fetchAdjacent: () => Promise<TAdjacentRecordsResponse | null>;
  onSelect: (item: TDetailNavItem) => void;
  /** 默认 true；为 false 时不发请求 */
  enabled?: boolean;
};

/**
 * 独立全页详情的上一条/下一条控制器：
 * - 命中列表上下文时优先沿用原筛选顺序与位置计数；
 * - 未命中上下文（直链/通知/邮件）或滑出暂存页边界时，自动调用后端 adjacent 接口无缝接管。
 */
export function useStandaloneRecordNavigation(options: TStandaloneNavigationOptions): TDetailRecordNavController {
  const { contextKey, activeId, fetchAdjacent, onSelect, enabled = true } = options;

  const [adjacent, setAdjacent] = useState<TAdjacentRecordsResponse | null>(null);
  const fetchSeqRef = useRef(0);
  const fetchAdjacentRef = useRef(fetchAdjacent);
  fetchAdjacentRef.current = fetchAdjacent;

  const savedContext = useMemo(
    () => (enabled && activeId ? loadDetailNavContext(contextKey) : null),
    [activeId, contextKey, enabled]
  );

  const contextIndex = useMemo(() => {
    if (!savedContext || !activeId) return -1;
    return savedContext.items.findIndex((item) => item.id === activeId);
  }, [activeId, savedContext]);

  const inContext = contextIndex >= 0 && savedContext !== null;
  const ctxPrev = inContext && contextIndex > 0 ? savedContext.items[contextIndex - 1] : null;
  const ctxNext =
    inContext && contextIndex < savedContext.items.length - 1 ? savedContext.items[contextIndex + 1] : null;

  const baseOffset = savedContext?.baseOffset ?? 0;
  const ctxTotal = savedContext?.totalCount ?? savedContext?.items.length ?? 0;
  const atContextStartWithMore = inContext && contextIndex === 0 && baseOffset > 0;
  const atContextEndWithMore =
    inContext && contextIndex === savedContext.items.length - 1 && baseOffset + savedContext.items.length < ctxTotal;

  const needBackendAdjacent = Boolean(
    enabled && activeId && (!inContext || atContextStartWithMore || atContextEndWithMore)
  );

  useEffect(() => {
    if (!needBackendAdjacent || !activeId) {
      setAdjacent(null);
      return;
    }
    const seq = ++fetchSeqRef.current;
    setAdjacent(null);
    void fetchAdjacentRef
      .current()
      .then((res) => {
        if (fetchSeqRef.current !== seq) return;
        setAdjacent(res);
      })
      .catch(() => {
        if (fetchSeqRef.current !== seq) return;
        setAdjacent(null);
      });
  }, [activeId, contextKey, needBackendAdjacent]);

  const toNavItem = (item: TAdjacentRecordsResponse["prev"]): TDetailNavItem | null => {
    if (!item) return null;
    return {
      id: item.id,
      identifier: item.identifier,
      title: item.title,
      projectId: item.project_id,
      isArchived: item.is_archived,
    };
  };

  const prevItem = ctxPrev ?? (atContextStartWithMore || !inContext ? toNavItem(adjacent?.prev ?? null) : null);
  const nextItem = ctxNext ?? (atContextEndWithMore || !inContext ? toNavItem(adjacent?.next ?? null) : null);

  const positionLabel = useMemo(() => {
    if (!inContext || !ctxTotal) return undefined;
    return `${baseOffset + contextIndex + 1}/${ctxTotal}`;
  }, [baseOffset, contextIndex, ctxTotal, inContext]);

  const onPrev = useCallback(() => {
    if (prevItem) onSelect(prevItem);
  }, [onSelect, prevItem]);

  const onNext = useCallback(() => {
    if (nextItem) onSelect(nextItem);
  }, [nextItem, onSelect]);

  return useMemo(
    () => ({
      positionLabel,
      prevItem,
      nextItem,
      hasPrev: Boolean(prevItem),
      hasNext: Boolean(nextItem),
      loadingDirection: null,
      onPrev,
      onNext,
    }),
    [nextItem, onNext, onPrev, positionLabel, prevItem]
  );
}
