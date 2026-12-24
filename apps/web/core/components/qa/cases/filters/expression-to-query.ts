/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import {
  EXTENDED_COLLECTION_OPERATOR,
  EXTENDED_EQUALITY_OPERATOR,
  EXTENDED_NULL_OPERATOR,
  LOGICAL_OPERATOR,
} from "@plane/types";
import type { TCaseFilterExpression, TCaseFilterExpressionData, TCaseFilterProperty } from "./types";

export type TCasesFilterQueryParams = {
  assignee__in?: string;
  assignee__not_in?: string;
  labels__is_empty?: string;
  labels__is_not_empty?: string;
  labels__name__icontains?: string;
  labels__name__not_icontains?: string;
  /** 逗号分隔的模块 id，"none" = 未归类；后端递归包含子模块 */
  module_ids?: string;
  module_ids__not_in?: string;
  priority__in?: string;
  priority__not_in?: string;
  review__in?: string;
  review__not_in?: string;
  type__in?: string;
  type__not_in?: string;
};

type TCsvParamKey =
  | "assignee__in"
  | "assignee__not_in"
  | "module_ids"
  | "module_ids__not_in"
  | "priority__in"
  | "priority__not_in"
  | "review__in"
  | "review__not_in"
  | "type__in"
  | "type__not_in";

const isNegatedSelect = (operator: string) =>
  operator === EXTENDED_COLLECTION_OPERATOR.NOT_IN || operator === EXTENDED_EQUALITY_OPERATOR.NOT_EXACT;

const toStringArray = (value: unknown): string[] => {
  if (value === null || value === undefined) return [];

  if (Array.isArray(value)) {
    return value
      .map((item) => String(item).trim())
      .filter((item) => item.length > 0);
  }

  return String(value)
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
};

const mergeCsvValue = (params: TCasesFilterQueryParams, key: TCsvParamKey, values: string[]) => {
  if (values.length === 0) return;
  const currentValues = toStringArray(params[key]);
  const mergedValues = Array.from(new Set([...currentValues, ...values]));
  if (mergedValues.length > 0) {
    params[key] = mergedValues.join(",");
  }
};

const applyCondition = (
  params: TCasesFilterQueryParams,
  property: TCaseFilterProperty,
  operator: string,
  value: unknown
) => {
  const negated = isNegatedSelect(operator);
  switch (property) {
    case "review":
      mergeCsvValue(params, negated ? "review__not_in" : "review__in", toStringArray(value));
      break;
    case "type":
      mergeCsvValue(params, negated ? "type__not_in" : "type__in", toStringArray(value));
      break;
    case "priority":
      mergeCsvValue(params, negated ? "priority__not_in" : "priority__in", toStringArray(value));
      break;
    case "assignee":
      mergeCsvValue(params, negated ? "assignee__not_in" : "assignee__in", toStringArray(value));
      break;
    case "module":
      mergeCsvValue(params, negated ? "module_ids__not_in" : "module_ids", toStringArray(value));
      break;
    case "labels": {
      if (operator === EXTENDED_NULL_OPERATOR.IS_EMPTY) {
        params.labels__is_empty = "true";
        break;
      }
      if (operator === EXTENDED_NULL_OPERATOR.IS_NOT_EMPTY) {
        params.labels__is_not_empty = "true";
        break;
      }
      const textValue = String(value ?? "").trim();
      if (textValue) {
        if (operator === EXTENDED_EQUALITY_OPERATOR.NOT_CONTAINS) {
          params.labels__name__not_icontains = textValue;
        } else {
          params.labels__name__icontains = textValue;
        }
      }
      break;
    }
    default:
      break;
  }
};

const walkExpression = (node: TCaseFilterExpressionData, params: TCasesFilterQueryParams) => {
  if (!node || typeof node !== "object") return;

  if (LOGICAL_OPERATOR.AND in node) {
    const andConditions = node[LOGICAL_OPERATOR.AND];
    if (Array.isArray(andConditions)) {
      andConditions.forEach((childNode) => walkExpression(childNode, params));
    }
    return;
  }

  Object.entries(node).forEach(([key, value]) => {
    const splitIndex = key.lastIndexOf("__");
    if (splitIndex <= 0) return;

    const property = key.slice(0, splitIndex) as TCaseFilterProperty;
    const operator = key.slice(splitIndex + 2);
    applyCondition(params, property, operator, value);
  });
};

export const casesExpressionToQueryParams = (expression: TCaseFilterExpression): TCasesFilterQueryParams => {
  if (!expression || Object.keys(expression).length === 0) {
    return {};
  }

  const queryParams: TCasesFilterQueryParams = {};
  walkExpression(expression, queryParams);
  return queryParams;
};
