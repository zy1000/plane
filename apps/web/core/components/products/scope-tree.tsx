"use client";

import { useState } from "react";
import type { DragEvent, HTMLAttributes, ReactNode } from "react";
import { ChevronDown, ChevronRight, ChevronsDownUp, ExternalLink, GripVertical, Layers, Package, Plus } from "lucide-react";
import { IconButton } from "@plane/propel/icon-button";
import { CloseIcon, SearchIcon } from "@plane/propel/icons";
import { CustomMenu, Tooltip } from "@plane/ui";
import { cn } from "@plane/utils";
import {
  ModuleTreeResizeHandle,
  SCOPE_TREE_WIDTH_STORAGE_KEY,
  useModuleTreeResize,
} from "@/components/qa/module-tree";
import { ProductCompactName, ProductHighlightedText, ProductInfoTooltip } from "./product-display";

/*
 * 项目里「产品 › …」左栏树的共用画法：研发需求（产品 › 模块）、测试用例（产品 › 用例库 › 模块）、
 * 用例评审（产品 › 模块）三页都用这一份，长相只在这里改。
 * 行高 28、13 号字、每层缩进 16、计数靠右，与 qa/module-tree 的 ModuleTree 同一套数值，挂在下面的模块树能对齐。
 * 产品 / 产品集行一律粗体 + 彩色图标；没有内容的产品不灰显，只是计数 0 变淡。
 */

const INDENT = 16;
const BASE_PADDING = 6;
/** 箭头位 14 + 间距 4，拖拽指示线从图标处起（与 ModuleTree 一致） */
const SLOT = 18;
/** 悬停出的拖柄宽度：贴在箭头左边（与 ModuleTree 一致） */
const GRIP_WIDTH = 12;

export const ScopeTreeHighlight = ({ text, query }: { text: string; query: string }) => {
  const q = query.trim();
  const index = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (index < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, index)}
      <span className="font-semibold text-accent-primary">{text.slice(index, index + q.length)}</span>
      {text.slice(index + q.length)}
    </>
  );
};

/** 计数：不走 cn —— 它会把 text-primary 和 text-xs 当成同组，把字号吞掉 */
const Count = ({
  value,
  isActive,
  muted = false,
  hideOnHover = false,
}: {
  value: number;
  isActive: boolean;
  muted?: boolean;
  hideOnHover?: boolean;
}) => (
  <span
    className={`min-w-[24px] shrink-0 text-right text-xs tabular-nums ${
      isActive ? "font-medium text-primary" : muted || value === 0 ? "text-placeholder" : "text-tertiary"
    } ${hideOnHover ? "group-hover/row:hidden" : ""}`}
  >
    {value}
  </span>
);

