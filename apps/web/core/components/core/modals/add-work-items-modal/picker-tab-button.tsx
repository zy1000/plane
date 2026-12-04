/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { cn } from "@plane/utils";

/** 表格选择弹窗的「可添加 N | 已选 N」页签（添加工作项、关联研发需求 / 客户需求共用） */
export const PickerTabButton = (props: {
  active: boolean;
  label: string;
  count: number;
  strong?: boolean;
  onClick: () => void;
}) => (
  <button
    type="button"
    role="tab"
    aria-selected={props.active}
    className={cn(
      "relative flex items-center gap-2 px-1.5 text-14 font-medium",
      props.active
        ? "font-semibold text-primary after:absolute after:inset-x-1 after:-bottom-px after:h-0.5 after:rounded-t-sm after:bg-accent-primary"
        : "text-tertiary hover:text-secondary"
    )}
    onClick={props.onClick}
  >
    {props.label}
    <span
      className={cn(
        "grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-11 font-semibold tabular-nums",
        props.strong ? "bg-accent-primary text-on-color" : "bg-layer-2 text-tertiary"
      )}
    >
      {props.count}
    </span>
  </button>
);
