"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FolderPlus, Layers, ListPlus, Lock, Pencil, Trash2 } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  TCreateRequirementModulePayload,
  TMoveRequirementModulePayload,
  TRequirementModule,
  TUpdateRequirementModulePayload,
} from "@plane/types";
import { AlertModalCore } from "@plane/ui";
import {
  MODULE_TREE_ROOT_KEY,
  ModuleBulkCreateModal,
  ModuleBulkDeleteModal,
  ModuleFolderIcon,
  ModuleTreePanel,
  UNASSIGNED_MODULE_KEY,
  prependUnassignedNode,
  collectAncestorKeys,
  indexModuleTree,
  isInSubtree,
  type TModuleTreeDropEvent,
  type TModuleTreeEditing,
  type TModuleTreeMenuItem,
  type TModuleTreeNode,
  type TModuleTreeProps,
} from "@/components/qa/module-tree";
import type { TBulkDeleteModuleResult, TBulkModuleItem, TBulkModuleResult } from "@/services/qa/module-bulk.types";

/**
 * 侧栏用到的模块树数据入口：需求模块（useRequirementModules）与用例库模块
 * （useCaseRepositoryModules）都满足这个形状。
 */
export type TModuleSidebarStore = {
  modules: TRequirementModule[];
  total: number;
  unassigned: number;
  isLoading: boolean;
  createModule: (payload: TCreateRequirementModulePayload) => Promise<unknown>;
  /** 有则出「批量新建」入口 */
  bulkCreateModules?: (parent: string | null, items: TBulkModuleItem[]) => Promise<TBulkModuleResult>;
  updateModule: (moduleId: string, payload: TUpdateRequirementModulePayload) => Promise<unknown>;
  moveModule: (payload: TMoveRequirementModulePayload) => Promise<unknown>;
  deleteModule: (moduleId: string) => Promise<void>;
  /** 有则出「批量删除」入口 */
  bulkDeleteModules?: (moduleIds: string[]) => Promise<TBulkDeleteModuleResult>;
};

const getErrorMessage = (error: unknown, fallback: string) => {
  if (error && typeof error === "object") {
    const payload = error as { error?: string; detail?: string };
    return payload.error ?? payload.detail ?? fallback;
  }
  if (typeof error === "string") return error;
  return fallback;
};

/** markLocked：产品设置了产品模板时，来自模板的一级模块换带锁黄色文件夹图标，且不可拖动 */
const toTreeNodes = (list: TRequirementModule[], markLocked: boolean): TModuleTreeNode[] =>
  list.map((item) => {
    const locked = markLocked && Boolean(item.locked);
    return {
      key: item.id,
      label: item.name,
      count: item.count,
      icon: locked ? <ModuleFolderIcon locked /> : undefined,
      draggable: locked ? false : undefined,
      children: toTreeNodes(item.children ?? [], markLocked),
    };
  });

const collectLockedKeys = (list: TRequirementModule[], keys = new Set<string>()) => {
  for (const item of list) {
    if (item.locked) keys.add(item.id);
    if (item.children?.length) collectLockedKeys(item.children, keys);
  }
  return keys;
};

const hasAnyUnlockedModule = (list: TRequirementModule[], lockedKeys: ReadonlySet<string>): boolean =>
  list.some((item) => !lockedKeys.has(item.id) || (item.children ? hasAnyUnlockedModule(item.children, lockedKeys) : false));

const collectNodeSubtreeKeys = (node: TModuleTreeNode, acc: string[] = []): string[] => {
  if (!node.virtual) acc.push(node.key);
  for (const child of node.children ?? []) collectNodeSubtreeKeys(child, acc);
  return acc;
};