const Chevron = ({ expanded, onToggle }: { expanded: boolean; onToggle: () => void }) => (
  <button
    type="button"
    tabIndex={-1}
    aria-expanded={expanded}
    aria-label={expanded ? "收起" : "展开"}
    onClick={onToggle}
    className="grid size-3.5 shrink-0 cursor-pointer place-items-center rounded-sm text-tertiary hover:text-primary"
  >
    {expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
  </button>
);

export type TScopeTreeRowProps = {
  depth: number;
  icon: ReactNode;
  /** 图标颜色；不传时跟着选中态走 */
  iconClassName?: string;
  label: ReactNode;
  /** 产品 / 产品集行：medium + 主文字色 */
  strong?: boolean;
  /** 「未归类」等虚拟行：淡色文字与计数，与 ModuleTree 的 muted 节点一致 */
  muted?: boolean;
  count?: number;
  isActive?: boolean;
  /** undefined = 不能展开，只留出箭头位，图标照样对齐 */
  isExpanded?: boolean;
  onToggle?: () => void;
  onSelect: () => void;
  title?: string;
  /** 名称和计数之间的常显操作（如当前库「+」新建模块），点它不触发选中 */
  trailing?: ReactNode;
  /** 悬停时替换行尾计数位的轻量操作（如直达详情按钮），保持行宽不抖动 */
  hoverAction?: ReactNode;
  /** 行容器上的额外属性（拖放落点等） */
  rowProps?: HTMLAttributes<HTMLDivElement>;
  /** 悬停在左侧显示拖柄（同 ModuleTree）；可配合 rowProps.draggable 使用 */
  showDragGrip?: boolean;
  dragGripTooltip?: string;
  /** 拖拽中的源行半透明 */
  isDragging?: boolean;
  /** 拖放落点指示：into 高亮整行，before / after 画同款蓝线与圆点 */
  dropPosition?: "before" | "after" | "into" | null;
  className?: string;
};

/** 一行：箭头位 + 14px 图标 + 名称 + 计数。点箭头只展开 / 收起，点名称才选中 */
export const ScopeTreeRow = ({
  depth,
  icon,
  iconClassName,
  label,
  strong = false,
  muted = false,
  count,
  isActive = false,
  isExpanded,
  onToggle,
  onSelect,
  title,
  trailing,
  hoverAction,
  rowProps,
  showDragGrip = false,
  dragGripTooltip = "拖动可调整顺序或移入其他模块",
  isDragging = false,
  dropPosition = null,
  className,
}: TScopeTreeRowProps) => {
  const hasHoverAction = Boolean(hoverAction);
  const countNode =
    typeof count === "number" ? (
      <Count value={count} isActive={isActive} muted={muted} hideOnHover={hasHoverAction} />
    ) : null;
  const indent = BASE_PADDING + depth * INDENT;
  const rowBody = (
    <>
      <span
        className={cn(
          "grid size-3.5 shrink-0 place-items-center",
          iconClassName ?? (isActive ? "text-primary" : "text-tertiary")
        )}
      >
        {icon}
      </span>
      {/* 不走 cn：它会把 text-13 和 text-primary 当同组吞掉字号 */}
      <span
        className={`min-w-0 flex-1 truncate text-13 ${strong || isActive ? "font-medium" : ""} ${strong && !isActive ? "text-primary" : ""}`}
      >
        {label}
      </span>
      {!trailing && !hasHoverAction && countNode}
    </>
  );
  return (
    <div
      {...rowProps}
      style={{ paddingLeft: indent }}
      className={cn(
        "group/row relative flex h-7 w-full shrink-0 items-center gap-1 rounded-md pr-1.5 transition-colors duration-150",
        isActive
          ? "bg-layer-transparent-active text-primary"
          : muted
            ? "text-tertiary hover:bg-layer-transparent-hover hover:text-secondary"
            : "text-secondary hover:bg-layer-transparent-hover hover:text-primary",
        dropPosition === "into" && SCOPE_TREE_DROP_OVER_CLASS,
        isDragging && "opacity-40",
        className
      )}
    >
      {showDragGrip && (
        <span
          title=""
          className="absolute top-1/2 hidden -translate-y-1/2 cursor-grab text-placeholder group-hover/row:flex"
          style={{ left: indent - GRIP_WIDTH, width: GRIP_WIDTH }}
        >
          <Tooltip tooltipContent={dragGripTooltip} position="top-left" disabled={isDragging}>
            <span className="grid h-4 w-3 place-items-center">
              <GripVertical className="size-3.5" />
            </span>
          </Tooltip>
        </span>
      )}
      {isExpanded === undefined || !onToggle ? (
        <span className="size-3.5 shrink-0" />
      ) : (
        <Chevron expanded={isExpanded} onToggle={onToggle} />
      )}
      {rowProps?.draggable ? (
        <div
          role="button"
          tabIndex={0}
          onClick={onSelect}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onSelect();
            }
          }}
          aria-current={isActive ? "true" : undefined}
          title={title}
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-[7px] text-left outline-none select-none"
        >
          {rowBody}
        </div>
      ) : (
        <button
          type="button"
          onClick={onSelect}
          aria-current={isActive ? "true" : undefined}
          title={title}
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-[7px] text-left outline-none"
        >
          {rowBody}
        </button>
      )}
      {trailing}
      {(trailing || hasHoverAction) && countNode}
      {hasHoverAction && (
        <span
          className="hidden min-w-[24px] shrink-0 items-center justify-end group-hover/row:flex"
          role="presentation"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          {hoverAction}
        </span>
      )}
      {(dropPosition === "before" || dropPosition === "after") && (
        <span
          aria-hidden
          className="pointer-events-none absolute right-1.5 z-[1] h-0.5 rounded-full bg-accent-primary"
          style={{ left: indent + SLOT, [dropPosition === "before" ? "top" : "bottom"]: -1.5 }}
        >
          <span className="absolute top-[-2.5px] left-[-6px] size-[7px] rounded-full bg-accent-primary" />
        </span>
      )}
    </div>
  );
};

