import { FILTER_EMPTY_VALUE } from "@plane/constants";
import type { TFilterConditionNodeForDisplay, TFilterValue, TRequirementClarification, TSupportedOperators } from "@plane/types";
import { EXTENDED_COLLECTION_OPERATOR, EXTENDED_EQUALITY_OPERATOR } from "@plane/types";
import { toFilterArray } from "@plane/utils";
import type { TClarificationFilterProperty } from "./types";
import { CLARIFICATION_FILTER_ME, CLARIFICATION_FILTER_NONE } from "./types";

export type TClarificationCondition = TFilterConditionNodeForDisplay<TClarificationFilterProperty, TFilterValue>;

const asStrings = (value: unknown): string[] => {
  const values = toFilterArray(value as never) ?? [];
  return values
    .flatMap((item) => String(item).split(","))
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
};

const isNegated = (operator: TSupportedOperators) =>
  operator === EXTENDED_EQUALITY_OPERATOR.NOT_EXACT || operator === EXTENDED_COLLECTION_OPERATOR.NOT_IN;

const candidatesOf = (row: TRequirementClarification, property: TClarificationFilterProperty): string[] => {
  if (property === "status") return [row.status];
  if (property === "assignee_id") return [row.assignee_id || CLARIFICATION_FILTER_NONE];
  if (property === "proposer_id") {
    const ids = row.proposer_ids?.length ? row.proposer_ids : row.proposer_id ? [row.proposer_id] : [];
    return ids.length > 0 ? ids : [CLARIFICATION_FILTER_NONE];
  }
  if (property === "product_category_id") {
    return row.product_category_ids.length > 0 ? row.product_category_ids : [CLARIFICATION_FILTER_NONE];
  }
  if (property === "answer_state") {
    return [row.answer_stripped.trim() ? "answered" : "unanswered"];
  }
  return [CLARIFICATION_FILTER_NONE];
};

const matchCondition = (
  row: TRequirementClarification,
  condition: TClarificationCondition,
  currentUserId: string | undefined
) => {
  const selected = asStrings(condition.value);
  if (selected.length === 0) return true;
  const wanted = new Set(
    selected.map((val) => {
      if (val === FILTER_EMPTY_VALUE) return CLARIFICATION_FILTER_NONE;
      return val === CLARIFICATION_FILTER_ME ? (currentUserId ?? val) : val;
    })
  );
  const hit = candidatesOf(row, condition.property).some((candidate) => wanted.has(candidate));
  return isNegated(condition.operator) ? !hit : hit;
};

export const clarificationMatchesConditions = (
  row: TRequirementClarification,
  conditions: TClarificationCondition[],
  currentUserId: string | undefined
) => conditions.every((condition) => matchCondition(row, condition, currentUserId));
