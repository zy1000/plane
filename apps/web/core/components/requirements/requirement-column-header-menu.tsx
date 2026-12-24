"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import ReactDOM from "react-dom";
import { ArrowDown, ArrowUp, Check, ChevronDown, Lock, LockOpen, RotateCcw, X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import type { TRequirementField } from "@plane/types";
import { cn } from "@plane/utils";
import type { TColumnPinState } from "./use-requirement-column-pinning";

export type TRequirementSortOrder = "asc" | "desc";

export type TRequirementSort = {
  field: string;
  order: TRequirementSortOrder;
} | null;

/** 自定义字段类型中不可排序的类型（明确排除子表单，以及附件 / 图片） */
export const isRequirementFieldSortable = (fieldType: TRequirementField["field_type"]): boolean =>
  fieldType !== "form" && fieldType !== "attachment" && fieldType !== "image";

type TRequirementColumnHeaderMenuProps = {
  /** 表头标签内容（图标 + 列名 + 必填星等） */
  children: ReactNode;
  /** 是否支持排序（子表单列、多值范围列等传 false） */
  sortable?: boolean;
  /** 排序字段 key（传给后端 order_by） */
  sortKey?: string;
  /** 当前激活的排序状态 */
  sort?: TRequirementSort;
  /** 排序切换回调（传 null 清除排序） */
  onSortChange?: (next: TRequirementSort) => void;
  /** 冻结状态（来自 useRequirementColumnPinning.getColumnPinState） */
  pin?: TColumnPinState;
  /** 切换冻结边界回调 */
  onTogglePin?: () => void;
  /** 跨两行表头（rowSpan=2）：触发热区铺满两行高度，内容底对齐到第二行 */
  spanned?: boolean;
  /** 外层叠加控件（如首列全选复选框），与触发按钮同级渲染以避免 button 嵌套 */
  overlay?: ReactNode;
  /** 触发按钮额外 className（如首列全选框的左侧留白） */
  triggerClassName?: string;
  /** 传 true 时不额外补 px-page-x（由调用方内容自行控制内边距） */
  flush?: boolean;
  /** 禁用交互（只读 diff 网格等） */
  disabled?: boolean;
};

type TMenuCoords = {
  top: number;
  left: number;
};

const MENU_MIN_WIDTH = 164;
const MENU_EDGE_GAP = 12;

/**
 * 需求表格统一表头下拉菜单（升序 / 降序 / 清除排序 + 冻结至此列 / 取消冻结）。
 *
 * - 同时替代原有的独立表头悬停图钉按钮，所有需求视图统一使用此组件；
 * - 菜单通过 Portal 挂载在 document.body，避免被横向滚动容器或 sticky 层裁切；
 * - 若某列既不可排序又不可冻结（如 diff 网格或结构列），直接原样渲染静态内容。
 */
export const RequirementColumnHeaderMenu = ({
  children,
  sortable = false,
  sortKey,
  sort,
  onSortChange,
  pin,
  onTogglePin,
  spanned = false,
  overlay,
  triggerClassName,
  flush = false,
  disabled = false,
}: TRequirementColumnHeaderMenuProps) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<TMenuCoords | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const canSort = Boolean(!disabled && sortable && sortKey && onSortChange);
  const canPin = Boolean(!disabled && pin?.isPinnable && onTogglePin);
  const isInteractive = canSort || canPin;

  const isSortedAsc = Boolean(canSort && sort && sort.field === sortKey && sort.order === "asc");
  const isSortedDesc = Boolean(canSort && sort && sort.field === sortKey && sort.order === "desc");
  const isSortedHere = isSortedAsc || isSortedDesc;
  const isPinnedEdge = Boolean(canPin && pin?.isPinnedEdge);
  const hasPersistentIndicator = isSortedHere || isPinnedEdge;

  const updatePosition = useCallback(() => {
    const anchor = triggerRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const menuWidth = menuRef.current?.offsetWidth || MENU_MIN_WIDTH;
    const menuHeight = menuRef.current?.offsetHeight || 140;

    let left = rect.left;
    if (left + menuWidth > window.innerWidth - MENU_EDGE_GAP) {
      left = Math.max(MENU_EDGE_GAP, rect.right - menuWidth);
    }

    let top = rect.bottom + 4;
    if (top + menuHeight > window.innerHeight - MENU_EDGE_GAP && rect.top - menuHeight - 4 >= MENU_EDGE_GAP) {
      top = rect.top - menuHeight - 4;
    }

    setCoords({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const handleViewportChange = () => setOpen(false);

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, [open]);

  if (!isInteractive) {
    return (
      <div
        className={cn(
          "relative flex w-full min-w-0 items-center",
          spanned ? "h-7" : "h-full",
          !flush && "px-page-x",
          triggerClassName
        )}
      >
        {children}
        {overlay}
      </div>
    );
  }

  const handleSortSelect = (dir: TRequirementSortOrder) => {
    if (!sortKey || !onSortChange) return;
    const isSame = sort?.field === sortKey && sort?.order === dir;
    onSortChange(isSame ? null : { field: sortKey, order: dir });
    setOpen(false);
  };

  const handleClearSort = () => {
    onSortChange?.(null);
    setOpen(false);
  };

  const handleTogglePin = () => {
    onTogglePin?.();
    setOpen(false);
  };

  return (
    <div className={cn("relative w-full min-w-0", spanned ? "h-14" : "h-full")}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((current) => !current);
        }}
        className={cn(
          "relative flex w-full min-w-0 cursor-pointer transition-colors focus:outline-none focus-visible:bg-layer-1-hover",
          spanned ? "h-14 items-end" : "h-full items-center",
          open ? "bg-layer-1-hover" : "hover:bg-layer-1-hover"
        )}
      >
        <span
          className={cn(
            "relative flex w-full min-w-0 items-center justify-between gap-1",
            spanned ? "h-7" : "h-full",
            !flush && "px-page-x",
            triggerClassName
          )}
        >
          <span className={cn("flex min-w-0 flex-1 items-center", isSortedHere && "[&_*]:text-primary font-semibold")}>
            {children}
          </span>
          {hasPersistentIndicator ? (
            <span className="mr-0.5 flex shrink-0 items-center gap-0.5">
              {isSortedHere && (
                <span
                  className="grid size-[18px] place-items-center rounded bg-accent-subtle text-accent-primary"
                  title={
                    isSortedAsc
                      ? t("requirement_grid.sort.ascending_tooltip")
                      : t("requirement_grid.sort.descending_tooltip")
                  }
                >
                  {isSortedAsc ? (
                    <ArrowUp className="size-3 stroke-[2.2]" />
                  ) : (
                    <ArrowDown className="size-3 stroke-[2.2]" />
                  )}
                </span>
              )}
              {isPinnedEdge && (
                <span
                  className="grid size-[18px] place-items-center rounded bg-accent-subtle text-accent-primary"
                  title={t("requirement_grid.sort.frozen_tooltip")}
                >
                  <Lock className="size-[11px] stroke-[2.1]" />
                </span>
              )}
            </span>
          ) : (
            <span
              aria-hidden
              className={cn(
                "pointer-events-none absolute right-2 grid size-[18px] place-items-center rounded bg-layer-1-hover text-tertiary transition-opacity",
                spanned ? "bottom-[5px]" : "top-1/2 -translate-y-1/2",
                open ? "opacity-100 text-primary" : "opacity-0 group-hover/header:opacity-100"
              )}
            >
              <ChevronDown className="size-3" />
            </span>
          )}
        </span>
      </button>

      {overlay && (
        <div
          className={cn(
            "pointer-events-none absolute inset-x-0 z-[2]",
            spanned ? "bottom-0 h-7" : "inset-y-0"
          )}
        >
          {overlay}
        </div>
      )}

      {open &&
        typeof document !== "undefined" &&
        ReactDOM.createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{
              top: coords?.top ?? -9999,
              left: coords?.left ?? -9999,
              visibility: coords ? "visible" : "hidden",
            }}
            className="fixed z-[60] flex min-w-[164px] flex-col gap-0.5 rounded-lg border border-subtle bg-surface-1 p-1.5 shadow-raised-200"
            onClick={(event) => event.stopPropagation()}
          >
            {canSort && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => handleSortSelect("asc")}
                  className={`flex h-8 w-full cursor-pointer items-center justify-between gap-2.5 rounded-md px-2 text-left text-13 transition-colors ${
                    isSortedAsc
                      ? "bg-accent-subtle font-medium text-accent-primary"
                      : "text-primary hover:bg-layer-1"
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <ArrowUp className={`size-3.5 ${isSortedAsc ? "text-accent-primary" : "text-tertiary"}`} />
                    <span>{t("requirement_grid.sort.asc")}</span>
                  </span>
                  {isSortedAsc && <Check className="size-3.5 shrink-0 text-accent-primary" />}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => handleSortSelect("desc")}
                  className={`flex h-8 w-full cursor-pointer items-center justify-between gap-2.5 rounded-md px-2 text-left text-13 transition-colors ${
                    isSortedDesc
                      ? "bg-accent-subtle font-medium text-accent-primary"
                      : "text-primary hover:bg-layer-1"
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <ArrowDown className={`size-3.5 ${isSortedDesc ? "text-accent-primary" : "text-tertiary"}`} />
                    <span>{t("requirement_grid.sort.desc")}</span>
                  </span>
                  {isSortedDesc && <Check className="size-3.5 shrink-0 text-accent-primary" />}
                </button>
                {isSortedHere && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleClearSort}
                    className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-13 text-primary transition-colors hover:bg-layer-1"
                  >
                    <RotateCcw className="size-3.5 text-tertiary" />
                    <span>{t("requirement_grid.sort.clear")}</span>
                  </button>
                )}
              </>
            )}

            {canSort && canPin && <div className="my-1 h-px bg-subtle" role="separator" />}

            {canPin && (
              <button
                type="button"
                role="menuitem"
                onClick={handleTogglePin}
                className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-13 text-primary transition-colors hover:bg-layer-1"
              >
                {isPinnedEdge ? (
                  <>
                    <LockOpen className="size-3.5 text-tertiary" />
                    <span>{t("requirement_grid.sort.unfreeze")}</span>
                  </>
                ) : (
                  <>
                    <Lock className="size-3.5 text-tertiary" />
                    <span>{t("requirement_grid.sort.freeze_to_column")}</span>
                  </>
                )}
              </button>
            )}
          </div>,
          document.body
        )}
    </div>
  );
};

