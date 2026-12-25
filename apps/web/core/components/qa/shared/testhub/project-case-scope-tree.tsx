"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type HTMLAttributes } from "react";
import { Form, Input, message } from "antd";
import { AppModal as Modal } from "@/components/common/app-modal";
import { FolderPlus, LayoutGrid, Pencil, Trash2 } from "lucide-react";
import { CustomMenu } from "@plane/ui";
import { useTranslation } from "@plane/i18n";
import {
  ModuleFolderIcon,
  UNASSIGNED_MODULE_KEY,
  UNASSIGNED_MODULE_LABEL,
  UnassignedModuleIcon,
  type TModuleTreeDropPosition,
} from "@/components/qa/module-tree";
import {
  ScopeProductRow,
  ScopeSetChildren,
  ScopeTreeAside,
  ScopeTreeDetailButton,
  ScopeTreeHighlight,
  ScopeTreeNote,
  ScopeTreeRow,
} from "@/components/products/scope-tree";
import { RepositoryService, type TCaseRepositoryModule } from "@/services/qa/repository.service";
import { buildProductSetTree } from "@/utils/product-set-tree";
import { qaCaseSetToastError } from "@/utils/qa-case-error";
import type { TScopeProductGroup } from "./project-case-scope";

const repositoryService = new RepositoryService();

export type TProjectRepoScopeSelection =
  | { kind: "all"; productId: null; moduleId: null }
  | { kind: "product"; productId: string; moduleId: null }
  | { kind: "unassigned"; productId: string; moduleId: typeof UNASSIGNED_MODULE_KEY }
  | { kind: "module"; productId: string; moduleId: string };

export type TDraggingRepositoriesPayload = {
  productId: string;
  repositoryIds: string[];
};

const productKey = (id: string) => `p:${id}`;
const repoModuleKey = (prodId: string, modId: string) => `rm:${prodId}:${modId}`;

type TRepoModuleBranch = {
  id: string;
  name: string;
  locked: boolean;
  raw: TCaseRepositoryModule;
  children: TRepoModuleBranch[];
  /** 本模块子树下的自有用例库数 */
  repoTotal: number;
};

type TProductRepoContent = {
  unassignedRepoCount: number;
  branches: TRepoModuleBranch[];
  totalRepoCount: number;
};

const collectValidModuleIds = (modules: TCaseRepositoryModule[], ids = new Set<string>()): Set<string> => {
  for (const mod of modules) {
    ids.add(mod.id);
    if (mod.children?.length) collectValidModuleIds(mod.children, ids);
  }
  return ids;
};

export const collectRepoModuleSubtreeIds = (
  modules: TCaseRepositoryModule[],
  targetId: string
): Set<string> | null => {
  const find = (list: TCaseRepositoryModule[]): TCaseRepositoryModule | null => {
    for (const item of list) {
      if (item.id === targetId) return item;
      const found = find(item.children ?? []);
      if (found) return found;
    }
    return null;
  };
  const root = find(modules);
  if (!root) return null;
  const ids = new Set<string>();
  const walk = (node: TCaseRepositoryModule) => {
    ids.add(node.id);
    (node.children ?? []).forEach(walk);
  };
  walk(root);
  return ids;
};

