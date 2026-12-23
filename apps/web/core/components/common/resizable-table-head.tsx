"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { CSSProperties, MouseEvent as ReactMouseEvent, ReactNode, ThHTMLAttributes } from "react";
import { TableHead } from "@plane/propel/table";
import { cn } from "@plane/utils";
import { getValueFromLocalStorage, setValueIntoLocalStorage } from "@/hooks/use-local-storage";

/**
 * 列宽拖拽：表头右缘 8px 的热区，按住左右拖。
 *
 * 这套交互原本在用例表、计划用例表、需求网格、工作项 spreadsheet 里各抄了一份，
 * 这里收成一处。宽度默认只活在组件树里，刷新回默认；传 `storageKey` 时记在本地。
 */
const readStoredWidths = (key?: string): Record<string, number> =>
  key ? (getValueFromLocalStorage(key, {}) ?? {}) : {};

export const useColumnWidths = (defaults: Record<string, number>, storageKey?: string) => {
  const [state, setState] = useState<{ key: string | undefined; widths: Record<string, number> }>(() => ({
    key: storageKey,
    widths: readStoredWidths(storageKey),
  }));

  // storageKey 动态切换时当帧同步读取新 key 的缓存宽度，避免串用旧列宽或覆写新 key 缓存
  const widths = useMemo(
    () => (state.key === storageKey ? state.widths : readStoredWidths(storageKey)),
    [state, storageKey]
  );

  useEffect(() => {
    if (state.key !== storageKey) {
      setState({ key: storageKey, widths: readStoredWidths(storageKey) });
      return;
    }
    if (storageKey) setValueIntoLocalStorage(storageKey, state.widths);
  }, [storageKey, state]);

  const setWidths = useCallback(
    (
      updater:
        | Record<string, number>
        | ((current: Record<string, number>) => Record<string, number>)
    ) => {
      setState((prev) => {
        const base = prev.key === storageKey ? prev.widths : readStoredWidths(storageKey);
        const nextWidths = typeof updater === "function" ? updater(base) : updater;
        if (prev.key === storageKey && nextWidths === base) return prev;
        return { key: storageKey, widths: nextWidths };
      });
    },
    [storageKey]
  );

  const setWidth = useCallback(
    (key: string, width: number) => {
      setWidths((current) => (current[key] === width ? current : { ...current, [key]: width }));
    },
    [setWidths]
  );

  /** 是否已被用户手动拖拽设定过宽度 */
  const hasWidth = useCallback((key: string) => widths[key] !== undefined, [widths]);

  /** 定宽列用它；动态列可通过第二个参数传入 fallback 默认宽度 */
  const widthOf = useCallback(
    (key: string, fallback?: number) => widths[key] ?? defaults[key] ?? fallback ?? 120,
    [widths, defaults]
  );

  /**
   * 弹性列（如标题/名称列）在未手动调宽前吃满剩余空间；当用户直接拖动弹性列右侧的列时，
   * 在 mousedown 瞬间将带有 `data-col-key={flexKey}` 的表头格当前真实渲染宽度锁定为像素值，
   * 避免右侧列拉宽时反而挤压左侧弹性列导致边缘不跟手。
   */
  const lockFlexColumn = useCallback(
    (headerCell: HTMLElement | null, flexKey: string, minFlexWidth = 120) => {
      setWidths((current) => {
        if (current[flexKey] !== undefined) return current;
        const row = headerCell?.parentElement;
        const flexCell = row?.querySelector<HTMLElement>(`[data-col-key="${flexKey}"]`);
        if (!flexCell) return current;
        const measured = Math.round(Math.max(minFlexWidth, flexCell.getBoundingClientRect().width));
        return measured > 0 ? { ...current, [flexKey]: measured } : current;
      });
    },
    [setWidths]
  );

  /**
   * 拖动某列时，将该表头格左侧所有尚未锁定像素宽度的自适应列（带 `data-col-key`）
   * 按当前 DOM 真实渲染宽度一次性快照锁定，确保被拖列左边界不动、右边缘 100% 跟手。
   */
  const lockPrecedingColumns = useCallback(
    (headerCell: HTMLElement | null) => {
      if (!headerCell?.parentElement) return;
      const measured: Record<string, number> = {};
      let cursor = headerCell.previousElementSibling as HTMLElement | null;
      while (cursor) {
        const colKey = cursor.dataset.colKey;
        if (colKey) {
          const w = Math.round(cursor.getBoundingClientRect().width);
          if (w > 0) measured[colKey] = w;
        }
        cursor = cursor.previousElementSibling as HTMLElement | null;
      }
      if (Object.keys(measured).length === 0) return;
      setWidths((current) => {
        let changed = false;
        const next = { ...current };
        for (const [k, w] of Object.entries(measured)) {
          if (next[k] === undefined) {
            next[k] = w;
            changed = true;
          }
        }
        return changed ? next : current;
      });
    },
    [setWidths]
  );

  return { widths, setWidths, setWidth, hasWidth, widthOf, lockFlexColumn, lockPrecedingColumns };
};