type TRequirementGridStatusBadgesProps = {
  sortLabel?: string | null;
  sortOrder?: TRequirementSortOrder;
  onClearSort?: () => void;
  pinnedEdgeLabel?: string | null;
  onClearPinned?: () => void;
};

/**
 * 需求表格底栏的轻量状态标签：展示当前排序列与冻结边界列，并提供一键清除。
 */
export const RequirementGridStatusBadges = ({
  sortLabel,
  sortOrder,
  onClearSort,
  pinnedEdgeLabel,
  onClearPinned,
}: TRequirementGridStatusBadgesProps) => {
  const { t } = useTranslation();
  if (!sortLabel && !pinnedEdgeLabel) return null;

  return (
    <div className="flex min-w-0 items-center gap-2 overflow-x-auto">
      {sortLabel && sortOrder && (
        <span className="inline-flex h-[22px] shrink-0 items-center gap-1 rounded bg-accent-subtle px-2 text-12 font-medium text-accent-primary">
          {sortOrder === "asc" ? (
            <ArrowUp className="size-3 stroke-[2.2]" />
          ) : (
            <ArrowDown className="size-3 stroke-[2.2]" />
          )}
          <span className="max-w-[200px] truncate">
            {sortOrder === "asc"
              ? t("requirement_grid.sort.status_asc", { column: sortLabel })
              : t("requirement_grid.sort.status_desc", { column: sortLabel })}
          </span>
          {onClearSort && (
            <button
              type="button"
              onClick={onClearSort}
              title={t("requirement_grid.sort.clear")}
              aria-label={t("requirement_grid.sort.clear")}
              className="ml-0.5 grid size-3.5 place-items-center rounded opacity-75 transition-opacity hover:opacity-100"
            >
              <X className="size-3" />
            </button>
          )}
        </span>
      )}
      {pinnedEdgeLabel && (
        <span className="inline-flex h-[22px] shrink-0 items-center gap-1 rounded bg-accent-subtle px-2 text-12 font-medium text-accent-primary">
          <Lock className="size-[11px] stroke-[2.1]" />
          <span className="max-w-[200px] truncate">
            {t("requirement_grid.sort.pinned_status", { column: pinnedEdgeLabel })}
          </span>
          {onClearPinned && (
            <button
              type="button"
              onClick={onClearPinned}
              title={t("requirement_grid.sort.unfreeze")}
              aria-label={t("requirement_grid.sort.unfreeze")}
              className="ml-0.5 grid size-3.5 place-items-center rounded opacity-75 transition-opacity hover:opacity-100"
            >
              <X className="size-3" />
            </button>
          )}
        </span>
      )}
    </div>
  );
};
