/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
import { observer } from "mobx-react";
import { Button } from "@plane/propel/button";
import { useProject } from "@/hooks/store/use-project";
import type { TTimesheetRow } from "@/hooks/store/use-timesheet-page";

type Props = {
  selectedRows: TTimesheetRow[];
  onRemove: (rowId: string) => void;
  onClear: () => void;
  onCancel: () => void;
  onConfirm: () => void;
};

/** 选择任务弹窗页脚：已选数 + 查看明细（可逐条移除）/ 清空 + 取消 / 添加 */
export const TimesheetPickerFooter = observer(function TimesheetPickerFooter({
  selectedRows,
  onRemove,
  onClear,
  onCancel,
  onConfirm,
}: Props) {
  const { getProjectById } = useProject();
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const count = selectedRows.length;

  useEffect(() => {
    if (count === 0) setIsDetailOpen(false);
  }, [count]);

  return (
    <div className="relative flex h-13 shrink-0 items-center justify-between border-t border-subtle bg-surface-1 px-5">
      {isDetailOpen && count > 0 && (
        <div className="absolute bottom-full left-5 z-10 mb-1.5 flex max-h-60 w-96 flex-col overflow-hidden rounded-lg border border-subtle bg-surface-1 shadow-raised-200">
          <div className="flex h-8 shrink-0 items-center justify-between border-b border-subtle px-3 text-12 font-semibold text-secondary">
            <span>已选任务</span>
            <button
              type="button"
              className="text-12 font-medium text-tertiary hover:text-primary"
              onClick={() => setIsDetailOpen(false)}
            >
              收起
            </button>
          </div>
          <div className="vertical-scrollbar scrollbar-sm overflow-y-auto p-1.5">
            {selectedRows.map((row) => (
              <div key={row.id} className="flex h-7 items-center gap-2 rounded-sm px-2 text-12 hover:bg-layer-1">
                <span className="shrink-0 rounded-sm bg-layer-1 px-1.5 font-mono text-11 text-tertiary">
                  {getProjectById(row.projectId)?.identifier ?? ""}
                </span>
                <span className="min-w-0 flex-1 truncate text-primary" title={row.displayName}>
                  {row.displayName}
                </span>
                <button
                  type="button"
                  className="shrink-0 text-12 text-tertiary hover:text-primary"
                  onClick={() => onRemove(row.id)}
                >
                  移除
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center gap-2.5 text-13 text-secondary">
        {count > 0 ? (
          <>
            <span>
              已选 <span className="font-semibold text-accent-primary">{count}</span> 项
            </span>
            <button
              type="button"
              className="text-12 font-medium text-accent-primary hover:underline"
              onClick={() => setIsDetailOpen((open) => !open)}
            >
              {isDetailOpen ? "收起明细" : "查看明细"}
            </button>
            <button type="button" className="text-12 font-medium text-tertiary hover:text-primary" onClick={onClear}>
              清空
            </button>
          </>
        ) : (
          <span className="text-tertiary">已选 0 项</span>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Button variant="secondary" size="lg" onClick={onCancel}>
          取消
        </Button>
        <Button variant="primary" size="lg" disabled={count === 0} onClick={onConfirm}>
          {count > 0 ? `添加 (${count})` : "添加"}
        </Button>
      </div>
    </div>
  );
});
