"use client";

import { Fragment, useMemo, useState } from "react";
import useSWR from "swr";
import type { TProductProject } from "@plane/types";
import {
  SCOPE_TREE_DROP_OVER_CLASS,
  ScopeProductRow,
  ScopeSetChildren,
  ScopeTreeAddMenu,
  ScopeTreeAside,
  ScopeTreeNote,
  useScopeTreeRootDrop,
} from "@/components/products/scope-tree";
import { filterModuleTree, MODULE_TREE_ROOT_KEY, ModuleTree, type TModuleTreeProps } from "@/components/qa/module-tree";
import { useProjectProducts } from "@/hooks/store/use-project-products";
import { CaseService } from "@/services/qa/review.service";
import { buildProductSetTree } from "@/utils/product-set-tree";
import { sortLinksByProductSetTree } from "./project-case-scope";

/** 当前产品的评审模块树（数据、编辑、拖拽都由评审页管） */
export type TReviewScopeModuleTree = Omit<TModuleTreeProps, "root" | "query" | "baseDepth" | "className">;

type Props = {
  workspaceSlug: string;
  projectId: string;
  productId: string;
  tree: TReviewScopeModuleTree;
  /** 当前产品的评审总数（原「全部评审」那一行的计数） */
  allTotal?: number;
  onAddRoot?: () => void;
  onBulkAdd?: () => void;
  onSelectProduct: (productId: string) => void;
};

const caseService = new CaseService();

/** 其余关联产品的评审数：每个产品取一条只看 count；取不到（多半是没权限）就不显示计数 */
const fetchReviewCounts = async (workspaceSlug: string, productIds: string[]) => {
  const entries = await Promise.all(
    productIds.map(async (id) => {
      try {
        const res = await caseService.getReviews(workspaceSlug, id, { page: 1, page_size: 1 });
        return [id, Number(res?.count || 0)] as const;
      } catch {
        return [id, undefined] as const;
      }
    })
  );
  return Object.fromEntries(entries) as Record<string, number | undefined>;
};

/**
 * 项目 › 测试 › 用例评审的左栏：产品 › 评审模块一棵树（取代原来树头上的产品切换卡片）。
 * 评审挂在产品下，一次看一个产品：当前产品那一行就是原来的「全部评审」（选中 / 计数 / 「+」新建模块 / 拖模块到这一行 = 移到一级），
 * 下面挂它的模块树；点别的产品 = 切过去。行和外壳的画法与研发需求、测试用例页共用（components/products/scope-tree）。
 */
export const ProjectReviewScopeTree = ({
  workspaceSlug,
  projectId,
  productId,
  tree,
  allTotal,
  onAddRoot,
  onBulkAdd,
  onSelectProduct,
}: Props) => {
  const { links, isLoading } = useProjectProducts({ workspaceSlug, projectId });
  const orderedLinks = useMemo(() => sortLinksByProductSetTree(links), [links]);
  const otherIds = orderedLinks.map((link) => link.product).filter((id) => id !== productId);
  const { data: counts } = useSWR(
    otherIds.length > 0 ? `project-review-counts-${workspaceSlug}-${projectId}-${otherIds.join(",")}` : null,
    () => fetchReviewCounts(workspaceSlug, otherIds),
    { revalidateOnFocus: false }
  );

  const [query, setQuery] = useState("");
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const toggle = (id: string) =>
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const q = query.trim().toLowerCase();
  const searching = q.length > 0;
  const moduleMatched = searching && filterModuleTree(tree.nodes, query).length > 0;
  const hasModules = tree.nodes.length > 0 || tree.editing?.kind === "create";

  // 搜索：产品名 / 编号命中，或当前产品的模块命中，就留下；集内产品留下时它的产品集也留下
  const isHit = (link: TProductProject) =>
    !searching ||
    link.product_name.toLowerCase().includes(q) ||
    (link.product_short_name ?? "").toLowerCase().includes(q) ||
    (link.product_identifier ?? "").toLowerCase().includes(q) ||
    (link.product === productId && moduleMatched);
  const visibleLinks = orderedLinks.filter(
    (link) =>
      isHit(link) ||
      (link.product_is_set &&
        orderedLinks.some((item) => item.product_set_id === link.product && isHit(item)))
  );
  const productTree = buildProductSetTree(visibleLinks, {
    getId: (link) => link.product,
    isSet: (link) => link.product_is_set,
    getSetId: (link) => link.product_set_id,
  });

  const canDropToRoot = Boolean(tree.dragMode && tree.dragMode !== "none");
  const rootDrop = useScopeTreeRootDrop(
    canDropToRoot
      ? (dragKey) => tree.onDrop?.({ dragKey, targetKey: MODULE_TREE_ROOT_KEY, position: "into" })
      : undefined
  );

  const renderProduct = (link: TProductProject, children: TProductProject[] = []) => {
    const id = link.product;
    const isCurrent = id === productId;
    const canExpand = (isCurrent && hasModules) || children.length > 0;
    const expanded = canExpand && (searching || !collapsedIds.has(id));
    return (
      <Fragment key={id}>
        <ScopeProductRow
          isSet={link.product_is_set}
          name={link.product_name}
          shortName={link.product_short_name}
          identifier={link.product_identifier ?? ""}
          query={query}
          count={isCurrent ? allTotal : counts?.[id]}
          isActive={isCurrent && tree.selectedKey === MODULE_TREE_ROOT_KEY}
          isExpanded={canExpand ? expanded : undefined}
          onToggle={() => toggle(id)}
          onSelect={() => (isCurrent ? tree.onSelect(MODULE_TREE_ROOT_KEY) : onSelectProduct(id))}
          trailing={
            isCurrent ? (
              <ScopeTreeAddMenu
                onAddRoot={
                  onAddRoot
                    ? () => {
                        // 收起着时先展开，行内输入框才看得见
                        setCollapsedIds((prev) => {
                          if (!prev.has(id)) return prev;
                          const next = new Set(prev);
                          next.delete(id);
                          return next;
                        });
                        onAddRoot();
                      }
                    : undefined
                }
                onBulkAdd={onBulkAdd}
              />
            ) : undefined
          }
          rowProps={isCurrent ? rootDrop.rowProps : undefined}
          className={isCurrent && rootDrop.isOver ? SCOPE_TREE_DROP_OVER_CLASS : undefined}
        />
        {expanded && isCurrent && hasModules && <ModuleTree {...tree} baseDepth={1} query={query} />}
        {expanded && children.length > 0 && (
          <ScopeSetChildren>{children.map((child) => renderProduct(child))}</ScopeSetChildren>
        )}
      </Fragment>
    );
  };

  const handleCollapseAll = () => {
    setCollapsedIds(new Set(orderedLinks.map((link) => link.product)));
    tree.onExpandedKeysChange([]);
  };

  return (
    <ScopeTreeAside
      title="产品与模块"
      searchPlaceholder="搜索产品或模块"
      query={query}
      onQueryChange={setQuery}
      onCollapseAll={handleCollapseAll}
    >
      {productTree.groups.map(({ set, children }) => renderProduct(set, children))}
      {productTree.standalone.map((link) => renderProduct(link))}
      {isLoading && links.length === 0 && <ScopeTreeNote>加载中…</ScopeTreeNote>}
      {searching && visibleLinks.length === 0 && <ScopeTreeNote>没有匹配项</ScopeTreeNote>}
    </ScopeTreeAside>
  );
};
