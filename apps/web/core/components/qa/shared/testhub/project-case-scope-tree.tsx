"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { TCaseModuleTreeSlot } from "@/components/qa/cases/repository-cases-view";
import {
  CaseRepositoryIcon,
  collectAncestorKeys,
  filterModuleTree,
  MODULE_TREE_ROOT_KEY,
  ModuleFolderIcon,
  ModuleTree,
  UNASSIGNED_MODULE_KEY,
  UNASSIGNED_MODULE_LABEL,
  UnassignedModuleIcon,
  type TModuleTreeNode,
} from "@/components/qa/module-tree";
import {
  ScopeProductRow,
  ScopeSetChildren,
  ScopeTreeAddMenu,
  ScopeTreeAside,
  ScopeTreeDetailButton,
  ScopeTreeHighlight,
  ScopeTreeNote,
  ScopeTreeRow,
} from "@/components/products/scope-tree";
import type { TCaseRepositoryModule } from "@/services/qa/repository.service";
import { buildProductSetTree } from "@/utils/product-set-tree";
import type { TScopeProductGroup, TScopeRepository } from "./project-case-scope";
import { useProjectCaseTreeDrag } from "./use-project-case-tree-drag";
import type { TScopeRepositoryModulesCache } from "./use-scope-repository-modules";

const productKey = (id: string) => `p:${id}`;
const repoModuleKey = (prodId: string, modId: string) => `rm:${prodId}:${modId}`;
const EMPTY_MODULE_KEYS: string[] = [];
const SCOPE_TREE_INDENT = 16;
const SCOPE_TREE_BASE_PADDING = 6;
const SCOPE_TREE_CHEVRON_SLOT = 18;

