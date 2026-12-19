"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Layers, LayoutGrid, Search } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Checkbox } from "@plane/ui";
import { cn } from "@plane/utils";
import { ProductCompactName, ProductIdentifierBadge } from "@/components/products/product-display";
import {
  ModuleFolderIcon,
  ModuleTreeResizeHandle,
  UnassignedModuleIcon,
  useModuleTreeResize,
} from "@/components/qa/module-tree";
import {
  COPY_ALL_NODE,
  COPY_UNASSIGNED_NODE,
  getCopyCheckState,
  type TCopySourceModuleNode,
} from "@/hooks/store/use-requirement-copy";
import type { TCopyCandidateProduct } from "@/services/requirement-copy.service";

type TCopySourceSidebarProps = {
  candidates: TCopyCandidateProduct[];
  targetProductTemplateId?: string | null;
  sourceProductId: string;
  selectedSourceProduct: TCopyCandidateProduct | null;
  onSelectSourceProduct: (productId: string) => void;
  pickedCountOfProduct: (productId: string) => number;
  isLoadingSourceTree: boolean;
  allIds: string[];
  unassignedIds: string[];
  nodes: TCopySourceModuleNode[];
  activeTreeNode: string;
  onSelectTreeNode: (nodeKey: string) => void;
  treeSearch: string;
  onTreeSearchChange: (value: string) => void;
  pickedCountIn: (productId: string, ids: string[]) => number;
  onToggleIds: (productId: string, ids: string[]) => void;
};

function filterSourceModuleNodes(nodes: TCopySourceModuleNode[], keyword: string): TCopySourceModuleNode[] {
  if (!keyword) return nodes;
  const result: TCopySourceModuleNode[] = [];
  for (const node of nodes) {
    if (node.name.toLowerCase().includes(keyword)) {
      result.push(node);
      continue;
    }
    const children = filterSourceModuleNodes(node.children, keyword);
    if (children.length > 0) {
      result.push({ ...node, children });
    }
  }
  return result;
}

