"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Search, X } from "lucide-react";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Checkbox, EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import type { TBulkDeleteModuleResult } from "@/services/qa/module-bulk.types";
import { ModuleFolderIcon } from "./module-folder-icon";
import { filterModuleTree } from "./module-tree-utils";
import type { TModuleTreeNode } from "./types";

const getErrorMessage = (error: unknown) => {
  if (error && typeof error === "object") {
    const payload = error as { error?: string; detail?: string };
    if (payload.error || payload.detail) return payload.error ?? payload.detail ?? "";
  }
  if (typeof error === "string" && error) return error;
  return "批量删除失败，请重试";
};

type TIndexedMeta = {
  nodeByKey: Map<string, TModuleTreeNode>;
  parentByKey: Map<string, string | null>;
  prefixByKey: Map<string, string>;
  directCountByKey: Map<string, number>;
  blockedKeys: Set<string>;
  branchKeys: string[];
};

const buildModalIndex = (nodes: TModuleTreeNode[], lockedKeys?: ReadonlySet<string>): TIndexedMeta => {
  const nodeByKey = new Map<string, TModuleTreeNode>();
  const parentByKey = new Map<string, string | null>();
  const prefixByKey = new Map<string, string>();
  const directCountByKey = new Map<string, number>();
  const blockedKeys = new Set<string>();
  const branchKeys: string[] = [];

  const walk = (list: TModuleTreeNode[], parentKey: string | null, prefix: string): boolean => {
    let anyBlocked = false;
    for (const node of list) {
      if (node.virtual) continue;
      nodeByKey.set(node.key, node);
      parentByKey.set(node.key, parentKey);
      prefixByKey.set(node.key, prefix);

      const children = (node.children ?? []).filter((child) => !child.virtual);
      if (children.length > 0) branchKeys.push(node.key);

      const childrenCountSum = children.reduce((sum, child) => sum + (child.count ?? 0), 0);
      directCountByKey.set(node.key, Math.max(0, (node.count ?? 0) - childrenCountSum));

      const nextPrefix = prefix ? `${prefix} / ${node.label}` : node.label;
      const childBlocked = walk(children, node.key, nextPrefix);
      const selfLocked = Boolean(lockedKeys?.has(node.key));
      if (selfLocked || childBlocked) {
        blockedKeys.add(node.key);
        anyBlocked = true;
      }
    }
    return anyBlocked;
  };

  walk(nodes, null, "");
  return { nodeByKey, parentByKey, prefixByKey, directCountByKey, blockedKeys, branchKeys };
};

const collectSubtreeDeletableKeys = (
  node: TModuleTreeNode,
  blockedKeys: ReadonlySet<string>,
  acc: string[] = []
): string[] => {
  if (!node.virtual && !blockedKeys.has(node.key)) acc.push(node.key);
  for (const child of node.children ?? []) {
    if (!child.virtual) collectSubtreeDeletableKeys(child, blockedKeys, acc);
  }
  return acc;
};

const collectListDeletableKeys = (
  list: TModuleTreeNode[],
  blockedKeys: ReadonlySet<string>,
  acc: string[] = []
): string[] => {
  for (const node of list) {
    if (node.virtual) continue;
    if (!blockedKeys.has(node.key)) acc.push(node.key);
    if (node.children?.length) collectListDeletableKeys(node.children, blockedKeys, acc);
  }
  return acc;
};

export type TModuleBulkDeleteModalProps = {
  isOpen: boolean;
  onClose: () => void;
  /** 当前真实模块树（「全部」「未归类」等虚拟节点会自动忽略） */
  nodes: TModuleTreeNode[];
  /** 受控锁定的模块 key 集合（如产品大类一级模块、研发模式受控客户需求模块） */
  lockedKeys?: ReadonlySet<string>;
  /** 受控节点右侧短标签，默认「产品大类受控」 */
  lockedBadgeText?: string;
  /** 受控节点悬停完整说明 */
  lockedNote?: string;
  /** 模块下挂靠条目的名称与量词，默认需求 */
  itemLabel?: { noun: string; unit: string };
  onSubmit: (moduleIds: string[]) => Promise<TBulkDeleteModuleResult>;
  /** 删除成功后的回调（回传接口结果及本次移至未归类的条目数） */
  onDeleted?: (result: TBulkDeleteModuleResult, affectedItemCount: number) => void;
};

/**
 * 批量删除模块弹窗（与 ModuleBulkCreateModal 对称的双栏结构）：
 * 左栏在宽敞树上搜索、展开、勾选可删模块（受控模块置灰禁用但可展开勾选其下子模块）；
 * 右栏实时列出待删除模块（含随父模块级联删除的子模块路径与关联条目数），不在侧栏窄树内塞复选框。
 */