type TRepoModuleBranch = {
  id: string;
  name: string;
  locked: boolean;
  /** 对应的原始用例库模块节点（用于拖拽移动时的树关系计算） */
  raw: TCaseRepositoryModule;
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

/** 搜索词、各层级展开/收起态：放在页面上，换库时（用例视图整体重挂）不丢 */
export const useCaseScopeTreeUi = () => {
  const [query, setQuery] = useState("");
  /** 产品 / 产品集 / 用例库模块（文件夹）：默认展开，此处记录已收起的 key */
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(() => new Set());
  /** 用例库：默认收起，此处正向记录已展开的用例库 id，支持多库并行展开 */
  const [expandedRepoIds, setExpandedRepoIds] = useState<Set<string>>(() => new Set());
  /** 各用例库内部展开的用例模块 id：跨切库独立保留每个库的目录层级 */
  const [moduleExpandedKeysByRepo, setModuleExpandedKeysByRepo] = useState<Record<string, string[]>>({});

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

  const toggleRepo = useCallback(
    (repoId: string) =>
      setExpandedRepoIds((prev) => {
        const next = new Set(prev);
        if (next.has(repoId)) next.delete(repoId);
        else next.add(repoId);
        return next;
      }),
    []
  );
  const expandRepo = useCallback(
    (repoId: string) =>
      setExpandedRepoIds((prev) => {
        if (prev.has(repoId)) return prev;
        const next = new Set(prev);
        next.add(repoId);
        return next;
      }),
    []
  );
  const collapseAllRepos = useCallback(() => setExpandedRepoIds(new Set()), []);

  const getModuleExpandedKeys = useCallback(
    (repoId: string) => moduleExpandedKeysByRepo[repoId] ?? EMPTY_MODULE_KEYS,
    [moduleExpandedKeysByRepo]
  );
  const setModuleExpandedKeys = useCallback((repoId: string, keys: string[]) => {
    setModuleExpandedKeysByRepo((prev) => (prev[repoId] === keys ? prev : { ...prev, [repoId]: keys }));
  }, []);
  const expandModules = useCallback((repoId: string, keys: string[]) => {
    if (!keys.length) return;
    setModuleExpandedKeysByRepo((prev) => {
      const current = prev[repoId] ?? EMPTY_MODULE_KEYS;
      const missing = keys.filter((key) => !current.includes(key));
      if (!missing.length) return prev;
      return { ...prev, [repoId]: [...current, ...missing] };
    });
  }, []);
  const collapseAllModules = useCallback(() => setModuleExpandedKeysByRepo({}), []);

  return {
    query,
    setQuery,
    collapsedKeys,
    toggle,
    expand,
    expandMany,
    collapseAll,
    expandedRepoIds,
    toggleRepo,
    expandRepo,
    collapseAllRepos,
    getModuleExpandedKeys,
    setModuleExpandedKeys,
    expandModules,
    collapseAllModules,
  };
};

export type TCaseScopeTreeUi = ReturnType<typeof useCaseScopeTreeUi>;

type Props = {
  workspaceSlug: string;
  groups: TScopeProductGroup[];
  /** 各关联产品的用例库还在取 */
  loading: boolean;
  productId: string;
  repositoryId: string | null;
  /** 当前库的模块树（用例视图给的）；库还没定下来时不传 */
  moduleSlot?: TCaseModuleTreeSlot;
  ui: TCaseScopeTreeUi;
  /** 多库展开时的模块树按需缓存 */
  repoModules: TScopeRepositoryModulesCache;
  onSelectRepository: (productId: string, repositoryId: string) => void;
  /** 点非当前用例库下已展开的用例模块：切到该库并定位到该模块 */
  onSelectModule: (productId: string, repositoryId: string, moduleId: string) => void;
  /** 点没有用例库的产品：右侧给空态 / 无权限说明 */
  onSelectProduct: (productId: string) => void;
  /** 点击产品行尾直达按钮：进入产品概览页 */
  onOpenProductDetail: (productId: string) => void;
  /** 点击用例库行尾直达按钮：进入产品侧用例库页 */
  onOpenRepositoryDetail: (productId: string, repositoryId: string) => void;
  /** 拖拽调整用例库模块或跨库移动用例模块后刷新范围树 */
  onScopeRefresh?: () => void | Promise<void>;
};

/**
 * 项目 › 测试 › 测试用例的左栏：产品 › 用例库模块（含首行「未归类」） › 用例库 › 用例模块 四层一棵树。
 * - 产品行：点箭头或名称展开 / 收起（无用例库产品在右侧显示说明），悬停行尾直达按钮进入产品概览页；
 * - 用例库行：点箭头按需展开 / 收起其模块目录（不跳转也不关掉其他已展开库），点名称切换当前库，悬停行尾直达按钮进入产品侧用例库页；
 * - 模块拖拽：同产品内用例库模块支持拖拽排序与变更父子层级（模板锁定的一级模块除外）；
 *   同产品内任意已展开用例库下的用例模块支持同库及跨用例库直接拖拽放入，严格禁止跨产品拖动。
 * 产品集照常把集内产品收在它下面。行和外壳的画法在 components/products/scope-tree（与研发需求 / 评审页共用）。
 */
export const ProjectCaseScopeTree = ({
  workspaceSlug,
  groups,
  loading,
  productId,
  repositoryId,
  moduleSlot,
  ui,
  repoModules,
  onSelectRepository,
  onSelectModule,
  onSelectProduct,
  onOpenProductDetail,
  onOpenRepositoryDetail,
  onScopeRefresh,
}: Props) => {
  const {
    query,
    setQuery,
    collapsedKeys,
    toggle,
    expand,
    expandMany,
    collapseAll,
    expandedRepoIds,
    toggleRepo,
    expandRepo,
    collapseAllRepos,
    getModuleExpandedKeys,
    setModuleExpandedKeys,
    expandModules,
    collapseAllModules,
  } = ui;
  const { entries: repoModuleEntries, ensureLoaded, syncCurrent } = repoModules;
  const q = query.trim().toLowerCase();
  const searching = q.length > 0;
  const tree = moduleSlot?.tree;
  const isCurrentRepository = (group: TScopeProductGroup, repository: TScopeRepository) =>
    group.productId === productId && repository.id === repositoryId;

  const getEffectiveRepoNodes = useCallback(
    (group: TScopeProductGroup, repository: TScopeRepository): TModuleTreeNode[] | null => {
      if (
        group.productId === productId &&
        repository.id === repositoryId &&
        moduleSlot?.repositoryId === repository.id &&
        moduleSlot.modulesLoaded
      ) {
        return moduleSlot.tree.nodes;
      }
      const cached = repoModuleEntries[repository.id];
      if (cached?.loaded) return cached.nodes;
      return null;
    },
    [productId, repositoryId, moduleSlot, repoModuleEntries]
  );

  // 当前库的模块树加载或变更后同步进缓存，切走或切回时保持目录零闪烁
  useEffect(() => {
    if (!repositoryId || !moduleSlot) return;
    if (moduleSlot.repositoryId !== repositoryId || !moduleSlot.modulesLoaded) return;
    syncCurrent(repositoryId, moduleSlot.tree.nodes, moduleSlot.allTotal);
  }, [repositoryId, moduleSlot, syncCurrent]);

  // 首次进入页面拿到初始用例库时默认展开该库，后续由用户自由展开 / 收起各库
  const initializedRepoRef = useRef(false);
  useEffect(() => {
    if (!repositoryId || initializedRepoRef.current) return;
    initializedRepoRef.current = true;
    expandRepo(repositoryId);
  }, [repositoryId, expandRepo]);

  // 定位到具体子模块（如 URL 带 moduleId）时展开所在库与祖先模块，同一路径只自动展开一次
  const lastRevealedModuleRef = useRef<string | null>(null);
  const activeSelectedModuleKey = tree && tree.selectedKey !== MODULE_TREE_ROOT_KEY ? tree.selectedKey : null;
  useEffect(() => {
    if (!repositoryId || !activeSelectedModuleKey) {
      if (lastRevealedModuleRef.current && (!repositoryId || !lastRevealedModuleRef.current.startsWith(`${repositoryId}:`))) {
        lastRevealedModuleRef.current = null;
      }
      return;
    }
    const sig = `${repositoryId}:${activeSelectedModuleKey}`;
    if (lastRevealedModuleRef.current === sig) return;
    const currentNodes =
      moduleSlot?.repositoryId === repositoryId && moduleSlot.modulesLoaded
        ? moduleSlot.tree.nodes
        : repoModuleEntries[repositoryId]?.nodes;
    if (!currentNodes?.length) return;
    const ancestors = collectAncestorKeys(currentNodes, activeSelectedModuleKey);
    if (ancestors === null) return;
    lastRevealedModuleRef.current = sig;
    expandRepo(repositoryId);
    if (ancestors.length > 0) expandModules(repositoryId, ancestors);
  }, [repositoryId, activeSelectedModuleKey, moduleSlot, repoModuleEntries, expandRepo, expandModules]);

  // 兜底：切走某库时若它仍处于展开态但尚未写入缓存（如首帧尚未加载完成就切走），补拉一次
  useEffect(() => {
    expandedRepoIds.forEach((id) => {
      if (id === repositoryId) return;
      if (!repoModuleEntries[id]) ensureLoaded(id);
    });
  }, [expandedRepoIds, repositoryId, repoModuleEntries, ensureLoaded]);

  /** 当前库的计数用视图里实时的总数，已缓存的非当前库用缓存总数，其余用取库列表时带回来的 */
  const repositoryCount = (group: TScopeProductGroup, repository: TScopeRepository) => {
    if (isCurrentRepository(group, repository) && typeof moduleSlot?.allTotal === "number") {
      return moduleSlot.allTotal;
    }
    const cachedTotal = repoModuleEntries[repository.id]?.total;
    if (typeof cachedTotal === "number") return cachedTotal;
    return repository.caseCount;
  };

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
          raw: mod,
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
  }, [groups, productId, repositoryId, moduleSlot?.allTotal, repoModuleEntries]);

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

  // 搜索：产品名 / 编号命中保留整棵产品子树；模块名命中保留该模块整棵子树；否则只留命中库 / 已加载用例模块所在的路径链
  const { visibleContentByProduct, visibleGroups, productTree } = useMemo(() => {
    const textMatches = (text?: string) => (text ?? "").toLowerCase().includes(q);
    const repoMatches = (group: TScopeProductGroup, repository: TScopeRepository) => {
      if (textMatches(repository.name)) return true;
      if (!searching) return false;
      const nodes = getEffectiveRepoNodes(group, repository);
      return Boolean(nodes && filterModuleTree(nodes, query).length > 0);
    };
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
  }, [groups, contentByProduct, searching, q, query, getEffectiveRepoNodes]);

  const hasChildIn = (group: TScopeProductGroup, list: TScopeProductGroup[]) =>
    group.productIsSet && list.some((item) => item.productSetId === group.productId);

  const handleExpandRepoModule = useCallback(
    (prodId: string, modId: string) => expand(repoModuleKey(prodId, modId)),
    [expand]
  );

  const drag = useProjectCaseTreeDrag({
    workspaceSlug,
    currentRepositoryId: repositoryId,
    repoModules,
    onReloadCurrentRepository: moduleSlot?.onReload,
    onScopeRefresh,
    onExpandRepoModule: handleExpandRepoModule,
    onExpandRepo: expandRepo,
    onExpandCaseModules: expandModules,
  });

  const renderAddMenu = (repoId: string) => (
    <ScopeTreeAddMenu
      onAddRoot={
        moduleSlot?.onAddRoot
          ? () => {
              // 收起着时先展开，行内输入框才看得见
              expandRepo(repoId);
              moduleSlot.onAddRoot?.();
            }
          : undefined
      }
      onBulkAdd={moduleSlot?.onBulkAdd}
    />
  );

  const handleToggleRepository = (group: TScopeProductGroup, repository: TScopeRepository) => {
    initializedRepoRef.current = true;
    const willExpand = !expandedRepoIds.has(repository.id);
    toggleRepo(repository.id);
    if (willExpand && !isCurrentRepository(group, repository)) {
      ensureLoaded(repository.id);
    }
  };

  const renderInlineStatus = (depth: number, content: ReactNode) => (
    <div
      style={{ paddingLeft: SCOPE_TREE_BASE_PADDING + depth * SCOPE_TREE_INDENT + SCOPE_TREE_CHEVRON_SLOT }}
      className="flex h-7 shrink-0 items-center pr-1.5 text-12 text-tertiary"
    >
      {content}
    </div>
  );

  const renderRepository = (group: TScopeProductGroup, repository: TScopeRepository, depth: number) => {
    const isCurrent = isCurrentRepository(group, repository);
    const count = repositoryCount(group, repository);
    const label = <ScopeTreeHighlight text={repository.name} query={query} />;
    const icon = <CaseRepositoryIcon />;
    const cached = repoModuleEntries[repository.id];
    const effectiveNodes = getEffectiveRepoNodes(group, repository);
    const creatingModule = Boolean(isCurrent && tree?.editing?.kind === "create");
    const repoModuleMatched = Boolean(searching && effectiveNodes && filterModuleTree(effectiveNodes, query).length > 0);
    const currentTreeReady = Boolean(isCurrent && moduleSlot?.repositoryId === repository.id && moduleSlot.modulesLoaded);

    // 搜索时仅当用例模块命中或正在新建模块时才显示箭头并展开，避免空容器在 gap-px 布局中多占 1px
    const hasModules = searching
      ? repoModuleMatched || creatingModule
      : creatingModule ||
        (effectiveNodes !== null
          ? effectiveNodes.length > 0
          : Boolean(cached?.loading) ||
            (repository.moduleCount === undefined
              ? true
              : repository.moduleCount > 0 || (repository.caseCount ?? 0) > 0));
    const expanded = searching ? hasModules : hasModules && expandedRepoIds.has(repository.id);

    const canDragCaseModules = group.canManageCaseModules;
    const currentTreeNodesForDrop = currentTreeReady && tree ? tree.nodes : (effectiveNodes ?? []);
    const crossRepoExternalDrop = drag.getCrossRepoExternalDrop(group, repository.id, currentTreeNodesForDrop);

    return (
      <Fragment key={repository.id}>
        <ScopeTreeRow
          depth={depth}
          icon={icon}
          label={label}
          title={repository.name}
          count={count}
          isActive={Boolean(isCurrent && tree && tree.selectedKey === MODULE_TREE_ROOT_KEY)}
          isExpanded={hasModules ? expanded : undefined}
          onToggle={hasModules ? () => handleToggleRepository(group, repository) : undefined}
          onSelect={
            isCurrent && tree
              ? () => tree.onSelect(MODULE_TREE_ROOT_KEY)
              : () => onSelectRepository(group.productId, repository.id)
          }
          trailing={isCurrent ? renderAddMenu(repository.id) : undefined}
          hoverAction={
            <ScopeTreeDetailButton
              onClick={() => onOpenRepositoryDetail(group.productId, repository.id)}
            />
          }
          rowProps={drag.getRepositoryRowProps(group, repository.id)}
          dropPosition={drag.getRepositoryDropPosition(repository.id)}
        />
        {expanded &&
          (isCurrent && tree ? (
            currentTreeReady || creatingModule ? (
              <ModuleTree
                {...tree}
                baseDepth={depth + 1}
                query={query}
                onDragStateChange={(key) => drag.handleCaseModuleDragChange(group.productId, repository.id, key)}
                externalDrop={crossRepoExternalDrop}
              />
            ) : effectiveNodes !== null ? (
              effectiveNodes.length > 0 ? (
                <ModuleTree
                  {...tree}
                  nodes={effectiveNodes}
                  baseDepth={depth + 1}
                  query={query}
                  onDragStateChange={(key) => drag.handleCaseModuleDragChange(group.productId, repository.id, key)}
                  externalDrop={crossRepoExternalDrop}
                />
              ) : null
            ) : (
              renderInlineStatus(depth + 1, "加载中…")
            )
          ) : effectiveNodes !== null ? (
            effectiveNodes.length > 0 ? (
              <ModuleTree
                nodes={effectiveNodes}
                selectedKey=""
                onSelect={(modKey) => onSelectModule(group.productId, repository.id, modKey)}
                expandedKeys={getModuleExpandedKeys(repository.id)}
                onExpandedKeysChange={(keys) => setModuleExpandedKeys(repository.id, keys)}
                baseDepth={depth + 1}
                query={query}
                dragMode={canDragCaseModules ? "sort" : "none"}
                onDrop={(event) => drag.handleSameRepoDrop(repository.id, effectiveNodes, event)}
                onDragStateChange={(key) => drag.handleCaseModuleDragChange(group.productId, repository.id, key)}
                externalDrop={crossRepoExternalDrop}
              />
            ) : null
          ) : cached?.error ? (
            renderInlineStatus(
              depth + 1,
              <button
                type="button"
                onClick={() => ensureLoaded(repository.id)}
                className="cursor-pointer text-tertiary hover:text-primary"
              >
                加载失败，点击重试
              </button>
            )
          ) : (
            renderInlineStatus(depth + 1, "加载中…")
          ))}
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
    const canDrag = group.canManageRepositoryModules && !branch.locked;
    const isDragging =
      drag.activeDrag?.kind === "repo-module" &&
      drag.activeDrag.productId === group.productId &&
      drag.activeDrag.moduleId === branch.id;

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
          showDragGrip={canDrag}
          isDragging={isDragging}
          dropPosition={drag.getRepoModuleDropPosition(group.productId, branch.id)}
          rowProps={drag.getRepoModuleRowProps(group, branch.raw, expanded, canDrag)}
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
          onToggle={canExpand ? () => toggle(key) : undefined}
          onSelect={() => {
            if (hasNoRepositories) onSelectProduct(group.productId);
            else if (canExpand) toggle(key);
          }}
          hoverAction={<ScopeTreeDetailButton onClick={() => onOpenProductDetail(group.productId)} />}
          disableTooltip={drag.activeDrag !== null}
          dropPosition={drag.getProductDropPosition(group.productId)}
          rowProps={drag.getProductRowProps(group)}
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
    collapseAll(keys);
    collapseAllRepos();
    collapseAllModules();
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
