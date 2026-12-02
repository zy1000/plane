/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

"use client";

import type { ReactNode } from "react";
import { cn } from "@plane/utils";
import { globalEnums } from "@/components/qa/shared/testhub/util";

/**
 * 用例优先级的唯一展示方式（列表、表格、左树分组、选择弹窗、属性下拉、报告都用它）：
 * L 蓝 / M 黄 / H 红的实心色块，白字，按枚举数值取色。
 */
const PRIORITY_BADGE_CLASS: Record<number, string> = {
  0: "bg-[#5b8def]",
  1: "bg-[#f0a62b]",
  2: "bg-[#e0484c]",
};

/** 与后端 TestCase.Priority 一致；globalEnums 是 testhub 页面填充的可变单例，没填时用它兜底 */
const DEFAULT_PRIORITY_LABEL: Record<number, string> = { 0: "L", 1: "M", 2: "H" };

/** 优先级的文字（L / M / H），导出 PDF、图表等不能放色块的地方用 */
export const getCasePriorityLabel = (value?: number | string | null) => {
  if (value === null || value === undefined || value === "") return "";
  const numeric = Number(value);
  const enums = (globalEnums.Enums as any)?.case_priority || {};
  return String(enums[numeric] ?? enums[String(value)] ?? DEFAULT_PRIORITY_LABEL[numeric] ?? "");
};

type TCasePriorityBadgeProps = {
  value?: number | string | null;
  /** 不传则按 case_priority 枚举取 L / M / H */
  label?: string;
  className?: string;
  /** 没有优先级时显示的内容 */
  fallback?: ReactNode;
};

export const CasePriorityBadge = ({
  value,
  label,
  className,
  fallback = <span className="text-placeholder">-</span>,
}: TCasePriorityBadgeProps) => {
  const text = label ?? getCasePriorityLabel(value);
  if (!text) return <>{fallback}</>;
  const numeric = Number(value);

  return (
    <span
      className={cn(
        "inline-flex size-[18px] shrink-0 items-center justify-center rounded text-11 font-semibold text-white",
        PRIORITY_BADGE_CLASS[numeric] ?? "bg-layer-3 text-secondary",
        className
      )}
      title={`优先级 ${text}`}
    >
      {text}
    </span>
  );
};
