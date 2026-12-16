import type { CompleteOrEmpty, TSupportedOperators } from "@plane/types";
import { LOGICAL_OPERATOR } from "@plane/types";

/** 筛选行可加的属性。模块不在这里：它由左栏选，与筛选叠加 */
export const CUSTOMER_REQUIREMENT_FILTER_PROPERTY_KEYS = [
  "status",
  "review_status",
  "source_id",
  "requirement_type_id",
  "priority_id",
  "owner_id",
  "reviewer_id",
] as const;

export type TCustomerRequirementBuiltinFilterProperty = (typeof CUSTOMER_REQUIREMENT_FILTER_PROPERTY_KEYS)[number];
/** 自定义字段属性格式：根字段 `cf:<fieldId>`，表单子字段 `cf:<formId>:<childId>` */
export type TCustomerRequirementCustomFilterProperty = `cf:${string}`;
export type TCustomerRequirementFilterProperty =
  | TCustomerRequirementBuiltinFilterProperty
  | TCustomerRequirementCustomFilterProperty;

/** 负责人 / 评审人选值里的「我」：存成占位值，匹配时换成当前用户（视图给别人用也成立） */
export const CUSTOMER_REQUIREMENT_FILTER_ME = "__me__";
/** 「未设置」：字段为空的那一类 */
export const CUSTOMER_REQUIREMENT_FILTER_NONE = "__none__";
export const CUSTOMER_REQUIREMENT_FILTER_NOT_EMPTY = "__not_empty__";

export type TCustomerRequirementFilterConditionKey = `${TCustomerRequirementFilterProperty}__${TSupportedOperators}`;

export type TCustomerRequirementFilterConditionData = Partial<{
  [K in TCustomerRequirementFilterConditionKey]: string | boolean | number;
}>;

export type TCustomerRequirementFilterAndGroup = {
  [LOGICAL_OPERATOR.AND]: TCustomerRequirementFilterExpressionData[];
};

export type TCustomerRequirementFilterExpressionData =
  | TCustomerRequirementFilterConditionData
  | TCustomerRequirementFilterAndGroup;

/** 视图里存的就是这个扁平形状：`{ "status__in": "initiated,in_progress" }` 或 `{ and: [...] }` */
export type TCustomerRequirementFilterExpression = CompleteOrEmpty<TCustomerRequirementFilterExpressionData>;
