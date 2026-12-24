"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import type { TRequirementImportableItem, TRequirementLibrary, TRequirementModule } from "@plane/types";
import { Checkbox } from "@plane/ui";
import { cn } from "@plane/utils";
import { ModuleFolderIcon } from "@/components/qa/module-tree";
import { getSelectionState, type useLibraryImportSelection } from "./use-library-import-selection";

/**
 * 导入弹窗左侧的「产品大类分组 → 标准库 → 模块」树。
 *
 * - 与当前产品相同的产品大类分组排在最上面，其他产品大类与未指定大类分组排在下面；
 * - 产品大类只做分组小标题（始终展开、不收缩），标准库本身可展开/收缩（初始仅展开当前选中的库，其余库默认收缩）；
 * - 勾选状态一律上交给 useLibraryImportSelection；计数口径只有一个：**可导入**（本产品还没导过的）；
 * - 模块树按需拉：展开哪个库才拉哪个库（ensureModules 自带去重与缓存）。
 */

/** 未挂靠模块的条目归到这个键下；同时也是列表接口 module_id 的取值 */
export const UNASSIGNED_MODULE_ID = "none";

/** 选中的树节点。moduleId 为 null = 整个库（含未归类） */
export type TImportTreeNode = {
  libraryId: string;
  moduleId: string | null;
};

type TModuleNode = {
  moduleId: string;
  name: string;
  isUnassigned: boolean;
  /** 本模块与全部后代下的可导条目 */
  itemIds: string[];
  children: TModuleNode[];
};

type TLibraryNode = {
  library: TRequirementLibrary;
  itemIds: string[];
  modules: TModuleNode[];
};

type TCategoryGroup = {
  categoryId: string;
  name: string;
  isCurrentProductCategory: boolean;
  libraries: TLibraryNode[];
};

const UNASSIGNED_CATEGORY_ID = "__unassigned_category__";
const libraryKey = (id: string) => `lib:${id}`;
const moduleKey = (libraryId: string, moduleId: string) => `mod:${libraryId}:${moduleId}`;

/** 按「当前产品同大类 → 其他大类 → 未指定大类」排列标准库，供左侧树、默认选中与已选核对共用 */
export const orderLibrariesByProductCategory = (
  libraries: TRequirementLibrary[],
  currentProductCategoryId: string | null | undefined
): TRequirementLibrary[] => {
  const rankOf = (library: TRequirementLibrary) => {
    if (currentProductCategoryId && library.product_category_id === currentProductCategoryId) return 0;
    if (library.product_category_id) return 1;
    return 2;
  };
  return [...libraries].sort((a, b) => rankOf(a) - rankOf(b));
};

/** 可导条目按模块归堆，保持库内顺序 */
const groupItemsByModule = (items: TRequirementImportableItem[]) => {
  const byModule = new Map<string, string[]>();
  for (const item of items) {
    const key = item.module_id ?? UNASSIGNED_MODULE_ID;
    const bucket = byModule.get(key);
    if (bucket) bucket.push(item.id);
    else byModule.set(key, [item.id]);
  }
  return byModule;
};

/** 子树里一条可导条目都没有的模块直接不出现 —— 数字全是「可导入」，0 的节点没有意义 */
const buildModuleNodes = (modules: TRequirementModule[], byModule: Map<string, string[]>): TModuleNode[] =>
  modules.reduce<TModuleNode[]>((nodes, module) => {
    const children = buildModuleNodes(module.children ?? [], byModule);
    const itemIds = [...(byModule.get(module.id) ?? []), ...children.flatMap((child) => child.itemIds)];
    if (itemIds.length) {
      nodes.push({ moduleId: module.id, name: module.name, isUnassigned: false, itemIds, children });
    }
    return nodes;
  }, []);