type TScopeProductRowProps = Omit<TScopeTreeRowProps, "icon" | "iconClassName" | "label" | "strong" | "title" | "depth"> & {
  isSet: boolean;
  name: string;
  shortName?: string | null;
  identifier?: string;
  query?: string;
  depth?: number;
  /** 追加在悬停提示末尾（如「：无查看权限」） */
  titleSuffix?: string;
  /** 拖拽经过时临时禁用产品信息浮层，避免遮挡目标行 */
  disableTooltip?: boolean;
};

/** 产品 / 产品集行：左侧编号徽标 + 简称优先/首尾保留名称，悬停弹出完整产品信息卡片（搜索均可匹配） */
export const ScopeProductRow = ({
  isSet,
  name,
  shortName,
  identifier,
  query = "",
  depth = 0,
  titleSuffix = "",
  disableTooltip = false,
  ...rest
}: TScopeProductRowProps) => {
  const Icon = isSet ? Layers : Package;
  const cleanNote = titleSuffix.replace(/^[：:\s]+/, "").trim() || null;
  return (
    <ProductInfoTooltip
      position="right"
      disabled={disableTooltip}
      products={{
        name,
        shortName,
        identifier,
        isSet,
        note: cleanNote,
      }}
    >
      <div className="w-full min-w-0">
        <ScopeTreeRow
          {...rest}
          depth={depth}
          strong
          icon={<Icon className="size-3.5" />}
          iconClassName={isSet ? "text-label-indigo-icon" : "text-accent-primary"}
          label={
            <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
              {identifier ? (
                <span className="shrink-0 rounded bg-layer-1 px-1 font-mono text-11 font-semibold leading-[17px] text-secondary">
                  <ProductHighlightedText text={identifier} query={query} />
                </span>
              ) : null}
              <span className="flex min-w-0 flex-1 overflow-hidden">
                <ProductCompactName name={name} shortName={shortName} tailChars={8} query={query} />
              </span>
            </span>
          }
        />
      </div>
    </ProductInfoTooltip>
  );
};

/** 集内产品收在产品集下面：竖线对齐产品集的展开箭头；ml 12 + 线 1 + pl 3 = 16，正好一层缩进 */
export const ScopeSetChildren = ({ children }: { children: ReactNode }) => (
  <div className="ml-[12px] flex flex-col gap-px border-l border-subtle-1 pl-[3px]">{children}</div>
);

/** 树里的提示行（加载中 / 没有匹配项） */
export const ScopeTreeNote = ({ children }: { children: ReactNode }) => (
  <p className="px-2 py-6 text-center text-13 text-tertiary">{children}</p>
);

/** 行尾悬停直达详情按钮（配合 ScopeTreeRow.hoverAction 使用） */
export const ScopeTreeDetailButton = ({ onClick, label = "详情" }: { onClick: () => void; label?: string }) => (
  <Tooltip tooltipContent={label} position="top">
    <button
      type="button"
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className="grid size-5 shrink-0 cursor-pointer place-items-center rounded-md text-tertiary transition-colors hover:bg-layer-transparent-active hover:text-accent-primary"
    >
      <ExternalLink className="size-3.5" strokeWidth={1.9} />
    </button>
  </Tooltip>
);

