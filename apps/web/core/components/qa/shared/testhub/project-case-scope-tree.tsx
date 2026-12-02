"use client";

import { Fragment, useState } from "react";
import type { DragEvent, ReactNode } from "react";
import { ChevronDown, ChevronRight, ChevronsDownUp, Database, Layers, Package, Plus } from "lucide-react";
import { IconButton } from "@plane/propel/icon-button";
import { CloseIcon, SearchIcon } from "@plane/propel/icons";
import { CustomMenu } from "@plane/ui";
import { cn } from "@plane/utils";
import type { TCaseModuleTreeSlot } from "@/components/qa/cases/repository-cases-view";
import { filterModuleTree, MODULE_TREE_ROOT_KEY, ModuleTree } from "@/components/qa/module-tree";
import { buildProductSetTree } from "@/utils/product-set-tree";
import type { TScopeProductGroup, TScopeRepository } from "./project-case-scope";

/** 行样式同项目研发需求页左栏（requirements/module-tree/project-requirement-tree.tsx）：行高 28、每层缩进 16 */
const INDENT = 16;
const BASE_PADDING = 6;
const ROW_CLASS = "flex h-7 w-full shrink-0 items-center gap-1 rounded-md pr-1.5 transition-colors duration-150";
const ROW_BUTTON_CLASS = "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-[7px] text-left outline-none";

const productKey = (id: string) => `p:${id}`;
const repositoryKey = (id: string) => `r:${id}`;

const rowStateClass = (isActive: boolean, isMuted = false) =>
  isActive
    ? "bg-layer-transparent-active text-primary"
    : isMuted
      ? "text-tertiary hover:bg-layer-transparent-hover hover:text-secondary"
      : "text-secondary hover:bg-layer-transparent-hover hover:text-primary";

/** 计数：不走 cn —— 它会把 text-primary 和 text-xs 当成同组，把字号吞掉 */
const Count = ({ value, isActive, isMuted }: { value: number; isActive: boolean; isMuted?: boolean }) => (
  <span
    className={`min-w-[24px] shrink-0 text-right text-xs tabular-nums ${
      isActive ? "font-medium text-primary" : isMuted ? "text-placeholder" : "text-tertiary"
    }`}
  >
    {value}
  </span>
);

