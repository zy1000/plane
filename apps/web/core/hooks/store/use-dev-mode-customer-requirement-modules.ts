import { useCallback, useEffect, useRef, useState } from "react";
import type {
  TCreateDevModeCustomerRequirementModulePayload,
  TDevModeCustomerRequirementModuleNode,
  TMoveDevModeCustomerRequirementModulePayload,
  TUpdateDevModeCustomerRequirementModulePayload,
} from "@plane/types";
import { DevModeService } from "@/services/dev-mode.service";
import type { TBulkModuleItem } from "@/services/qa/module-bulk.types";
import { getDevModeErrorMessage } from "./use-dev-modes";

const service = new DevModeService();

/** 在树副本中就地移动一个节点：用于拖拽松手后的乐观更新，失败可立即回滚 */
function moveNodeInTree(
  roots: TDevModeCustomerRequirementModuleNode[],
  payload: TMoveDevModeCustomerRequirementModulePayload
): TDevModeCustomerRequirementModuleNode[] {
  let extracted: TDevModeCustomerRequirementModuleNode | null = null;

  const strip = (nodes: TDevModeCustomerRequirementModuleNode[]): TDevModeCustomerRequirementModuleNode[] =>
    nodes
      .filter((node) => {
        if (node.id === payload.module_id) {
          extracted = node;
          return false;
        }
        return true;
      })
      .map((node) => ({ ...node, children: strip(node.children ?? []) }));

  const stripped = strip(roots);
  if (!extracted) return roots;

  const movedNode: TDevModeCustomerRequirementModuleNode = {
    ...(extracted as TDevModeCustomerRequirementModuleNode),
    parent: payload.target_parent_id ?? null,
  };

  const insertIntoSiblings = (siblings: TDevModeCustomerRequirementModuleNode[]) => {
    const next = [...siblings];
    if (!payload.anchor_id) {
      next.push(movedNode);
      return next;
    }
    const anchorIndex = next.findIndex((item) => item.id === payload.anchor_id);
    if (anchorIndex === -1) {
      next.push(movedNode);
      return next;
    }
    const insertAt = payload.placement === "before" ? anchorIndex : anchorIndex + 1;
    next.splice(insertAt, 0, movedNode);
    return next;
  };

  if (!payload.target_parent_id) {
    return insertIntoSiblings(stripped);
  }

  const attachToParent = (nodes: TDevModeCustomerRequirementModuleNode[]): TDevModeCustomerRequirementModuleNode[] =>
    nodes.map((node) => {
      if (node.id === payload.target_parent_id) {
        return { ...node, children: insertIntoSiblings(node.children ?? []) };
      }
      return { ...node, children: attachToParent(node.children ?? []) };
    });

  return attachToParent(stripped);
}

/**
 * 研发模式下的客户需求模块模板树数据源。
 *
 * 新建、批量新建、编辑、删除、拖拽移动后同步刷新树，并通过 onCountChange 回写模式页签与对比表计数。
 */
export const useDevModeCustomerRequirementModules = (
  workspaceSlug: string | undefined,
  devModeId: string | undefined,
  onCountChange?: (total: number) => void
) => {
  const [modules, setModules] = useState<TDevModeCustomerRequirementModuleNode[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(Boolean(workspaceSlug && devModeId));
  const [error, setError] = useState<string | null>(null);
  const onCountChangeRef = useRef(onCountChange);
  onCountChangeRef.current = onCountChange;

  const refresh = useCallback(async () => {
    if (!workspaceSlug || !devModeId) return undefined;
    setError(null);
    try {
      const response = await service.listCustomerRequirementModules(workspaceSlug, devModeId);
      setModules(response.modules);
      setTotal(response.total);
      onCountChangeRef.current?.(response.total);
      return response;
    } catch (requestError) {
      setError(getDevModeErrorMessage(requestError));
      throw requestError;
    } finally {
      setIsLoading(false);
    }
  }, [workspaceSlug, devModeId]);

  useEffect(() => {
    setIsLoading(Boolean(workspaceSlug && devModeId));
    setModules([]);
    setTotal(0);
    void refresh().catch(() => undefined);
  }, [refresh, workspaceSlug, devModeId]);

  const requireScope = useCallback(() => {
    if (!workspaceSlug || !devModeId) throw new Error("Missing workspace or devMode.");
    return { workspaceSlug, devModeId };
  }, [workspaceSlug, devModeId]);

  const createModule = useCallback(
    async (payload: TCreateDevModeCustomerRequirementModulePayload) => {
      const scope = requireScope();
      const created = await service.createCustomerRequirementModule(scope.workspaceSlug, scope.devModeId, payload);
      await refresh();
      return created;
    },
    [requireScope, refresh]
  );

  const updateModule = useCallback(
    async (moduleId: string, payload: TUpdateDevModeCustomerRequirementModulePayload) => {
      const scope = requireScope();
      const updated = await service.updateCustomerRequirementModule(
        scope.workspaceSlug,
        scope.devModeId,
        moduleId,
        payload
      );
      await refresh();
      return updated;
    },
    [requireScope, refresh]
  );

  const deleteModule = useCallback(
    async (moduleId: string) => {
      const scope = requireScope();
      await service.deleteCustomerRequirementModule(scope.workspaceSlug, scope.devModeId, moduleId);
      await refresh();
    },
    [requireScope, refresh]
  );

  const previewDeleteModule = useCallback(
    async (moduleId: string) => {
      const scope = requireScope();
      return service.previewDeleteCustomerRequirementModule(scope.workspaceSlug, scope.devModeId, moduleId);
    },
    [requireScope]
  );

  const moveModule = useCallback(
    async (payload: TMoveDevModeCustomerRequirementModulePayload) => {
      const scope = requireScope();
      const snapshot = modules;
      setModules((current) => moveNodeInTree(current, payload));
      try {
        const updated = await service.moveCustomerRequirementModule(scope.workspaceSlug, scope.devModeId, payload);
        await refresh();
        return updated;
      } catch (moveError) {
        setModules(snapshot);
        throw moveError;
      }
    },
    [requireScope, modules, refresh]
  );

  const bulkCreateModules = useCallback(
    async (parent: string | null, items: TBulkModuleItem[]) => {
      const scope = requireScope();
      const result = await service.bulkCreateCustomerRequirementModules(scope.workspaceSlug, scope.devModeId, {
        parent,
        items,
      });
      await refresh();
      return result;
    },
    [requireScope, refresh]
  );

  return {
    modules,
    total,
    isLoading,
    error,
    refresh,
    createModule,
    updateModule,
    deleteModule,
    previewDeleteModule,
    moveModule,
    bulkCreateModules,
  };
};

export type TDevModeCustomerRequirementModulesStore = ReturnType<typeof useDevModeCustomerRequirementModules>;
