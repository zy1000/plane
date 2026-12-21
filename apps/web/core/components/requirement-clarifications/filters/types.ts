import type { CompleteOrEmpty, TSupportedOperators } from "@plane/types";
import { LOGICAL_OPERATOR } from "@plane/types";

export const CLARIFICATION_FILTER_PROPERTY_KEYS = [
  "status",
  "assignee_id",
  "proposer_id",
  "product_category_id",
  "answer_state",
] as const;

export type TClarificationFilterProperty = (typeof CLARIFICATION_FILTER_PROPERTY_KEYS)[number];

export const CLARIFICATION_FILTER_ME = "__me__";
export const CLARIFICATION_FILTER_NONE = "__none__";

export type TClarificationFilterConditionKey = `${TClarificationFilterProperty}__${TSupportedOperators}`;

export type TClarificationFilterConditionData = Partial<{
  [K in TClarificationFilterConditionKey]: string | boolean | number;
}>;

export type TClarificationFilterAndGroup = {
  [LOGICAL_OPERATOR.AND]: TClarificationFilterExpressionData[];
};

export type TClarificationFilterExpressionData = TClarificationFilterConditionData | TClarificationFilterAndGroup;

export type TClarificationFilterExpression = CompleteOrEmpty<TClarificationFilterExpressionData>;
