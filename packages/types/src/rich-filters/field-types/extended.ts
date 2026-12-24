/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TFilterValue } from "../expression";

import type { TBaseFilterFieldConfig } from "./shared";

/**
 * Extended filter types
 */
export const EXTENDED_FILTER_FIELD_TYPE = {
  TEXT: "text",
  NUMBER: "number",
  NO_VALUE: "no_value",
} as const;

// -------- TEXT FILTER CONFIGURATION --------

/**
 * Text filter configuration - for free-text input filtering.
 * - defaultValue: Initial text value
 */
export type TTextFilterFieldConfig<V extends TFilterValue> = TBaseFilterFieldConfig & {
  type: typeof EXTENDED_FILTER_FIELD_TYPE.TEXT;
  defaultValue?: V;
  placeholder?: string;
};

// -------- NUMBER FILTER CONFIGURATION --------

/**
 * Number filter configuration - for numeric input filtering.
 * - defaultValue: Initial numeric value
 */
export type TNumberFilterFieldConfig<V extends TFilterValue> = TBaseFilterFieldConfig & {
  type: typeof EXTENDED_FILTER_FIELD_TYPE.NUMBER;
  defaultValue?: V;
  placeholder?: string;
};

// -------- NO-VALUE FILTER CONFIGURATION --------

/**
 * Valueless filter configuration - for operators such as is_empty / is_not_empty.
 */
export type TNoValueFilterFieldConfig = TBaseFilterFieldConfig & {
  type: typeof EXTENDED_FILTER_FIELD_TYPE.NO_VALUE;
};

// -------- UNION TYPES --------

/**
 * All extended filter configurations
 */
export type TExtendedFilterFieldConfigs<V extends TFilterValue = TFilterValue> =
  | TTextFilterFieldConfig<V>
  | TNumberFilterFieldConfig<V>
  | TNoValueFilterFieldConfig;
