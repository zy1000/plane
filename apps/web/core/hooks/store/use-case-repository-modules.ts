import { useCallback, useEffect, useState } from "react";
import type {
  TCreateRequirementModulePayload,
  TMoveRequirementModulePayload,
  TUpdateRequirementModulePayload,
} from "@plane/types";
import type { TBulkModuleItem } from "@/services/qa/module-bulk.types";
import {
  RepositoryService,
  type TCaseRepositoryModule,
  type TCaseRepositoryModuleTreeResponse,
} from "@/services/qa/repository.service";

const repositoryService = new RepositoryService();

export type TRepositoryMeta = {
  id?: string;
  name?: string;
  /** depth=1：所属产品整行；集内产品看产品集的库时它是产品集 */
  product?: { id: string } | null;
  module_id?: string | null;
  case_count?: number;
  created_by?: { id: string; display_name?: string } | null;
};

// 跨页内存缓存：列表页 ↔ 库内页 / 库内下拉切换时首帧同步命中，后台静默 SWR 刷新，消除目录延迟与排版跳动
const moduleTreeCache = new Map<string, TCaseRepositoryModuleTreeResponse>();
const repositoryMetaCache = new Map<string, TRepositoryMeta>();

const MODULE_TREE_STORAGE_PREFIX = "qa:repo-modules:";
const REPO_META_STORAGE_PREFIX = "qa:repo-meta:";

const readSessionJson = <T,>(key: string): T | null => {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
};

const writeSessionJson = (key: string, value: unknown) => {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {}
};

export const getCachedRepositoryMeta = (repositoryId: string | null | undefined): TRepositoryMeta | null =>
  repositoryId ? (repositoryMetaCache.get(String(repositoryId)) ?? null) : null;

export const readStoredRepositoryMeta = (repositoryId: string | null | undefined): TRepositoryMeta | null => {
  if (!repositoryId) return null;
  const key = String(repositoryId);
  const stored = readSessionJson<TRepositoryMeta>(`${REPO_META_STORAGE_PREFIX}${key}`);
  if (stored) repositoryMetaCache.set(key, stored);
  return stored;
};

/** 将接口返回的用例库记录写入共享缓存（列表页、下拉切换器、实体栏共用） */
export const primeRepositoryMetaCache = (
  records: Array<TRepositoryMeta | null | undefined>,
  options: { persist?: boolean } = {}
) => {
  for (const record of records) {
    if (!record?.id) continue;
    const id = String(record.id);
    const meta: TRepositoryMeta = {
      id,
      name: record.name,
      product: record.product ? { id: String(record.product.id) } : record.product,
      module_id: record.module_id ?? null,
      case_count: record.case_count,
      created_by: record.created_by
        ? { id: String(record.created_by.id), display_name: record.created_by.display_name }
        : record.created_by,
    };
    repositoryMetaCache.set(id, meta);
    if (options.persist) writeSessionJson(`${REPO_META_STORAGE_PREFIX}${id}`, meta);
  }
};

/** 模块 id → 「父 / 子」路径，用例库的「所属模块」显示用 */
export const buildRepositoryModulePathMap = (
  list: TCaseRepositoryModule[],
  parentPath = "",
  map = new Map<string, string>()
) => {
  for (const item of list) {
    const path = parentPath ? `${parentPath} / ${item.name}` : item.name;
    map.set(item.id, path);
    buildRepositoryModulePathMap(item.children ?? [], path, map);
  }
  return map;
};

/** 从根到目标模块的有序路径（含自身）；找不到返回 null，供实体栏面包屑逐级返回 */
export const findRepositoryModuleAncestors = (
  list: TCaseRepositoryModule[],
  targetId: string | null | undefined,
  trail: Array<{ id: string; name: string }> = []
): Array<{ id: string; name: string }> | null => {
  if (!targetId) return null;
  for (const item of list) {
    const next = [...trail, { id: item.id, name: item.name }];
    if (item.id === targetId) return next;
    if (item.children?.length) {
      const hit = findRepositoryModuleAncestors(item.children, targetId, next);
      if (hit) return hit;
    }
  }
  return null;
};

/**
 * 产品下用例库模块树的数据入口（产品「测试用例」页左栏）。
 *
 * 增删改后整树重拉 —— 树很轻（一次 GET 带回全部节点与计数），口径同 useRequirementModules。
 * 页面在新建 / 编辑 / 删除用例库之后也应调 refresh() 让计数跟上。
 */
