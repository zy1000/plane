"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { cn } from "@plane/utils";
import { getValueFromLocalStorage, setValueIntoLocalStorage } from "@/hooks/use-local-storage";

export const MODULE_TREE_DEFAULT_WIDTH = 240;
export const MODULE_TREE_MIN_WIDTH = 200;
export const MODULE_TREE_MAX_WIDTH = 480;
/** 单层模块树各页面共用一个宽度，切页不跳 */
export const MODULE_TREE_WIDTH_STORAGE_KEY = "module_tree_width";
/** 项目侧「产品 › … › 模块」范围树共用宽度（默认 260） */
export const SCOPE_TREE_WIDTH_STORAGE_KEY = "scope_tree_width";
/** 列表页左侧分组 / 快捷筛选栏共用宽度（缺陷、工作项、迭代、发布、阶段评审） */
export const GROUP_SIDEBAR_WIDTH_STORAGE_KEY = "group_sidebar_width";
/** 个人主页与我的工作台左侧栏宽度 */
export const PROFILE_RAIL_WIDTH_STORAGE_KEY = "profile_rail_width";
/** 项目文档左侧目录树宽度 */
export const DOCUMENT_TREE_WIDTH_STORAGE_KEY = "document_tree_width";
/** 项目文件按需左侧目录树宽度 */
export const FILESTORE_TREE_WIDTH_STORAGE_KEY = "filestore_folder_tree_width";
/** 项目文件按需左侧目录树开关状态（默认关闭） */
export const FILESTORE_TREE_OPEN_STORAGE_KEY = "filestore_folder_tree_open";
/** 工作区成员左侧部门树宽度 */
export const DEPARTMENT_TREE_WIDTH_STORAGE_KEY = "department_tree_width";
/** 模板中心内部页面左侧列表宽度（数据字典、产品模板、工作项类型库、阶段评审模板） */
export const TEMPLATE_LIST_SIDEBAR_WIDTH_STORAGE_KEY = "template_list_sidebar_width";
/** 模板中心主导航左栏宽度 */
export const TEMPLATE_RAIL_WIDTH_STORAGE_KEY = "template_rail_width";
/** 测试执行 / 用例评审三栏布局中间用例列表栏宽度 */
export const QA_CASE_LIST_WIDTH_STORAGE_KEY = "qa_case_list_width";

export type TUseModuleTreeResizeOptions = {
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  /** 传入则在 localStorage 记忆宽度，松手时落盘并通知同键面板同步 */
  storageKey?: string;
};

/**
 * 模块树左栏右边界拖拽调宽：统一各页面与分栏弹窗的宽度约束、body 光标防选中与可选持久化。
 */
export const useModuleTreeResize = ({
  defaultWidth = MODULE_TREE_DEFAULT_WIDTH,
  minWidth = MODULE_TREE_MIN_WIDTH,
  maxWidth = MODULE_TREE_MAX_WIDTH,
  storageKey,
}: TUseModuleTreeResizeOptions = {}) => {
  const clamp = useCallback(
    (value: number) => Math.min(maxWidth, Math.max(minWidth, value)),
    [minWidth, maxWidth]
  );

  const [width, setWidth] = useState<number>(() => {
    if (!storageKey) return clamp(defaultWidth);
    const raw = Number(getValueFromLocalStorage(storageKey, defaultWidth));
    return clamp(Number.isFinite(raw) && raw > 0 ? raw : defaultWidth);
  });
  const [isResizing, setIsResizing] = useState(false);

  const dragStartRef = useRef<{ x: number; width: number } | null>(null);
  const widthRef = useRef(width);
  widthRef.current = width;

  useEffect(() => {
    if (!storageKey) return;
    const syncFromStorage = () => {
      if (dragStartRef.current) return;
      const raw = Number(getValueFromLocalStorage(storageKey, defaultWidth));
      if (Number.isFinite(raw) && raw > 0) {
        setWidth(clamp(raw));
      }
    };
    syncFromStorage();
    const eventName = `local-storage:${storageKey}`;
    window.addEventListener(eventName, syncFromStorage);
    return () => {
      window.removeEventListener(eventName, syncFromStorage);
    };
  }, [storageKey, defaultWidth, clamp]);

  useEffect(() => {
    const resetBodyStyles = () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    const onMove = (event: MouseEvent) => {
      if (!dragStartRef.current) return;
      const next = clamp(dragStartRef.current.width + event.clientX - dragStartRef.current.x);
      widthRef.current = next;
      setWidth(next);
    };
    const onUp = () => {
      if (!dragStartRef.current) return;
      dragStartRef.current = null;
      setIsResizing(false);
      resetBodyStyles();
      if (storageKey) {
        setValueIntoLocalStorage(storageKey, widthRef.current);
        window.dispatchEvent(new Event(`local-storage:${storageKey}`));
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (dragStartRef.current) {
        dragStartRef.current = null;
        resetBodyStyles();
      }
    };
  }, [clamp, storageKey]);

  const startResize = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragStartRef.current = { x: event.clientX, width: widthRef.current };
    setIsResizing(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }, []);

  return { width, isResizing, startResize };
};

/**
 * 贴在模块树左栏（需带 relative + border-r）右边缘的统一拖拽手柄：
 * 外层 8px 透明热区（左右各约 4px 方便抓取），内层仅 1px 细线精准叠在原 1px 右边框上。
 */
export const ModuleTreeResizeHandle = ({
  onMouseDown,
  isResizing = false,
  className,
}: {
  onMouseDown: (event: ReactMouseEvent<HTMLDivElement>) => void;
  isResizing?: boolean;
  className?: string;
}) => (
  <div
    role="presentation"
    onMouseDown={onMouseDown}
    className={cn(
      "group/resizer absolute top-0 -right-1 z-10 h-full w-2 cursor-col-resize",
      className
    )}
  >
    <span
      className={cn(
        "pointer-events-none absolute top-0 right-[3px] h-full w-px transition-colors",
        isResizing ? "bg-accent-primary/75" : "bg-transparent group-hover/resizer:bg-accent-primary/40"
      )}
    />
  </div>
);