export const ModuleBulkDeleteModal = ({
  isOpen,
  onClose,
  nodes,
  lockedKeys,
  lockedBadgeText = "产品大类受控",
  lockedNote,
  itemLabel = { noun: "需求", unit: "条需求" },
  onSubmit,
  onDeleted,
}: TModuleBulkDeleteModalProps) => {
  const [query, setQuery] = useState("");
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const [checkedIds, setCheckedIds] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const realNodes = useMemo(() => nodes.filter((node) => !node.virtual), [nodes]);
  const meta = useMemo(() => buildModalIndex(realNodes, lockedKeys), [realNodes, lockedKeys]);

  useEffect(() => {
    if (!isOpen) return;
    setQuery("");
    setCheckedIds(new Set());
    setError(null);
    // 默认展开含有子模块的受控根节点，便于直接看到内部可删的子模块
    const initialExpanded = new Set<string>();
    for (const node of realNodes) {
      if (meta.blockedKeys.has(node.key) && node.children?.length) {
        initialExpanded.add(node.key);
      }
    }
    setExpandedKeys(initialExpanded);
    // 只在打开弹窗时初始化一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const searching = query.trim().length > 0;
  const visibleNodes = useMemo(() => filterModuleTree(realNodes, query), [realNodes, query]);
  const visibleDeletableKeys = useMemo(
    () => collectListDeletableKeys(visibleNodes, meta.blockedKeys),
    [visibleNodes, meta.blockedKeys]
  );

  const allVisibleChecked =
    visibleDeletableKeys.length > 0 && visibleDeletableKeys.every((key) => checkedIds.has(key));
  const allBranchesExpanded =
    meta.branchKeys.length > 0 && meta.branchKeys.every((key) => expandedKeys.has(key));

  const hasCheckedDescendant = (node: TModuleTreeNode): boolean =>
    (node.children ?? []).some(
      (child) => !child.virtual && (checkedIds.has(child.key) || hasCheckedDescendant(child))
    );

  // 计算实际即将删除的完整模块列表（父模块被勾选时，其全部后代子模块随 CASCADE 一并删除）
  const selection = useMemo(() => {
    const items: { key: string; label: string; prefix: string; directCount: number }[] = [];
    const finalKeys = new Set<string>();
    let cascadedChildCount = 0;
    let affectedItemCount = 0;

    const walk = (list: TModuleTreeNode[], ancestorDeleting: boolean) => {
      for (const node of list) {
        if (node.virtual) continue;
        const isBlocked = meta.blockedKeys.has(node.key);
        if (isBlocked) {
          walk(node.children ?? [], false);
          continue;
        }
        const selfChecked = checkedIds.has(node.key);
        const deleting = ancestorDeleting || selfChecked;
        if (deleting) {
          finalKeys.add(node.key);
          if (ancestorDeleting) cascadedChildCount += 1;
          const directCount = meta.directCountByKey.get(node.key) ?? 0;
          affectedItemCount += directCount;
          items.push({
            key: node.key,
            label: node.label,
            prefix: meta.prefixByKey.get(node.key) ?? "",
            directCount,
          });
        }
        walk(node.children ?? [], deleting);
      }
    };

    walk(realNodes, false);
    return {
      items,
      finalKeys,
      totalCount: items.length,
      cascadedChildCount,
      affectedItemCount,
    };
  }, [realNodes, checkedIds, meta]);

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleNodeCheck = (key: string) => {
    const node = meta.nodeByKey.get(key);
    if (!node || meta.blockedKeys.has(key)) return;
    if (error) setError(null);

    const subtreeKeys = collectSubtreeDeletableKeys(node, meta.blockedKeys);
    setCheckedIds((prev) => {
      const next = new Set(prev);
      const willCheck = !next.has(key);
      if (willCheck) {
        // 勾选父模块：联动勾选全部子模块（反映级联删除事实）；单独勾子模块不反向吞并父模块
        for (const id of subtreeKeys) next.add(id);
      } else {
        // 取消勾选：取消自身及后代，同时解除已勾选祖先的整树删除态（保留其余已选兄弟）
        for (const id of subtreeKeys) next.delete(id);
        let parent = meta.parentByKey.get(key) ?? null;
        while (parent) {
          next.delete(parent);
          parent = meta.parentByKey.get(parent) ?? null;
        }
      }
      return next;
    });
  };

  const handleToggleSelectAll = () => {
    if (visibleDeletableKeys.length === 0) return;
    if (error) setError(null);
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleChecked) {
        for (const key of visibleDeletableKeys) next.delete(key);
      } else {
        for (const key of visibleDeletableKeys) next.add(key);
      }
      return next;
    });
  };

  const handleToggleExpandAll = () => {
    if (allBranchesExpanded) setExpandedKeys(new Set());
    else setExpandedKeys(new Set(meta.branchKeys));
  };

  const handleSubmit = async () => {
    if (selection.totalCount === 0 || isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const result = await onSubmit(Array.from(selection.finalKeys));
      setToast({ type: TOAST_TYPE.SUCCESS, title: `已删除 ${result.deleted} 个模块` });
      onDeleted?.(result, selection.affectedItemCount);
      onClose();
    } catch (submitError) {
      setError(getErrorMessage(submitError));
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderTreeRows = (list: TModuleTreeNode[], depth: number): React.ReactNode =>
    list
      .filter((node) => !node.virtual)
      .map((node) => {
        const children = (node.children ?? []).filter((child) => !child.virtual);
        const hasChildren = children.length > 0;
        const expanded = hasChildren && (searching || expandedKeys.has(node.key));
        const isLocked = Boolean(lockedKeys?.has(node.key));
        const isBlocked = meta.blockedKeys.has(node.key);
        const isChecked = !isBlocked && checkedIds.has(node.key);
        const isIndeterminate = !isChecked && hasCheckedDescendant(node);
        const directCount = meta.directCountByKey.get(node.key) ?? 0;
        const rowHint = isLocked ? (lockedNote ?? lockedBadgeText) : node.label;

        return (
          <div key={node.key}>
            <div
              role="treeitem"
              aria-selected={isChecked}
              aria-expanded={hasChildren ? expanded : undefined}
              title={rowHint}
              onClick={() => {
                if (isBlocked) {
                  if (hasChildren) toggleExpand(node.key);
                  return;
                }
                toggleNodeCheck(node.key);
              }}
              style={{ paddingLeft: 6 + depth * 20 }}
              className={cn(
                "flex h-8 cursor-pointer items-center gap-1.5 rounded-md pr-2.5 transition-colors select-none",
                isChecked ? "bg-accent-subtle" : "hover:bg-layer-transparent-hover",
                isBlocked && "text-tertiary"
              )}
            >
              {hasChildren ? (
                <button
                  type="button"
                  aria-label={expanded ? "收起" : "展开"}
                  onClick={(event) => {
                    event.stopPropagation();
                    toggleExpand(node.key);
                  }}
                  className="grid size-4 shrink-0 place-items-center rounded text-tertiary hover:text-primary"
                >
                  {expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                </button>
              ) : (
                <span className="size-4 shrink-0" />
              )}

              <span onClick={(event) => event.stopPropagation()} className="inline-flex items-center">
                <Checkbox
                  checked={isChecked}
                  indeterminate={isIndeterminate}
                  disabled={isBlocked}
                  onChange={() => toggleNodeCheck(node.key)}
                  className="size-3.5"
                  iconClassName="size-3"
                  aria-label={`选择模块 ${node.label}`}
                />
              </span>

              <ModuleFolderIcon locked={isLocked} className="size-[15px]" />

              <span
                className={cn(
                  "min-w-0 flex-1 truncate text-13",
                  isBlocked ? "text-tertiary" : isChecked ? "font-medium text-primary" : "text-primary"
                )}
              >
                {node.label}
              </span>

              {isLocked ? (
                <span className="shrink-0 rounded bg-layer-1 px-1.5 py-0.5 text-12 text-tertiary">
                  {lockedBadgeText}
                </span>
              ) : directCount > 0 ? (
                <span className="shrink-0 rounded bg-layer-1 px-1.5 py-0.5 text-12 text-secondary tabular-nums">
                  {directCount} {itemLabel.unit}
                </span>
              ) : null}
            </div>
            {expanded && renderTreeRows(children, depth + 1)}
          </div>
        );
      });

  return (
    <ModalCore isOpen={isOpen} handleClose={onClose} position={EModalPosition.TOP} width={EModalWidth.XXXXL}>
      <div className="flex items-center justify-between border-b border-subtle px-5 py-4">
        <h2 className="text-18 font-semibold text-primary">批量删除模块</h2>
        <button
          type="button"
          className="grid size-8 place-items-center rounded-md text-secondary transition-colors hover:bg-layer-transparent-hover disabled:opacity-50"
          onClick={onClose}
          disabled={isSubmitting}
          aria-label="关闭"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="flex flex-col gap-4 px-5 py-5">
        <div className="grid grid-cols-1 gap-5 md:grid-cols-[1.28fr_1fr]">
          {/* 左栏：模块选择树 */}
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex h-6 items-center justify-between gap-2">
              <span className="text-14 font-medium text-primary">选择模块</span>
              <div className="flex items-center gap-2">
                {meta.branchKeys.length > 0 && (
                  <button
                    type="button"
                    onClick={handleToggleExpandAll}
                    className="rounded px-1.5 py-0.5 text-12 font-medium text-secondary transition-colors hover:bg-layer-transparent-hover hover:text-primary"
                  >
                    {allBranchesExpanded ? "收起全部" : "展开全部"}
                  </button>
                )}
                {visibleDeletableKeys.length > 0 && (
                  <button
                    type="button"
                    onClick={handleToggleSelectAll}
                    className="rounded px-1.5 py-0.5 text-12 font-medium text-accent-primary transition-colors hover:bg-accent-subtle"
                  >
                    {allVisibleChecked ? "取消全选" : "全选"}
                  </button>
                )}
              </div>
            </div>

            <div className="flex h-[380px] flex-col overflow-hidden rounded-md border border-subtle bg-surface-1">
              <div className="flex h-9 shrink-0 items-center gap-2 border-b border-subtle bg-surface-2 px-2.5">
                <Search className="size-3.5 shrink-0 text-tertiary" />
                <input
                  type="text"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜索模块名称"
                  aria-label="搜索模块名称"
                  className="h-full min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label="清空搜索"
                    className="grid size-5 place-items-center rounded text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </div>

              <div role="tree" className="vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-y-auto p-1.5">
                {visibleNodes.length > 0 ? (
                  renderTreeRows(visibleNodes, 0)
                ) : (
                  <div className="pt-12 text-center text-13 text-placeholder">
                    {searching ? "没有匹配的模块" : "暂无可删除的模块"}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 右栏：待删除模块预览清单 */}
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex h-6 items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-14 font-medium text-primary">
                <span>待删除模块</span>
                {selection.totalCount > 0 && (
                  <span className="text-12 font-medium text-tertiary tabular-nums">({selection.totalCount})</span>
                )}
              </span>
              {selection.totalCount > 0 && (
                <button
                  type="button"
                  onClick={() => setCheckedIds(new Set())}
                  className="rounded px-1.5 py-0.5 text-12 font-medium text-secondary transition-colors hover:bg-layer-transparent-hover hover:text-primary"
                >
                  清空
                </button>
              )}
            </div>

            <div className="flex h-[380px] flex-col rounded-md bg-layer-1 px-3 py-2.5">
              {selection.totalCount === 0 ? (
                <div className="m-auto text-center text-13 text-placeholder">在左侧勾选需要删除的模块</div>
              ) : (
                <>
                  <div className="vertical-scrollbar scrollbar-sm flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
                    {selection.items.map((item) => {
                      const fullPath = item.prefix ? `${item.prefix} / ${item.label}` : item.label;
                      return (
                        <div
                          key={item.key}
                          className="flex h-[30px] shrink-0 items-center gap-2 rounded-md px-2 text-13 text-primary transition-colors hover:bg-surface-1"
                        >
                          <ModuleFolderIcon className="size-3.5" />
                          <span className="min-w-0 flex-1 truncate" title={fullPath}>
                            {item.prefix && <span className="text-tertiary">{item.prefix} / </span>}
                            <span>{item.label}</span>
                          </span>
                          {item.directCount > 0 && (
                            <span className="shrink-0 text-12 text-secondary tabular-nums">
                              {item.directCount} {itemLabel.unit}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => toggleNodeCheck(item.key)}
                            aria-label={`移除 ${item.label}`}
                            className="grid size-5 shrink-0 place-items-center rounded text-tertiary transition-colors hover:bg-layer-2 hover:text-primary"
                          >
                            <X className="size-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-2 shrink-0 border-t border-subtle pt-2.5 text-12 leading-relaxed text-secondary">
                    {selection.affectedItemCount > 0
                      ? `模块下的 ${selection.affectedItemCount} ${itemLabel.unit}不会被删除，将移至「未归类」。`
                      : `所选模块下暂无关联${itemLabel.noun}，删除后不可恢复。`}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {error && <p className="-mt-1 text-12 text-danger-primary">{error}</p>}
      </div>

      <div className="flex items-center gap-2 border-t border-subtle px-5 py-3">
        <span className="min-w-0 flex-1 truncate text-13 text-secondary">
          {selection.totalCount > 0 && (
            <>
              将删除 <b className="font-semibold text-primary">{selection.totalCount}</b> 个模块
              {selection.cascadedChildCount > 0 ? `（含 ${selection.cascadedChildCount} 个子模块）` : ""}
            </>
          )}
        </span>
        <Button variant="secondary" size="lg" onClick={onClose} disabled={isSubmitting}>
          取消
        </Button>
        <Button
          variant="error-fill"
          size="lg"
          onClick={() => void handleSubmit()}
          loading={isSubmitting}
          disabled={selection.totalCount === 0 || isSubmitting}
        >
          {selection.totalCount > 0 ? `删除 ${selection.totalCount} 个模块` : "删除"}
        </Button>
      </div>
    </ModalCore>
  );
};
