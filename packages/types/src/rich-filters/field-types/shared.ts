/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TFilterValue } from "../expression";

/**
 * Negative operator configuration for operators.
 * - allowNegative: Whether the operator supports negation
 * - negOperatorLabel: Label to use when the operator is negated
 */
export type TNegativeOperatorConfig = { allowNegative: true; negOperatorLabel?: string } | { allowNegative?: false };

/**
 * Base filter configuration shared by all filter types.
 * - operatorLabel: Label to use for the operator
 * - negativeOperatorConfig: Configuration for negative operators
 */
export type TBaseFilterFieldConfig = {
  isOperatorEnabled?: boolean;
  operatorLabel?: string;
} & TNegativeOperatorConfig;

/**
 * Individual option for select/multi-select filters.
 * - id: Unique identifier for the option
 * - label: Display text shown to users
 * - value: Actual value used in filtering
 * - icon: Optional icon component
 * - iconClassName: CSS class for icon styling
 * - disabled: Whether option can be selected
 * - description: Additional context to be displayed in the filter dropdown
 */
export interface IFilterOption<V extends TFilterValue> {
  id: string;
  label: string;
  value: V;
  icon?: React.ReactNode;
  iconClassName?: string;
  disabled?: boolean;
  description?: string;
  /** 在下拉菜单该项下方渲染分隔线（如置顶「空值」选项） */
  dividerAfter?: boolean;
  /** 标记为特殊空值选项（用于芯片主题色高亮与空值搜索匹配） */
  isEmptyOption?: boolean;
  /** 在筛选芯片里显示的简短名称（不传则复用 label） */
  chipLabel?: string;
  /** 额外参与下拉搜索匹配的文本（如产品开发编号、产品简称等） */
  searchText?: string;
  /** 自定义悬停提示内容（如产品完整信息卡）；不传时在文字截断时自动展示完整 label */
  tooltipContent?: React.ReactNode;
  /** 自定义悬停提示浮层样式类名 */
  tooltipClassName?: string;
}
