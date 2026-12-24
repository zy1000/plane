/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { EXTENDED_COLLECTION_OPERATOR, EXTENDED_EQUALITY_OPERATOR, LOGICAL_OPERATOR } from "@plane/types";
import type {
  TReviewCaseFilterExpression,
  TReviewCaseFilterExpressionData,
  TReviewCaseFilterProperty,
} from "./types";

export type TReviewCaseFilterQueryParams = {
  assignee__in?: string;
  assignee__not_in?: string;
  module_ids?: string;
  module_ids__not_in?: string;
  priority__in?: string;
  priority__not_in?: string;
  repository_ids?: string;
  repository_ids__not_in?: string;
  result__in?: string;
  result__not_in?: string;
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

const mergeCsvValue = (
  params: TReviewCaseFilterQueryParams,
  key: keyof TReviewCaseFilterQueryParams,
  values: string[]
) => {
  if (values.length === 0) return;
  const currentValues = toStringArray(params[key]);
  const mergedValues = Array.from(new Set([...currentValues, ...values]));
  if (mergedValues.length > 0) {
    params[key] = mergedValues.join(",");
  }
};

const applyCondition = (
  params: TReviewCaseFilterQueryParams,
  property: TReviewCaseFilterProperty,
  operator: string,
  value: unknown
) => {
  const negated = isNegatedSelect(operator);
  switch (property) {
    case "result":
      mergeCsvValue(params, negated ? "result__not_in" : "result__in", toStringArray(value));
      break;
    case "priority":
      mergeCsvValue(params, negated ? "priority__not_in" : "priority__in", toStringArray(value));
      break;
    case "assignee":
      mergeCsvValue(params, negated ? "assignee__not_in" : "assignee__in", toStringArray(value));
      break;
    case "repository":
      mergeCsvValue(params, negated ? "repository_ids__not_in" : "repository_ids", toStringArray(value));
      break;
    case "module":
      mergeCsvValue(params, negated ? "module_ids__not_in" : "module_ids", toStringArray(value));
      break;
    default:
      break;
  }
};

const walkExpression = (node: TReviewCaseFilterExpressionData, params: TReviewCaseFilterQueryParams) => {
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

    const property = key.slice(0, splitIndex) as TReviewCaseFilterProperty;
    const operator = key.slice(splitIndex + 2);
    applyCondition(params, property, operator, value);
  });
};

export const reviewCaseExpressionToQueryParams = (
  expression: TReviewCaseFilterExpression
): TReviewCaseFilterQueryParams => {
  if (!expression || Object.keys(expression).length === 0) {
    return {};
  }

  const queryParams: TReviewCaseFilterQueryParams = {};
  walkExpression(expression, queryParams);
  return queryParams;
};
