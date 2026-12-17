import { useCallback, useEffect, useState } from "react";
import type {
  TCreateRequirementModulePayload,
  TMoveRequirementModulePayload,
  TRequirementModule,
  TUpdateRequirementModulePayload,
} from "@plane/types";
import { CustomerRequirementService } from "@/services/customer-requirement.service";
import type { TBulkModuleItem } from "@/services/qa/module-bulk.types";

const service = new CustomerRequirementService();

/** 模块 id → 「父 / 子」路径，列表「模块」列与详情显示用 */
export const buildCustomerRequirementModulePathMap = (
  list: TRequirementModule[],
  parentPath = "",
  map = new Map<string, string>()
) => {
  for (const item of list) {
    const path = parentPath ? `${parentPath} / ${item.name}` : item.name;
    map.set(item.id, path);
    buildCustomerRequirementModulePathMap(item.children ?? [], path, map);
  }
  return map;
};

/** 模块 id → 它自己和全部后代的 id：选中父模块要能看到子模块下的需求 */
export const buildCustomerRequirementModuleSubtreeMap = (
  list: TRequirementModule[],
  map = new Map<string, Set<string>>()
) => {
  const collect = (node: TRequirementModule): Set<string> => {
    const ids = new Set<string>([node.id]);
    for (const child of node.children ?? []) collect(child).forEach((id) => ids.add(id));
    map.set(node.id, ids);
    return ids;
  };
  list.forEach(collect);
  return map;
};

/**
 * 项目下客户需求模块树的数据入口（客户需求视图左栏）。形状满足 `TModuleSidebarStore`，侧栏直接共用。
 *
 * 增删改后整树重拉 —— 树很轻（一次 GET 带回全部节点与计数），口径同 useCaseRepositoryModules。
 * 页面在新建 / 删除需求、改了需求的模块之后也应调 refresh() 让计数跟上。
 */
export const useCustomerRequirementModules = (workspaceSlug: string | undefined, projectId: string | undefined) => {
  const [modules, setModules] = useState<TRequirementModule[]>([]);
  const [total, setTotal] = useState(0);
  const [unassigned, setUnassigned] = useState(0);
  const [lockedByDevModeName, setLockedByDevModeName] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(Boolean(workspaceSlug && projectId));

  const refresh = useCallback(async () => {
    if (!workspaceSlug || !projectId) return;
    try {
      const response = await service.listModules(workspaceSlug, projectId);
      setModules(response.modules);
      setTotal(response.total);
      setUnassigned(response.unassigned);
      setLockedByDevModeName(response.locked_by_dev_mode_name ?? null);
    } finally {
      setIsLoading(false);
    }
  }, [workspaceSlug, projectId]);

  useEffect(() => {
    setIsLoading(Boolean(workspaceSlug && projectId));
    void refresh().catch(() => undefined);
  }, [refresh, workspaceSlug, projectId]);

  const requireScope = useCallback(() => {
    if (!workspaceSlug || !projectId) throw new Error("Missing workspace or project.");
    return { workspaceSlug, projectId };
  }, [workspaceSlug, projectId]);

  const createModule = useCallback(
    async (payload: TCreateRequirementModulePayload) => {
      const scope = requireScope();
      const response = await service.createModule(scope.workspaceSlug, scope.projectId, payload);
      await refresh();
      return response;
    },
    [requireScope, refresh]
  );

  const updateModule = useCallback(
    async (moduleId: string, payload: TUpdateRequirementModulePayload) => {
      const scope = requireScope();
      const response = await service.updateModule(scope.workspaceSlug, scope.projectId, moduleId, payload);
      await refresh();
      return response;
    },
    [requireScope, refresh]
  );

  /** 拖拽移动模块：换父级 / 同级排序，挂在上面的需求不变 */
  const moveModule = useCallback(
    async (payload: TMoveRequirementModulePayload) => {
      const scope = requireScope();
      const response = await service.moveModule(scope.workspaceSlug, scope.projectId, payload);
      await refresh();
      return response;
    },
    [requireScope, refresh]
  );

  /** 批量新建（缩进树）；parent 为 null = 一级 */
  const bulkCreateModules = useCallback(
    async (parent: string | null, items: TBulkModuleItem[]) => {
      const scope = requireScope();
      const response = await service.bulkCreateModules(scope.workspaceSlug, scope.projectId, { parent, items });
      await refresh();
      return response;
    },
    [requireScope, refresh]
  );

  /** 删除模块连带删子模块；模块下的需求不删，回到「未归类」 */
  const deleteModule = useCallback(
    async (moduleId: string) => {
      const scope = requireScope();
      await service.deleteModule(scope.workspaceSlug, scope.projectId, moduleId);
      await refresh();
    },
    [requireScope, refresh]
  );

  return {
    modules,
    total,
    unassigned,
    lockedByDevModeName,
    isLoading,
    refresh,
    createModule,
    bulkCreateModules,
    updateModule,
    moveModule,
    deleteModule,
  };
};

export type TCustomerRequirementModulesStore = ReturnType<typeof useCustomerRequirementModules>;
