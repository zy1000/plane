/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

export type TPaginationInfo = {
  count: number;
  extra_stats: string | null;
  next_cursor: string;
  next_page_results: boolean;
  prev_cursor: string;
  prev_page_results: boolean;
  total_pages: number;
  per_page?: number;
  total_results: number;
};

export type TLogoProps = {
  in_use: "emoji" | "icon";
  emoji?: {
    value?: string;
    url?: string;
  };
  icon?: {
    name?: string;
    color?: string;
    background_color?: string;
  };
};

export type TNameDescriptionLoader = "submitting" | "submitted" | "saved";

export type TFetchStatus = "partial" | "complete" | undefined;

export type ICustomSearchSelectOption = {
  value: any;
  query: string;
  content: React.ReactNode;
  disabled?: boolean;
  tooltip?: string | React.ReactNode;
  /** 悬停选项行时展示的提示内容（如超长名称完整文本或产品信息卡） */
  rowTooltip?: string | React.ReactNode;
  /** 行级悬停提示触发模式：默认 truncated（仅内容截断时触发），always 表示始终触发 */
  rowTooltipMode?: "truncated" | "always";
  /** 行级悬停提示浮层自定义类名 */
  rowTooltipClassName?: string;
  dividerAfter?: boolean;
};
