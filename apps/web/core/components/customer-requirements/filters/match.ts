import type { TFilterConditionNodeForDisplay, TFilterValue, TSupportedOperators } from "@plane/types";
import { EXTENDED_COLLECTION_OPERATOR, EXTENDED_EQUALITY_OPERATOR } from "@plane/types";
import { toFilterArray } from "@plane/utils";
import type { TCustomerRequirement } from "@/types/customer-requirement";
import type {
  TCustomerRequirementBuiltinFilterProperty,
  TCustomerRequirementFilterProperty,
} from "./types";
import {
  CUSTOMER_REQUIREMENT_FILTER_ME,
  CUSTOMER_REQUIREMENT_FILTER_NONE,
  CUSTOMER_REQUIREMENT_FILTER_NOT_EMPTY,
} from "./types";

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

const customValueTokens = (raw: unknown): string[] => {
  if (raw === null || raw === undefined || raw === "") return [CUSTOMER_REQUIREMENT_FILTER_NONE];
  if (typeof raw === "boolean") return [String(raw), CUSTOMER_REQUIREMENT_FILTER_NOT_EMPTY];
  if (Array.isArray(raw)) {
    if (raw.length === 0) return [CUSTOMER_REQUIREMENT_FILTER_NONE];
    const items = raw
      .map((entry) => (typeof entry === "string" ? entry : entry && typeof entry === "object" ? "asset" : String(entry)))
      .filter(Boolean);
    return items.length > 0 ? [...items, CUSTOMER_REQUIREMENT_FILTER_NOT_EMPTY] : [CUSTOMER_REQUIREMENT_FILTER_NONE];
  }
  if (typeof raw === "string") {
    const stripped = raw.replace(/<[^>]*>/g, "").trim();
    return stripped ? [raw, CUSTOMER_REQUIREMENT_FILTER_NOT_EMPTY] : [CUSTOMER_REQUIREMENT_FILTER_NONE];
  }
  return [String(raw), CUSTOMER_REQUIREMENT_FILTER_NOT_EMPTY];
};

/** 行在这个属性上的取值（多值的是评审人或自定义多选/子表行）；空的按「未设置」算 */
const candidatesOf = (row: TCustomerRequirement, property: TCustomerRequirementFilterProperty): string[] => {
  if (property.startsWith("cf:")) {
    const parts = property.slice(3).split(":");
    const data = row.data ?? {};
    if (parts.length === 1) {
      return customValueTokens(data[parts[0]]);
    }
    const [formId, childId] = parts;
    const formRows = Array.isArray(data[formId]) ? (data[formId] as { values?: Record<string, unknown> }[]) : [];
    if (formRows.length === 0) return [CUSTOMER_REQUIREMENT_FILTER_NONE];
    const collected = new Set<string>();
    for (const formRow of formRows) {
      for (const token of customValueTokens(formRow?.values?.[childId])) {
        collected.add(token);
      }
    }
    return collected.size > 0 ? [...collected] : [CUSTOMER_REQUIREMENT_FILTER_NONE];
  }
  if (property === "reviewer_id") return row.reviewer_ids.length ? row.reviewer_ids : [CUSTOMER_REQUIREMENT_FILTER_NONE];
  const value = row[property as Exclude<TCustomerRequirementBuiltinFilterProperty, "reviewer_id">];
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
