"use client";

import { PaginationBar } from "@/components/common/pagination-bar";

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100];

type TProps = {
  totalCount: number;
  perPage: number;
  /** 0 起的当前页 */
  pageIndex: number;
  isLoading?: boolean;
  onPageChange: (pageIndex: number) => void;
  onPerPageChange: (perPage: number) => void;
};

/**
 * 需求表格底部的分页条（0-based pageIndex 适配器），统一委托给全站 PaginationBar。
 */
export const RequirementGridPagination = ({
  totalCount,
  perPage,
  pageIndex,
  isLoading = false,
  onPageChange,
  onPerPageChange,
}: TProps) => (
  <PaginationBar
    current={pageIndex + 1}
    pageSize={perPage}
    total={totalCount}
    isLoading={isLoading}
    pageSizeOptions={PAGE_SIZE_OPTIONS}
    onPageChange={(nextPage) => onPageChange(nextPage - 1)}
    onPageSizeChange={onPerPageChange}
  />
);