/** 命中的模块保留整棵子树；没命中的靠后代命中被留下 */
const filterModuleNodes = (nodes: TModuleNode[], keyword: string): TModuleNode[] =>
  nodes.reduce<TModuleNode[]>((kept, node) => {
    if (node.name.toLowerCase().includes(keyword)) {
      kept.push(node);
      return kept;
    }
    const children = filterModuleNodes(node.children, keyword);
    if (children.length) kept.push({ ...node, children });
    return kept;
  }, []);

/** 面包屑用：从模块树里取出一条从根到该模块的名称路径 */
export const findModuleNamePath = (
  modules: TRequirementModule[],
  moduleId: string | null | undefined
): string[] => {
  if (!moduleId) return [];
  for (const node of modules) {
    if (node.id === moduleId) return [node.name];
    const nested = findModuleNamePath(node.children ?? [], moduleId);
    if (nested.length) return [node.name, ...nested];
  }
  return [];
};

/** 某个模块及其全部后代的 id —— 右侧标题里算「该节点可导几条」用（列表接口按子树返回） */
export const collectModuleIds = (modules: TRequirementModule[], moduleId: string): Set<string> => {
  const collect = (node: TRequirementModule, into: Set<string>) => {
    into.add(node.id);
    (node.children ?? []).forEach((child) => collect(child, into));
  };
  for (const node of modules) {
    if (node.id === moduleId) {
      const ids = new Set<string>();
      collect(node, ids);
      return ids;
    }
    const nested = collectModuleIds(node.children ?? [], moduleId);
    if (nested.size) return nested;
  }
  return new Set();
};

/** 已选条目的一个来源：某个库里挂在同一个模块（或未归类）下的那批 */
export type TSelectionSource = {
  key: string;
  libraryId: string;
  /** 模块名；该库的模块树还没拉回来时先用库名顶上 */
  name: string;
  /** 模块的上级路径（库名 / 上级模块）；没有模块层级可说时为空 */
  caption: string;
  itemIds: string[];
};

/**
 * 已选条目按「库 → 所属模块」归堆，库按左树顺序、条目按库内顺序。
 * 底栏「计量功能 18 · 费控功能 20」与「已选」核对页的分组都用它。
 */
export const groupSelectionSources = ({
  selected,
  itemsByLibrary,
  treesByLibrary,
  libraries,
  unassignedLabel,
}: {
  selected: Map<string, Set<string>>;
  itemsByLibrary: Map<string, TRequirementImportableItem[]>;
  treesByLibrary: Map<string, TRequirementModule[]>;
  libraries: TRequirementLibrary[];
  unassignedLabel: string;
}): TSelectionSource[] => {
  const sources: TSelectionSource[] = [];
  for (const library of libraries) {
    const picked = selected.get(library.id);
    if (!picked?.size) continue;
    const tree = treesByLibrary.get(library.id);
    const byKey = new Map<string, TSelectionSource>();
    const push = (moduleKey: string, itemId: string) => {
      let source = byKey.get(moduleKey);
      if (!source) {
        const path = moduleKey === UNASSIGNED_MODULE_ID ? [unassignedLabel] : findModuleNamePath(tree ?? [], moduleKey);
        source = {
          key: `${library.id}:${moduleKey}`,
          libraryId: library.id,
          name: path.length ? path[path.length - 1] : library.name,
          caption: path.length ? [library.name, ...path.slice(0, -1)].join(" / ") : "",
          itemIds: [],
        };
        byKey.set(moduleKey, source);
        sources.push(source);
      }
      source.itemIds.push(itemId);
    };
    const known = new Set<string>();
    for (const item of itemsByLibrary.get(library.id) ?? []) {
      known.add(item.id);
      if (picked.has(item.id)) push(item.module_id ?? UNASSIGNED_MODULE_ID, item.id);
    }
    // 可导入集合是打开时的快照，不在里面的已选 id 不知道模块，挂到库名下
    picked.forEach((itemId) => {
      if (!known.has(itemId)) push(`library:${library.id}`, itemId);
    });
  }
  return sources;
};

