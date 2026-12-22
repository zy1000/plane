import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ALL_ISSUES } from "@plane/constants";
import type { GroupByColumnTypes, TGroupedIssues, TSubGroupedIssues } from "@plane/types";
import { EIssuesStoreType } from "@plane/types";
import { generateWorkItemLink } from "@plane/utils";
import { getGroupByColumns } from "@/components/issues/issue-layouts/utils";
import type { TDetailNavDirection, TDetailRecordNavController } from "@/hooks/use-detail-record-navigation";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useIssues } from "@/hooks/store/use-issues";
import { useProject } from "@/hooks/store/use-project";
import { useIssuesActions } from "@/hooks/use-issues-actions";
import type { TDetailNavItem } from "@/lib/detail-nav-context";
import { saveDetailNavContext } from "@/lib/detail-nav-context";

type TOrderedIssueEntry = {
  id: string;
  groupId?: string;
  subGroupId?: string;
};

type TStoreOrderMeta = {
  entries: TOrderedIssueEntry[];
  totalCount: number;
};

function orderKeysWithColumns(keys: string[], columnIds?: string[]): string[] {
  if (!columnIds || columnIds.length === 0) return keys;
  const keySet = new Set(keys);
  const ordered: string[] = [];
  for (const colId of columnIds) {
    if (keySet.has(colId)) {
      ordered.push(colId);
      keySet.delete(colId);
    }
  }
  for (const rest of keys) {
    if (keySet.has(rest)) ordered.push(rest);
  }
  return ordered;
}

function extractOrderedEntries(
  groupedIssueIds: TGroupedIssues | TSubGroupedIssues | undefined,
  groupBy: GroupByColumnTypes | null | undefined,
  subGroupBy: GroupByColumnTypes | null | undefined,
  isWorkspaceLevel: boolean,
  projectId: string | undefined,
  getGroupIssueCount: (groupId: string | undefined, subGroupId: string | undefined, isSubGroupCumulative: boolean) => number | undefined
): TStoreOrderMeta {
  if (!groupedIssueIds || typeof groupedIssueIds !== "object") {
    return { entries: [], totalCount: 0 };
  }

  // 平铺列表（无分组 / 表格 / 甘特 / 全局视图）
  const flat = (groupedIssueIds as TGroupedIssues)[ALL_ISSUES];
  if (Array.isArray(flat)) {
    const seen = new Set<string>();
    const entries: TOrderedIssueEntry[] = [];
    for (const id of flat) {
      if (!seen.has(id)) {
        seen.add(id);
        entries.push({ id });
      }
    }
    const count = getGroupIssueCount(undefined, undefined, false);
    return {
      entries,
      totalCount: typeof count === "number" && count > 0 ? Math.max(count, entries.length) : entries.length,
    };
  }

  const rawGroupKeys = Object.keys(groupedIssueIds);
  if (rawGroupKeys.length === 0) return { entries: [], totalCount: 0 };

  let groupColumnIds: string[] | undefined;
  let subGroupColumnIds: string[] | undefined;
  try {
    if (groupBy) {
      groupColumnIds = getGroupByColumns({
        groupBy,
        includeNone: true,
        isWorkspaceLevel,
        projectId,
      })?.map((c) => c.id);
    }
    if (subGroupBy) {
      subGroupColumnIds = getGroupByColumns({
        groupBy: subGroupBy,
        includeNone: true,
        isWorkspaceLevel,
        projectId,
      })?.map((c) => c.id);
    }
  } catch {
    // 某些非项目上下文下读不到项目列元数据，退回 groupedIssueIds 自身顺序
  }

  const orderedGroupKeys = orderKeysWithColumns(rawGroupKeys, groupColumnIds);
  const seen = new Set<string>();
  const entries: TOrderedIssueEntry[] = [];
  let sumCount = 0;
  let duplicateCount = 0;

  for (const groupId of orderedGroupKeys) {
    const val = (groupedIssueIds as Record<string, unknown>)[groupId];
    if (Array.isArray(val)) {
      const c = getGroupIssueCount(groupId, undefined, false);
      sumCount += typeof c === "number" && c > 0 ? c : val.length;
      for (const id of val) {
        if (typeof id !== "string") continue;
        if (!seen.has(id)) {
          seen.add(id);
          entries.push({ id, groupId });
        } else {
          duplicateCount += 1;
        }
      }
    } else if (val && typeof val === "object") {
      const subMap = val as Record<string, string[]>;
      const orderedSubKeys = orderKeysWithColumns(Object.keys(subMap), subGroupColumnIds);
      for (const subGroupId of orderedSubKeys) {
        const subIds = subMap[subGroupId];
        if (!Array.isArray(subIds)) continue;
        const c = getGroupIssueCount(groupId, subGroupId, false);
        sumCount += typeof c === "number" && c > 0 ? c : subIds.length;
        for (const id of subIds) {
          if (typeof id !== "string") continue;
          if (!seen.has(id)) {
            seen.add(id);
            entries.push({ id, groupId, subGroupId });
          } else {
            duplicateCount += 1;
          }
        }
      }
    }
  }

  return {
    entries,
    totalCount: Math.max(sumCount - duplicateCount, entries.length),
  };
}

