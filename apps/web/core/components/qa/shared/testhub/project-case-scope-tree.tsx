"use client";

import { Fragment, useState } from "react";
import { Database } from "lucide-react";
import type { TCaseModuleTreeSlot } from "@/components/qa/cases/repository-cases-view";
import { filterModuleTree, MODULE_TREE_ROOT_KEY, ModuleTree } from "@/components/qa/module-tree";
import {
  SCOPE_TREE_DROP_OVER_CLASS,
  ScopeProductRow,
  ScopeSetChildren,
  ScopeTreeAddMenu,
  ScopeTreeAside,
  ScopeTreeHighlight,
  ScopeTreeNote,
  ScopeTreeRow,
  useScopeTreeRootDrop,
} from "@/components/products/scope-tree";
import { buildProductSetTree } from "@/utils/product-set-tree";
import type { TScopeProductGroup, TScopeRepository } from "./project-case-scope";

const productKey = (id: string) => `p:${id}`;
const repositoryKey = (id: string) => `r:${id}`;

/** 搜索词、收起了哪些产品 / 用例库：放在页面上，换库时（用例视图整体重挂）不丢 */
export const useCaseScopeTreeUi = () => {
  const [query, setQuery] = useState("");
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(() => new Set());
  const toggle = (key: string) =>
    setCollapsedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const expand = (key: string) =>
    setCollapsedKeys((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  const collapseAll = (keys: string[]) => setCollapsedKeys(new Set(keys));
  return { query, setQuery, collapsedKeys, toggle, expand, collapseAll };
};

export type TCaseScopeTreeUi = ReturnType<typeof useCaseScopeTreeUi>;

type Props = {
  groups: TScopeProductGroup[];
  /** 各关联产品的用例库还在取 */
  loading: boolean;
  productId: string;
  repositoryId: string | null;
  /** 当前库的模块树（用例视图给的）；库还没定下来时不传 */
  moduleSlot?: TCaseModuleTreeSlot;
  ui: TCaseScopeTreeUi;
  onSelectRepository: (productId: string, repositoryId: string) => void;
  /** 点没有用例库的产品：右侧给空态 / 无权限说明 */
  onSelectProduct: (productId: string) => void;
};

/**
 * 项目 › 测试 › 测试用例的左栏：产品 › 用例库 › 模块一棵树。
 * 一次看一个用例库，只有当前库下面挂模块树（数据、编辑、拖拽都由用例视图管）；产品行只展开收起，
 * 没有用例库的产品照常显示（不灰显、没有箭头），点了右侧给说明。产品集照常把集内产品收在它下面。
 * 行和外壳的画法在 components/products/scope-tree（与研发需求 / 评审页共用）。
 */
export const ProjectCaseScopeTree = ({
  groups,
  loading,
  productId,
  repositoryId,
  moduleSlot,
  ui,
  onSelectRepository,
  onSelectProduct,
}: Props) => {
  const { query, setQuery, collapsedKeys, toggle, expand, collapseAll } = ui;
  const q = query.trim().toLowerCase();
  const searching = q.length > 0;
  const matches = (text?: string) => (text ?? "").toLowerCase().includes(q);
  const tree = moduleSlot?.tree;
  const moduleMatched = searching && tree ? filterModuleTree(tree.nodes, query).length > 0 : false;
  const isCurrentRepository = (group: TScopeProductGroup, repository: TScopeRepository) =>
    group.productId === productId && repository.id === repositoryId;

  // 搜索：产品名 / 编号命中则整个产品连同它的库都留下；否则只留命中的库（当前库的模块命中也算）
  const visibleRepositories = new Map<string, TScopeRepository[]>();
  for (const group of groups) {
    if (
      !searching ||
      matches(group.productName) ||
      matches(group.productShortName ?? undefined) ||
      matches(group.productIdentifier)
    ) {
      visibleRepositories.set(group.productId, group.repositories);
      continue;
    }
    const repositories = group.repositories.filter(
      (repository) => matches(repository.name) || (moduleMatched && isCurrentRepository(group, repository))
    );
    if (repositories.length > 0) visibleRepositories.set(group.productId, repositories);
  }
  const hasChildIn = (group: TScopeProductGroup, list: TScopeProductGroup[]) =>
    group.productIsSet && list.some((item) => item.productSetId === group.productId);
  const visibleGroups = groups.filter(
    (group) =>
      visibleRepositories.has(group.productId) ||
      (group.productIsSet &&
        groups.some((item) => item.productSetId === group.productId && visibleRepositories.has(item.productId)))
  );
  const productTree = buildProductSetTree(visibleGroups, {
    getId: (group) => group.productId,
    isSet: (group) => group.productIsSet,
    getSetId: (group) => group.productSetId,
  });

  /** 当前库的计数用视图里实时的总数，其余用取库列表时带回来的 */
  const repositoryCount = (group: TScopeProductGroup, repository: TScopeRepository) =>
    isCurrentRepository(group, repository) && typeof moduleSlot?.allTotal === "number"
      ? moduleSlot.allTotal
      : repository.caseCount;
  const productTotal = (group: TScopeProductGroup) =>
    group.repositories.reduce((sum, repository) => sum + (repositoryCount(group, repository) ?? 0), 0);

  const canDropToRoot = Boolean(tree && tree.dragMode && tree.dragMode !== "none");
  // 把模块拖到当前库那一行 = 移到一级（原来「全部用例」行的落点）
  const rootDrop = useScopeTreeRootDrop(
    canDropToRoot
      ? (dragKey) => tree?.onDrop?.({ dragKey, targetKey: MODULE_TREE_ROOT_KEY, position: "into" })
      : undefined
  );

  const renderAddMenu = (repoKey: string) => (
    <ScopeTreeAddMenu
      onAddRoot={
        moduleSlot?.onAddRoot
          ? () => {
              // 收起着时先展开，行内输入框才看得见
              expand(repoKey);
              moduleSlot.onAddRoot?.();
            }
          : undefined
      }
      onBulkAdd={moduleSlot?.onBulkAdd}
    />
  );

  const renderRepository = (group: TScopeProductGroup, repository: TScopeRepository, depth: number) => {
    const count = repositoryCount(group, repository);
    const select = () => onSelectRepository(group.productId, repository.id);
    const label = <ScopeTreeHighlight text={repository.name} query={query} />;
    const icon = <Database className="size-3.5" />;

    if (!tree || !isCurrentRepository(group, repository)) {
      // 别的库：模块要切过去才取，箭头点了等于切到这个库；没有模块的库不画箭头，免得选中后箭头消失
      const hasModules = repository.moduleCount === undefined || repository.moduleCount > 0;
      return (
        <ScopeTreeRow
          key={repository.id}
          depth={depth}
          icon={icon}
          label={label}
          title={repository.name}
          count={count}
          isExpanded={hasModules ? false : undefined}
          onToggle={select}
          onSelect={select}
        />
      );
    }

    const repoKey = repositoryKey(repository.id);
    const hasModules = tree.nodes.length > 0 || tree.editing?.kind === "create";
    const expanded = searching || !collapsedKeys.has(repoKey);
    return (
      <Fragment key={repository.id}>
        <ScopeTreeRow
          depth={depth}
          icon={icon}
          label={label}
          title={repository.name}
          count={count}
          isActive={tree.selectedKey === MODULE_TREE_ROOT_KEY}
          isExpanded={hasModules ? expanded : undefined}
          onToggle={() => toggle(repoKey)}
          onSelect={() => tree.onSelect(MODULE_TREE_ROOT_KEY)}
          trailing={renderAddMenu(repoKey)}
          rowProps={rootDrop.rowProps}
          className={rootDrop.isOver ? SCOPE_TREE_DROP_OVER_CLASS : undefined}
        />
        {/* 没有模块时不挂空的模块树：空容器在 gap-px 的列里也会多占 1px 间距，下面的行会跳一下 */}
        {expanded && hasModules && <ModuleTree {...tree} baseDepth={depth + 1} query={query} />}
      </Fragment>
    );
  };

  const renderProduct = (group: TScopeProductGroup, children: TScopeProductGroup[] = []) => {
    const key = productKey(group.productId);
    const repositories = visibleRepositories.get(group.productId) ?? [];
    const canExpand = repositories.length > 0 || children.length > 0;
    const expanded = canExpand && (searching || !collapsedKeys.has(key));
    // 取库期间先不算「空」、不出计数，免得整列先闪一下再变回来
    const isEmpty = !loading && group.repositories.length === 0 && children.length === 0;

    return (
      <Fragment key={group.productId}>
        <ScopeProductRow
          isSet={group.productIsSet}
          name={group.productName}
          shortName={group.productShortName}
          identifier={group.productIdentifier}
          query={query}
          titleSuffix={group.failed ? "：无查看权限" : ""}
          count={loading ? undefined : productTotal(group)}
          isActive={isEmpty && group.productId === productId}
          isExpanded={canExpand ? expanded : undefined}
          onToggle={() => toggle(key)}
          onSelect={() => (canExpand ? toggle(key) : onSelectProduct(group.productId))}
        />
        {expanded && repositories.map((repository) => renderRepository(group, repository, 1))}
        {expanded && children.length > 0 && (
          <ScopeSetChildren>{children.map((child) => renderProduct(child))}</ScopeSetChildren>
        )}
      </Fragment>
    );
  };

  const handleCollapseAll = () => {
    collapseAll([
      ...groups
        .filter((group) => group.repositories.length > 0 || hasChildIn(group, groups))
        .map((group) => productKey(group.productId)),
      ...(repositoryId ? [repositoryKey(repositoryId)] : []),
    ]);
    tree?.onExpandedKeysChange([]);
  };

  return (
    <ScopeTreeAside
      title="产品与用例库"
      searchPlaceholder="搜索产品、用例库或模块"
      query={query}
      onQueryChange={setQuery}
      onCollapseAll={handleCollapseAll}
    >
      {productTree.groups.map(({ set, children }) => renderProduct(set, children))}
      {productTree.standalone.map((group) => renderProduct(group))}
      {loading && <ScopeTreeNote>加载中…</ScopeTreeNote>}
      {searching && visibleGroups.length === 0 && <ScopeTreeNote>没有匹配项</ScopeTreeNote>}
    </ScopeTreeAside>
  );
};