type TProps = {
  libraries: TRequirementLibrary[];
  /** 当前产品的产品大类 id：对应分组排在最上面并默认展开，其余大类分组默认收缩 */
  currentProductCategoryId?: string | null;
  itemsByLibrary: Map<string, TRequirementImportableItem[]>;
  treesByLibrary: Map<string, TRequirementModule[]>;
  ensureModules: (libraryId: string) => void;
  search: string;
  selection: ReturnType<typeof useLibraryImportSelection>;
  activeNode: TImportTreeNode | null;
  onSelectNode: (node: TImportTreeNode) => void;
  /** 每次打开弹窗自增。模块树缓存被清空了，展开状态要跟着回到初始，并重拉当前这个库 */
  revision: number;
};

export const RequirementImportLibraryTree = ({
  libraries,
  currentProductCategoryId = null,
  itemsByLibrary,
  treesByLibrary,
  ensureModules,
  search,
  selection,
  activeNode,
  onSelectNode,
  revision,
}: TProps) => {
  const { t } = useTranslation();
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());
  const keyword = search.trim().toLowerCase();

  // 用 ref 保存回调，避免父组件重渲染导致 ensureModules 引用变化时错误触发自动展开 effect
  const ensureModulesRef = useRef(ensureModules);
  ensureModulesRef.current = ensureModules;

  const initializedKeyRef = useRef<string | null>(null);
  const prevActiveLibraryIdRef = useRef<string | null>(null);
  const userTouchedRef = useRef(false);

  const groups = useMemo<TCategoryGroup[]>(() => {
    const byCategory = new Map<string, TCategoryGroup>();
    for (const library of libraries) {
      const items = itemsByLibrary.get(library.id) ?? [];
      const byModule = groupItemsByModule(items);
      const modules = buildModuleNodes(treesByLibrary.get(library.id) ?? [], byModule);
      const unassigned = byModule.get(UNASSIGNED_MODULE_ID) ?? [];
      // 「未归类」放在库下第一行（同各模块树），有未归类条目就显示
      if (unassigned.length) {
        modules.unshift({
          moduleId: UNASSIGNED_MODULE_ID,
          name: t("requirement_modules.unassigned"),
          isUnassigned: true,
          itemIds: unassigned,
          children: [],
        });
      }
      const catId = library.product_category_id ?? UNASSIGNED_CATEGORY_ID;
      const isCurrent = Boolean(currentProductCategoryId && library.product_category_id === currentProductCategoryId);
      const group = byCategory.get(catId) ?? {
        categoryId: catId,
        name: library.product_category_detail?.name ?? "未指定大类",
        isCurrentProductCategory: isCurrent,
        libraries: [],
      };
      group.libraries.push({ library, itemIds: items.map((item) => item.id), modules });
      byCategory.set(catId, group);
    }
    return [...byCategory.values()].sort((a, b) => {
      const rank = (g: TCategoryGroup) =>
        g.isCurrentProductCategory ? 0 : g.categoryId === UNASSIGNED_CATEGORY_ID ? 2 : 1;
      return rank(a) - rank(b);
    });
  }, [currentProductCategoryId, itemsByLibrary, libraries, t, treesByLibrary]);

  const visibleGroups = useMemo<TCategoryGroup[]>(() => {
    if (!keyword) return groups;
    return groups.reduce<TCategoryGroup[]>((kept, group) => {
      const categoryMatches = group.name.toLowerCase().includes(keyword);
      const libraryNodes = group.libraries.reduce<TLibraryNode[]>((acc, node) => {
        const typeMatches = (node.library.requirement_type_detail?.name ?? "").toLowerCase().includes(keyword);
        // 大类名、需求类型或库名命中就整库保留，否则只留命中的模块分支
        if (categoryMatches || typeMatches || node.library.name.toLowerCase().includes(keyword)) {
          acc.push(node);
          return acc;
        }
        const modules = filterModuleNodes(node.modules, keyword);
        if (modules.length) acc.push({ ...node, modules });
        return acc;
      }, []);
      if (libraryNodes.length) kept.push({ ...group, libraries: libraryNodes });
      return kept;
    }, []);
  }, [groups, keyword]);

  /*
   * 重新打开弹窗（revision 递增）时回到初始展开态：
   * - 产品大类分组始终展示不收缩；
   * - 仅默认展开当前选中的首个库（优先同大类），其余标准库保持收缩状态。
   */
  useEffect(() => {
    initializedKeyRef.current = null;
    prevActiveLibraryIdRef.current = null;
    userTouchedRef.current = false;
    setExpandedKeys(new Set());
  }, [revision]);

  useEffect(() => {
    if (!groups.length) return;
    const activeLibId = activeNode?.libraryId ?? null;
    if (!activeLibId) return;
    const initKey = `${revision}:${currentProductCategoryId ?? ""}`;
    if (initializedKeyRef.current === initKey) return;
    // 用户已经手动展开/收缩过树时，不再因为外部属性迟到覆盖用户的操作
    if (userTouchedRef.current && initializedKeyRef.current !== null) return;

    initializedKeyRef.current = initKey;
    prevActiveLibraryIdRef.current = activeLibId;
    ensureModulesRef.current(activeLibId);
    setExpandedKeys(new Set([libraryKey(activeLibId)]));
  }, [activeNode?.libraryId, currentProductCategoryId, groups, revision]);

  /*
   * 仅当 activeNode.libraryId 真正切换到另一个库时，才展开新库并拉取模块树；
   * 不会因为其他库展开/父组件重渲染而把用户已经手动收缩的当前库重新弹开。
   */
  useEffect(() => {
    const id = activeNode?.libraryId ?? null;
    if (!id || prevActiveLibraryIdRef.current === id) return;
    prevActiveLibraryIdRef.current = id;
    ensureModulesRef.current(id);
    setExpandedKeys((current) => (current.has(libraryKey(id)) ? current : new Set(current).add(libraryKey(id))));
  }, [activeNode?.libraryId]);

  /*
   * 搜索要能命中模块名，但模块树是按需拉的：没展开过的库手上根本没有树，模块名就永远
   * 匹配不上，而且它会因为「库名不匹配」被过滤掉，再也没机会加载。所以真的输入了关键字
   * 时，把还有东西可导的库补齐（ensureModules 自带去重，同一个库只会拉一次）。
   */
  useEffect(() => {
    if (!keyword) return;
    libraries.forEach((library) => {
      if ((itemsByLibrary.get(library.id)?.length ?? 0) > 0) ensureModulesRef.current(library.id);
    });
  }, [itemsByLibrary, keyword, libraries]);

  // 搜索期间一律展开：命中的模块可能埋在好几层里，还要用户手点就没意义了
  const isExpanded = (key: string) => Boolean(keyword) || expandedKeys.has(key);

  const toggleExpanded = (key: string) => {
    userTouchedRef.current = true;
    setExpandedKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  if (!visibleGroups.length) {
    return (
      <p className="px-2 py-8 text-center text-14 text-tertiary">
        {keyword
          ? t("workspace_products.requirements.import_modal.no_search_result")
          : t("workspace_products.requirements.import_modal.empty_libraries")}
      </p>
    );
  }

  const renderModule = (libraryId: string, node: TModuleNode, depth: number) => {
    const key = moduleKey(libraryId, node.moduleId);
    const expanded = isExpanded(key);
    const picked = selection.pickedCountIn(libraryId, node.itemIds);
    const isActive = activeNode?.libraryId === libraryId && activeNode.moduleId === node.moduleId;
    return (
      <li key={key}>
        <TreeRow
          depth={depth}
          isActive={isActive}
          hasChildren={node.children.length > 0}
          isExpanded={expanded}
          onToggleExpand={() => toggleExpanded(key)}
          state={getSelectionState(picked, node.itemIds.length)}
          onToggleCheck={() => selection.toggleItems(libraryId, node.itemIds)}
          icon={<ModuleFolderIcon className="size-[15px]" />}
          name={node.name}
          pickedCount={picked}
          availableCount={node.itemIds.length}
          onSelect={() => {
            userTouchedRef.current = true;
            onSelectNode({ libraryId, moduleId: node.moduleId });
          }}
          selectLabel={t("workspace_products.requirements.import_modal.select_all_module", { module: node.name })}
        />
        {expanded && node.children.length > 0 && (
          <ul>{node.children.map((child) => renderModule(libraryId, child, depth + 1))}</ul>
        )}
      </li>
    );
  };

  return (
    <div className="space-y-1">
      {visibleGroups.map((group, groupIndex) => {
        const pickedInGroup = group.libraries.reduce(
          (total, node) => total + selection.pickedCountOf(node.library.id),
          0
        );
        const showDividerAbove = groupIndex > 0 && visibleGroups[groupIndex - 1].isCurrentProductCategory;
        return (
          <section
            key={group.categoryId}
            className={cn(showDividerAbove ? "mt-2.5 border-t border-subtle pt-2.5" : groupIndex > 0 && "mt-3")}
          >
            <div className="mb-1 flex items-center gap-1.5 px-2 pt-0.5">
              <span
                className={cn(
                  "min-w-0 truncate text-12 font-semibold tracking-wide",
                  group.isCurrentProductCategory ? "text-primary" : "text-tertiary"
                )}
                title={group.name}
              >
                {group.name}
              </span>
              {group.isCurrentProductCategory && (
                <span className="inline-flex h-[18px] shrink-0 items-center rounded bg-accent-subtle px-1.5 text-11 font-medium text-accent-primary">
                  同大类
                </span>
              )}
              {pickedInGroup > 0 ? (
                <span className="ml-auto shrink-0 text-12 font-semibold whitespace-nowrap text-accent-primary tabular-nums">
                  {t("workspace_products.requirements.import_modal.selected_count", { count: pickedInGroup })}
                </span>
              ) : (
                <span className="ml-auto shrink-0 text-12 whitespace-nowrap text-placeholder tabular-nums">
                  {t("workspace_products.requirements.import_modal.library_count", { count: group.libraries.length })}
                </span>
              )}
            </div>
            <ul>
              {group.libraries.map((node) => {
                const key = libraryKey(node.library.id);
                const libraryExpanded = isExpanded(key);
                const pickedInLibrary = selection.pickedCountOf(node.library.id);
                const libraryAvailable = node.itemIds.length;
                return (
                  <li key={key}>
                    <TreeRow
                      depth={0}
                      isLibrary
                      isActive={activeNode?.libraryId === node.library.id && activeNode.moduleId === null}
                      hasChildren={libraryAvailable > 0}
                      isExpanded={libraryExpanded}
                      onToggleExpand={() => {
                        if (!libraryExpanded) ensureModulesRef.current(node.library.id);
                        toggleExpanded(key);
                      }}
                      state={getSelectionState(pickedInLibrary, libraryAvailable)}
                      isCheckDisabled={libraryAvailable === 0}
                      onToggleCheck={() => selection.toggleLibrary(node.library.id)}
                      name={node.library.name}
                      pickedCount={pickedInLibrary}
                      availableCount={libraryAvailable}
                      /* 「本来就是空库」和「都导进来了」是两回事，别用同一句话打发 */
                      emptyHint={
                        libraryAvailable > 0
                          ? undefined
                          : t(
                              node.library.item_count === 0
                                ? "workspace_products.requirements.import_modal.library_tag_empty"
                                : "workspace_products.requirements.import_modal.library_tag_drained"
                            )
                      }
                      onSelect={() => {
                        userTouchedRef.current = true;
                        onSelectNode({ libraryId: node.library.id, moduleId: null });
                      }}
                      selectLabel={t("workspace_products.requirements.import_modal.select_all_library", {
                        library: node.library.name,
                      })}
                    />
                    {libraryExpanded && node.modules.length > 0 && (
                      <ul>{node.modules.map((module) => renderModule(node.library.id, module, 1))}</ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
};

type TRowProps = {
  depth: number;
  isLibrary?: boolean;
  isActive?: boolean;
  hasChildren: boolean;
  isExpanded: boolean;
  onToggleExpand: () => void;
  state: ReturnType<typeof getSelectionState>;
  isCheckDisabled?: boolean;
  onToggleCheck: () => void;
  icon?: React.ReactNode;
  name: string;
  pickedCount: number;
  availableCount: number;
  /** 不可导时右侧显示的说明，取代数字 */
  emptyHint?: string;
  onSelect?: () => void;
  selectLabel: string;
};

/**
 * 树上的一行。
 *
 * 展开箭头 / 勾选框 / 行主体是三个并列的可点区域，不能相互嵌套 —— 套进同一个
 * <button> 里是 interactive content 嵌套，点勾选会连带触发切换节点，各浏览器行为
 * 还不一致（与旧版库列表同样的坑）。
 */
const TreeRow = ({
  depth,
  isLibrary = false,
  isActive = false,
  hasChildren,
  isExpanded,
  onToggleExpand,
  state,
  isCheckDisabled = false,
  onToggleCheck,
  icon,
  name,
  pickedCount,
  availableCount,
  emptyHint,
  onSelect,
  selectLabel,
}: TRowProps) => {
  const isDim = availableCount === 0;
  const nameTone = isActive
    ? "font-semibold text-accent-primary"
    : isDim
      ? "text-placeholder"
      : isLibrary
        ? "font-medium text-secondary"
        : "text-secondary";
  return (
    <div
      className={cn(
        "flex h-[34px] items-center gap-2 rounded-md pr-2 transition-colors",
        isActive ? "bg-accent-subtle" : !isCheckDisabled && "hover:bg-layer-transparent-hover"
      )}
      style={{ paddingLeft: `${depth * 22 + 4}px` }}
    >
      <button
        type="button"
        onClick={onToggleExpand}
        className={cn(
          "grid size-4 shrink-0 place-items-center rounded text-placeholder",
          hasChildren ? "hover:text-primary" : "invisible"
        )}
        tabIndex={hasChildren ? 0 : -1}
        aria-label={name}
        aria-expanded={hasChildren ? isExpanded : undefined}
      >
        <ChevronRight className={cn("size-3.5 transition-transform", isExpanded && "rotate-90")} />
      </button>
      <Checkbox
        checked={state === "checked"}
        indeterminate={state === "indeterminate"}
        disabled={isCheckDisabled}
        onChange={onToggleCheck}
        aria-label={selectLabel}
      />
      <button
        type="button"
        onClick={onSelect}
        disabled={!onSelect}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2 text-left",
          onSelect ? "cursor-pointer" : "cursor-default"
        )}
      >
        {icon && (
          <span className={`shrink-0 ${isActive ? "text-accent-primary" : "text-placeholder"}`}>{icon}</span>
        )}
        <span className={`min-w-0 flex-1 truncate text-14 ${nameTone}`}>{name}</span>
      </button>
      {emptyHint ? (
        <span className="shrink-0 text-12 whitespace-nowrap text-placeholder">{emptyHint}</span>
      ) : pickedCount > 0 ? (
        /* 勾过之后数字换成「已选 / 可导」—— 选的过程中用户关心的是这个，没勾时才关心还剩几条 */
        <span className="shrink-0 text-12 font-semibold whitespace-nowrap text-accent-primary tabular-nums">
          {pickedCount} / {availableCount}
        </span>
      ) : (
        <span className="shrink-0 text-12 text-tertiary tabular-nums">{availableCount}</span>
      )}
    </div>
  );
};
