/** 基线三个视图（列表 / 条目 / 对比）与变更记录列表共用的分页条（游标适配器），统一委托给 PaginationBar。 */
import { PaginationBar } from "@/components/common/pagination-bar";

const PER_PAGE_OPTIONS = [10, 20, 50, 100];

type TProps = {
  totalCount: number;
  label?: string;
  perPage: number;
  nextCursor?: string;
  prevCursor?: string;
  nextPageResults?: boolean;
  prevPageResults?: boolean;
  onPerPageChange: (value: number) => void;
  onCursorChange: (value: string | undefined) => void;
};

export function BaselinePagination(props: TProps) {
  const { totalCount, perPage, prevCursor, onPerPageChange, onCursorChange } = props;
  const currentPage = Math.max(1, Number(prevCursor?.split(":")[1] ?? -1) + 2);

  return (
    <PaginationBar
      current={currentPage}
      pageSize={perPage}
      total={totalCount}
      pageSizeOptions={PER_PAGE_OPTIONS}
      onPageChange={(nextPage) => onCursorChange(`${perPage}:${nextPage - 1}:0`)}
      onPageSizeChange={onPerPageChange}
    />
  );
}
