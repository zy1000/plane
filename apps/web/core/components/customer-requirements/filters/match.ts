import type { TFilterConditionNodeForDisplay, TFilterValue, TSupportedOperators } from "@plane/types";
import { EXTENDED_COLLECTION_OPERATOR, EXTENDED_EQUALITY_OPERATOR } from "@plane/types";
import { toFilterArray } from "@plane/utils";
import type { TCustomerRequirement } from "@/types/customer-requirement";
import type { TCustomerRequirementFilterProperty } from "./types";
import { CUSTOMER_REQUIREMENT_FILTER_ME, CUSTOMER_REQUIREMENT_FILTER_NONE } from "./types";

export type TCustomerRequirementCondition = TFilterConditionNodeForDisplay<
  TCustomerRequirementFilterProperty,
  TFilterValue
>;

const asStrings = (value: unknown): string[] => {
  const values = toFilterArray(value as never) ?? [];
  return values
    .flatMap((item) => String(item).split(","))
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
};

const isNegated = (operator: TSupportedOperators) =>
  operator === EXTENDED_EQUALITY_OPERATOR.NOT_EXACT || operator === EXTENDED_COLLECTION_OPERATOR.NOT_IN;

/** 行在这个属性上的取值（多值的是评审人）；空的按「未设置」算 */
const candidatesOf = (row: TCustomerRequirement, property: TCustomerRequirementFilterProperty): string[] => {
  if (property === "reviewer_id") return row.reviewer_ids.length ? row.reviewer_ids : [CUSTOMER_REQUIREMENT_FILTER_NONE];
  const value = row[property];
  return [value || CUSTOMER_REQUIREMENT_FILTER_NONE];
};

const matchCondition = (
  row: TCustomerRequirement,
  condition: TCustomerRequirementCondition,
  currentUserId: string | undefined
) => {
  const selected = asStrings(condition.value);
  // 刚加上、还没选值的条件不参与筛选
  if (selected.length === 0) return true;
  const wanted = new Set(
    selected.map((value) => (value === CUSTOMER_REQUIREMENT_FILTER_ME ? (currentUserId ?? value) : value))
  );
  const hit = candidatesOf(row, condition.property).some((candidate) => wanted.has(candidate));
  return isNegated(condition.operator) ? !hit : hit;
};

/** 筛选行里的条件全部是 AND */
export const customerRequirementMatchesConditions = (
  row: TCustomerRequirement,
  conditions: TCustomerRequirementCondition[],
  currentUserId: string | undefined
) => conditions.every((condition) => matchCondition(row, condition, currentUserId));
