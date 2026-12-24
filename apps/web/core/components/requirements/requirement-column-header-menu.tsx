"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import ReactDOM from "react-dom";
import { ArrowDown, ArrowUp, Check, Lock, LockOpen, MoreVertical } from "lucide-react";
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
  /** 跨两行表头（rowSpan=2）：贴齐子表单第二行高度 */
  spanned?: boolean;
  /** 外层叠加控件（如首列全选复选框），与触发按钮同级渲染 */
  overlay?: ReactNode;
  /** 内容容器额外 className（如首列全选框的左侧留白） */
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

const MENU_MIN_WIDTH = 172;
const MENU_EDGE_GAP = 12;

/**
 * 需求表格统一表头操作菜单（参照简道云：表头文字静默，右侧独立图标触发，极简三项菜单）。
 *
 * - 常态表头干净无多余图标；悬停该列时右侧淡现竖三点「⋮」按钮，点击在其正下方右对齐展开菜单；
 * - 已排序列右侧常显干净的细线「↑ / ↓」，无彩色底框、不改列名样式，点击可直接展开菜单切换或再点取消；
 * - 冻结列不额外在表头堆叠锁图标，靠冻结列右侧常驻分隔线与横滚立体投影直觉传达。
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
  const cellRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const canSort = Boolean(!disabled && sortable && sortKey && onSortChange);
  const canPin = Boolean(!disabled && pin?.isPinnable && onTogglePin);
  const isInteractive = canSort || canPin;

  const isSortedAsc = Boolean(canSort && sort && sort.field === sortKey && sort.order === "asc");
  const isSortedDesc = Boolean(canSort && sort && sort.field === sortKey && sort.order === "desc");
  const isSortedHere = isSortedAsc || isSortedDesc;
  const isPinnedEdge = Boolean(canPin && pin?.isPinnedEdge);

  const updatePosition = useCallback(() => {
    const anchor = cellRef.current ?? triggerRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const menuWidth = menuRef.current?.offsetWidth || MENU_MIN_WIDTH;
    const menuHeight = menuRef.current?.offsetHeight || 120;

    // 紧贴表头底边，右边缘与列头右边缘对齐（即贴在右侧操作按钮正下方）
    let left = rect.right - menuWidth;
    if (left < MENU_EDGE_GAP) {
      left = Math.max(MENU_EDGE_GAP, rect.left);
    }
    if (left + menuWidth > window.innerWidth - MENU_EDGE_GAP) {
      left = Math.max(MENU_EDGE_GAP, window.innerWidth - MENU_EDGE_GAP - menuWidth);
    }

    let top = rect.bottom + 1;
    if (top + menuHeight > window.innerHeight - MENU_EDGE_GAP && rect.top - menuHeight - 2 >= MENU_EDGE_GAP) {
      top = rect.top - menuHeight - 2;
    }

    setCoords({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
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

  const handleTogglePin = () => {
    onTogglePin?.();
    setOpen(false);
  };

  return (
    <div
      ref={cellRef}
      className={cn(
        "relative flex w-full min-w-0 items-center justify-between gap-1",
        spanned ? "h-7" : "h-full",
        !flush && "px-page-x",
        triggerClassName
      )}
    >
      <span className="flex min-w-0 flex-1 items-center">{children}</span>

      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={
          isSortedAsc
            ? t("requirement_grid.sort.ascending_tooltip")
            : isSortedDesc
              ? t("requirement_grid.sort.descending_tooltip")
              : t("requirement_grid.sort.column_actions")
        }
        onClick={(event) => {
          event.stopPropagation();
          setOpen((current) => !current);
        }}
        onMouseDown={(event) => event.stopPropagation()}
        className={cn(
          "grid size-6 shrink-0 cursor-pointer place-items-center rounded transition-opacity focus:outline-none focus-visible:opacity-100",
          isSortedHere
            ? "-mr-1 text-secondary opacity-100 hover:bg-layer-1-hover hover:text-primary"
            : "absolute right-2 top-1/2 -translate-y-1/2 bg-layer-1/95 text-tertiary hover:bg-layer-1-hover hover:text-primary",
          !isSortedHere && (open ? "opacity-100 bg-layer-1-hover text-primary" : "opacity-0 group-hover/header:opacity-100"),
          isSortedHere && open && "bg-layer-1-hover text-primary"
        )}
      >
        {isSortedAsc ? (
          <ArrowUp className="size-3.5 stroke-[1.75]" />
        ) : isSortedDesc ? (
          <ArrowDown className="size-3.5 stroke-[1.75]" />
        ) : (
          <MoreVertical className="size-3.5 stroke-[1.75]" />
        )}
      </button>

      {overlay}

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
            className="fixed z-[60] flex min-w-[172px] flex-col rounded-lg border border-subtle bg-surface-1 px-1.5 py-1.5 shadow-[0_6px_24px_rgba(15,23,42,0.12),0_1px_4px_rgba(15,23,42,0.06)]"
            onClick={(event) => event.stopPropagation()}
          >
            {canSort && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => handleSortSelect("asc")}
                  className="flex h-9 w-full cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 text-left text-13 text-primary transition-colors hover:bg-layer-1"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <ArrowUp className="size-3.5 stroke-[1.7] text-secondary" />
                    <span>{t("requirement_grid.sort.asc")}</span>
                  </span>
                  {isSortedAsc && <Check className="size-4 shrink-0 stroke-[2] text-accent-primary" />}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => handleSortSelect("desc")}
                  className="flex h-9 w-full cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 text-left text-13 text-primary transition-colors hover:bg-layer-1"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <ArrowDown className="size-3.5 stroke-[1.7] text-secondary" />
                    <span>{t("requirement_grid.sort.desc")}</span>
                  </span>
                  {isSortedDesc && <Check className="size-4 shrink-0 stroke-[2] text-accent-primary" />}
                </button>
              </>
            )}

            {canPin && (
              <button
                type="button"
                role="menuitem"
                onClick={handleTogglePin}
                className="flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-left text-13 text-primary transition-colors hover:bg-layer-1"
              >
                {isPinnedEdge ? (
                  <>
                    <LockOpen className="size-3.5 stroke-[1.7] text-secondary" />
                    <span>{t("requirement_grid.sort.unfreeze")}</span>
                  </>
                ) : (
                  <>
                    <Lock className="size-3.5 stroke-[1.7] text-secondary" />
                    <span>{t("requirement_grid.sort.freeze_column")}</span>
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
