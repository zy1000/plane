"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { ListChecks } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import type { TProductProject, TProjectRequirementModuleGroup, TRequirementModule } from "@plane/types";
import { buildProductSetTree } from "@/components/products/sets/product-set-tree";
import { ModuleFolderIcon } from "@/components/qa/module-tree";
import {
  ScopeProductRow,
  ScopeSetChildren,
  ScopeTreeHighlight,
  ScopeTreeNote,
  ScopeTreeRow,
} from "@/components/products/scope-tree";

/** 树里的一个产品（或产品集）：关联行补出没有需求的那些，计数和模块取自模块分组 */
export type TProjectRequirementTreeProduct = {
  id: string;
  name: string;
  shortName?: string | null;
  identifier: string;
  isSet: boolean;
  /** 所属产品集（本项目也关联了它时，产品挂在它下面） */
  setId: string | null;
  total: number;
  modules: TRequirementModule[];
};

/** 选中模块所在的产品与祖先模块（不含自己），用来把选中项所在的路径展开 */
const findModulePath = (
  products: TProjectRequirementTreeProduct[],
  moduleId: string
): { productId: string; ancestorIds: string[] } | null => {
  const walk = (modules: TRequirementModule[], trail: string[]): string[] | null => {
    for (const item of modules) {
      if (item.id === moduleId) return trail;
      const found = walk(item.children ?? [], [...trail, item.id]);
      if (found) return found;
    }
    return null;
  };
  for (const product of products) {
    const ancestorIds = walk(product.modules, []);
    if (ancestorIds) return { productId: product.id, ancestorIds };
  }
  return null;
};

/** 搜索：只留名字命中的模块及其祖先；返回剪过的树和需要展开的祖先 id */
const filterModules = (
  modules: TRequirementModule[],
  query: string
): { modules: TRequirementModule[]; expandIds: string[] } => {
  const expandIds: string[] = [];
  const walk = (items: TRequirementModule[]): TRequirementModule[] =>
    items.flatMap((item) => {
      const children = walk(item.children ?? []);
      if (children.length > 0) {
        expandIds.push(item.id);
        return [{ ...item, children }];
      }
      return item.name.toLowerCase().includes(query) ? [{ ...item, children: [] }] : [];
    });
  return { modules: walk(modules), expandIds };
};

type TProps = {
  /** 有关联需求的产品及其模块树（模块已剪掉计数为 0 的分支） */
  groups: TProjectRequirementModuleGroup[];
  total: number;
  /** 项目关联的全部产品与产品集：分组靠它的 product_is_set，没有需求的也从这里补出来 */
  productLinks: TProductProject[];
  isProductsLoading: boolean;
  selectedProductId: string | null;
  selectedModuleId: string | null;
  onSelect: (moduleId: string | null) => void;
  onSelectProduct: (productId: string | null) => void;
  /** 左栏搜索框的内容，由外壳持有 */
  query: string;
  /** 外壳「全部收起」按钮每点一次加一 */
  collapseSignal: number;
};

/**
 * 项目研发需求页左栏的树：「全部需求」→ 产品集（它的模块 + 挂在下面的集内产品）→ 独立产品 → 模块。
 * 没有需求的产品照常显示（不灰显），计数为 0。行的画法在 components/products/scope-tree（与项目用例 / 评审页共用）。
 *
 * 选中口径：点产品 = 只按产品筛；点模块 = 按模块筛，并带上它所属的产品。
 * 产品默认展开、模块默认收起；从 URL 带进来的选中项，所在路径会自动展开。
 */
