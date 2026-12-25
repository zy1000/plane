"use client";

import type { ReactNode } from "react";
import { useMemo } from "react";
import { Pagination } from "antd";
import { Loader as LoaderIcon } from "lucide-react";
import { cn } from "@plane/utils";

export const DEFAULT_PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;

export const PAGINATION_ZH_LOCALE = {
  items_per_page: "条/页",
  jump_to: "跳至",
  jump_to_confirm: "确定",
  page: "页",
  prev_page: "上一页",
  next_page: "下一页",
  prev_5: "向前 5 页",
  next_5: "向后 5 页",
  prev_3: "向前 3 页",
  next_3: "向后 3 页",
  page_size: "页码",
};

export type TPaginationBarProps = {
  /** 1 起的当前页 */
  current: number;
  pageSize: number;
  total: number;
  /** 统一的页码/条数变更回调；切换每页条数时自动将 page 归一为 1 */
  onChange?: (page: number, pageSize: number) => void;
  /** 可选拆分回调：仅页码变化 */
  onPageChange?: (page: number) => void;
  /** 可选拆分回调：仅每页条数变化 */
  onPageSizeChange?: (pageSize: number) => void;
  /** 是否显示每页条数选择器，默认 true */
  showSizeChanger?: boolean;
  /** 每页条数选项，默认 [10, 20, 50, 100] */
  pageSizeOptions?: readonly (number | string)[];
  /** 是否禁用分页交互 */
  disabled?: boolean;
  /** 左侧摘要前显示加载中指示器 */
  isLoading?: boolean;
  /** 自定义左侧摘要文案；不传默认「第 X-Y 条，共 Z 条」，传 null 隐藏默认摘要 */
  summary?: ReactNode;
  /** 左侧额外内容（如批量操作入口、已选计数等） */
  leftExtra?: ReactNode;
  /** 挂载在分页栏 relative 容器内的悬浮元素（如 BulkOperationsBar） */
  floatingContent?: ReactNode;
  /** 覆盖外层容器样式 */
  className?: string;
};

/**
 * 全站统一分页栏（参照测试用例列表页）：
 * 左侧「第 X-Y 条，共 Z 条」，右侧 Antd simple 小号分页（页码输入跳转 + 中文每页条数切换）。
 * 外层带 flex-shrink-0 与 border-t，配合父容器 flex-col overflow-hidden + 表格区 min-h-0 flex-1 固定在容器底部。
 */
export function PaginationBar({
  current,
  pageSize,
  total,
  onChange,
  onPageChange,
  onPageSizeChange,
  showSizeChanger = true,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  disabled = false,
  isLoading = false,
  summary,
  leftExtra,
  floatingContent,
  className,
}: TPaginationBarProps) {
  const safePageSize = Math.max(pageSize, 1);
  const safeCurrent = Math.max(current, 1);

  const normalizedPageSizeOptions = useMemo(() => {
    const unique = new Set<number>();
    for (const option of pageSizeOptions) {
      const value = Number(option);
      if (Number.isFinite(value) && value > 0) unique.add(value);
    }
    if (Number.isFinite(safePageSize) && safePageSize > 0) unique.add(safePageSize);
    return [...unique].sort((a, b) => a - b).map(String);
  }, [pageSizeOptions, safePageSize]);

  const defaultSummary = useMemo(() => {
    if (total <= 0) return "";
    const start = Math.min((safeCurrent - 1) * safePageSize + 1, total);
    const end = Math.min(safeCurrent * safePageSize, total);
    return `第 ${start}-${end} 条，共 ${total} 条`;
  }, [safeCurrent, safePageSize, total]);

  const handleChange = (nextPage: number, nextSize: number) => {
    const resolvedSize = nextSize || safePageSize;
    if (resolvedSize !== safePageSize) {
      if (onPageSizeChange) {
        onPageSizeChange(resolvedSize);
      } else {
        onChange?.(1, resolvedSize);
      }
      return;
    }
    if (onPageChange) {
      onPageChange(nextPage);
    } else {
      onChange?.(nextPage, resolvedSize);
    }
  };

  return (
    <div
      className={cn(
        "relative flex flex-shrink-0 items-center justify-between gap-3 border-t border-subtle bg-surface-1 px-4 py-3",
        className
      )}
    >
      {floatingContent}
      <div className="flex min-w-0 items-center gap-4 text-sm">
        {summary !== null && (
          <span className="flex items-center whitespace-nowrap text-secondary tabular-nums">
            {isLoading && <LoaderIcon className="mr-1.5 inline size-3.5 animate-spin" />}
            {summary !== undefined ? summary : defaultSummary}
          </span>
        )}
        {leftExtra}
      </div>
      <div className="flex-shrink-0">
        <Pagination
          simple
          size="small"
          current={safeCurrent}
          pageSize={safePageSize}
          total={total}
          showSizeChanger={
            showSizeChanger
              ? {
                  placement: "topRight",
                  styles: { popup: { root: { zIndex: 1300 } } },
                }
              : false
          }
          pageSizeOptions={normalizedPageSizeOptions}
          disabled={disabled}
          locale={PAGINATION_ZH_LOCALE}
          onChange={handleChange}
        />
      </div>
    </div>
  );
}