type TProps = {
  store: TModuleSidebarStore;
  selectedModuleId: string | null;
  onSelect: (moduleId: string | null) => void;
  /** 无写权限的成员仍可按模块过滤，只是没有增删改入口 */
  readonly?: boolean;
  /**
   * 产品设置了产品模板或项目受研发模式管控时传来源名称：第一层模块由模板统一维护，树头不再能建一级模块，
   * locked 节点只能建子模块（标准库页不传，库的第一层自由维护）。
   */
  lockedRootCategoryName?: string;
  /** 自定义受控锁定提示语（不传则按产品大类词条生成） */
  lockedNote?: string;
  /** 批量删除弹窗内受控节点的短标签，默认「产品大类受控」 */
  lockedBadgeText?: string;
  /** 批量新建禁用「顶级」时的说明文案 */
  topLevelBlockedNote?: string;
  /** 模块下挂靠条目的名称与量词（批量删除预览用），默认需求 */
  itemLabel?: { noun: string; unit: string };
  /** 拖动模块成功后回调：选中的模块子树可能变了，页面据此重拉右侧列表 */
  onModuleMoved?: () => void;
  /** 删除（单删或批量删）模块成功后回调，供页面按需刷新右侧列表上的所属模块显示 */
  onModulesDeleted?: (deletedIds: string[], affectedItemCount: number, selectedReset: boolean) => void;
  /** 「全部」行的文字，默认「全部需求」 */
  allLabel?: string;
  /** 删除确认的正文，默认按需求的口径 */
  getDeleteConfirmContent?: (node: TModuleTreeNode) => string;
  /**
   * 产品属于产品集时，引用需求所在的产品集模块：作为同一棵树末尾的一个分组节点（名称 = 产品集名），
   * 组内模块只读（不可拖、不能当落点、没有 ⋯ 菜单），点选照常按模块筛列表。
   */
  referencedGroup?: { label: string; count?: number; modules: TRequirementModule[] };
  /** 从树外拖进模块（标准需求库表格的行拖到模块 / 未归类上），透传给 ModuleTree */
  externalDrop?: TModuleTreeProps["externalDrop"];
};

/** 产品集分组节点本身不对应模块：点它只展开 / 收起 */
const REFERENCED_GROUP_KEY = "__product_set_group__";

const toReadonlyTreeNodes = (list: TRequirementModule[]): TModuleTreeNode[] =>
  list.map((item) => ({
    key: item.id,
    label: item.name,
    count: item.count,
    virtual: true,
    children: toReadonlyTreeNodes(item.children ?? []),
  }));

/**
 * 库页 / 产品页左侧的可编辑模块树侧栏：建 / 重命名 / 删 / 拖动（换父级、排序）模块 + 点击过滤。
 * 外壳与树体用测试管理共用的 ModuleTreePanel（可拖宽、可收起、可搜索），行样式同项目研发需求页。
 */
