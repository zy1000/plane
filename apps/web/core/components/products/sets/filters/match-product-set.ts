import { FILTER_EMPTY_VALUE } from "@plane/constants";
import type { TFilterConditionNodeForDisplay, TFilterValue, TProductSet, TSupportedOperators } from "@plane/types";
import {
  COMPARISON_OPERATOR,
  EQUALITY_OPERATOR,
  EXTENDED_COLLECTION_OPERATOR,
  EXTENDED_COMPARISON_OPERATOR,
  EXTENDED_EQUALITY_OPERATOR,
  EXTENDED_NULL_OPERATOR,
} from "@plane/types";
import { isNoValueOperator, renderFormattedPayloadDate, toFilterArray } from "@plane/utils";
import type { TProductSetFilterProperty } from "./types";
import { PRODUCT_SET_FILTER_ME, PRODUCT_SET_FILTER_NONE } from "./types";

export type TProductSetFilterCondition = TFilterConditionNodeForDisplay<TProductSetFilterProperty, TFilterValue>;

const asStrings = (value: unknown): string[] => {
  const values = toFilterArray(value as never) ?? [];
  return values
    .flatMap((item) => String(item).split(","))
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
};

const isNegated = (operator: TSupportedOperators) =>
  operator === EXTENDED_EQUALITY_OPERATOR.NOT_EXACT || operator === EXTENDED_COLLECTION_OPERATOR.NOT_IN;

const normalizeEmpty = (value: string) => (value === FILTER_EMPTY_VALUE ? PRODUCT_SET_FILTER_NONE : value);

const matchOption = (candidate: string | null | undefined, operator: TSupportedOperators, selected: string[]) => {
  const hit = new Set(selected.map(normalizeEmpty)).has(candidate || PRODUCT_SET_FILTER_NONE);
  return isNegated(operator) ? !hit : hit;
};

const matchDate = (value: string | Date | null | undefined, operator: TSupportedOperators, selected: string[]) => {
  const candidate = value ? renderFormattedPayloadDate(value) : undefined;
  if (operator === EXTENDED_NULL_OPERATOR.IS_EMPTY) return !candidate;
  if (operator === EXTENDED_NULL_OPERATOR.IS_NOT_EMPTY) return Boolean(candidate);
  if (!candidate) return false;
  const [start, end] = selected.map((item) => item.slice(0, 10));
  switch (operator) {
    case COMPARISON_OPERATOR.RANGE:
      if (start && candidate < start) return false;
      if (end && candidate > end) return false;
      return true;
    case EXTENDED_COMPARISON_OPERATOR.LT:
      return start ? candidate < start : true;
    case EXTENDED_COMPARISON_OPERATOR.GT:
      return start ? candidate > start : true;
    case EQUALITY_OPERATOR.EXACT:
    default:
      return start ? candidate === start : true;
  }
};

const matchCondition = (
  productSet: TProductSet,
  condition: TProductSetFilterCondition,
  currentUserId: string | undefined
) => {
  const selected = asStrings(condition.value);
  if (!isNoValueOperator(condition.operator) && selected.length === 0) return true;

  const matchPerson = (id: string | null | undefined) => {
    const wanted = new Set(
      selected.map((value) => {
        const normalized = normalizeEmpty(value);
        return normalized === PRODUCT_SET_FILTER_ME ? (currentUserId ?? normalized) : normalized;
      })
    );
    const hit = wanted.has(id || PRODUCT_SET_FILTER_NONE);
    return isNegated(condition.operator) ? !hit : hit;
  };

  switch (condition.property) {
    case "product_template":
      return matchOption(productSet.product_template_id ?? productSet.product_template_detail?.id, condition.operator, selected);
    case "code":
      return matchOption(productSet.code, condition.operator, selected);
    case "owner":
      return matchPerson(productSet.owner ?? productSet.owner_detail?.id);
    case "created_by":
      return matchPerson(productSet.created_by ?? productSet.created_by_detail?.id);
    case "updated_by":
      // 与列表列口径一致：新建后未修改过时最后修改人视为创建人
      return matchPerson(
        productSet.updated_by ?? productSet.updated_by_detail?.id ?? productSet.created_by ?? productSet.created_by_detail?.id
      );
    case "created_at":
      return matchDate(productSet.created_at, condition.operator, selected);
    case "updated_at":
      return matchDate(productSet.updated_at, condition.operator, selected);
    default:
      return true;
  }
};

/** 筛选行里的条件全部是 AND */
export const productSetMatchesConditions = (
  productSet: TProductSet,
  conditions: TProductSetFilterCondition[],
  currentUserId: string | undefined
) => conditions.every((condition) => matchCondition(productSet, condition, currentUserId));
