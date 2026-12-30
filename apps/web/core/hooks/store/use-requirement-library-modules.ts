import { useCallback, useEffect, useState } from "react";
import type {
  TCreateRequirementModulePayload,
  TMoveRequirementModulePayload,
  TUpdateRequirementModulePayload,
} from "@plane/types";
import type { TBulkDeleteModuleResult, TBulkModuleItem } from "@/services/qa/module-bulk.types";
import { RequirementService, type TRequirementLibraryModule } from "@/services/requirement.service";

const requirementService = new RequirementService();

/** 模块 id → 「父 / 子」路径，标准库「所属模块」列与弹窗显示用 */
export const buildLibraryModulePathMap = (
  list: TRequirementLibraryModule[],
  parentPath = "",
  map = new Map<string, string>()
) => {
  for (const item of list) {
    const path = parentPath ? `${parentPath} / ${item.name}` : item.name;
    map.set(item.id, path);
    buildLibraryModulePathMap(item.children ?? [], path, map);
  }
  return map;
};

/** 模块 id → 自身 + 全部后代 id，按模块过滤标准库时选中父模块要能看到子模块下的库 */
export const collectLibraryModuleSubtreeIds = (list: TRequirementLibraryModule[], moduleId: string) => {
  const find = (nodes: TRequirementLibraryModule[]): TRequirementLibraryModule | null => {
    for (const node of nodes) {
      if (node.id === moduleId) return node;
      const hit = find(node.children ?? []);
      if (hit) return hit;
    }
    return null;
  };
  const ids = new Set<string>();
  const walk = (node: TRequirementLibraryModule) => {
    ids.add(node.id);
    (node.children ?? []).forEach(walk);
  };
  const root = find(list);
  if (root) walk(root);
  return ids;
};

/**
 * 工作区标准库模块树的数据入口（模板中心「标准需求库」页左栏 + 新建 / 编辑弹窗的「所属模块」）。
 *
 * 增删改后整树重拉 —— 树很轻（一次 GET 带回全部节点与计数），口径同 useCaseRepositoryModules。
 * 新建 / 编辑 / 删除标准库之后也要调 refresh() 让计数跟上。
 */
export const useRequirementLibraryModules = (workspaceSlug: string | undefined) => {
  const [modules, setModules] = useState<TRequirementLibraryModule[]>([]);
  const [total, setTotal] = useState(0);
  const [unassigned, setUnassigned] = useState(0);
  const [isLoading, setIsLoading] = useState(Boolean(workspaceSlug));

  const refresh = useCallback(async () => {
    if (!workspaceSlug) return;
    try {
      const response = await requirementService.listLibraryModules(workspaceSlug);
      setModules(response.modules);
      setTotal(response.total);
      setUnassigned(response.unassigned);
    } finally {
      setIsLoading(false);
    }
  }, [workspaceSlug]);

  useEffect(() => {
    setIsLoading(Boolean(workspaceSlug));
    void refresh().catch(() => undefined);
  }, [refresh, workspaceSlug]);

  const requireSlug = useCallback(() => {
    if (!workspaceSlug) throw new Error("Missing workspace.");
    return workspaceSlug;
  }, [workspaceSlug]);

  const createModule = useCallback(
    async (payload: TCreateRequirementModulePayload) => {
      const response = await requirementService.createLibraryModule(requireSlug(), payload);
      await refresh();
      return response;
    },
    [requireSlug, refresh]
  );

  const updateModule = useCallback(
    async (moduleId: string, payload: TUpdateRequirementModulePayload) => {
      const response = await requirementService.updateLibraryModule(requireSlug(), moduleId, payload);
      await refresh();
      return response;
    },
    [requireSlug, refresh]
  );

  /** 拖拽移动模块：换父级 / 同级排序，挂在上面的标准库不变 */
  const moveModule = useCallback(
    async (payload: TMoveRequirementModulePayload) => {
      const response = await requirementService.moveLibraryModule(requireSlug(), payload);
      await refresh();
      return response;
    },
    [requireSlug, refresh]
  );

  /** 批量新建（缩进树）；parent 为 null = 一级 */
  const bulkCreateModules = useCallback(
    async (parent: string | null, items: TBulkModuleItem[]) => {
      const response = await requirementService.bulkCreateLibraryModules(requireSlug(), { parent, items });
      await refresh();
      return response;
    },
    [requireSlug, refresh]
  );

  /** 删除模块连带删子模块；模块下的标准库不删，回到「未归类」 */
  const deleteModule = useCallback(
    async (moduleId: string) => {
      await requirementService.deleteLibraryModule(requireSlug(), moduleId);
      await refresh();
    },
    [requireSlug, refresh]
  );

  /** 批量删除分组模块（级联删除子模块）；模块下的标准库回到「未归类」 */
  const bulkDeleteModules = useCallback(
    async (moduleIds: string[]): Promise<TBulkDeleteModuleResult> => {
      const response = await requirementService.bulkDeleteLibraryModules(requireSlug(), moduleIds);
      await refresh();
      return response;
    },
    [requireSlug, refresh]
  );

  return {
    modules,
    /** 工作区全部标准库数，「全部标准库」的计数 */
    total,
    /** 没挂模块的标准库数，「未归类」的计数 */
    unassigned,
    isLoading,
    refresh,
    createModule,
    bulkCreateModules,
    updateModule,
    moveModule,
    deleteModule,
    bulkDeleteModules,
  };
};

export type TRequirementLibraryModulesStore = ReturnType<typeof useRequirementLibraryModules>;
