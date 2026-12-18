"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import type { TCaseModuleTreeSlot } from "@/components/qa/cases/repository-cases-view";
import {
  CaseRepositoryIcon,
  filterModuleTree,
  MODULE_TREE_ROOT_KEY,
  ModuleFolderIcon,
  ModuleTree,
  UNASSIGNED_MODULE_KEY,
  UNASSIGNED_MODULE_LABEL,
  UnassignedModuleIcon,
} from "@/components/qa/module-tree";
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
import type { TCaseRepositoryModule } from "@/services/qa/repository.service";
import { buildProductSetTree } from "@/utils/product-set-tree";
import type { TScopeProductGroup, TScopeRepository } from "./project-case-scope";

const productKey = (id: string) => `p:${id}`;
const repoModuleKey = (prodId: string, modId: string) => `rm:${prodId}:${modId}`;
const repositoryKey = (id: string) => `r:${id}`;

type TRepoModuleBranch = {
  id: string;
  name: string;
  locked: boolean;
  children: TRepoModuleBranch[];
  repositories: TScopeRepository[];
  /** 本模块子树（含所有子模块）下的用例总数 */
  caseTotal: number;
};

type TProductScopeContent = {
  unassignedRepositories: TScopeRepository[];
  unassignedCaseTotal: number;
  branches: TRepoModuleBranch[];
  totalCaseCount: number;
};

const collectValidModuleIds = (modules: TCaseRepositoryModule[], ids = new Set<string>()): Set<string> => {
  for (const mod of modules) {
    ids.add(mod.id);
    if (mod.children?.length) collectValidModuleIds(mod.children, ids);
  }
  return ids;
};

const findRepositoryModuleTrail = (
  branches: TRepoModuleBranch[],
  targetRepositoryId: string,
  trail: string[] = []
): string[] | null => {
  for (const branch of branches) {
    const nextTrail = [...trail, branch.id];
    if (branch.repositories.some((repo) => repo.id === targetRepositoryId)) return nextTrail;
    const found = findRepositoryModuleTrail(branch.children, targetRepositoryId, nextTrail);
    if (found) return found;
  }
  return null;
};

const collectCollapsibleBranchKeys = (prodId: string, branches: TRepoModuleBranch[], keys: string[] = []): string[] => {
  for (const branch of branches) {
    if (branch.children.length > 0 || branch.repositories.length > 0) {
      keys.push(repoModuleKey(prodId, branch.id));
    }
    if (branch.children.length > 0) collectCollapsibleBranchKeys(prodId, branch.children, keys);
  }
  return keys;
};

