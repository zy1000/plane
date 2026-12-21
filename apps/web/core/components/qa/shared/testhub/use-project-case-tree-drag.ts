"use client";

import { useCallback, useRef, useState, type DragEvent, type HTMLAttributes } from "react";
import { useTranslation } from "@plane/i18n";
import {
  indexModuleTree,
  MODULE_TREE_ROOT_KEY,
  type TModuleTreeDropEvent,
  type TModuleTreeDropPosition,
  type TModuleTreeNode,
} from "@/components/qa/module-tree";
import { CaseModuleService } from "@/services/qa";
import { RepositoryService, type TCaseRepositoryModule } from "@/services/qa/repository.service";
import { qaCaseSetToastError } from "@/utils/qa-case-error";
import type { TScopeProductGroup } from "./project-case-scope";
import type { TScopeRepositoryModulesCache } from "./use-scope-repository-modules";

const repositoryService = new RepositoryService();
const caseModuleService = new CaseModuleService();

export type TScopeActiveDrag =
  | { kind: "repo-module"; productId: string; moduleId: string }
  | { kind: "case-module"; productId: string; repositoryId: string; moduleId: string };

export type TScopeDropIndicator =
  | { kind: "product"; productId: string }
  | { kind: "repo-module"; productId: string; moduleId: string; position: TModuleTreeDropPosition }
  | { kind: "repository"; productId: string; repositoryId: string };

const findRepoModuleById = (list: TCaseRepositoryModule[], id: string): TCaseRepositoryModule | undefined => {
  for (const item of list) {
    if (item.id === id) return item;
    const found = findRepoModuleById(item.children ?? [], id);
    if (found) return found;
  }
  return undefined;
};

const findRepoModuleParentId = (
  list: TCaseRepositoryModule[],
  id: string,
  parentId: string | null = null
): string | null | undefined => {
  for (const item of list) {
    if (item.id === id) return parentId;
    const found = findRepoModuleParentId(item.children ?? [], id, item.id);
    if (found !== undefined) return found;
  }
  return undefined;
};

const isRepoModuleInSubtree = (node: TCaseRepositoryModule | undefined, targetId: string): boolean => {
  if (!node) return false;
  if (node.id === targetId) return true;
  return (node.children ?? []).some((child) => isRepoModuleInSubtree(child, targetId));
};

const computeDropPosition = (event: DragEvent<HTMLDivElement>): TModuleTreeDropPosition => {
  const rect = event.currentTarget.getBoundingClientRect();
  const ratio = (event.clientY - rect.top) / Math.max(rect.height, 1);
  if (ratio < 0.25) return "before";
  if (ratio > 0.75) return "after";
  return "into";
};

type TRepoModuleMovePayload = {
  module_id: string;
  target_parent_id: string | null;
  anchor_id?: string;
  placement?: "before" | "after";
};

const resolveRepoModuleDrop = (
  drag: Extract<TScopeActiveDrag, { kind: "repo-module" }>,
  targetProduct: TScopeProductGroup,
  targetBranch: TCaseRepositoryModule | null,
  rawPosition: TModuleTreeDropPosition,
  targetExpanded: boolean
): TRepoModuleMovePayload | null => {
  if (targetProduct.productId !== drag.productId || !targetProduct.canManageRepositoryModules) return null;
  const dragMod = findRepoModuleById(targetProduct.repositoryModules, drag.moduleId);
  if (!dragMod || dragMod.locked) return null;

  if (targetBranch === null) {
    // 落在产品行 = 移到一级；受产品模板锁定一级时不允许
    if (targetProduct.rootLocked) return null;
    return { module_id: drag.moduleId, target_parent_id: null };
  }

  if (targetBranch.id === drag.moduleId || isRepoModuleInSubtree(dragMod, targetBranch.id)) return null;

  if (rawPosition === "into") {
    return { module_id: drag.moduleId, target_parent_id: targetBranch.id };
  }

  // 展开着的父模块下沿：折算为插到它第一个子模块前（同 ModuleTree）
  const firstChild = targetBranch.children?.[0];
  if (rawPosition === "after" && targetExpanded && firstChild) {
    if (firstChild.id === drag.moduleId) return null;
    return {
      module_id: drag.moduleId,
      target_parent_id: targetBranch.id,
      anchor_id: firstChild.id,
      placement: "before",
    };
  }

  const parentId = findRepoModuleParentId(targetProduct.repositoryModules, targetBranch.id);
  if (parentId === undefined) return null;
  // 受产品模板锁定一级时，不允许把模块插到一级模块前后
  if (targetProduct.rootLocked && parentId === null) return null;
  return {
    module_id: drag.moduleId,
    target_parent_id: parentId,
    anchor_id: targetBranch.id,
    placement: rawPosition,
  };
};

