import type { ReactNode } from "react";
import { PaginationBar } from "@/components/common/pagination-bar";

type Props = {
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
  pageSizeOptions: readonly number[];
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  floatingContent?: ReactNode;
  /** 覆盖外层样式 */
  className?: string;
};

/** 委托给全站统一 PaginationBar 的兼容适配器 */
export function DictionaryItemsPagination(props: Props) {
  const { total, page, pageSize, pageSizeOptions, onPageChange, onPageSizeChange, floatingContent, className } = props;

  return (
    <PaginationBar
      current={page}
      pageSize={pageSize}
      total={total}
      pageSizeOptions={pageSizeOptions}
      onPageChange={onPageChange}
      onPageSizeChange={onPageSizeChange}
      floatingContent={floatingContent}
      className={className}
    />
  );
}