const Chevron = ({ expanded, onClick }: { expanded: boolean; onClick: () => void }) => (
  <button
    type="button"
    tabIndex={-1}
    aria-label={expanded ? "收起" : "展开"}
    onClick={onClick}
    className="grid size-3.5 shrink-0 cursor-pointer place-items-center rounded-sm text-tertiary hover:text-primary"
  >
    {expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
  </button>
);

const ChevronSlot = () => <span className="size-3.5 shrink-0" />;

/** 搜索命中高亮，与模块树行一致 */
const highlight = (label: string, query: string): ReactNode => {
  const q = query.trim();
  const index = q ? label.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (index < 0) return label;
  return (
    <>
      {label.slice(0, index)}
      <span className="font-semibold text-accent-primary">{label.slice(index, index + q.length)}</span>
      {label.slice(index + q.length)}
    </>
  );
};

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
 * 没有用例库的产品灰显、点了右侧给说明。产品集照常把集内产品收在它下面。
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
  const [rootDropActive, setRootDropActive] = useState(false);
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
    if (!searching || matches(group.productName) || matches(group.productIdentifier)) {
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
  // 把模块拖到当前库那一行 = 移到一级（原来「全部用例」行的落点）；模块树拖动时 text/plain 里是模块 id
  const rootDropHandlers = canDropToRoot
    ? {
        onDragOver: (event: DragEvent<HTMLDivElement>) => {
          if (!event.dataTransfer.types.includes("text/plain")) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          setRootDropActive(true);
        },
        onDragLeave: (event: DragEvent<HTMLDivElement>) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setRootDropActive(false);
        },
        onDrop: (event: DragEvent<HTMLDivElement>) => {
          event.preventDefault();
          setRootDropActive(false);
          const dragKey = event.dataTransfer.getData("text/plain");
          if (dragKey) tree?.onDrop?.({ dragKey, targetKey: MODULE_TREE_ROOT_KEY, position: "into" });
        },
      }
    : {};

  const renderAddMenu = (repoKey: string) => {
    const onAddRoot = moduleSlot?.onAddRoot
      ? () => {
          // 收起着时先展开，行内输入框才看得见
          expand(repoKey);
          moduleSlot.onAddRoot?.();
        }
      : undefined;
    const onBulkAdd = moduleSlot?.onBulkAdd;
    if (!onAddRoot && !onBulkAdd) return null;
    const trigger = (
      <span className="grid size-5 shrink-0 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-active hover:text-primary">
        <Plus className="size-3.5" strokeWidth={2} />
      </span>
    );
    return (
      <span
        className="flex shrink-0"
        role="presentation"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        {onAddRoot && onBulkAdd ? (
          <CustomMenu
            closeOnSelect
            placement="bottom-end"
            ariaLabel="新建模块"
            customButton={trigger}
            optionsClassName="min-w-[140px]"
          >
            <CustomMenu.MenuItem onClick={onAddRoot} className="px-2 py-1.5 text-13 text-primary">
              新建模块
            </CustomMenu.MenuItem>
            <CustomMenu.MenuItem onClick={onBulkAdd} className="px-2 py-1.5 text-13 text-primary">
              批量新建
            </CustomMenu.MenuItem>
          </CustomMenu>
        ) : (
          <button
            type="button"
            aria-label={onAddRoot ? "新建模块" : "批量新建"}
            title={onAddRoot ? "新建模块" : "批量新建"}
            onClick={(onAddRoot ?? onBulkAdd)!}
          >
            {trigger}
          </button>
        )}
      </span>
    );
  };

  const renderRepository = (group: TScopeProductGroup, repository: TScopeRepository, depth: number) => {
    const count = repositoryCount(group, repository);
    const paddingLeft = BASE_PADDING + depth * INDENT;
    const select = () => onSelectRepository(group.productId, repository.id);

    if (!tree || !isCurrentRepository(group, repository)) {
      // 别的库：模块要切过去才取，箭头点了等于切到这个库；没有模块的库不画箭头，免得选中后箭头消失
      const hasModules = repository.moduleCount === undefined || repository.moduleCount > 0;
      return (
        <div key={repository.id} className={cn(ROW_CLASS, rowStateClass(false))} style={{ paddingLeft }}>
          {hasModules ? <Chevron expanded={false} onClick={select} /> : <ChevronSlot />}
          <button type="button" onClick={select} title={repository.name} className={ROW_BUTTON_CLASS}>
            <span className="grid size-3.5 shrink-0 place-items-center text-tertiary">
              <Database className="size-3.5" />
            </span>
            <span className="min-w-0 flex-1 truncate text-13">{highlight(repository.name, query)}</span>
            {typeof count === "number" && <Count value={count} isActive={false} isMuted={count === 0} />}
          </button>
        </div>
      );
    }

    const repoKey = repositoryKey(repository.id);
    const hasModules = tree.nodes.length > 0 || tree.editing?.kind === "create";
    const expanded = searching || !collapsedKeys.has(repoKey);
    const isActive = tree.selectedKey === MODULE_TREE_ROOT_KEY;
    return (
      <Fragment key={repository.id}>
        <div
          className={cn(
            ROW_CLASS,
            rowStateClass(isActive),
            rootDropActive && "bg-accent-subtle ring-1 ring-accent-strong ring-inset"
          )}
          style={{ paddingLeft }}
          {...rootDropHandlers}
        >
          {hasModules ? <Chevron expanded={expanded} onClick={() => toggle(repoKey)} /> : <ChevronSlot />}
          <button
            type="button"
            aria-current={isActive ? "true" : undefined}
            onClick={() => tree.onSelect(MODULE_TREE_ROOT_KEY)}
            title={repository.name}
            className={ROW_BUTTON_CLASS}
          >
            <span className={cn("grid size-3.5 shrink-0 place-items-center", isActive ? "text-primary" : "text-tertiary")}>
              <Database className="size-3.5" />
            </span>
            <span className={cn("min-w-0 flex-1 truncate text-13", isActive && "font-medium")}>
              {highlight(repository.name, query)}
            </span>
          </button>
          {renderAddMenu(repoKey)}
          {typeof count === "number" && <Count value={count} isActive={isActive} />}
        </div>
        {expanded && <ModuleTree {...tree} baseDepth={depth + 1} query={query} />}
      </Fragment>
    );
  };

  const renderProduct = (group: TScopeProductGroup, children: TScopeProductGroup[] = []) => {
    const key = productKey(group.productId);
    const repositories = visibleRepositories.get(group.productId) ?? [];
    const canExpand = repositories.length > 0 || children.length > 0;
    const expanded = canExpand && (searching || !collapsedKeys.has(key));
    // 取库期间先不灰显、不出计数，免得整列先灰一下再变回来
    const isEmpty = !loading && group.repositories.length === 0 && children.length === 0;
    const isActive = isEmpty && group.productId === productId;
    const Icon = group.productIsSet ? Layers : Package;
    const title = group.productIdentifier ? `${group.productName}（${group.productIdentifier}）` : group.productName;

    return (
      <Fragment key={group.productId}>
        <div className={cn(ROW_CLASS, rowStateClass(isActive, isEmpty))} style={{ paddingLeft: BASE_PADDING }}>
          {canExpand ? <Chevron expanded={expanded} onClick={() => toggle(key)} /> : <ChevronSlot />}
          <button
            type="button"
            onClick={() => (canExpand ? toggle(key) : onSelectProduct(group.productId))}
            aria-current={isActive ? "true" : undefined}
            title={group.failed ? `${title}：无查看权限` : title}
            className={ROW_BUTTON_CLASS}
          >
            <span
              className={cn(
                "grid size-3.5 shrink-0 place-items-center",
                isEmpty ? "text-placeholder" : group.productIsSet ? "text-label-indigo-icon" : "text-accent-primary"
              )}
            >
              <Icon className="size-3.5" />
            </span>
            {/* 不走 cn：它会把 text-13 和 text-primary 当同组吞掉字号 */}
            <span
              className={`min-w-0 flex-1 truncate text-13 ${isEmpty ? "" : "font-medium"} ${!isEmpty && !isActive ? "text-primary" : ""}`}
            >
              {highlight(group.productName, query)}
            </span>
            {!loading && <Count value={productTotal(group)} isActive={isActive} isMuted={isEmpty} />}
          </button>
        </div>
        {expanded && repositories.map((repository) => renderRepository(group, repository, 1))}
        {expanded && children.length > 0 && (
          // 集内产品收在产品集下面，竖线对齐产品集的展开箭头（同需求页左栏）
          <div className="ml-[12px] flex flex-col gap-px border-l border-subtle-1 pl-[3px]">
            {children.map((child) => renderProduct(child))}
          </div>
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
    // font-body：有用例库时左栏在用例视图的 antd Row 里（字体族被换成系统字体栈），空产品时不在，不钉住会一切换就跳
    <aside className="flex h-full w-[260px] shrink-0 flex-col border-r border-subtle bg-surface-1 font-body">
      <div className="flex h-12 shrink-0 items-center justify-between pr-2 pl-4">
        <span className="text-14 font-semibold text-primary">产品与用例库</span>
        <IconButton
          variant="ghost"
          size="base"
          icon={ChevronsDownUp}
          aria-label="全部收起"
          title="全部收起"
          onClick={handleCollapseAll}
        />
      </div>
      <div className="shrink-0 px-3 pb-2">
        <label className="flex h-8 items-center gap-2 rounded-md border border-subtle bg-surface-1 px-2.5 text-placeholder focus-within:border-accent-strong">
          <SearchIcon className="size-3.5 shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setQuery("");
            }}
            placeholder="搜索产品、用例库或模块"
            aria-label="搜索产品、用例库或模块"
            className="min-w-0 flex-1 border-none bg-transparent text-13 text-primary placeholder:text-placeholder focus:outline-none"
          />
          {query && (
            <button
              type="button"
              aria-label="清空"
              onClick={() => setQuery("")}
              className="grid shrink-0 place-items-center text-tertiary hover:text-primary"
            >
              <CloseIcon className="size-3" />
            </button>
          )}
        </label>
      </div>
      <div className="vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
        <div className="flex flex-col gap-px">
          {productTree.groups.map(({ set, children }) => renderProduct(set, children))}
          {productTree.standalone.map((group) => renderProduct(group))}
        </div>
        {loading && <div className="px-2 py-3 text-13 text-tertiary">加载中…</div>}
        {searching && visibleGroups.length === 0 && (
          <div className="px-2 pt-6 text-center text-13 text-tertiary">没有匹配项</div>
        )}
      </div>
    </aside>
  );
};