type TUseProjectCaseTreeDragParams = {
  workspaceSlug: string;
  currentRepositoryId: string | null;
  repoModules: TScopeRepositoryModulesCache;
  onReloadCurrentRepository?: () => Promise<void>;
  onScopeRefresh?: () => void | Promise<void>;
  onExpandRepoModule: (productId: string, moduleId: string) => void;
  onExpandRepo: (repositoryId: string) => void;
  onExpandCaseModules: (repositoryId: string, moduleIds: string[]) => void;
};

/**
 * 项目「测试用例」左栏树的统一拖拽编排：
 * 1. 产品下用例库模块（CaseRepositoryModule）：同产品内排序 / 改父子层级，模板锁定一级模块不可拖、受控产品不可提到一级；
 * 2. 用例库下用例模块（CaseModule）：同库内（含非当前已展开库）排序 / 改父子层级，及同产品内跨用例库直接拖入；
 * 3. 严格禁止跨产品拖动。
 */
export const useProjectCaseTreeDrag = ({
  workspaceSlug,
  currentRepositoryId,
  repoModules,
  onReloadCurrentRepository,
  onScopeRefresh,
  onExpandRepoModule,
  onExpandRepo,
  onExpandCaseModules,
}: TUseProjectCaseTreeDragParams) => {
  const { t } = useTranslation();
  const [activeDrag, setActiveDrag] = useState<TScopeActiveDrag | null>(null);
  const activeDragRef = useRef<TScopeActiveDrag | null>(null);
  const [dropIndicator, setDropIndicator] = useState<TScopeDropIndicator | null>(null);

  const setDragState = useCallback((next: TScopeActiveDrag | null) => {
    activeDragRef.current = next;
    setActiveDrag(next);
    if (!next) setDropIndicator(null);
  }, []);

  const clearDrag = useCallback(() => {
    activeDragRef.current = null;
    setActiveDrag(null);
    setDropIndicator(null);
  }, []);

  const handleCaseModuleDragChange = useCallback(
    (productId: string, repositoryId: string, dragKey: string | null) => {
      if (dragKey) {
        setDragState({ kind: "case-module", productId, repositoryId, moduleId: dragKey });
      } else {
        const cur = activeDragRef.current;
        if (cur?.kind === "case-module" && cur.repositoryId === repositoryId) {
          clearDrag();
        }
      }
    },
    [setDragState, clearDrag]
  );

  const submitRepoModuleMove = useCallback(
    async (productId: string, payload: TRepoModuleMovePayload) => {
      if (!workspaceSlug) return;
      try {
        await repositoryService.moveRepositoryModule(workspaceSlug, productId, payload);
        if (payload.target_parent_id) onExpandRepoModule(productId, payload.target_parent_id);
        await onScopeRefresh?.();
      } catch (e) {
        qaCaseSetToastError(e, t, "移动模块失败");
      }
    },
    [workspaceSlug, onExpandRepoModule, onScopeRefresh, t]
  );

  const submitCaseModuleMove = useCallback(
    async (params: {
      sourceRepositoryId: string;
      targetRepositoryId: string;
      moduleId: string;
      targetParentId: string | null;
      anchorId?: string;
      placement?: "before" | "after";
    }) => {
      if (!workspaceSlug) return;
      const { sourceRepositoryId, targetRepositoryId, moduleId, targetParentId, anchorId, placement } = params;
      const crossRepo = sourceRepositoryId !== targetRepositoryId;
      try {
        await caseModuleService.moveModule(workspaceSlug, {
          module_id: moduleId,
          target_parent_id: targetParentId,
          ...(crossRepo ? { target_repository_id: targetRepositoryId } : {}),
          ...(anchorId ? { anchor_id: anchorId, placement } : {}),
        });
        if (crossRepo) onExpandRepo(targetRepositoryId);
        if (targetParentId) onExpandCaseModules(targetRepositoryId, [targetParentId]);

        const affectedRepoIds = crossRepo ? [sourceRepositoryId, targetRepositoryId] : [targetRepositoryId];
        const touchesCurrent = Boolean(currentRepositoryId && affectedRepoIds.includes(currentRepositoryId));

        await Promise.all([
          repoModules.reloadRepositories(affectedRepoIds, currentRepositoryId ?? undefined),
          touchesCurrent ? onReloadCurrentRepository?.() : Promise.resolve(),
          crossRepo ? Promise.resolve(onScopeRefresh?.()) : Promise.resolve(),
        ]);
      } catch (e) {
        qaCaseSetToastError(e, t, "移动模块失败");
      }
    },
    [
      workspaceSlug,
      currentRepositoryId,
      repoModules,
      onReloadCurrentRepository,
      onScopeRefresh,
      onExpandRepo,
      onExpandCaseModules,
      t,
    ]
  );

  /** 产品行作为用例库模块的根级落点（仅同产品且未受模板锁定一级） */
  const getProductRowProps = (group: TScopeProductGroup): HTMLAttributes<HTMLDivElement> | undefined => {
    if (!group.canManageRepositoryModules || group.rootLocked) return undefined;
    return {
      onDragOver: (event: DragEvent<HTMLDivElement>) => {
        const drag = activeDragRef.current;
        if (!drag || drag.kind !== "repo-module") return;
        const resolved = resolveRepoModuleDrop(drag, group, null, "into", false);
        if (!resolved) {
          setDropIndicator(null);
          return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDropIndicator((prev) =>
          prev?.kind === "product" && prev.productId === group.productId
            ? prev
            : { kind: "product", productId: group.productId }
        );
      },
      onDragLeave: (event: DragEvent<HTMLDivElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDropIndicator((prev) => (prev?.kind === "product" && prev.productId === group.productId ? null : prev));
        }
      },
      onDrop: (event: DragEvent<HTMLDivElement>) => {
        const drag = activeDragRef.current;
        if (!drag || drag.kind !== "repo-module") return;
        event.preventDefault();
        const resolved = resolveRepoModuleDrop(drag, group, null, "into", false);
        clearDrag();
        if (resolved) void submitRepoModuleMove(group.productId, resolved);
      },
    };
  };

  /** 用例库模块行（拖起 + 落点）：模板锁定的一级模块不可拖，但允许作为落点接收子模块 */
  const getRepoModuleRowProps = (
    group: TScopeProductGroup,
    branch: TCaseRepositoryModule,
    expanded: boolean,
    canDrag: boolean
  ): HTMLAttributes<HTMLDivElement> | undefined => {
    if (!group.canManageRepositoryModules) return undefined;
    return {
      draggable: canDrag,
      onDragStart: (event: DragEvent<HTMLDivElement>) => {
        if (!canDrag) return;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", branch.id);
        setDragState({ kind: "repo-module", productId: group.productId, moduleId: branch.id });
      },
      onDragEnd: clearDrag,
      onDragOver: (event: DragEvent<HTMLDivElement>) => {
        const drag = activeDragRef.current;
        if (!drag || drag.kind !== "repo-module") return;
        const position = computeDropPosition(event);
        const resolved = resolveRepoModuleDrop(drag, group, branch, position, expanded);
        if (!resolved) {
          setDropIndicator(null);
          return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDropIndicator((prev) =>
          prev?.kind === "repo-module" &&
          prev.productId === group.productId &&
          prev.moduleId === branch.id &&
          prev.position === position
            ? prev
            : { kind: "repo-module", productId: group.productId, moduleId: branch.id, position }
        );
      },
      onDragLeave: (event: DragEvent<HTMLDivElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDropIndicator((prev) =>
            prev?.kind === "repo-module" && prev.productId === group.productId && prev.moduleId === branch.id
              ? null
              : prev
          );
        }
      },
      onDrop: (event: DragEvent<HTMLDivElement>) => {
        const drag = activeDragRef.current;
        if (!drag || drag.kind !== "repo-module") return;
        event.preventDefault();
        const position = computeDropPosition(event);
        const resolved = resolveRepoModuleDrop(drag, group, branch, position, expanded);
        clearDrag();
        if (resolved) void submitRepoModuleMove(group.productId, resolved);
      },
    };
  };

  /** 用例库行作为同产品用例模块的根级落点（本库或跨库均支持） */
  const getRepositoryRowProps = (
    group: TScopeProductGroup,
    repositoryId: string
  ): HTMLAttributes<HTMLDivElement> | undefined => {
    if (!group.canManageCaseModules) return undefined;
    return {
      onDragOver: (event: DragEvent<HTMLDivElement>) => {
        const drag = activeDragRef.current;
        if (!drag || drag.kind !== "case-module" || drag.productId !== group.productId) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDropIndicator((prev) =>
          prev?.kind === "repository" && prev.repositoryId === repositoryId
            ? prev
            : { kind: "repository", productId: group.productId, repositoryId }
        );
      },
      onDragLeave: (event: DragEvent<HTMLDivElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDropIndicator((prev) =>
            prev?.kind === "repository" && prev.repositoryId === repositoryId ? null : prev
          );
        }
      },
      onDrop: (event: DragEvent<HTMLDivElement>) => {
        const drag = activeDragRef.current;
        if (!drag || drag.kind !== "case-module" || drag.productId !== group.productId) return;
        event.preventDefault();
        clearDrag();
        void submitCaseModuleMove({
          sourceRepositoryId: drag.repositoryId,
          targetRepositoryId: repositoryId,
          moduleId: drag.moduleId,
          targetParentId: null,
        });
      },
    };
  };

  /** 非当前已展开用例库内部拖动（同库排序 / 改父子级） */
  const handleSameRepoDrop = useCallback(
    (repositoryId: string, nodes: TModuleTreeNode[], event: TModuleTreeDropEvent) => {
      clearDrag();
      const { dragKey, targetKey, position } = event;
      if (position === "into") {
        const targetParentId = targetKey === MODULE_TREE_ROOT_KEY ? null : targetKey;
        void submitCaseModuleMove({
          sourceRepositoryId: repositoryId,
          targetRepositoryId: repositoryId,
          moduleId: dragKey,
          targetParentId,
        });
        return;
      }
      if (targetKey === MODULE_TREE_ROOT_KEY) return;
      const { parentByKey } = indexModuleTree(nodes);
      const parentId = parentByKey.get(targetKey);
      if (parentId === undefined) return;
      void submitCaseModuleMove({
        sourceRepositoryId: repositoryId,
        targetRepositoryId: repositoryId,
        moduleId: dragKey,
        targetParentId: parentId,
        anchorId: targetKey,
        placement: position,
      });
    },
    [clearDrag, submitCaseModuleMove]
  );

  /** 同产品内跨用例库拖到目标库的用例模块树内（before / after / into） */
  const getCrossRepoExternalDrop = (
    group: TScopeProductGroup,
    targetRepositoryId: string,
    targetNodes: TModuleTreeNode[]
  ) => {
    const active = Boolean(
      group.canManageCaseModules &&
        activeDrag?.kind === "case-module" &&
        activeDrag.productId === group.productId &&
        activeDrag.repositoryId !== targetRepositoryId
    );
    if (!active) return undefined;
    return {
      active: true,
      mode: "sort" as const,
      onDropEvent: ({ targetKey, position }: Omit<TModuleTreeDropEvent, "dragKey">) => {
        const drag = activeDragRef.current;
        if (!drag || drag.kind !== "case-module" || drag.productId !== group.productId) return;
        clearDrag();
        if (position === "into") {
          void submitCaseModuleMove({
            sourceRepositoryId: drag.repositoryId,
            targetRepositoryId,
            moduleId: drag.moduleId,
            targetParentId: targetKey,
          });
          return;
        }
        const { parentByKey } = indexModuleTree(targetNodes);
        const parentId = parentByKey.get(targetKey);
        if (parentId === undefined) return;
        void submitCaseModuleMove({
          sourceRepositoryId: drag.repositoryId,
          targetRepositoryId,
          moduleId: drag.moduleId,
          targetParentId: parentId,
          anchorId: targetKey,
          placement: position,
        });
      },
    };
  };

  const getProductDropPosition = (productId: string) =>
    dropIndicator?.kind === "product" && dropIndicator.productId === productId ? ("into" as const) : null;

  const getRepoModuleDropPosition = (productId: string, moduleId: string) =>
    dropIndicator?.kind === "repo-module" &&
    dropIndicator.productId === productId &&
    dropIndicator.moduleId === moduleId
      ? dropIndicator.position
      : null;

  const getRepositoryDropPosition = (repositoryId: string) =>
    dropIndicator?.kind === "repository" && dropIndicator.repositoryId === repositoryId ? ("into" as const) : null;

  return {
    activeDrag,
    clearDrag,
    handleCaseModuleDragChange,
    getProductRowProps,
    getRepoModuleRowProps,
    getRepositoryRowProps,
    handleSameRepoDrop,
    getCrossRepoExternalDrop,
    getProductDropPosition,
    getRepoModuleDropPosition,
    getRepositoryDropPosition,
  };
};
