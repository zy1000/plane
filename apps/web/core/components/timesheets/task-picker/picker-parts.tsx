/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Check, Loader2 } from "lucide-react";
import { cn } from "@plane/utils";

/** 选择任务列表行首的勾选框（整行可点，勾选框只做展示） */
export function PickerCheck({ checked }: { checked: boolean }) {
  return (
    <span
      className={cn(
        "grid size-4 shrink-0 place-items-center rounded-sm border transition-colors",
        checked ? "border-accent-primary bg-accent-primary text-on-color" : "border-strong bg-surface-1"
      )}
    >
      {checked && <Check className="size-3" strokeWidth={3} />}
    </span>
  );
}

/** 胶囊筛选（工作项类型 / 关联产品），选中态与工作项页筛选胶囊一致 */
export function PickerFilterPill({
  active,
  label,
  count,
  icon,
  onClick,
}: {
  active: boolean;
  label: string;
  count?: number;
  icon?: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex h-6 flex-none items-center gap-1.5 rounded-md border px-2 text-12 whitespace-nowrap transition-colors",
        active
          ? "border-accent-subtle bg-accent-subtle font-semibold text-accent-primary"
          : "border-subtle bg-surface-1 text-secondary hover:bg-layer-1 hover:text-primary"
      )}
    >
      {icon}
      <span>{label}</span>
      {count !== undefined && (
        <span className={cn("text-11 tabular-nums", active ? "text-accent-primary" : "text-tertiary")}>{count}</span>
      )}
    </button>
  );
}

/** 列表状态：加载中遮罩 / 错误 / 空态 / 加载更多 */
export function PickerListState({
  isLoading,
  error,
  isEmpty,
  emptyText,
}: {
  isLoading: boolean;
  error: string | null;
  isEmpty: boolean;
  emptyText: string;
}) {
  if (isLoading && isEmpty) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="size-5 animate-spin text-tertiary" />
      </div>
    );
  }
  if (error) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-13 text-danger-primary">{error}</p>
      </div>
    );
  }
  if (isEmpty) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-13 text-tertiary">{emptyText}</p>
      </div>
    );
  }
  return null;
}

export function PickerLoadingMore() {
  return (
    <div className="flex items-center justify-center gap-2 py-3 text-12 text-tertiary">
      <Loader2 className="size-4 animate-spin" />
      <span>加载更多…</span>
    </div>
  );
}

/** 列表滚到距底 120px 内时触发加载更多 */
export const isNearListBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < 120;
