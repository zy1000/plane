"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { prependUnassignedNode, type TModuleTreeNode } from "@/components/qa/module-tree";
import { CaseService } from "@/services/qa/case.service";

const caseService = new CaseService();

export type TScopeRepoModuleCacheEntry = {
  nodes: TModuleTreeNode[];
  total?: number;
  loading: boolean;
  loaded: boolean;
  error: boolean;
};

type TRawCaseModule = {
  id?: string | number;
  name?: string;
  case_count?: number;
  count?: number;
  total?: number;
  cases_count?: number;
  children?: TRawCaseModule[];
};

const buildCaseModuleTreeNodes = (
  rawModules: TRawCaseModule[],
  countsMap: Record<string, number>,
  unassignedCount: number
): TModuleTreeNode[] => {
  const build = (list: TRawCaseModule[]): TModuleTreeNode[] =>
    (Array.isArray(list) ? list : []).map((node) => {
      const id = String(node?.id ?? "");
      const mappedCount = countsMap[id];
      const fallbackCount = node?.case_count ?? node?.count ?? node?.total ?? node?.cases_count;
      const count =
        typeof mappedCount === "number"
          ? mappedCount
          : typeof fallbackCount === "number"
            ? fallbackCount
            : undefined;
      return {
        key: id,
        label: String(node?.name ?? "-"),
        count,
        children: build(node?.children ?? []),
      };
    });
  return prependUnassignedNode(build(rawModules), unassignedCount);
};

/**
 * 项目「测试用例」左栏多库并行展开时的模块树缓存：
 * - 非当前用例库点箭头展开时按需拉取模块与计数，不触发路由切换；
 * - 当前用例库加载/增删改模块后通过 syncCurrent 同步回缓存，切走或切回均不闪烁。
 */
export const useScopeRepositoryModules = (workspaceSlug: string) => {
  const [entries, setEntries] = useState<Record<string, TScopeRepoModuleCacheEntry>>({});
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  const workspaceRef = useRef(workspaceSlug);
  const inFlightRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (workspaceRef.current === workspaceSlug) return;
    workspaceRef.current = workspaceSlug;
    inFlightRef.current.clear();
    setEntries({});
  }, [workspaceSlug]);

  const loadRepository = useCallback(
    async (repositoryId: string, { silent = false }: { silent?: boolean } = {}) => {
      if (!workspaceSlug || !repositoryId) return;
      if (inFlightRef.current.has(repositoryId)) return;
      inFlightRef.current.add(repositoryId);

      const wsAtStart = workspaceSlug;
      if (!silent) {
        setEntries((prev) => {
          const existing = prev[repositoryId];
          return {
            ...prev,
            [repositoryId]: {
              nodes: existing?.nodes ?? [],
              total: existing?.total,
              loading: true,
              loaded: existing?.loaded ?? false,
              error: false,
            },
          };
        });
      }

      try {
        const [moduleData, countsResponse] = await Promise.all([
          caseService.getModules(wsAtStart, repositoryId),
          caseService.getModulesCount(wsAtStart, repositoryId),
        ]);
        if (workspaceRef.current !== wsAtStart) return;
        const { total = 0, none = 0, ...countsMap } = countsResponse ?? {};
        const nodes = buildCaseModuleTreeNodes(
          Array.isArray(moduleData) ? moduleData : [],
          countsMap as Record<string, number>,
          Number(none || 0)
        );
        setEntries((prev) => ({
          ...prev,
          [repositoryId]: {
            nodes,
            total: typeof total === "number" ? total : undefined,
            loading: false,
            loaded: true,
            error: false,
          },
        }));
      } catch {
        if (workspaceRef.current !== wsAtStart) return;
        setEntries((prev) => {
          const existing = prev[repositoryId];
          return {
            ...prev,
            [repositoryId]: {
              nodes: existing?.nodes ?? [],
              total: existing?.total,
              loading: false,
              loaded: existing?.loaded ?? false,
              error: true,
            },
          };
        });
      } finally {
        inFlightRef.current.delete(repositoryId);
      }
    },
    [workspaceSlug]
  );

  const ensureLoaded = useCallback(
    (repositoryId: string) => {
      const existing = entriesRef.current[repositoryId];
      if (existing && (existing.loaded || existing.loading) && !existing.error) return;
      void loadRepository(repositoryId);
    },
    [loadRepository]
  );

  const syncCurrent = useCallback((repositoryId: string, nodes: TModuleTreeNode[], total?: number) => {
    if (!repositoryId) return;
    setEntries((prev) => {
      const existing = prev[repositoryId];
      if (
        existing &&
        existing.loaded &&
        !existing.loading &&
        !existing.error &&
        existing.nodes === nodes &&
        existing.total === total
      ) {
        return prev;
      }
      return {
        ...prev,
        [repositoryId]: {
          nodes,
          total,
          loading: false,
          loaded: true,
          error: false,
        },
      };
    });
  }, []);

  const refreshLoaded = useCallback(
    (repositoryIds: string[], excludeRepositoryId?: string) => {
      for (const id of repositoryIds) {
        if (!id || id === excludeRepositoryId) continue;
        if (!entriesRef.current[id]?.loaded) continue;
        void loadRepository(id, { silent: true });
      }
    },
    [loadRepository]
  );

  /** 跨库移动模块后强制刷新指定库：已缓存的静默刷新，未缓存的直接拉取 */
  const reloadRepositories = useCallback(
    async (repositoryIds: string[], excludeRepositoryId?: string) => {
      const targets = Array.from(new Set(repositoryIds)).filter((id) => id && id !== excludeRepositoryId);
      await Promise.all(
        targets.map((id) => loadRepository(id, { silent: Boolean(entriesRef.current[id]?.loaded) }))
      );
    },
    [loadRepository]
  );

  return { entries, ensureLoaded, syncCurrent, refreshLoaded, reloadRepositories };
};

export type TScopeRepositoryModulesCache = ReturnType<typeof useScopeRepositoryModules>;