export const useCaseRepositoryModules = (workspaceSlug: string | undefined, productId: string | undefined) => {
  const scopeKey = workspaceSlug && productId ? `${workspaceSlug}:${productId}` : null;
  // 模块级内存缓存只在客户端请求后写入，SSR 与首屏水合时为空，SPA 页面切换时首帧同步命中
  const initialCached = scopeKey ? (moduleTreeCache.get(scopeKey) ?? null) : null;
  const [modules, setModules] = useState<TCaseRepositoryModule[]>(() => initialCached?.modules ?? []);
  const [total, setTotal] = useState(() => initialCached?.total ?? 0);
  const [unassigned, setUnassigned] = useState(() => initialCached?.unassigned ?? 0);
  const [caseTotal, setCaseTotal] = useState(() => initialCached?.case_total ?? 0);
  const [isLoading, setIsLoading] = useState(() => Boolean(scopeKey) && !initialCached);
  const [loadedScopeKey, setLoadedScopeKey] = useState<string | null>(() => (initialCached ? scopeKey : null));

  const applyTreePayload = useCallback((key: string, payload: TCaseRepositoryModuleTreeResponse) => {
    setModules(payload.modules);
    setTotal(payload.total);
    setUnassigned(payload.unassigned);
    setCaseTotal(payload.case_total ?? 0);
    setLoadedScopeKey(key);
    setIsLoading(false);
  }, []);

  const refresh = useCallback(async () => {
    if (!workspaceSlug || !productId) return;
    const currentScope = `${workspaceSlug}:${productId}`;
    try {
      const response = await repositoryService.listRepositoryModules(workspaceSlug, productId);
      moduleTreeCache.set(currentScope, response);
      writeSessionJson(`${MODULE_TREE_STORAGE_PREFIX}${currentScope}`, response);
      applyTreePayload(currentScope, response);
    } finally {
      setIsLoading(false);
    }
  }, [workspaceSlug, productId, applyTreePayload]);

  useEffect(() => {
    if (!scopeKey) return;
    const cached =
      moduleTreeCache.get(scopeKey) ??
      readSessionJson<TCaseRepositoryModuleTreeResponse>(`${MODULE_TREE_STORAGE_PREFIX}${scopeKey}`);
    if (cached) {
      moduleTreeCache.set(scopeKey, cached);
      applyTreePayload(scopeKey, cached);
    } else {
      setModules([]);
      setTotal(0);
      setUnassigned(0);
      setCaseTotal(0);
      setIsLoading(true);
    }
    void refresh().catch(() => undefined);
  }, [refresh, scopeKey, applyTreePayload]);

  const requireScope = useCallback(() => {
    if (!workspaceSlug || !productId) throw new Error("Missing workspace or product.");
    return { workspaceSlug, productId };
  }, [workspaceSlug, productId]);

  const createModule = useCallback(
    async (payload: TCreateRequirementModulePayload) => {
      const scope = requireScope();
      const response = await repositoryService.createRepositoryModule(scope.workspaceSlug, scope.productId, payload);
      await refresh();
      return response;
    },
    [requireScope, refresh]
  );

  const updateModule = useCallback(
    async (moduleId: string, payload: TUpdateRequirementModulePayload) => {
      const scope = requireScope();
      const response = await repositoryService.updateRepositoryModule(
        scope.workspaceSlug,
        scope.productId,
        moduleId,
        payload
      );
      await refresh();
      return response;
    },
    [requireScope, refresh]
  );

  /** 拖拽移动模块：换父级 / 同级排序，挂在上面的用例库不变 */
  const moveModule = useCallback(
    async (payload: TMoveRequirementModulePayload) => {
      const scope = requireScope();
      const response = await repositoryService.moveRepositoryModule(scope.workspaceSlug, scope.productId, payload);
      await refresh();
      return response;
    },
    [requireScope, refresh]
  );

  /** 批量新建（缩进树）；parent 为 null = 一级 */
  const bulkCreateModules = useCallback(
    async (parent: string | null, items: TBulkModuleItem[]) => {
      const scope = requireScope();
      const response = await repositoryService.bulkCreateRepositoryModules(scope.workspaceSlug, scope.productId, {
        parent,
        items,
      });
      await refresh();
      return response;
    },
    [requireScope, refresh]
  );

  /** 删除模块连带删子模块；模块下的用例库不删，回到「未归类」 */
  const deleteModule = useCallback(
    async (moduleId: string) => {
      const scope = requireScope();
      await repositoryService.deleteRepositoryModule(scope.workspaceSlug, scope.productId, moduleId);
      await refresh();
    },
    [requireScope, refresh]
  );

  return {
    modules,
    /** 产品下全部用例库数，「全部用例库」的计数 */
    total,
    /** 没挂模块的用例库数，「未归类」的计数 */
    unassigned,
    /** 产品下全部用例数 */
    caseTotal,
    isLoading,
    /** 当前 workspace + product 的模块树已成功加载，用于区分首屏/切产品时的空树 */
    hasLoaded: Boolean(scopeKey) && loadedScopeKey === scopeKey,
    refresh,
    createModule,
    bulkCreateModules,
    updateModule,
    moveModule,
    deleteModule,
  };
};

export type TCaseRepositoryModulesStore = ReturnType<typeof useCaseRepositoryModules>;