/** 行尾「+」：新建模块与批量新建都有时出下拉，只有一个时直接点 */
export const ScopeTreeAddMenu = ({ onAddRoot, onBulkAdd }: { onAddRoot?: () => void; onBulkAdd?: () => void }) => {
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

/**
 * 把模块拖到挂着模块树的那一行（当前用例库 / 当前产品）= 移到一级。模块树拖动时 text/plain 里是模块 id。
 * 不传 onDropToRoot 时不接拖放。
 */
export const useScopeTreeRootDrop = (onDropToRoot?: (dragKey: string) => void) => {
  const [isOver, setIsOver] = useState(false);
  if (!onDropToRoot) return { isOver: false, rowProps: undefined };
  const rowProps: HTMLAttributes<HTMLDivElement> = {
    onDragOver: (event: DragEvent<HTMLDivElement>) => {
      if (!event.dataTransfer.types.includes("text/plain")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setIsOver(true);
    },
    onDragLeave: (event: DragEvent<HTMLDivElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsOver(false);
    },
    onDrop: (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setIsOver(false);
      const dragKey = event.dataTransfer.getData("text/plain");
      if (dragKey) onDropToRoot(dragKey);
    },
  };
  return { isOver, rowProps };
};

/** 拖到根行上时的高亮，与 ModuleTree 的「放进去」同样式 */
export const SCOPE_TREE_DROP_OVER_CLASS = "bg-accent-subtle ring-1 ring-accent-strong ring-inset";

type TScopeTreeAsideProps = {
  title: string;
  searchPlaceholder: string;
  query: string;
  onQueryChange: (query: string) => void;
  onCollapseAll: () => void;
  collapseAllLabel?: string;
  clearLabel?: string;
  className?: string;
  children: ReactNode;
};

/** 左栏外壳：默认 260 宽（200–480 可拖宽并记在 localStorage），标题 + 全部收起，搜索框，下面是树 */
export const ScopeTreeAside = ({
  title,
  searchPlaceholder,
  query,
  onQueryChange,
  onCollapseAll,
  collapseAllLabel = "全部收起",
  clearLabel = "清空",
  className,
  children,
}: TScopeTreeAsideProps) => {
  const { width, isResizing, startResize } = useModuleTreeResize({
    defaultWidth: 260,
    storageKey: SCOPE_TREE_WIDTH_STORAGE_KEY,
  });

  return (
    // font-body：有的页面左栏在 antd Row 里（字体族会被换成系统字体栈），钉住免得换页时字体跳
    <aside
      className={cn(
        "relative flex h-full shrink-0 flex-col border-r border-subtle bg-surface-1 font-body",
        className
      )}
      style={{ width }}
    >
      <div className="flex h-12 shrink-0 items-center justify-between pr-2 pl-4">
        <span className="text-14 font-semibold text-primary">{title}</span>
        <IconButton
          variant="ghost"
          size="base"
          icon={ChevronsDownUp}
          aria-label={collapseAllLabel}
          title={collapseAllLabel}
          onClick={onCollapseAll}
        />
      </div>
      <div className="shrink-0 px-3 pb-2">
        <label className="flex h-8 items-center gap-2 rounded-md border border-subtle bg-surface-1 px-2.5 text-placeholder focus-within:border-accent-strong">
          <SearchIcon className="size-3.5 shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") onQueryChange("");
            }}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="min-w-0 flex-1 border-none bg-transparent text-13 text-primary placeholder:text-placeholder focus:outline-none"
          />
          {query && (
            <button
              type="button"
              aria-label={clearLabel}
              onClick={() => onQueryChange("")}
              className="grid shrink-0 place-items-center text-tertiary hover:text-primary"
            >
              <CloseIcon className="size-3" />
            </button>
          )}
        </label>
      </div>
      <div className="vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
        <div className="flex flex-col gap-px">{children}</div>
      </div>
      <ModuleTreeResizeHandle onMouseDown={startResize} isResizing={isResizing} />
    </aside>
  );
};
