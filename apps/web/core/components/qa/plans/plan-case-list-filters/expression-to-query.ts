/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { EXTENDED_COLLECTION_OPERATOR, EXTENDED_EQUALITY_OPERATOR, LOGICAL_OPERATOR } from "@plane/types";
import type {
  TPlanCaseFilterExpression,
  TPlanCaseFilterExpressionData,
  TPlanCaseFilterProperty,
} from "./types";

export type TPlanCaseFilterQueryParams = {
  assignee_id__in?: string;
  assignee_id__not_in?: string;
  case__module_id__in?: string;
  case__module_id__not_in?: string;
  case__priority__in?: string;
  case__priority__not_in?: string;
  case__repository_id__in?: string;
  case__repository_id__not_in?: string;
  case__type__in?: string;
  case__type__not_in?: string;
  result__in?: string;
  result__not_in?: string;
  review_status__in?: string;
  review_status__not_in?: string;
};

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

const mergeCsvValue = (params: TPlanCaseFilterQueryParams, key: keyof TPlanCaseFilterQueryParams, values: string[]) => {
  if (values.length === 0) return;
  const currentValues = toStringArray(params[key]);
  const mergedValues = Array.from(new Set([...currentValues, ...values]));
  if (mergedValues.length > 0) {
    params[key] = mergedValues.join(",");
  }
};

const applyCondition = (
  params: TPlanCaseFilterQueryParams,
  property: TPlanCaseFilterProperty,
  operator: string,
  value: unknown
) => {
  const negated = isNegatedSelect(operator);
  switch (property) {
    case "result":
      mergeCsvValue(params, negated ? "result__not_in" : "result__in", toStringArray(value));
      break;
    case "review_status":
      mergeCsvValue(params, negated ? "review_status__not_in" : "review_status__in", toStringArray(value));
      break;
    case "type":
      mergeCsvValue(params, negated ? "case__type__not_in" : "case__type__in", toStringArray(value));
      break;
    case "priority":
      mergeCsvValue(params, negated ? "case__priority__not_in" : "case__priority__in", toStringArray(value));
      break;
    case "assignee":
      mergeCsvValue(params, negated ? "assignee_id__not_in" : "assignee_id__in", toStringArray(value));
      break;
    case "repository":
      mergeCsvValue(
        params,
        negated ? "case__repository_id__not_in" : "case__repository_id__in",
        toStringArray(value)
      );
      break;
    case "module":
      mergeCsvValue(params, negated ? "case__module_id__not_in" : "case__module_id__in", toStringArray(value));
      break;
    default:
      break;
  }
};

const walkExpression = (node: TPlanCaseFilterExpressionData, params: TPlanCaseFilterQueryParams) => {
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

    const property = key.slice(0, splitIndex) as TPlanCaseFilterProperty;
    const operator = key.slice(splitIndex + 2);
    applyCondition(params, property, operator, value);
  });
};

export const planCaseExpressionToQueryParams = (
  expression: TPlanCaseFilterExpression
): TPlanCaseFilterQueryParams => {
  if (!expression || Object.keys(expression).length === 0) {
    return {};
  }

  const queryParams: TPlanCaseFilterQueryParams = {};
  walkExpression(expression, queryParams);
  return queryParams;
};
