import type { MouseEvent } from "react";

/** 命中这些选择器时，视为点击了行内独立控件/外链/操作区，不触发整行进详情 */
export const ROW_CLICK_IGNORE_SELECTOR = [
  "button",
  "a",
  "input",
  "select",
  "textarea",
  "label",
  "[role='button']",
  "[role='checkbox']",
  "[role='menuitem']",
  "[role='option']",
  "[role='combobox']",
  "[role='listbox']",
  "[data-row-click-ignore='true']",
].join(",");

/**
 * 判断一次点击事件是否应该被整行点击逻辑忽略：
 * - 事件已被阻止或非主鼠标键
 * - 用户正在拖选复制文字
 * - 点击目标落在行内独立交互元素、外链、复选框或编辑触发器上
 */
export function shouldIgnoreRowClick(event: MouseEvent<HTMLElement>, rowElement?: HTMLElement | null): boolean {
  if (event.defaultPrevented || event.button !== 0) return true;

  if (typeof window !== "undefined") {
    const selection = window.getSelection();
    if (selection && selection.toString().trim().length > 0) return true;
  }

  const target = event.target as HTMLElement | null;
  if (!target) return false;

  const host = rowElement ?? event.currentTarget;
  // 通过 React Portal 渲染在行 DOM 之外的弹窗/下拉浮层，其合成事件沿 React 树冒泡到行时必须忽略
  if (host && !host.contains(target)) {
    return true;
  }

  const interactive = target.closest<HTMLElement>(ROW_CLICK_IGNORE_SELECTOR);
  if (interactive && interactive !== host && (!host || host.contains(interactive))) {
    return true;
  }

  return false;
}

/**
 * 统一的整行点击进入详情处理器（支持选字保护、Ctrl/Cmd 新标签页打开）
 */
export function handleTableRowClick(
  event: MouseEvent<HTMLElement>,
  onOpen: () => void,
  options?: { href?: string; disableCtrlNewTab?: boolean }
): void {
  if (shouldIgnoreRowClick(event, event.currentTarget)) return;

  if (!options?.disableCtrlNewTab && options?.href && (event.metaKey || event.ctrlKey)) {
    window.open(options.href, "_blank", "noopener,noreferrer");
    return;
  }

  onOpen();
}