/** 搜索词、收起了哪些产品 / 用例库模块 / 用例库：放在页面上，换库时（用例视图整体重挂）不丢 */
export const useCaseScopeTreeUi = () => {
  const [query, setQuery] = useState("");
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(() => new Set());
  const toggle = useCallback(
    (key: string) =>
      setCollapsedKeys((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }),
    []
  );
  const expand = useCallback(
    (key: string) =>
      setCollapsedKeys((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      }),
    []
  );
  const expandMany = useCallback(
    (keys: string[]) =>
      setCollapsedKeys((prev) => {
        if (!keys.some((key) => prev.has(key))) return prev;
        const next = new Set(prev);
        keys.forEach((key) => next.delete(key));
        return next;
      }),
    []
  );
  const collapseAll = useCallback((keys: string[]) => setCollapsedKeys(new Set(keys)), []);
  return { query, setQuery, collapsedKeys, toggle, expand, expandMany, collapseAll };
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
 * 项目 › 测试 › 测试用例的左栏：产品 › 用例库模块（含首行「未归类」） › 用例库 › 用例模块 四层一棵树。
 * 一次看一个用例库，只有当前库下面挂用例模块树（数据、编辑、拖拽都由用例视图管）；
 * 用例库模块行（含空模块与未归类）和有用例库的产品行点击为展开 / 收起，无用例库的产品点击右侧给说明。
 * 产品集照常把集内产品收在它下面。行和外壳的画法在 components/products/scope-tree（与研发需求 / 评审页共用）。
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
  const { query, setQuery, collapsedKeys, toggle, expand, expandMany, collapseAll } = ui;
  const q = query.trim().toLowerCase();
  const searching = q.length > 0;
  const matches = (text?: string) => (text ?? "").toLowerCase().includes(q);
  const tree = moduleSlot?.tree;
  const moduleMatched = searching && tree ? filterModuleTree(tree.nodes, query).length > 0 : false;
  const isCurrentRepository = (group: TScopeProductGroup, repository: TScopeRepository) =>
    group.productId === productId && repository.id === repositoryId;

  /** 当前库的计数用视图里实时的总数，其余用取库列表时带回来的 */
  const repositoryCount = (group: TScopeProductGroup, repository: TScopeRepository) =>
    isCurrentRepository(group, repository) && typeof moduleSlot?.allTotal === "number"
      ? moduleSlot.allTotal
      : repository.caseCount;

  // 按产品构建「未归类用例库 + 用例库模块树」及各层累加用例数
  const contentByProduct = useMemo(() => {
    const map = new Map<string, TProductScopeContent>();
    for (const group of groups) {
      const validIds = collectValidModuleIds(group.repositoryModules);
      const reposByModule = new Map<string, TScopeRepository[]>();
      const unassignedRepositories: TScopeRepository[] = [];

      for (const repo of group.repositories) {
        if (repo.moduleId && validIds.has(repo.moduleId)) {
          const bucket = reposByModule.get(repo.moduleId);
          if (bucket) bucket.push(repo);
          else reposByModule.set(repo.moduleId, [repo]);
        } else {
          unassignedRepositories.push(repo);
        }
      }

      const buildBranch = (mod: TCaseRepositoryModule): TRepoModuleBranch => {
        const children = (mod.children ?? []).map(buildBranch);
        const repositories = reposByModule.get(mod.id) ?? [];
        const directCases = repositories.reduce((sum, repo) => sum + (repositoryCount(group, repo) ?? 0), 0);
        const childCases = children.reduce((sum, child) => sum + child.caseTotal, 0);
        return {
          id: mod.id,
          name: mod.name,
          locked: Boolean(mod.locked),
          children,
          repositories,
          caseTotal: directCases + childCases,
        };
      };

      const branches = group.repositoryModules.map(buildBranch);
      const unassignedCaseTotal = unassignedRepositories.reduce(
        (sum, repo) => sum + (repositoryCount(group, repo) ?? 0),
        0
      );
      const branchCaseTotal = branches.reduce((sum, branch) => sum + branch.caseTotal, 0);

      map.set(group.productId, {
        unassignedRepositories,
        unassignedCaseTotal,
        branches,
        totalCaseCount: unassignedCaseTotal + branchCaseTotal,
      });
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, productId, repositoryId, moduleSlot?.allTotal]);

  // 定位或切换当前产品 / 用例库时，确保其所在的 产品集 → 产品 → 用例库模块（或未归类）路径处于展开态
  const revealKeys = useMemo(() => {
    const keys: string[] = [productKey(productId)];
    const activeGroup = groups.find((item) => item.productId === productId);
    if (activeGroup?.productSetId && groups.some((item) => item.productId === activeGroup.productSetId)) {
      keys.push(productKey(activeGroup.productSetId));
    }
    const activeContent = contentByProduct.get(productId);
    if (repositoryId && activeContent) {
      if (activeContent.unassignedRepositories.some((repo) => repo.id === repositoryId)) {
        keys.push(repoModuleKey(productId, UNASSIGNED_MODULE_KEY));
      } else {
        const trail = findRepositoryModuleTrail(activeContent.branches, repositoryId);
        trail?.forEach((modId) => keys.push(repoModuleKey(productId, modId)));
      }
    }
    return keys;
  }, [groups, contentByProduct, productId, repositoryId]);

  const revealSignature = revealKeys.join("|");
  useEffect(() => {
    expandMany(revealKeys);
    // 只在目标库路径变化时自动展开，不打断浏览同一库期间的手动收起操作
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealSignature, expandMany]);

  // 搜索：产品名 / 编号命中保留整棵产品子树；模块名命中保留该模块整棵子树；否则只留命中库 / 用例模块所在的路径链
  const { visibleContentByProduct, visibleGroups, productTree } = useMemo(() => {
    const textMatches = (text?: string) => (text ?? "").toLowerCase().includes(q);
    const repoMatches = (group: TScopeProductGroup, repository: TScopeRepository) =>
      textMatches(repository.name) || (moduleMatched && group.productId === productId && repository.id === repositoryId);
    const filterBranches = (group: TScopeProductGroup, list: TRepoModuleBranch[]): TRepoModuleBranch[] =>
      list.flatMap((branch) => {
        if (textMatches(branch.name)) return [branch];
        const children = filterBranches(group, branch.children);
        const repositories = branch.repositories.filter((repo) => repoMatches(group, repo));
        if (children.length > 0 || repositories.length > 0) {
          return [{ ...branch, children, repositories }];
        }
        return [];
      });

    const nextVisibleContent = new Map<string, { unassigned: TScopeRepository[]; branches: TRepoModuleBranch[] }>();
    for (const group of groups) {
      const content = contentByProduct.get(group.productId);
      if (!content) continue;
      if (
        !searching ||
        textMatches(group.productName) ||
        textMatches(group.productShortName ?? undefined) ||
        textMatches(group.productIdentifier)
      ) {
        nextVisibleContent.set(group.productId, {
          unassigned: content.unassignedRepositories,
          branches: content.branches,
        });
        continue;
      }
      const unassigned = textMatches(UNASSIGNED_MODULE_LABEL)
        ? content.unassignedRepositories
        : content.unassignedRepositories.filter((repo) => repoMatches(group, repo));
      const branches = filterBranches(group, content.branches);
      if (unassigned.length > 0 || branches.length > 0) {
        nextVisibleContent.set(group.productId, { unassigned, branches });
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
  }, [groups, contentByProduct, searching, q, moduleMatched, productId, repositoryId]);

  const hasChildIn = (group: TScopeProductGroup, list: TScopeProductGroup[]) =>
    group.productIsSet && list.some((item) => item.productSetId === group.productId);

  const canDropToRoot = Boolean(tree && tree.dragMode && tree.dragMode !== "none");
  // 把用例模块拖到当前用例库那一行 = 移到一级（原来「全部用例」行的落点）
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
    const icon = <CaseRepositoryIcon />;

    if (!tree || !isCurrentRepository(group, repository)) {
      // 别的库：用例模块要切过去才取，箭头点了等于切到这个库；没有用例模块的库不画箭头，免得选中后箭头消失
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
    const creatingModule = tree.editing?.kind === "create";
    // 搜索但用例模块未命中时不挂空的 ModuleTree，避免空容器在 gap-px 布局中多占 1px
    const hasModules = searching ? moduleMatched || creatingModule : tree.nodes.length > 0 || creatingModule;
    const expanded = searching ? hasModules : !collapsedKeys.has(repoKey);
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
        {expanded && hasModules && <ModuleTree {...tree} baseDepth={depth + 1} query={query} />}
      </Fragment>
    );
  };

  const renderUnassignedRepoGroup = (
    group: TScopeProductGroup,
    repositories: TScopeRepository[],
    caseTotal: number,
    depth: number
  ) => {
    if (repositories.length === 0) return null;
    const key = repoModuleKey(group.productId, UNASSIGNED_MODULE_KEY);
    const expanded = searching || !collapsedKeys.has(key);
    return (
      <Fragment key={key}>
        <ScopeTreeRow
          depth={depth}
          muted
          icon={<UnassignedModuleIcon />}
          label={<ScopeTreeHighlight text={UNASSIGNED_MODULE_LABEL} query={query} />}
          title={UNASSIGNED_MODULE_LABEL}
          count={caseTotal}
          isExpanded={expanded}
          onToggle={() => toggle(key)}
          onSelect={() => toggle(key)}
        />
        {expanded && repositories.map((repository) => renderRepository(group, repository, depth + 1))}
      </Fragment>
    );
  };

  const renderRepoModule = (group: TScopeProductGroup, branch: TRepoModuleBranch, depth: number) => {
    const key = repoModuleKey(group.productId, branch.id);
    const canExpand = branch.children.length > 0 || branch.repositories.length > 0;
    const expanded = canExpand && (searching || !collapsedKeys.has(key));

    return (
      <Fragment key={branch.id}>
        <ScopeTreeRow
          depth={depth}
          icon={<ModuleFolderIcon locked={branch.locked} />}
          label={<ScopeTreeHighlight text={branch.name} query={query} />}
          title={branch.name}
          count={branch.caseTotal}
          isExpanded={canExpand ? expanded : undefined}
          onToggle={canExpand ? () => toggle(key) : undefined}
          onSelect={() => {
            if (canExpand) toggle(key);
          }}
        />
        {expanded && (
          <>
            {branch.children.map((child) => renderRepoModule(group, child, depth + 1))}
            {branch.repositories.map((repository) => renderRepository(group, repository, depth + 1))}
          </>
        )}
      </Fragment>
    );
  };

  const renderProduct = (group: TScopeProductGroup, children: TScopeProductGroup[] = []) => {
    const key = productKey(group.productId);
    const content = contentByProduct.get(group.productId);
    const visible = visibleContentByProduct.get(group.productId);
    const visibleUnassigned = visible?.unassigned ?? [];
    const visibleBranches = visible?.branches ?? [];
    const canExpand = visibleUnassigned.length > 0 || visibleBranches.length > 0 || children.length > 0;
    const expanded = canExpand && (searching || !collapsedKeys.has(key));
    // 取库期间先不算「无库」、不出计数，免得整列先闪一下再变回来
    const hasNoRepositories = !loading && group.repositories.length === 0 && children.length === 0;

    return (
      <Fragment key={group.productId}>
        <ScopeProductRow
          isSet={group.productIsSet}
          name={group.productName}
          shortName={group.productShortName}
          identifier={group.productIdentifier}
          query={query}
          titleSuffix={group.failed ? "：无查看权限" : ""}
          count={loading ? undefined : (content?.totalCaseCount ?? 0)}
          isActive={hasNoRepositories && group.productId === productId}
          isExpanded={canExpand ? expanded : undefined}
          onToggle={() => toggle(key)}
          onSelect={() => {
            if (hasNoRepositories) onSelectProduct(group.productId);
            else if (canExpand) toggle(key);
          }}
        />
        {expanded &&
          renderUnassignedRepoGroup(group, visibleUnassigned, content?.unassignedCaseTotal ?? 0, 1)}
        {expanded && visibleBranches.map((branch) => renderRepoModule(group, branch, 1))}
        {expanded && children.length > 0 && (
          <ScopeSetChildren>{children.map((child) => renderProduct(child))}</ScopeSetChildren>
        )}
      </Fragment>
    );
  };

  const handleCollapseAll = () => {
    const keys: string[] = [];
    for (const group of groups) {
      const content = contentByProduct.get(group.productId);
      const hasProductChildren =
        Boolean(content && (content.unassignedRepositories.length > 0 || content.branches.length > 0)) ||
        hasChildIn(group, groups);
      if (hasProductChildren) keys.push(productKey(group.productId));
      if (content) {
        if (content.unassignedRepositories.length > 0) {
          keys.push(repoModuleKey(group.productId, UNASSIGNED_MODULE_KEY));
        }
        collectCollapsibleBranchKeys(group.productId, content.branches, keys);
      }
    }
    if (repositoryId) keys.push(repositoryKey(repositoryId));
    collapseAll(keys);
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