/**
 * 为走 BaseIssuesStore 的工作项抽屉（项目工作项、缺陷、阶段、迭代、发布、模块、视图、归档、全局视图）
 * 提供基于当前筛选/排序/分组的上一条/下一条切换与分页自动续拉能力。
 */
export function useStoreIssuePeekNavigation(params: {
  storeType: EIssuesStoreType;
  workspaceSlug: string | undefined;
  projectId: string | undefined;
  activeIssueId: string | undefined;
  isArchived?: boolean;
  disabled?: boolean;
}): TDetailRecordNavController | null {
  const { storeType, workspaceSlug, projectId, activeIssueId, isArchived = false, disabled = false } = params;

  const { issues, issuesFilter } = useIssues(storeType);
  const { fetchNextIssues } = useIssuesActions(storeType);
  const {
    setPeekIssue,
    issue: { getIssueById },
  } = useIssueDetail();
  const { getProjectIdentifierById } = useProject();

  const [loadingDirection, setLoadingDirection] = useState<TDetailNavDirection | null>(null);
  const loadingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isWorkspaceLevel = storeType === EIssuesStoreType.GLOBAL || storeType === EIssuesStoreType.PROFILE;
  const displayFilters = issuesFilter?.issueFilters?.displayFilters;
  const groupBy = (displayFilters?.group_by ?? null) as GroupByColumnTypes | null;
  const subGroupBy = (displayFilters?.sub_group_by ?? null) as GroupByColumnTypes | null;

  const readStoreMeta = useCallback((): TStoreOrderMeta => {
    if (disabled || !issues) return { entries: [], totalCount: 0 };
    return extractOrderedEntries(
      issues.groupedIssueIds,
      groupBy,
      subGroupBy,
      isWorkspaceLevel,
      projectId,
      (g, sg, cum) => issues.getGroupIssueCount(g, sg, cum)
    );
  }, [disabled, groupBy, isWorkspaceLevel, issues, projectId, subGroupBy]);

  // 注意：本 hook 在 observer 组件内调用，直接读取 MobX observable `issues.groupedIssueIds` 建立响应式依赖
  const { entries, totalCount } = readStoreMeta();

  const currentIndex = useMemo(() => {
    if (disabled || !activeIssueId) return -1;
    return entries.findIndex((entry) => entry.id === activeIssueId);
  }, [activeIssueId, disabled, entries]);

  const inList = currentIndex >= 0;

  const toNavItem = useCallback(
    (entry: TOrderedIssueEntry | undefined): TDetailNavItem | null => {
      if (!entry) return null;
      const issue = getIssueById(entry.id);
      const itemProjectId = issue?.project_id ?? projectId;
      const projIdentifier = itemProjectId ? getProjectIdentifierById(itemProjectId) : undefined;
      const identifier =
        projIdentifier && issue?.sequence_id !== undefined ? `${projIdentifier}-${issue.sequence_id}` : undefined;
      return {
        id: entry.id,
        identifier,
        title: issue?.name,
        projectId: itemProjectId,
        isArchived: Boolean(issue?.archived_at) || isArchived,
      };
    },
    [getIssueById, getProjectIdentifierById, isArchived, projectId]
  );

  const hasMoreForEntry = useCallback(
    (entry: TOrderedIssueEntry | undefined): boolean => {
      if (!entry || !issues) return false;
      const pagination = issues.getPaginationData(entry.groupId, entry.subGroupId);
      if (pagination) return Boolean(pagination.nextPageResults);
      // 分组首屏未写入单组 pagination 对象时，按该组原始已加载数量与该组总数比较判断（避免多值分组去重导致误判）
      const groupTotal = issues.getGroupIssueCount(entry.groupId, entry.subGroupId, false) ?? 0;
      const grouped = issues.groupedIssueIds;
      if (!entry.groupId) {
        const flat = (grouped as TGroupedIssues | undefined)?.[ALL_ISSUES];
        const rawLoaded = Array.isArray(flat) ? flat.length : entries.length;
        return rawLoaded < groupTotal;
      }
      const groupBucket = (grouped as Record<string, unknown> | undefined)?.[entry.groupId];
      let rawLoadedInGroup = 0;
      if (Array.isArray(groupBucket)) {
        rawLoadedInGroup = groupBucket.length;
      } else if (entry.subGroupId && groupBucket && typeof groupBucket === "object") {
        const subBucket = (groupBucket as Record<string, unknown>)[entry.subGroupId];
        if (Array.isArray(subBucket)) rawLoadedInGroup = subBucket.length;
      }
      return rawLoadedInGroup < groupTotal;
    },
    [entries, issues]
  );

  const isLastInOwnGroup = useCallback(
    (idx: number): boolean => {
      const cur = entries[idx];
      if (!cur) return false;
      const next = entries[idx + 1];
      if (!next) return true;
      return next.groupId !== cur.groupId || next.subGroupId !== cur.subGroupId;
    },
    [entries]
  );

  const currentEntry = inList ? entries[currentIndex] : undefined;
  const needLoadMoreBeforeNext =
    inList && isLastInOwnGroup(currentIndex) && hasMoreForEntry(currentEntry);

  const prevItem = inList && currentIndex > 0 ? toNavItem(entries[currentIndex - 1]) : null;
  const nextItem =
    inList && !needLoadMoreBeforeNext && currentIndex < entries.length - 1
      ? toNavItem(entries[currentIndex + 1])
      : null;

  const hasPrev = Boolean(prevItem);
  const hasNext = Boolean(nextItem || needLoadMoreBeforeNext);

  const selectEntry = useCallback(
    (target: TDetailNavItem) => {
      if (!workspaceSlug) return;
      const targetProjectId = target.projectId || projectId;
      if (!targetProjectId) return;
      setPeekIssue({
        workspaceSlug,
        projectId: targetProjectId,
        issueId: target.id,
        isArchived: target.isArchived,
      });
    },
    [projectId, setPeekIssue, workspaceSlug]
  );

  const onPrev = useCallback(() => {
    if (loadingRef.current || !prevItem) return;
    selectEntry(prevItem);
  }, [prevItem, selectEntry]);

  const onNext = useCallback(() => {
    if (loadingRef.current || !inList) return;
    if (!needLoadMoreBeforeNext && nextItem) {
      selectEntry(nextItem);
      return;
    }
    if (!needLoadMoreBeforeNext || !currentEntry) return;

    loadingRef.current = true;
    setLoadingDirection("next");
    const originId = currentEntry.id;
    const { groupId, subGroupId } = currentEntry;

    void Promise.resolve(fetchNextIssues(groupId, subGroupId))
      .then(() => {
        if (!mountedRef.current) return;
        const fresh = readStoreMeta();
        const originIdx = fresh.entries.findIndex((e) => e.id === originId);
        const nextEntry = originIdx >= 0 ? fresh.entries[originIdx + 1] : undefined;
        const navItem = toNavItem(nextEntry);
        if (navItem && navItem.id !== originId) {
          selectEntry(navItem);
        }
      })
      .finally(() => {
        loadingRef.current = false;
        if (mountedRef.current) setLoadingDirection(null);
      });
  }, [currentEntry, fetchNextIssues, inList, needLoadMoreBeforeNext, nextItem, readStoreMeta, selectEntry, toNavItem]);

  const persistForFullPage = useCallback(
    (contextKey: string) => {
      if (!workspaceSlug || entries.length === 0) return;
      const items: TDetailNavItem[] = entries
        .map((entry) => {
          const base = toNavItem(entry);
          if (!base) return null;
          const issue = getIssueById(entry.id);
          const itemProjectId = base.projectId ?? projectId;
          const projIdentifier = itemProjectId ? getProjectIdentifierById(itemProjectId) : undefined;
          const href = generateWorkItemLink({
            workspaceSlug,
            projectId: itemProjectId,
            issueId: entry.id,
            projectIdentifier: projIdentifier,
            sequenceId: issue?.sequence_id,
            isArchived: base.isArchived,
          });
          return { ...base, href };
        })
        .filter((x): x is TDetailNavItem => x !== null);

      saveDetailNavContext({
        key: contextKey,
        items,
        totalCount,
        baseOffset: 0,
      });
    },
    [entries, getIssueById, getProjectIdentifierById, projectId, toNavItem, totalCount, workspaceSlug]
  );

  if (disabled || !inList) return null;

  return {
    positionLabel: totalCount > 0 ? `${currentIndex + 1}/${totalCount}` : undefined,
    prevItem,
    nextItem,
    hasPrev,
    hasNext,
    loadingDirection,
    onPrev,
    onNext,
    persistForFullPage,
  };
}