export const ProjectRequirementTree = (props: TProps) => {
  const {
    groups,
    total,
    productLinks,
    isProductsLoading,
    selectedProductId,
    selectedModuleId,
    onSelect,
    onSelectProduct,
    query: rawQuery,
    collapseSignal,
  } = props;
  const { t } = useTranslation();
  const [collapsedProductIds, setCollapsedProductIds] = useState<Set<string>>(() => new Set());
  const [expandedModuleIds, setExpandedModuleIds] = useState<Set<string>>(() => new Set());
  const query = rawQuery.trim().toLowerCase();

  const products = useMemo<TProjectRequirementTreeProduct[]>(() => {
    const linkById = new Map(productLinks.map((link) => [link.product, link]));
    const withRequirements = groups
      .filter((group) => group.total > 0)
      .map((group) => ({
        id: group.product_id,
        name: group.product_name || group.product_identifier,
        shortName: group.product_short_name ?? linkById.get(group.product_id)?.product_short_name ?? null,
        identifier: group.product_identifier,
        isSet: Boolean(linkById.get(group.product_id)?.product_is_set),
        setId: linkById.get(group.product_id)?.product_set_id ?? null,
        total: group.total,
        modules: group.modules,
      }));
    if (isProductsLoading) return withRequirements;
    const seen = new Set(withRequirements.map((product) => product.id));
    const empty = productLinks
      .filter((link) => !seen.has(link.product))
      .map((link) => ({
        id: link.product,
        name: link.product_name || link.product_identifier,
        shortName: link.product_short_name ?? null,
        identifier: link.product_identifier,
        isSet: link.product_is_set,
        setId: link.product_set_id,
        total: 0,
        modules: [],
      }));
    return [...withRequirements, ...empty];
  }, [groups, isProductsLoading, productLinks]);

  // 搜索：产品名 / 编号命中留整棵；否则只留命中的模块及其祖先，并强制展开。
  // 集内产品命中时它的产品集也留下（模块清空），父子结构不断
  const visible = useMemo(() => {
    if (!query) return { products, forcedExpandIds: null as Set<string> | null };
    const forced = new Set<string>();
    const hits = new Map<string, TProjectRequirementTreeProduct>();
    for (const product of products) {
      const productHit =
        product.name.toLowerCase().includes(query) ||
        (product.shortName ?? "").toLowerCase().includes(query) ||
        product.identifier.toLowerCase().includes(query);
      const { modules, expandIds } = filterModules(product.modules, query);
      if (modules.length > 0) {
        expandIds.forEach((id) => forced.add(id));
        hits.set(product.id, { ...product, modules });
      } else if (productHit) hits.set(product.id, product);
    }
    const neededSetIds = new Set([...hits.values()].map((product) => product.setId).filter(Boolean));
    const result = products.flatMap((product) => {
      const hit = hits.get(product.id);
      if (hit) return [hit];
      return neededSetIds.has(product.id) ? [{ ...product, modules: [] }] : [];
    });
    return { products: result, forcedExpandIds: forced };
  }, [products, query]);

  // 选中项藏在收起的分支里时，把它所在的路径展开：
  // 选中模块 → 祖先模块 + 所在产品；产品挂在产品集下面时，外层的产品集也要展开。
  // 只选中集内产品本身时同理（它自己收着没关系，但不能被收起的产品集藏住）
  useEffect(() => {
    const path = selectedModuleId ? findModulePath(products, selectedModuleId) : null;
    const productId = path?.productId ?? selectedProductId;
    if (!productId) return;
    const setId = products.find((product) => product.id === productId)?.setId;
    const revealIds = [path ? productId : null, setId].filter((id): id is string => Boolean(id));
    setCollapsedProductIds((current) => {
      if (!revealIds.some((id) => current.has(id))) return current;
      const next = new Set(current);
      revealIds.forEach((id) => next.delete(id));
      return next;
    });
    if (!path) return;
    setExpandedModuleIds((current) =>
      path.ancestorIds.every((id) => current.has(id)) ? current : new Set([...current, ...path.ancestorIds])
    );
  }, [products, selectedModuleId, selectedProductId]);

  // 「全部收起」：产品和模块一起收
  useEffect(() => {
    if (!collapseSignal) return;
    setCollapsedProductIds(new Set(products.map((product) => product.id)));
    setExpandedModuleIds(new Set());
    // 只响应按钮，不随产品列表变化重跑
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collapseSignal]);

  const toggleIn = (setter: typeof setExpandedModuleIds, id: string) =>
    setter((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const selectProduct = (productId: string | null) => {
    onSelect(null);
    onSelectProduct(productId);
  };

  const isModuleExpanded = (id: string) => (visible.forcedExpandIds ? true : expandedModuleIds.has(id));
  const isProductExpanded = (id: string) => (visible.forcedExpandIds ? true : !collapsedProductIds.has(id));

  const renderModules = (productId: string, modules: TRequirementModule[], depth: number): ReactNode =>
    modules.map((item) => {
      const hasChildren = (item.children ?? []).length > 0;
      const isExpanded = isModuleExpanded(item.id);
      return (
        <Fragment key={item.id}>
          <ScopeTreeRow
            depth={depth}
            icon={<ModuleFolderIcon locked={Boolean(item.locked)} />}
            label={<ScopeTreeHighlight text={item.name} query={query} />}
            title={item.name}
            count={item.count}
            isActive={selectedModuleId === item.id}
            isExpanded={hasChildren ? isExpanded : undefined}
            onToggle={visible.forcedExpandIds ? undefined : () => toggleIn(setExpandedModuleIds, item.id)}
            onSelect={() => {
              onSelect(item.id);
              onSelectProduct(productId);
            }}
          />
          {hasChildren && isExpanded && renderModules(productId, item.children, depth + 1)}
        </Fragment>
      );
    });

  /** 产品集展开后：先是它自己的模块，再是挂在它下面的集内产品（竖线收成一组） */
  const renderProduct = (product: TProjectRequirementTreeProduct, children: TProjectRequirementTreeProduct[] = []) => {
    const hasModules = product.modules.length > 0;
    const canExpand = hasModules || children.length > 0;
    const isExpanded = isProductExpanded(product.id);
    return (
      <Fragment key={product.id}>
        <ScopeProductRow
          isSet={product.isSet}
          name={product.name}
          shortName={product.shortName}
          identifier={product.identifier}
          query={query}
          count={product.total}
          isActive={selectedProductId === product.id && !selectedModuleId}
          isExpanded={canExpand ? isExpanded : undefined}
          onToggle={() => toggleIn(setCollapsedProductIds, product.id)}
          onSelect={() => selectProduct(product.id)}
        />
        {hasModules && isExpanded && renderModules(product.id, product.modules, 1)}
        {children.length > 0 && isExpanded && (
          <ScopeSetChildren>{children.map((child) => renderProduct(child))}</ScopeSetChildren>
        )}
      </Fragment>
    );
  };

  const productTree = buildProductSetTree(visible.products, {
    getId: (product) => product.id,
    isSet: (product) => product.isSet,
    getSetId: (product) => product.setId,
  });

  return (
    <>
      {!query && (
        <ScopeTreeRow
          depth={0}
          icon={<ListChecks className="size-3.5" />}
          label={t("requirement_modules.all")}
          count={total}
          isActive={!selectedProductId && !selectedModuleId}
          onSelect={() => selectProduct(null)}
        />
      )}

      {productTree.groups.map(({ set, children }) => renderProduct(set, children))}
      {productTree.standalone.map((product) => renderProduct(product))}

      {query && visible.products.length === 0 && (
        <ScopeTreeNote>{t("project_requirements.tree.no_match")}</ScopeTreeNote>
      )}
    </>
  );
};