export const RequirementModuleSidebar = (props: TProps) => {
  const {
    store,
    selectedModuleId,
    onSelect,
    readonly = false,
    lockedRootCategoryName,
    lockedNote,
    lockedBadgeText,
    topLevelBlockedNote,
    itemLabel,
    onModuleMoved,
    onModulesDeleted,
    allLabel: allLabelProp,
    getDeleteConfirmContent,
    referencedGroup,
    externalDrop,
  } = props;
  const isRootLocked = Boolean(lockedRootCategoryName);
  const { t } = useTranslation();
  const resolvedLockedNote =
    lockedNote ?? t("requirement_modules.locked_by_category", { name: lockedRootCategoryName ?? "" });
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);
  const [editing, setEditing] = useState<TModuleTreeEditing>(null);
  const [deleteTarget, setDeleteTarget] = useState<TModuleTreeNode | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  /** 批量新建弹窗：undefined = 关；null = 顶级；string = 上级模块 */
  const [bulkParent, setBulkParent] = useState<string | null | undefined>(undefined);
  const [isBulkDeleteOpen, setIsBulkDeleteOpen] = useState(false);
  const canBulk = !readonly && Boolean(store.bulkCreateModules);

  const treeNodes = useMemo(() => toTreeNodes(store.modules, isRootLocked), [store.modules, isRootLocked]);
  const lockedKeys = useMemo(
    () => (isRootLocked ? collectLockedKeys(store.modules) : new Set<string>()),
    [store.modules, isRootLocked]
  );
  const canBulkDelete = useMemo(
    () => !readonly && Boolean(store.bulkDeleteModules) && hasAnyUnlockedModule(store.modules, lockedKeys),
    [readonly, store.bulkDeleteModules, store.modules, lockedKeys]
  );
  const isUnassignedSelected = selectedModuleId === UNASSIGNED_MODULE_KEY;
  // 「全部」下第一行是「未归类」（有未归类数据就出，见 prependUnassignedNode）
  const referencedNode = useMemo<TModuleTreeNode | null>(
    () =>
      referencedGroup && referencedGroup.modules.length > 0
        ? {
            key: REFERENCED_GROUP_KEY,
            label: referencedGroup.label,
            count: referencedGroup.count,
            // 产品集一律靛色叠层图标（同项目里的产品范围树）；图标自带颜色，盖过树行给图标位的灰色
            icon: <Layers className="size-3.5 text-label-indigo-icon" />,
            virtual: true,
            children: toReadonlyTreeNodes(referencedGroup.modules),
          }
        : null,
    [referencedGroup]
  );
  // 从树外拖东西进来时（标准库拖进模块）「未归类」即使计数为 0 也留着，好把库拖出模块
  const isExternalDragging = Boolean(externalDrop?.active);
  const displayNodes = useMemo(() => {
    const own = prependUnassignedNode(treeNodes, store.unassigned, {
      keepWhenEmpty: isUnassignedSelected || isExternalDragging,
    }).map((node) =>
      node.key === UNASSIGNED_MODULE_KEY ? { ...node, label: t("requirement_modules.unassigned") } : node
    );
    return referencedNode ? [...own, referencedNode] : own;
  }, [treeNodes, store.unassigned, isUnassignedSelected, isExternalDragging, referencedNode, t]);
  const { nodeByKey, parentByKey } = useMemo(() => indexModuleTree(displayNodes), [displayNodes]);

  // 产品集分组默认展开：引用进来的模块一眼可见
  useEffect(() => {
    if (referencedNode)
      setExpandedKeys((prev) => (prev.includes(REFERENCED_GROUP_KEY) ? prev : [...prev, REFERENCED_GROUP_KEY]));
  }, [referencedNode]);

  // 选中项（通常来自 URL 或前进/后退）藏在收起的分支里时，把它的祖先展开；
  // 同一选中项只自动展开一次，避免用户手动折叠父节点时被反复弹开
  const lastExpandedTargetRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedModuleId) {
      lastExpandedTargetRef.current = null;
      return;
    }
    if (lastExpandedTargetRef.current === selectedModuleId || displayNodes.length === 0) return;
    const ancestors = collectAncestorKeys(displayNodes, selectedModuleId);
    if (ancestors === null) return;
    lastExpandedTargetRef.current = selectedModuleId;
    if (ancestors.length) setExpandedKeys((prev) => Array.from(new Set([...prev, ...ancestors])));
  }, [selectedModuleId, displayNodes]);

  const showError = useCallback(
    (error: unknown, fallbackKey: string) =>
      setToast({ type: TOAST_TYPE.ERROR, title: t("error"), message: getErrorMessage(error, t(fallbackKey)) }),
    [t]
  );

  const startCreate = (parentKey: string) => {
    setEditing({ kind: "create", parentKey });
    if (parentKey !== MODULE_TREE_ROOT_KEY)
      setExpandedKeys((prev) => (prev.includes(parentKey) ? prev : [...prev, parentKey]));
  };

  const handleEditCommit = async (value: string) => {
    const current = editing;
    setEditing(null);
    const name = value.trim();
    if (!current || !name || readonly) return;
    if (current.kind === "create") {
      try {
        await store.createModule({
          name,
          parent: current.parentKey === MODULE_TREE_ROOT_KEY ? null : current.parentKey,
        });
      } catch (error) {
        showError(error, "requirement_modules.toast.create_failed");
      }
      return;
    }
    if (name === current.initialValue) return;
    try {
      await store.updateModule(current.key, { name });
    } catch (error) {
      showError(error, "requirement_modules.toast.rename_failed");
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      const removedIds = collectNodeSubtreeKeys(deleteTarget);
      const affectedCount = deleteTarget.count ?? 0;
      // 选中项落在被删子树里时要退回「全部」，子树关系得在删除前从当前树里算
      const selectedWillBeGone =
        selectedModuleId !== null &&
        (selectedModuleId === deleteTarget.key || isInSubtree(deleteTarget, selectedModuleId));
      await store.deleteModule(deleteTarget.key);
      if (selectedWillBeGone) onSelect(null);
      onModulesDeleted?.(removedIds, affectedCount, selectedWillBeGone);
      setDeleteTarget(null);
    } catch (error) {
      showError(error, "requirement_modules.toast.delete_failed");
    } finally {
      setIsDeleting(false);
    }
  };

  /**
   * 拖拽落点 → 移动接口参数：落在模块上 = 移进去（追加到末尾），落在「全部」上 = 移到一级，
   * 落在两行之间 = 与目标同级、插到它前 / 后。
   */
  const handleDrop = async ({ dragKey, targetKey, position }: TModuleTreeDropEvent) => {
    if (readonly) return;
    const targetParentId =
      position === "into" ? (targetKey === MODULE_TREE_ROOT_KEY ? null : targetKey) : parentByKey.get(targetKey);
    if (targetParentId === undefined) return;
    // 设置了产品模板的产品：第一层由模板维护，不能把模块提到一级，也不能在一级之间排序
    if (isRootLocked && targetParentId === null) {
      setToast({
        type: TOAST_TYPE.ERROR,
        title: t("error"),
        message: resolvedLockedNote,
      });
      return;
    }
    try {
      await store.moveModule({
        module_id: dragKey,
        target_parent_id: targetParentId,
        ...(position === "into" ? {} : { anchor_id: targetKey, placement: position }),
      });
      if (targetParentId) setExpandedKeys((prev) => (prev.includes(targetParentId) ? prev : [...prev, targetParentId]));
      if (selectedModuleId && selectedModuleId !== UNASSIGNED_MODULE_KEY) onModuleMoved?.();
    } catch (error) {
      showError(error, "requirement_modules.toast.move_failed");
    }
  };

  const getMenuItems = (node: TModuleTreeNode): TModuleTreeMenuItem[] => {
    if (readonly) return [];
    const addChildItems: TModuleTreeMenuItem[] = [
      {
        key: "add",
        label: t("requirement_modules.add_child"),
        icon: <FolderPlus className="size-3.5" strokeWidth={1.75} />,
        onClick: () => startCreate(node.key),
      },
      ...(canBulk
        ? [
            {
              key: "bulk-add",
              label: "批量添加子模块",
              icon: <ListPlus className="size-3.5" strokeWidth={1.75} />,
              onClick: () => setBulkParent(node.key),
            },
          ]
        : []),
    ];
    // 来自产品模板的一级模块：只能往下建，改名 / 删除要去产品模板里做
    if (lockedKeys.has(node.key)) {
      return [
        ...addChildItems,
        {
          key: "locked-note",
          label: resolvedLockedNote,
          icon: <Lock className="size-3" strokeWidth={1.75} />,
          note: true,
          onClick: () => undefined,
        },
      ];
    }
    return [
      ...addChildItems,
      {
        key: "rename",
        label: t("requirement_modules.rename"),
        icon: <Pencil className="size-3.5" strokeWidth={1.75} />,
        onClick: () => setEditing({ kind: "rename", key: node.key, initialValue: node.label }),
      },
      {
        key: "delete",
        label: t("requirement_modules.delete"),
        icon: <Trash2 className="size-3.5" strokeWidth={1.75} />,
        danger: true,
        onClick: () => setDeleteTarget(node),
      },
    ];
  };

  const allLabel = allLabelProp ?? t("requirement_modules.all");

  return (
    <>
      <ModuleTreePanel
        title={t("requirement_modules.sidebar_label")}
        root={{ label: allLabel, count: store.total }}
        nodes={displayNodes}
        selectedKey={selectedModuleId ?? MODULE_TREE_ROOT_KEY}
        onSelect={(key) => {
          if (key === REFERENCED_GROUP_KEY) {
            setExpandedKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
            return;
          }
          onSelect(key === MODULE_TREE_ROOT_KEY ? null : key);
        }}
        expandedKeys={expandedKeys}
        onExpandedKeysChange={setExpandedKeys}
        editing={editing}
        onEditCommit={(value) => void handleEditCommit(value)}
        onEditCancel={() => setEditing(null)}
        getMenuItems={getMenuItems}
        dragMode={readonly ? "none" : "sort"}
        onDrop={(event) => void handleDrop(event)}
        externalDrop={externalDrop}
        onAddRoot={readonly || isRootLocked ? undefined : () => startCreate(MODULE_TREE_ROOT_KEY)}
        onBulkAdd={
          canBulk
            ? () =>
                // 选中的是「未归类」或产品集分组里的模块（都是只读节点）时，批量新建落到一级
                setBulkParent(selectedModuleId && !nodeByKey.get(selectedModuleId)?.virtual ? selectedModuleId : null)
            : undefined
        }
        onBulkDelete={canBulkDelete ? () => setIsBulkDeleteOpen(true) : undefined}
        railLabel={(selectedModuleId && nodeByKey.get(selectedModuleId)?.label) || allLabel}
        loading={store.isLoading}
        emptyText={t("requirement_modules.empty")}
      />
      {store.bulkCreateModules && (
        <ModuleBulkCreateModal
          isOpen={bulkParent !== undefined}
          onClose={() => setBulkParent(undefined)}
          nodes={treeNodes}
          defaultParentKey={bulkParent ?? null}
          allowTopLevel={!isRootLocked}
          topLevelBlockedNote={topLevelBlockedNote}
          onSubmit={store.bulkCreateModules}
          onCreated={(parentKey, result) =>
            // 展开上级和新建的模块，让新子树直接可见
            setExpandedKeys((prev) => Array.from(new Set([...prev, ...(parentKey ? [parentKey] : []), ...result.ids])))
          }
        />
      )}
      {store.bulkDeleteModules && (
        <ModuleBulkDeleteModal
          isOpen={isBulkDeleteOpen}
          onClose={() => setIsBulkDeleteOpen(false)}
          nodes={treeNodes}
          lockedKeys={lockedKeys}
          lockedBadgeText={lockedBadgeText}
          lockedNote={isRootLocked ? resolvedLockedNote : undefined}
          itemLabel={itemLabel}
          onSubmit={store.bulkDeleteModules}
          onDeleted={(result, affectedCount) => {
            const removedSet = new Set(result.ids);
            const selectedWillBeGone =
              selectedModuleId !== null &&
              selectedModuleId !== UNASSIGNED_MODULE_KEY &&
              removedSet.has(selectedModuleId);
            if (selectedWillBeGone) onSelect(null);
            onModulesDeleted?.(result.ids, affectedCount, selectedWillBeGone);
          }}
        />
      )}
      <AlertModalCore
        isOpen={deleteTarget !== null}
        handleClose={() => setDeleteTarget(null)}
        handleSubmit={() => void handleDeleteConfirm()}
        isSubmitting={isDeleting}
        title={t("requirement_modules.delete_confirm_title")}
        content={
          deleteTarget && getDeleteConfirmContent
            ? getDeleteConfirmContent(deleteTarget)
            : t("requirement_modules.delete_confirm_content", { name: deleteTarget?.label ?? "" })
        }
        // AlertModalCore 的按钮默认是英文硬编码
        primaryButtonText={{ default: t("delete"), loading: t("deleting") }}
        secondaryButtonText={t("cancel")}
      />
    </>
  );
};