/**
 * 拖宽热区本体，放进 `relative group/header` 的表头格里（起始宽度取所在表头格）。
 * 自己画表头的表格直接用它，用 propel TableHead 的走下面的 ResizableTableHead。
 */
export const ColumnResizeHandle = ({
  minWidth = 80,
  onResize,
  onResizeStart,
}: {
  minWidth?: number;
  onResize: (width: number) => void;
  onResizeStart?: (headerCell: HTMLElement | null) => void;
}) => {
  const handleMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();

    const headerCell = event.currentTarget.parentElement;
    onResizeStart?.(headerCell);
    const startX = event.clientX;
    const startWidth = headerCell?.getBoundingClientRect().width ?? 0;
    // 拖动期间整页禁选，否则拖过表头会把标题文字刷成选中态
    const previousCursor = document.body.style.cursor;
    const previousSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const handleMouseMove = (moveEvent: MouseEvent) => {
      onResize(Math.round(Math.max(minWidth, startWidth + (moveEvent.clientX - startX))));
    };

    const handleMouseUp = () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousSelect;
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
  };

  return (
    <div
      className="group/resizer absolute top-0 right-0 z-[1] h-full w-2 cursor-col-resize"
      onMouseDown={handleMouseDown}
      onClick={(event) => event.stopPropagation()}
      role="presentation"
    >
      <span className="absolute top-0 right-0 h-full w-px bg-transparent transition-colors group-hover/header:bg-accent-primary/40 group-hover/resizer:bg-accent-primary" />
    </div>
  );
};

/**
 * 可拖宽的表头格。`onResize` 不传就是不可拖的列（例如吃剩余宽度的那一列）。
 *
 * `selectHost` 是给行首复选框腾位置的：复选框绝对定位在左侧内边距里，不单独占一列。
 * `bordered` 默认 true（画右竖线）；原本无竖向网格线的表格传 `bordered={false}`，平时无竖线，仅悬停表头显示拖宽提示线。
 */
export const ResizableTableHead = ({
  bordered = true,
  children,
  className,
  colKey,
  minWidth = 80,
  onResize,
  onResizeStart,
  selectHost = false,
  style,
}: {
  bordered?: boolean;
  children: ReactNode;
  className?: string;
  colKey?: string;
  minWidth?: number;
  onResize?: (width: number) => void;
  onResizeStart?: (headerCell: HTMLElement | null) => void;
  selectHost?: boolean;
  style?: CSSProperties;
}) => (
  <TableHead
    data-col-key={colKey}
    className={cn(
      "group/header relative h-12 border-b border-subtle py-0 align-middle text-13 font-medium text-secondary",
      bordered && "border-r",
      selectHost ? "pr-3 pl-10" : "px-3",
      className
    )}
    style={style}
  >
    {children}
    {onResize && <ColumnResizeHandle minWidth={minWidth} onResize={onResize} onResizeStart={onResizeStart} />}
  </TableHead>
);

export type TResizableAntdHeaderCellProps = ThHTMLAttributes<HTMLTableCellElement> & {
  colKey?: string;
  minWidth?: number;
  onResize?: (width: number) => void;
  onResizeStart?: (headerCell: HTMLElement | null) => void;
};

/** Ant Design `<Table components={RESIZABLE_ANTD_TABLE_COMPONENTS}>` 通用可拖宽表头格 */
export const ResizableAntdHeaderCell = ({
  children,
  className,
  colKey,
  minWidth = 64,
  onResize,
  onResizeStart,
  style,
  ...rest
}: TResizableAntdHeaderCellProps) => (
  <th
    {...rest}
    data-col-key={colKey}
    className={cn(className, onResize && "group/header relative")}
    style={onResize ? { position: "relative", ...style } : style}
  >
    {children}
    {onResize && <ColumnResizeHandle minWidth={minWidth} onResize={onResize} onResizeStart={onResizeStart} />}
  </th>
);

export const RESIZABLE_ANTD_TABLE_COMPONENTS = {
  header: {
    cell: ResizableAntdHeaderCell,
  },
};
