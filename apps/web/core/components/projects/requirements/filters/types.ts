import type { CompleteOrEmpty, TSupportedOperators } from "@plane/types";
import { LOGICAL_OPERATOR } from "@plane/types";

export const PROJECT_REQUIREMENT_FILTER_PROPERTY_KEYS = [
  "title",
  "status",
  "approval",
  "priority",
  "assignee",
  "start_date",
  "target_date",
  "requirement_type",
] as const;

export const PROJECT_REQUIREMENT_CUSTOM_FIELD_PREFIX = "field_";

export type TProjectRequirementBuiltinFilterProperty =
  (typeof PROJECT_REQUIREMENT_FILTER_PROPERTY_KEYS)[number];

export type TProjectRequirementFilterProperty =
  | TProjectRequirementBuiltinFilterProperty
  | `${typeof PROJECT_REQUIREMENT_CUSTOM_FIELD_PREFIX}${string}`;

export type TProjectRequirementFilterConditionKey = `${TProjectRequirementFilterProperty}__${TSupportedOperators}`;

export type TProjectRequirementFilterConditionData = Partial<{
  [K in TProjectRequirementFilterConditionKey]: string | boolean | number;
}>;

export type TProjectRequirementFilterAndGroup = {
  [LOGICAL_OPERATOR.AND]: TProjectRequirementFilterExpressionData[];
};

export type TProjectRequirementFilterExpressionData =
  | TProjectRequirementFilterConditionData
  | TProjectRequirementFilterAndGroup;

export type TProjectRequirementFilterExpression = CompleteOrEmpty<TProjectRequirementFilterExpressionData>;

/** 映射到项目需求 list 的专用 query。多值已经收成逗号分隔。 */
export type TProjectRequirementListQuery = {
  title?: string;
  titleNotContains?: string;
  titleIsEmpty?: boolean;
  titleIsNotEmpty?: boolean;
  status?: string;
  statusNotIn?: string;
  requirementTypeId?: string;
  requirementTypeIdNotIn?: string;
  approvalState?: string;
  approvalStateNotIn?: string;
  priority?: string;
  priorityNotIn?: string;
  assigneeId?: string;
  assigneeIdNotIn?: string;
  startDate?: string;
  startDateFrom?: string;
  startDateTo?: string;
  startDateIsEmpty?: boolean;
  startDateIsNotEmpty?: boolean;
  targetDate?: string;
  targetDateFrom?: string;
  targetDateTo?: string;
  targetDateIsEmpty?: boolean;
  targetDateIsNotEmpty?: boolean;
};
