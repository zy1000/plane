import React from "react";
import { Table } from "antd";
import { PaginationBar } from "@/components/common/pagination-bar";

export type WorkItemTableProps<T> = {
  data: T[];
  loading?: boolean;
  columns: any;
  rowKey: string | ((record: T) => string);
  current: number;
  pageSize: number;
  total: number;
  onPageChange?: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  rowSelection?: any;
  showQuickJumper?: boolean;
  showSizeChanger?: boolean;
  showTotal?: (total: number, range: [number, number]) => React.ReactNode;
};

export function WorkItemTable<T>({
  data,
  loading,
  columns,
  rowKey,
  current,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  rowSelection,
  showSizeChanger,
}: WorkItemTableProps<T>) {
  const showPagination = Boolean(onPageChange || onPageSizeChange);
  return (
    <div className="flex flex-col overflow-hidden rounded border border-subtle bg-surface-1">
      <div className="max-h-72 overflow-auto">
        <Table<T>
          size="small"
          rowKey={rowKey as any}
          loading={loading}
          dataSource={data as any}
          columns={columns as any}
          rowSelection={rowSelection as any}
          pagination={false}
        />
      </div>
      {showPagination && (
        <PaginationBar
          current={current}
          pageSize={pageSize}
          total={total}
          showSizeChanger={showSizeChanger ?? Boolean(onPageSizeChange)}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
        />
      )}
    </div>
  );
}