export const CopySourceSidebar: React.FC<TCopySourceSidebarProps> = ({
  candidates,
  targetProductTemplateId = null,
  sourceProductId,
  selectedSourceProduct,
  onSelectSourceProduct,
  pickedCountOfProduct,
  isLoadingSourceTree,
  allIds,
  unassignedIds,
  nodes,
  activeTreeNode,
  onSelectTreeNode,
  treeSearch,
  onTreeSearchChange,
  pickedCountIn,
  onToggleIds,
}) => {
  const { t } = useTranslation();
  const { width, isResizing, startResize } = useModuleTreeResize({ defaultWidth: 272, minWidth: 220, maxWidth: 400 });

  const [productDropdownOpen, setProductDropdownOpen] = useState(false);
  const [productQuery, setProductQuery] = useState("");
  const productDropdownRef = useRef<HTMLDivElement>(null);
  const productSearchRef = useRef<HTMLInputElement>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  // 切换来源产品或模块加载完后默认展开第一层，方便直接勾选二级模块
  useEffect(() => {
    const next = new Set<string>();
    nodes.forEach((node) => {
      if (node.children.length > 0) next.add(node.id);
    });
    setExpandedIds(next);
  }, [nodes, sourceProductId]);

  useEffect(() => {
    if (!productDropdownOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (productDropdownRef.current && !productDropdownRef.current.contains(event.target as Node)) {
        setProductDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    window.setTimeout(() => productSearchRef.current?.focus(), 0);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [productDropdownOpen]);

  const filteredProducts = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter((item) => `${item.identifier} ${item.short_name ?? ""} ${item.name}`.toLowerCase().includes(q));
  }, [candidates, productQuery]);

  const normalizedTreeQuery = treeSearch.trim().toLowerCase();
  const visibleNodes = useMemo(
    () => filterSourceModuleNodes(nodes, normalizedTreeQuery),
    [nodes, normalizedTreeQuery]
  );

  const toggleExpand = (id: string, event: React.MouseEvent) => {
    event.stopPropagation();
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderModuleRows = (list: TCopySourceModuleNode[], depth: number): React.ReactNode =>
    list.map((node, index) => {
      const hasChildren = node.children.length > 0;
      const isExpanded = normalizedTreeQuery ? true : expandedIds.has(node.id);
      const picked = pickedCountIn(sourceProductId, node.itemIds);
      const state = getCopyCheckState(picked, node.itemIds.length);
      const isActive = !node.isVirtualGroup && activeTreeNode === node.id;

      return (
        <React.Fragment key={node.id}>
          {node.isVirtualGroup && depth === 0 && index > 0 && (
            <div className="my-1.5 border-t border-subtle" />
          )}
          <div
            role="treeitem"
            aria-selected={isActive}
            onClick={(event) => {
              if (node.isVirtualGroup) {
                toggleExpand(node.id, event);
                return;
              }
              onSelectTreeNode(node.id);
            }}
            style={{ paddingLeft: `${6 + depth * 15}px` }}
            className={cn(
              "mb-0.5 flex h-[35px] cursor-pointer items-center gap-2 rounded-md pr-2.5 text-13 transition-colors select-none",
              isActive ? "bg-layer-transparent-active font-medium text-primary" : "text-primary hover:bg-layer-1"
            )}
          >
            <span
              onClick={hasChildren ? (event) => toggleExpand(node.id, event) : undefined}
              className={cn(
                "inline-flex size-4 shrink-0 items-center justify-center rounded text-tertiary hover:bg-layer-3 hover:text-primary",
                !hasChildren && "invisible"
              )}
            >
              {isExpanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
            </span>
            <Checkbox
              checked={state === "checked"}
              indeterminate={state === "indeterminate"}
              onChange={() => onToggleIds(sourceProductId, node.itemIds)}
              onClick={(event) => event.stopPropagation()}
            />
            {node.isVirtualGroup ? (
              <Layers className="size-3.5 shrink-0 text-label-indigo-icon" />
            ) : (
              <ModuleFolderIcon locked={Boolean(node.locked)} className="size-[15px]" />
            )}
            <span className="min-w-0 flex-1 truncate" title={node.name}>
              {node.name}
            </span>
            {picked > 0 ? (
              <span className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-accent-subtle px-1.5 text-11 font-semibold text-accent-primary tabular-nums">
                {picked}
              </span>
            ) : (
              <span className="shrink-0 text-12 text-tertiary tabular-nums">{node.itemIds.length}</span>
            )}
          </div>
          {hasChildren && isExpanded && renderModuleRows(node.children, depth + 1)}
        </React.Fragment>
      );
    });

  const allPicked = pickedCountIn(sourceProductId, allIds);
  const allState = getCopyCheckState(allPicked, allIds.length);
  const unassignedPicked = pickedCountIn(sourceProductId, unassignedIds);
  const unassignedState = getCopyCheckState(unassignedPicked, unassignedIds.length);
  const showUnassigned =
    unassignedIds.length > 0 &&
    (!normalizedTreeQuery || t("requirement_copy.unassigned_node").toLowerCase().includes(normalizedTreeQuery));

  return (
    <aside
      className="relative flex shrink-0 flex-col border-r border-subtle bg-surface-2"
      style={{ width }}
    >
      {/* 上半区：来源产品可搜索选择器 */}
      <div
        ref={productDropdownRef}
        className="relative flex shrink-0 flex-col gap-1.5 border-b border-subtle bg-surface-1 px-4 py-3.5"
      >
        <label className="flex items-center text-12 font-medium whitespace-nowrap text-secondary">
          <span>{t("requirement_copy.source_product")}</span>
          <span className="ml-0.5 font-semibold text-danger-primary">*</span>
        </label>
        <button
          type="button"
          onClick={() => {
            setProductDropdownOpen((open) => !open);
            setProductQuery("");
          }}
          className="flex h-[34px] w-full items-center justify-between gap-1.5 rounded-md border border-subtle-1 bg-surface-1 pr-2 pl-2.5 text-left text-13 transition-colors hover:border-strong"
        >
          {selectedSourceProduct ? (
            <span className="flex min-w-0 flex-1 items-center gap-1.5">
              <ProductIdentifierBadge identifier={selectedSourceProduct.identifier} size="xs" />
              <span className="min-w-0 flex-1 overflow-hidden font-medium text-primary">
                <ProductCompactName
                  name={selectedSourceProduct.name}
                  shortName={selectedSourceProduct.short_name}
                  tailChars={8}
                />
              </span>
            </span>
          ) : (
            <span className="truncate text-placeholder">{t("requirement_copy.source_product_placeholder")}</span>
          )}
          <ChevronDown className="size-3.5 shrink-0 text-tertiary" />
        </button>

        {productDropdownOpen && (
          <div className="absolute top-[calc(100%-6px)] left-4 z-40 flex w-[348px] flex-col overflow-hidden rounded-lg border border-subtle-1 bg-surface-1 shadow-raised-200">
            <div className="border-b border-subtle p-2">
              <label className="flex h-8 items-center gap-2 rounded-md border border-subtle bg-surface-1 px-2.5 focus-within:border-accent-strong">
                <Search className="size-3.5 shrink-0 text-placeholder" />
                <input
                  ref={productSearchRef}
                  value={productQuery}
                  onChange={(event) => setProductQuery(event.target.value)}
                  className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
                  placeholder={t("requirement_copy.source_product_search")}
                />
              </label>
            </div>
            <div className="max-h-[280px] overflow-y-auto p-1">
              {filteredProducts.length === 0 ? (
                <div className="py-5 text-center text-12 text-tertiary">
                  {t("requirement_copy.source_product_empty")}
                </div>
              ) : (
                filteredProducts.map((item) => {
                  const isSelected = item.id === sourceProductId;
                  const isSameTemplate = Boolean(
                    targetProductTemplateId && item.product_template_id === targetProductTemplateId
                  );
                  const pickedInProd = pickedCountOfProduct(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelectSourceProduct(item.id);
                        setProductDropdownOpen(false);
                      }}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-13 transition-colors",
                        isSelected ? "bg-accent-subtle" : "hover:bg-layer-1"
                      )}
                    >
                      <ProductIdentifierBadge identifier={item.identifier} size="xs" />
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate text-primary",
                          isSelected ? "font-semibold" : "font-normal"
                        )}
                        title={item.name}
                      >
                        {item.short_name?.trim() || item.name}
                      </span>
                      {item.is_set ? (
                        <span className="inline-flex h-[18px] shrink-0 items-center rounded border border-subtle bg-layer-1 px-1.5 text-11 font-medium text-secondary">
                          {t("requirement_copy.product_set_tag")}
                        </span>
                      ) : isSameTemplate ? (
                        <span className="inline-flex h-[18px] shrink-0 items-center rounded border border-accent-subtle bg-accent-subtle px-1.5 text-11 font-medium text-accent-primary">
                          {t("requirement_copy.same_template")}
                        </span>
                      ) : null}
                      {pickedInProd > 0 ? (
                        <span className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-accent-subtle px-1.5 text-11 font-semibold text-accent-primary tabular-nums">
                          {pickedInProd}
                        </span>
                      ) : (
                        <span className="shrink-0 text-12 text-tertiary tabular-nums">
                          {item.requirement_count}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* 下半区：来源模块三态勾选树 */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-3 pb-2">
        <span className="shrink-0 text-12 font-semibold whitespace-nowrap text-tertiary">
          {t("requirement_copy.source_modules")}
        </span>
        <span className="shrink-0 text-12 whitespace-nowrap text-tertiary tabular-nums">
          {t("requirement_copy.total_count", { count: allIds.length })}
        </span>
      </div>
      <div className="shrink-0 px-3.5 pb-2.5">
        <label className="flex h-8 items-center gap-2 rounded-md border border-subtle bg-surface-1 px-2.5 focus-within:border-accent-strong">
          <Search className="size-3.5 shrink-0 text-placeholder" />
          <input
            value={treeSearch}
            onChange={(event) => onTreeSearchChange(event.target.value)}
            className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
            placeholder={t("requirement_copy.search_modules")}
          />
        </label>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3.5" role="tree">
        {isLoadingSourceTree ? (
          <ul className="mt-1 space-y-1">
            {Array.from({ length: 7 }).map((_, index) => (
              <li key={index} className="flex h-[34px] items-center px-2">
                <span className="block h-3 w-3/4 animate-pulse rounded bg-layer-1" />
              </li>
            ))}
          </ul>
        ) : (
          <>
            {!normalizedTreeQuery && (
              <div
                role="treeitem"
                aria-selected={activeTreeNode === COPY_ALL_NODE}
                onClick={() => onSelectTreeNode(COPY_ALL_NODE)}
                className={cn(
                  "mb-0.5 flex h-[35px] cursor-pointer items-center gap-2 rounded-md pr-2.5 pl-1.5 text-13 transition-colors select-none",
                  activeTreeNode === COPY_ALL_NODE
                    ? "bg-layer-transparent-active font-medium text-primary"
                    : "text-primary hover:bg-layer-1"
                )}
              >
                <span className="invisible size-4 shrink-0" />
                <Checkbox
                  checked={allState === "checked"}
                  indeterminate={allState === "indeterminate"}
                  disabled={allIds.length === 0}
                  onChange={() => onToggleIds(sourceProductId, allIds)}
                  onClick={(event) => event.stopPropagation()}
                />
                <LayoutGrid className="size-3.5 shrink-0 text-tertiary" />
                <span className="min-w-0 flex-1 truncate">{t("requirement_copy.all_node")}</span>
                {allPicked > 0 ? (
                  <span className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-accent-subtle px-1.5 text-11 font-semibold text-accent-primary tabular-nums">
                    {allPicked}
                  </span>
                ) : (
                  <span className="shrink-0 text-12 text-tertiary tabular-nums">{allIds.length}</span>
                )}
              </div>
            )}

            {showUnassigned && (
              <div
                role="treeitem"
                aria-selected={activeTreeNode === COPY_UNASSIGNED_NODE}
                onClick={() => onSelectTreeNode(COPY_UNASSIGNED_NODE)}
                className={cn(
                  "mb-0.5 flex h-[35px] cursor-pointer items-center gap-2 rounded-md pr-2.5 pl-1.5 text-13 transition-colors select-none",
                  activeTreeNode === COPY_UNASSIGNED_NODE
                    ? "bg-layer-transparent-active font-medium text-primary"
                    : "text-primary hover:bg-layer-1"
                )}
              >
                <span className="invisible size-4 shrink-0" />
                <Checkbox
                  checked={unassignedState === "checked"}
                  indeterminate={unassignedState === "indeterminate"}
                  onChange={() => onToggleIds(sourceProductId, unassignedIds)}
                  onClick={(event) => event.stopPropagation()}
                />
                <UnassignedModuleIcon className="size-3.5 shrink-0 text-tertiary" />
                <span className="min-w-0 flex-1 truncate">{t("requirement_copy.unassigned_node")}</span>
                {unassignedPicked > 0 ? (
                  <span className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-accent-subtle px-1.5 text-11 font-semibold text-accent-primary tabular-nums">
                    {unassignedPicked}
                  </span>
                ) : (
                  <span className="shrink-0 text-12 text-tertiary tabular-nums">{unassignedIds.length}</span>
                )}
              </div>
            )}

            {renderModuleRows(visibleNodes, 0)}

            {normalizedTreeQuery && visibleNodes.length === 0 && !showUnassigned && (
              <div className="py-6 text-center text-12 text-tertiary">{t("requirement_copy.no_modules_match")}</div>
            )}
          </>
        )}
      </div>

      <ModuleTreeResizeHandle onMouseDown={startResize} isResizing={isResizing} />
    </aside>
  );
};