export const findRepoModuleTrail = (
  modules: TCaseRepositoryModule[],
  targetId: string,
  trail: TCaseRepositoryModule[] = []
): TCaseRepositoryModule[] | null => {
  for (const mod of modules) {
    const nextTrail = [...trail, mod];
    if (mod.id === targetId) return nextTrail;
    const found = findRepoModuleTrail(mod.children ?? [], targetId, nextTrail);
    if (found) return found;
  }
  return null;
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

const countModuleDescendants = (node: TRepoModuleBranch): number =>
  node.children.reduce((sum, child) => sum + 1 + countModuleDescendants(child), 0);

const computeDropPosition = (event: DragEvent<HTMLDivElement>): TModuleTreeDropPosition => {
  const rect = event.currentTarget.getBoundingClientRect();
  const ratio = (event.clientY - rect.top) / Math.max(rect.height, 1);
  if (ratio < 0.25) return "before";
  if (ratio > 0.75) return "after";
  return "into";
};

type TActiveModuleDrag = {
  productId: string;
  module: TCaseRepositoryModule;
};

type TDropIndicator =
  | { kind: "product"; productId: string }
  | { kind: "unassigned"; productId: string }
  | { kind: "module"; productId: string; moduleId: string; position: TModuleTreeDropPosition };

type TModuleModalState =
  | { mode: "create"; productId: string; parentId: string | null; parentName?: string }
  | { mode: "rename"; productId: string; moduleId: string; initialName: string };

type TProps = {
  workspaceSlug: string;
  groups: TScopeProductGroup[];
  loading: boolean;
  selection: TProjectRepoScopeSelection;
  onSelect: (next: TProjectRepoScopeSelection) => void;
  onOpenProductDetail: (productId: string) => void;
  /** 右侧表格正在拖拽的自有用例库 */
  draggingRepositories?: TDraggingRepositoriesPayload | null;
  onDropRepositoriesToModule?: (productId: string, targetModuleId: string | null) => void | Promise<void>;
  onRefreshScope?: () => void | Promise<void>;
};

/**
 * 项目 › 测试 › 测试用例（一级页）左栏：「全部用例库」+ 产品（含产品集） › 用例库目录。
 * 点击任意节点直接筛选右侧用例库列表；支持同产品目录管理与把右侧用例库拖入目录归类。
 */
export const ProjectRepositoryScopeTree = ({
  workspaceSlug,
  groups,
  loading,
  selection,
  onSelect,
  onOpenProductDetail,
  draggingRepositories = null,
  onDropRepositoriesToModule,
  onRefreshScope,
}: TProps) => {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const initializedExpandRef = useRef(false);
  const [activeModDrag, setActiveModDrag] = useState<TActiveModuleDrag | null>(null);
  const activeModDragRef = useRef<TActiveModuleDrag | null>(null);
  const [dropIndicator, setDropIndicator] = useState<TDropIndicator | null>(null);
  const [moduleModal, setModuleModal] = useState<TModuleModalState | null>(null);
  const [moduleSubmitting, setModuleSubmitting] = useState(false);
  const [form] = Form.useForm<{ name: string }>();

  const q = query.trim().toLowerCase();
  const searching = q.length > 0;

  const toggleKey = useCallback((key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const expandMany = useCallback((keys: string[]) => {
    if (!keys.length) return;
    setExpandedKeys((prev) => {
      if (!keys.some((k) => !prev.has(k))) return prev;
      const next = new Set(prev);
      keys.forEach((k) => next.add(k));
      return next;
    });
  }, []);

  // 按产品统计未归类自有用例库数与各目录子树的用例库数
  const contentByProduct = useMemo(() => {
    const map = new Map<string, TProductRepoContent>();
    for (const group of groups) {
      const validIds = collectValidModuleIds(group.repositoryModules);
      const directCountByModule = new Map<string, number>();
      let unassignedRepoCount = 0;

      for (const repo of group.repositories) {
        if (repo.isReference) continue;
        if (repo.moduleId && validIds.has(repo.moduleId)) {
          directCountByModule.set(repo.moduleId, (directCountByModule.get(repo.moduleId) ?? 0) + 1);
        } else {
          unassignedRepoCount += 1;
        }
      }

      const buildBranch = (mod: TCaseRepositoryModule): TRepoModuleBranch => {
        const children = (mod.children ?? []).map(buildBranch);
        const direct = directCountByModule.get(mod.id) ?? 0;
        const childSum = children.reduce((sum, child) => sum + child.repoTotal, 0);
        return {
          id: mod.id,
          name: mod.name,
          locked: Boolean(mod.locked),
          raw: mod,
          children,
          repoTotal: direct + childSum,
        };
      };

      map.set(group.productId, {
        unassignedRepoCount,
        branches: group.repositoryModules.map(buildBranch),
        totalRepoCount: group.repositories.length,
      });
    }
    return map;
  }, [groups]);

  const totalAllRepositories = useMemo(
    () => groups.reduce((sum, group) => sum + (group.failed ? 0 : group.repositories.length), 0),
    [groups]
  );

  // 首屏数据到达时，默认展开包含用例库或目录的产品节点
  useEffect(() => {
    if (initializedExpandRef.current || loading || groups.length === 0) return;
    initializedExpandRef.current = true;
    const initialKeys: string[] = [];
    for (const group of groups) {
      if (group.repositories.length > 0 || group.repositoryModules.length > 0 || group.productIsSet) {
        initialKeys.push(productKey(group.productId));
      }
    }
    expandMany(initialKeys);
  }, [loading, groups, expandMany]);

  // URL / 面包屑切换选中项时，自动展开所在的产品集 → 产品 → 祖先目录链
  useEffect(() => {
    if (!selection.productId) return;
    const group = groups.find((item) => item.productId === selection.productId);
    if (!group) return;
    const keys: string[] = [productKey(group.productId)];
    if (group.productSetId && groups.some((item) => item.productId === group.productSetId)) {
      keys.push(productKey(group.productSetId));
    }
    if (selection.kind === "module") {
      const trail = findRepoModuleTrail(group.repositoryModules, selection.moduleId);
      if (trail) {
        trail.slice(0, -1).forEach((mod) => keys.push(repoModuleKey(group.productId, mod.id)));
      }
    }
    expandMany(keys);
  }, [selection, groups, expandMany]);

  // 搜索过滤：命中产品名/编号保留整棵产品目录；命中目录名保留该目录子树及祖先
  const { visibleContentByProduct, visibleGroups, productTree } = useMemo(() => {
    const textMatches = (text?: string | null) => (text ?? "").toLowerCase().includes(q);
    const filterBranches = (list: TRepoModuleBranch[]): TRepoModuleBranch[] =>
      list.flatMap((branch) => {
        if (textMatches(branch.name)) return [branch];
        const children = filterBranches(branch.children);
        if (children.length > 0) return [{ ...branch, children }];
        return [];
      });

    const nextVisibleContent = new Map<string, { showUnassigned: boolean; branches: TRepoModuleBranch[] }>();
    for (const group of groups) {
      const content = contentByProduct.get(group.productId);
      if (!content) continue;
      const prodMatched =
        !searching ||
        textMatches(group.productName) ||
        textMatches(group.productShortName) ||
        textMatches(group.productIdentifier);
      if (prodMatched) {
        nextVisibleContent.set(group.productId, {
          showUnassigned: content.unassignedRepoCount > 0,
          branches: content.branches,
        });
        continue;
      }
      const showUnassigned = content.unassignedRepoCount > 0 && textMatches(UNASSIGNED_MODULE_LABEL);
      const branches = filterBranches(content.branches);
      if (showUnassigned || branches.length > 0) {
        nextVisibleContent.set(group.productId, { showUnassigned, branches });
      }
    }

    const nextVisibleGroups = groups.filter(
      (group) =>
        nextVisibleContent.has(group.productId) ||
        (group.productIsSet &&
          groups.some((item) => item.productSetId === group.productId && nextVisibleContent.has(item.productId)))
    );
    const nextProductTree = buildProductSetTree(nextVisibleGroups, {
      getId: (group) => group.productId,
      isSet: (group) => group.productIsSet,
      getSetId: (group) => group.productSetId,
    });
    return {
      visibleContentByProduct: nextVisibleContent,
      visibleGroups: nextVisibleGroups,
      productTree: nextProductTree,
    };
  }, [groups, contentByProduct, searching, q]);

  // 目录新建 / 重命名 / 删除
  const openCreateModule = (productId: string, parentId: string | null, parentName?: string) => {
    setModuleModal({ mode: "create", productId, parentId, parentName });
    form.setFieldsValue({ name: "" });
  };

  const openRenameModule = (productId: string, moduleId: string, initialName: string) => {
    setModuleModal({ mode: "rename", productId, moduleId, initialName });
    form.setFieldsValue({ name: initialName });
  };

  const handleModuleModalSubmit = async () => {
    if (!moduleModal || !workspaceSlug) return;
    try {
      const values = await form.validateFields();
      const trimmed = values.name.trim();
      if (!trimmed) return;
      setModuleSubmitting(true);
      if (moduleModal.mode === "create") {
        await repositoryService.createRepositoryModule(workspaceSlug, moduleModal.productId, {
          name: trimmed,
          parent: moduleModal.parentId,
        });
        expandMany([
          productKey(moduleModal.productId),
          ...(moduleModal.parentId ? [repoModuleKey(moduleModal.productId, moduleModal.parentId)] : []),
        ]);
      } else {
        await repositoryService.updateRepositoryModule(
          workspaceSlug,
          moduleModal.productId,
          moduleModal.moduleId,
          { name: trimmed }
        );
      }
      setModuleModal(null);
      await onRefreshScope?.();
    } catch (e: any) {
      qaCaseSetToastError(e, t, moduleModal.mode === "create" ? "新建模块失败" : "重命名模块失败");
    } finally {
      setModuleSubmitting(false);
    }
  };

  const confirmDeleteModule = (group: TScopeProductGroup, branch: TRepoModuleBranch) => {
    const childCount = countModuleDescendants(branch);
    const parts = [`确定删除模块「${branch.name}」吗？`];
    if (childCount > 0) parts.push(`其下 ${childCount} 个子模块将一并删除。`);
    if (branch.repoTotal > 0) {
      parts.push(`所含 ${branch.repoTotal} 个用例库移至「未归类」，用例库及其中的用例不受影响。`);
    }
    Modal.confirm({
      title: "确认删除模块",
      content: parts.join(""),
      okText: "删除",
      cancelText: "取消",
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await repositoryService.deleteRepositoryModule(workspaceSlug, group.productId, branch.id);
          message.success("模块已删除");
          if (selection.kind === "module" && selection.productId === group.productId) {
            const deletedSubtree = collectRepoModuleSubtreeIds(group.repositoryModules, branch.id);
            if (deletedSubtree?.has(selection.moduleId)) {
              onSelect({ kind: "product", productId: group.productId, moduleId: null });
            }
          }
          await onRefreshScope?.();
        } catch (e: any) {
          qaCaseSetToastError(e, t, "删除模块失败");
        }
      },
    });
  };

  // 目录拖拽排序 + 接收右侧用例库拖入
  const clearDrag = () => {
    activeModDragRef.current = null;
    setActiveModDrag(null);
    setDropIndicator(null);
  };

  const resolveModuleSortDrop = (
    drag: TActiveModuleDrag,
    targetGroup: TScopeProductGroup,
    targetBranch: TRepoModuleBranch | null,
    rawPos: TModuleTreeDropPosition,
    targetExpanded: boolean
  ) => {
    if (drag.productId !== targetGroup.productId || !targetGroup.canManageRepositoryModules) return null;
    if (drag.module.locked) return null;
    if (targetBranch === null) {
      if (targetGroup.rootLocked) return null;
      return { module_id: drag.module.id, target_parent_id: null as string | null };
    }
    if (targetBranch.id === drag.module.id || isRepoModuleInSubtree(drag.module, targetBranch.id)) return null;
    if (rawPos === "into") {
      return { module_id: drag.module.id, target_parent_id: targetBranch.id };
    }
    const firstChild = targetBranch.children[0];
    if (rawPos === "after" && targetExpanded && firstChild) {
      if (firstChild.id === drag.module.id) return null;
      return {
        module_id: drag.module.id,
        target_parent_id: targetBranch.id,
        anchor_id: firstChild.id,
        placement: "before" as const,
      };
    }
    const parentId = findRepoModuleParentId(targetGroup.repositoryModules, targetBranch.id);
    if (parentId === undefined) return null;
    if (targetGroup.rootLocked && parentId === null) return null;
    return {
      module_id: drag.module.id,
      target_parent_id: parentId,
      anchor_id: targetBranch.id,
      placement: rawPos,
    };
  };

  const getProductRowDropProps = (group: TScopeProductGroup): HTMLAttributes<HTMLDivElement> | undefined => {
    if (!group.canManageRepositoryModules || group.rootLocked) return undefined;
    return {
      onDragOver: (event) => {
        const drag = activeModDragRef.current;
        if (!drag || !resolveModuleSortDrop(drag, group, null, "into", false)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDropIndicator({ kind: "product", productId: group.productId });
      },
      onDragLeave: (event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDropIndicator((prev) => (prev?.kind === "product" && prev.productId === group.productId ? null : prev));
        }
      },
      onDrop: async (event) => {
        const drag = activeModDragRef.current;
        clearDrag();
        if (!drag) return;
        const payload = resolveModuleSortDrop(drag, group, null, "into", false);
        if (!payload) return;
        event.preventDefault();
        try {
          await repositoryService.moveRepositoryModule(workspaceSlug, group.productId, payload);
          await onRefreshScope?.();
        } catch (e: any) {
          qaCaseSetToastError(e, t, "移动模块失败");
        }
      },
    };
  };

  const getUnassignedRowDropProps = (group: TScopeProductGroup): HTMLAttributes<HTMLDivElement> | undefined => {
    if (!group.canManageRepositories || !onDropRepositoriesToModule) return undefined;
    return {
      onDragOver: (event) => {
        if (!draggingRepositories || draggingRepositories.productId !== group.productId) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDropIndicator({ kind: "unassigned", productId: group.productId });
      },
      onDragLeave: (event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDropIndicator((prev) =>
            prev?.kind === "unassigned" && prev.productId === group.productId ? null : prev
          );
        }
      },
      onDrop: (event) => {
        setDropIndicator(null);
        if (!draggingRepositories || draggingRepositories.productId !== group.productId) return;
        event.preventDefault();
        void onDropRepositoriesToModule(group.productId, null);
      },
    };
  };

  const getModuleRowProps = (
    group: TScopeProductGroup,
    branch: TRepoModuleBranch,
    expanded: boolean,
    canDrag: boolean
  ): HTMLAttributes<HTMLDivElement> => ({
    draggable: canDrag,
    onDragStart: canDrag
      ? (event) => {
          event.stopPropagation();
          const next = { productId: group.productId, module: branch.raw };
          activeModDragRef.current = next;
          setActiveModDrag(next);
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", branch.id);
        }
      : undefined,
    onDragEnd: canDrag ? () => clearDrag() : undefined,
    onDragOver: (event) => {
      if (draggingRepositories) {
        if (!group.canManageRepositories || draggingRepositories.productId !== group.productId) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDropIndicator({ kind: "module", productId: group.productId, moduleId: branch.id, position: "into" });
        return;
      }
      const drag = activeModDragRef.current;
      if (!drag) return;
      const rawPos = computeDropPosition(event);
      const payload = resolveModuleSortDrop(drag, group, branch, rawPos, expanded);
      if (!payload) {
        setDropIndicator(null);
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setDropIndicator({ kind: "module", productId: group.productId, moduleId: branch.id, position: rawPos });
    },
    onDragLeave: (event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
        setDropIndicator((prev) =>
          prev?.kind === "module" && prev.productId === group.productId && prev.moduleId === branch.id ? null : prev
        );
      }
    },
    onDrop: async (event) => {
      if (draggingRepositories) {
        setDropIndicator(null);
        if (!group.canManageRepositories || draggingRepositories.productId !== group.productId) return;
        event.preventDefault();
        void onDropRepositoriesToModule?.(group.productId, branch.id);
        return;
      }
      const drag = activeModDragRef.current;
      const rawPos = computeDropPosition(event);
      clearDrag();
      if (!drag) return;
      const payload = resolveModuleSortDrop(drag, group, branch, rawPos, expanded);
      if (!payload) return;
      event.preventDefault();
      try {
        await repositoryService.moveRepositoryModule(workspaceSlug, group.productId, payload);
        if (payload.target_parent_id) {
          expandMany([repoModuleKey(group.productId, payload.target_parent_id)]);
        }
        await onRefreshScope?.();
      } catch (e: any) {
        qaCaseSetToastError(e, t, "移动模块失败");
      }
    },
  });

  const renderRepoModule = (group: TScopeProductGroup, branch: TRepoModuleBranch, depth: number) => {
    const key = repoModuleKey(group.productId, branch.id);
    const hasChildren = branch.children.length > 0;
    const expanded = hasChildren && (searching || expandedKeys.has(key));
    const isActive =
      selection.kind === "module" && selection.productId === group.productId && selection.moduleId === branch.id;
    const canDrag = group.canManageRepositoryModules && !branch.locked;
    const isDragging = activeModDrag?.productId === group.productId && activeModDrag.module.id === branch.id;
    const dropPos =
      dropIndicator?.kind === "module" &&
      dropIndicator.productId === group.productId &&
      dropIndicator.moduleId === branch.id
        ? dropIndicator.position
        : null;

    return (
      <Fragment key={branch.id}>
        <ScopeTreeRow
          depth={depth}
          icon={<ModuleFolderIcon locked={branch.locked} />}
          label={<ScopeTreeHighlight text={branch.name} query={query} />}
          title={branch.name}
          count={branch.repoTotal}
          isActive={isActive}
          isExpanded={hasChildren ? expanded : undefined}
          onToggle={hasChildren ? () => toggleKey(key) : undefined}
          onSelect={() => onSelect({ kind: "module", productId: group.productId, moduleId: branch.id })}
          showDragGrip={canDrag}
          isDragging={isDragging}
          dropPosition={dropPos}
          rowProps={getModuleRowProps(group, branch, expanded, canDrag)}
          hoverAction={
            group.canManageRepositoryModules ? (
              <CustomMenu
                closeOnSelect
                placement="bottom-end"
                ellipsis
                buttonClassName="grid size-5 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-active hover:text-primary"
                optionsClassName="min-w-[136px]"
              >
                <CustomMenu.MenuItem
                  onClick={() => openCreateModule(group.productId, branch.id, branch.name)}
                  className="flex items-center gap-2 px-2 py-1.5 text-13 text-primary"
                >
                  <FolderPlus className="size-3.5 text-tertiary" />
                  添加子模块
                </CustomMenu.MenuItem>
                {!branch.locked && (
                  <CustomMenu.MenuItem
                    onClick={() => openRenameModule(group.productId, branch.id, branch.name)}
                    className="flex items-center gap-2 px-2 py-1.5 text-13 text-primary"
                  >
                    <Pencil className="size-3.5 text-tertiary" />
                    重命名
                  </CustomMenu.MenuItem>
                )}
                {!branch.locked && (
                  <CustomMenu.MenuItem
                    onClick={() => confirmDeleteModule(group, branch)}
                    className="flex items-center gap-2 px-2 py-1.5 text-13 text-danger-primary"
                  >
                    <Trash2 className="size-3.5" />
                    删除
                  </CustomMenu.MenuItem>
                )}
              </CustomMenu>
            ) : undefined
          }
        />
        {expanded && branch.children.map((child) => renderRepoModule(group, child, depth + 1))}
      </Fragment>
    );
  };

  const renderProduct = (group: TScopeProductGroup, children: TScopeProductGroup[] = []) => {
    const key = productKey(group.productId);
    const content = contentByProduct.get(group.productId);
    const visible = visibleContentByProduct.get(group.productId);
    const showUnassigned = Boolean(visible?.showUnassigned);
    const visibleBranches = visible?.branches ?? [];
    const canExpand = showUnassigned || visibleBranches.length > 0 || children.length > 0;
    const expanded = canExpand && (searching || expandedKeys.has(key));
    const isProductActive = selection.kind === "product" && selection.productId === group.productId;
    const isUnassignedActive = selection.kind === "unassigned" && selection.productId === group.productId;

    return (
      <Fragment key={group.productId}>
        <ScopeProductRow
          isSet={group.productIsSet}
          name={group.productName}
          shortName={group.productShortName}
          identifier={group.productIdentifier}
          query={query}
          titleSuffix={group.failed ? "：无查看权限" : ""}
          count={loading ? undefined : (content?.totalRepoCount ?? 0)}
          isActive={isProductActive}
          isExpanded={canExpand ? expanded : undefined}
          onToggle={canExpand ? () => toggleKey(key) : undefined}
          onSelect={() => onSelect({ kind: "product", productId: group.productId, moduleId: null })}
          hoverAction={
            <span className="flex items-center gap-0.5">
              {group.canManageRepositoryModules && !group.rootLocked && (
                <button
                  type="button"
                  title="新建模块"
                  aria-label="新建模块"
                  onClick={(event) => {
                    event.stopPropagation();
                    openCreateModule(group.productId, null);
                  }}
                  className="grid size-5 shrink-0 cursor-pointer place-items-center rounded-md text-tertiary transition-colors hover:bg-layer-transparent-active hover:text-primary"
                >
                  <FolderPlus className="size-3.5" strokeWidth={1.85} />
                </button>
              )}
              <ScopeTreeDetailButton onClick={() => onOpenProductDetail(group.productId)} />
            </span>
          }
          disableTooltip={activeModDrag !== null || draggingRepositories !== null}
          dropPosition={
            dropIndicator?.kind === "product" && dropIndicator.productId === group.productId ? "into" : null
          }
          rowProps={getProductRowDropProps(group)}
        />
        {expanded && showUnassigned && (
          <ScopeTreeRow
            depth={1}
            muted
            icon={<UnassignedModuleIcon />}
            label={<ScopeTreeHighlight text={UNASSIGNED_MODULE_LABEL} query={query} />}
            title={UNASSIGNED_MODULE_LABEL}
            count={content?.unassignedRepoCount ?? 0}
            isActive={isUnassignedActive}
            onSelect={() =>
              onSelect({ kind: "unassigned", productId: group.productId, moduleId: UNASSIGNED_MODULE_KEY })
            }
            dropPosition={
              dropIndicator?.kind === "unassigned" && dropIndicator.productId === group.productId ? "into" : null
            }
            rowProps={getUnassignedRowDropProps(group)}
          />
        )}
        {expanded && visibleBranches.map((branch) => renderRepoModule(group, branch, 1))}
        {expanded && children.length > 0 && (
          <ScopeSetChildren>{children.map((child) => renderProduct(child))}</ScopeSetChildren>
        )}
      </Fragment>
    );
  };

  return (
    <>
      <ScopeTreeAside
        title="产品与目录"
        searchPlaceholder="搜索产品或目录"
        query={query}
        onQueryChange={setQuery}
        onCollapseAll={() => setExpandedKeys(new Set())}
      >
        <ScopeTreeRow
          depth={0}
          strong
          icon={<LayoutGrid className="size-3.5" />}
          label="全部用例库"
          title="全部用例库"
          count={loading ? undefined : totalAllRepositories}
          isActive={selection.kind === "all"}
          onSelect={() => onSelect({ kind: "all", productId: null, moduleId: null })}
          className="mb-0.5"
        />
        {productTree.groups.map(({ set, children }) => renderProduct(set, children))}
        {productTree.standalone.map((group) => renderProduct(group))}
        {loading && <ScopeTreeNote>加载中…</ScopeTreeNote>}
        {searching && visibleGroups.length === 0 && <ScopeTreeNote>没有匹配项</ScopeTreeNote>}
      </ScopeTreeAside>

      <Modal
        open={Boolean(moduleModal)}
        title={
          moduleModal?.mode === "rename"
            ? "重命名模块"
            : moduleModal?.parentName
              ? `新建子模块（${moduleModal.parentName}）`
              : "新建模块"
        }
        okText="确定"
        cancelText="取消"
        confirmLoading={moduleSubmitting}
        onCancel={() => setModuleModal(null)}
        onOk={handleModuleModalSubmit}
        destroyOnHidden
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="name"
            label="模块名称"
            rules={[{ required: true, whitespace: true, message: "请输入模块名称" }]}
          >
            <Input placeholder="请输入模块名称" maxLength={120} autoFocus onPressEnter={handleModuleModalSubmit} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
};
