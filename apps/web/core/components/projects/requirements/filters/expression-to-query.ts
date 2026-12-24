import type { TRequirementFilter } from "@plane/types";
import {
  COLLECTION_OPERATOR,
  COMPARISON_OPERATOR,
  EQUALITY_OPERATOR,
  EXTENDED_EQUALITY_OPERATOR,
  LOGICAL_OPERATOR,
  NULL_OPERATOR,
} from "@plane/types";
import {
  PROJECT_REQUIREMENT_CUSTOM_FIELD_PREFIX,
  type TProjectRequirementFilterExpression,
  type TProjectRequirementFilterExpressionData,
  type TProjectRequirementFilterProperty,
  type TProjectRequirementListQuery,
} from "./types";

const toStringArray = (value: unknown): string[] => {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter((item) => item.length > 0);
  }
  return String(value)
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
};

const mergeCsv = (current: string | undefined, values: string[]) => {
  if (values.length === 0) return current;
  const merged = Array.from(new Set([...(current ? toStringArray(current) : []), ...values]));
  return merged.length > 0 ? merged.join(",") : current;
};

const applyCondition = (
  query: TProjectRequirementListQuery,
  property: TProjectRequirementFilterProperty,
  operator: string,
  value: unknown
) => {
  const isNeg = operator === COLLECTION_OPERATOR.NOT_IN || operator === EXTENDED_EQUALITY_OPERATOR.NOT_EXACT;
  switch (property) {
    case "title": {
      if (operator === NULL_OPERATOR.IS_EMPTY) {
        query.titleIsEmpty = true;
        break;
      }
      if (operator === NULL_OPERATOR.IS_NOT_EMPTY) {
        query.titleIsNotEmpty = true;
        break;
      }
      const text = String(value ?? "").trim();
      if (!text) break;
      if (operator === EXTENDED_EQUALITY_OPERATOR.NOT_CONTAINS) query.titleNotContains = text;
      else query.title = text;
      break;
    }
    case "status":
      if (isNeg) query.statusNotIn = mergeCsv(query.statusNotIn, toStringArray(value));
      else query.status = mergeCsv(query.status, toStringArray(value));
      break;
    case "approval":
      if (isNeg) query.approvalStateNotIn = mergeCsv(query.approvalStateNotIn, toStringArray(value));
      else query.approvalState = mergeCsv(query.approvalState, toStringArray(value));
      break;
    case "priority":
      if (isNeg) query.priorityNotIn = mergeCsv(query.priorityNotIn, toStringArray(value));
      else query.priority = mergeCsv(query.priority, toStringArray(value));
      break;
    case "assignee":
      if (isNeg) query.assigneeIdNotIn = mergeCsv(query.assigneeIdNotIn, toStringArray(value));
      else query.assigneeId = mergeCsv(query.assigneeId, toStringArray(value));
      break;
    case "requirement_type":
      if (isNeg) query.requirementTypeIdNotIn = mergeCsv(query.requirementTypeIdNotIn, toStringArray(value));
      else query.requirementTypeId = mergeCsv(query.requirementTypeId, toStringArray(value));
      break;
    case "start_date":
      applyDateCondition(query, "start", operator, value);
      break;
    case "target_date":
      applyDateCondition(query, "target", operator, value);
      break;
    default:
      break;
  }
};

const applyDateCondition = (
  query: TProjectRequirementListQuery,
  field: "start" | "target",
  operator: string,
  value: unknown
) => {
  if (operator === NULL_OPERATOR.IS_EMPTY) {
    if (field === "start") query.startDateIsEmpty = true;
    else query.targetDateIsEmpty = true;
    return;
  }
  if (operator === NULL_OPERATOR.IS_NOT_EMPTY) {
    if (field === "start") query.startDateIsNotEmpty = true;
    else query.targetDateIsNotEmpty = true;
    return;
  }
  const values = toStringArray(value);
  if (operator === COMPARISON_OPERATOR.RANGE && values.length >= 2) {
    if (field === "start") {
      query.startDateFrom = values[0];
      query.startDateTo = values[1];
    } else {
      query.targetDateFrom = values[0];
      query.targetDateTo = values[1];
    }
    return;
  }
  if (operator === EQUALITY_OPERATOR.EXACT && values[0]) {
    if (field === "start") query.startDate = values[0];
    else query.targetDate = values[0];
  }
};

const walkExpression = (
  node: TProjectRequirementFilterExpressionData,
  visitor: (property: TProjectRequirementFilterProperty, operator: string, value: unknown) => void
) => {
  if (!node || typeof node !== "object") return;

  if (LOGICAL_OPERATOR.AND in node) {
    const andConditions = node[LOGICAL_OPERATOR.AND];
    if (Array.isArray(andConditions)) {
      andConditions.forEach((childNode) => walkExpression(childNode, visitor));
    }
    return;
  }

  Object.entries(node).forEach(([key, value]) => {
    const splitIndex = key.lastIndexOf("__");
    if (splitIndex <= 0) return;
    const property = key.slice(0, splitIndex) as TProjectRequirementFilterProperty;
    const operator = key.slice(splitIndex + 2);
    visitor(property, operator, value);
  });
};

export const projectRequirementExpressionToQuery = (
  expression: TProjectRequirementFilterExpression
): TProjectRequirementListQuery => {
  if (!expression || Object.keys(expression).length === 0) return {};
  const query: TProjectRequirementListQuery = {};
  walkExpression(expression, (property, operator, value) => {
    if (property.startsWith(PROJECT_REQUIREMENT_CUSTOM_FIELD_PREFIX)) return;
    applyCondition(query, property, operator, value);
  });
  return query;
};

/** 提取表达式中 `field_<uuid>` 类型的自定义字段 / 子表列条件，转成后端 ?filters= 协议 */
export const projectRequirementExpressionToCustomFilters = (
  expression: TProjectRequirementFilterExpression
): TRequirementFilter[] => {
  if (!expression || Object.keys(expression).length === 0) return [];
  const filters: TRequirementFilter[] = [];
  walkExpression(expression, (property, operator, value) => {
    if (!property.startsWith(PROJECT_REQUIREMENT_CUSTOM_FIELD_PREFIX)) return;
    const fieldId = property.slice(PROJECT_REQUIREMENT_CUSTOM_FIELD_PREFIX.length);
    if (!fieldId) return;
    if (operator === NULL_OPERATOR.IS_EMPTY) {
      filters.push({ field_id: fieldId, operator: "is_empty" });
      return;
    }
    if (operator === NULL_OPERATOR.IS_NOT_EMPTY) {
      filters.push({ field_id: fieldId, operator: "is_not_empty" });
      return;
    }
    if (operator === COLLECTION_OPERATOR.IN || operator === COLLECTION_OPERATOR.NOT_IN) {
      const vals = toStringArray(value);
      if (vals.length > 0) {
        filters.push({
          field_id: fieldId,
          operator: operator === COLLECTION_OPERATOR.NOT_IN ? "not_in" : "in",
          value: vals,
        });
      }
      return;
    }
    if (operator === EXTENDED_EQUALITY_OPERATOR.CONTAINS || operator === EXTENDED_EQUALITY_OPERATOR.NOT_CONTAINS) {
      const text = String(value ?? "").trim();
      if (text) {
        filters.push({
          field_id: fieldId,
          operator: operator === EXTENDED_EQUALITY_OPERATOR.NOT_CONTAINS ? "not_contains" : "contains",
          value: text,
        });
      }
      return;
    }
    if (operator === EQUALITY_OPERATOR.EXACT && value !== null && value !== undefined && value !== "") {
      filters.push({ field_id: fieldId, operator: "equals", value });
    }
  });
  return filters;
};

export const FILTER_URL_KEYS = {
  status: "status",
  statusNotIn: "status_not",
  type: "type",
  typeNotIn: "type_not",
  approval: "approval",
  approvalNotIn: "approval_not",
  priority: "priority",
  priorityNotIn: "priority_not",
  assignee: "assignee",
  assigneeNotIn: "assignee_not",
  title: "title",
  titleNotContains: "title_not",
  titleEmpty: "title_empty",
  startDate: "start_date",
  startDateFrom: "start_date_from",
  startDateTo: "start_date_to",
  startDateEmpty: "start_date_empty",
  targetDate: "target_date",
  targetDateFrom: "target_date_from",
  targetDateTo: "target_date_to",
  targetDateEmpty: "target_date_empty",
} as const;

export const parseListQueryFromSearchParams = (params: URLSearchParams): TProjectRequirementListQuery => ({
  status: params.get(FILTER_URL_KEYS.status) || undefined,
  statusNotIn: params.get(FILTER_URL_KEYS.statusNotIn) || undefined,
  requirementTypeId: params.get(FILTER_URL_KEYS.type) || undefined,
  requirementTypeIdNotIn: params.get(FILTER_URL_KEYS.typeNotIn) || undefined,
  approvalState: params.get(FILTER_URL_KEYS.approval) || undefined,
  approvalStateNotIn: params.get(FILTER_URL_KEYS.approvalNotIn) || undefined,
  priority: params.get(FILTER_URL_KEYS.priority) || undefined,
  priorityNotIn: params.get(FILTER_URL_KEYS.priorityNotIn) || undefined,
  assigneeId: params.get(FILTER_URL_KEYS.assignee) || undefined,
  assigneeIdNotIn: params.get(FILTER_URL_KEYS.assigneeNotIn) || undefined,
  title: params.get(FILTER_URL_KEYS.title) || undefined,
  titleNotContains: params.get(FILTER_URL_KEYS.titleNotContains) || undefined,
  titleIsEmpty: params.get(FILTER_URL_KEYS.titleEmpty) === "empty" || undefined,
  titleIsNotEmpty: params.get(FILTER_URL_KEYS.titleEmpty) === "not_empty" || undefined,
  startDate: params.get(FILTER_URL_KEYS.startDate) || undefined,
  startDateFrom: params.get(FILTER_URL_KEYS.startDateFrom) || undefined,
  startDateTo: params.get(FILTER_URL_KEYS.startDateTo) || undefined,
  startDateIsEmpty: params.get(FILTER_URL_KEYS.startDateEmpty) === "empty" || undefined,
  startDateIsNotEmpty: params.get(FILTER_URL_KEYS.startDateEmpty) === "not_empty" || undefined,
  targetDate: params.get(FILTER_URL_KEYS.targetDate) || undefined,
  targetDateFrom: params.get(FILTER_URL_KEYS.targetDateFrom) || undefined,
  targetDateTo: params.get(FILTER_URL_KEYS.targetDateTo) || undefined,
  targetDateIsEmpty: params.get(FILTER_URL_KEYS.targetDateEmpty) === "empty" || undefined,
  targetDateIsNotEmpty: params.get(FILTER_URL_KEYS.targetDateEmpty) === "not_empty" || undefined,
});

const pushCondition = (
  conditions: TProjectRequirementFilterExpressionData[],
  property: TProjectRequirementFilterProperty,
  operator: string,
  value: string | boolean
) => {
  conditions.push({ [`${property}__${operator}`]: value });
};

export const listQueryToExpression = (query: TProjectRequirementListQuery): TProjectRequirementFilterExpression => {
  const conditions: TProjectRequirementFilterExpressionData[] = [];

  if (query.titleIsEmpty) pushCondition(conditions, "title", NULL_OPERATOR.IS_EMPTY, true);
  else if (query.titleIsNotEmpty) pushCondition(conditions, "title", NULL_OPERATOR.IS_NOT_EMPTY, true);
  else if (query.title) pushCondition(conditions, "title", EXTENDED_EQUALITY_OPERATOR.CONTAINS, query.title);
  if (query.titleNotContains)
    pushCondition(conditions, "title", EXTENDED_EQUALITY_OPERATOR.NOT_CONTAINS, query.titleNotContains);

  if (query.status) pushCondition(conditions, "status", COLLECTION_OPERATOR.IN, query.status);
  if (query.statusNotIn) pushCondition(conditions, "status", COLLECTION_OPERATOR.NOT_IN, query.statusNotIn);
  if (query.approvalState) pushCondition(conditions, "approval", COLLECTION_OPERATOR.IN, query.approvalState);
  if (query.approvalStateNotIn)
    pushCondition(conditions, "approval", COLLECTION_OPERATOR.NOT_IN, query.approvalStateNotIn);
  if (query.priority) pushCondition(conditions, "priority", COLLECTION_OPERATOR.IN, query.priority);
  if (query.priorityNotIn) pushCondition(conditions, "priority", COLLECTION_OPERATOR.NOT_IN, query.priorityNotIn);
  if (query.assigneeId) pushCondition(conditions, "assignee", COLLECTION_OPERATOR.IN, query.assigneeId);
  if (query.assigneeIdNotIn) pushCondition(conditions, "assignee", COLLECTION_OPERATOR.NOT_IN, query.assigneeIdNotIn);
  if (query.requirementTypeId)
    pushCondition(conditions, "requirement_type", COLLECTION_OPERATOR.IN, query.requirementTypeId);
  if (query.requirementTypeIdNotIn)
    pushCondition(conditions, "requirement_type", COLLECTION_OPERATOR.NOT_IN, query.requirementTypeIdNotIn);

  if (query.startDateIsEmpty) pushCondition(conditions, "start_date", NULL_OPERATOR.IS_EMPTY, true);
  else if (query.startDateIsNotEmpty) pushCondition(conditions, "start_date", NULL_OPERATOR.IS_NOT_EMPTY, true);
  else if (query.startDateFrom && query.startDateTo) {
    pushCondition(conditions, "start_date", COMPARISON_OPERATOR.RANGE, `${query.startDateFrom},${query.startDateTo}`);
  } else if (query.startDate) {
    pushCondition(conditions, "start_date", EQUALITY_OPERATOR.EXACT, query.startDate);
  }

  if (query.targetDateIsEmpty) pushCondition(conditions, "target_date", NULL_OPERATOR.IS_EMPTY, true);
  else if (query.targetDateIsNotEmpty) pushCondition(conditions, "target_date", NULL_OPERATOR.IS_NOT_EMPTY, true);
  else if (query.targetDateFrom && query.targetDateTo) {
    pushCondition(
      conditions,
      "target_date",
      COMPARISON_OPERATOR.RANGE,
      `${query.targetDateFrom},${query.targetDateTo}`
    );
  } else if (query.targetDate) {
    pushCondition(conditions, "target_date", EQUALITY_OPERATOR.EXACT, query.targetDate);
  }

  if (conditions.length === 0) return {};
  if (conditions.length === 1) return conditions[0] as TProjectRequirementFilterExpression;
  return { [LOGICAL_OPERATOR.AND]: conditions };
};

export const applyListQueryToSearchParams = (params: URLSearchParams, query: TProjectRequirementListQuery) => {
  const setOrDelete = (key: string, value?: string) => {
    if (value) params.set(key, value);
    else params.delete(key);
  };

  setOrDelete(FILTER_URL_KEYS.status, query.status);
  setOrDelete(FILTER_URL_KEYS.statusNotIn, query.statusNotIn);
  setOrDelete(FILTER_URL_KEYS.type, query.requirementTypeId);
  setOrDelete(FILTER_URL_KEYS.typeNotIn, query.requirementTypeIdNotIn);
  setOrDelete(FILTER_URL_KEYS.approval, query.approvalState);
  setOrDelete(FILTER_URL_KEYS.approvalNotIn, query.approvalStateNotIn);
  setOrDelete(FILTER_URL_KEYS.priority, query.priority);
  setOrDelete(FILTER_URL_KEYS.priorityNotIn, query.priorityNotIn);
  setOrDelete(FILTER_URL_KEYS.assignee, query.assigneeId);
  setOrDelete(FILTER_URL_KEYS.assigneeNotIn, query.assigneeIdNotIn);
  setOrDelete(FILTER_URL_KEYS.title, query.title);
  setOrDelete(FILTER_URL_KEYS.titleNotContains, query.titleNotContains);
  setOrDelete(
    FILTER_URL_KEYS.titleEmpty,
    query.titleIsEmpty ? "empty" : query.titleIsNotEmpty ? "not_empty" : undefined
  );
  setOrDelete(FILTER_URL_KEYS.startDate, query.startDate);
  setOrDelete(FILTER_URL_KEYS.startDateFrom, query.startDateFrom);
  setOrDelete(FILTER_URL_KEYS.startDateTo, query.startDateTo);
  setOrDelete(
    FILTER_URL_KEYS.startDateEmpty,
    query.startDateIsEmpty ? "empty" : query.startDateIsNotEmpty ? "not_empty" : undefined
  );
  setOrDelete(FILTER_URL_KEYS.targetDate, query.targetDate);
  setOrDelete(FILTER_URL_KEYS.targetDateFrom, query.targetDateFrom);
  setOrDelete(FILTER_URL_KEYS.targetDateTo, query.targetDateTo);
  setOrDelete(
    FILTER_URL_KEYS.targetDateEmpty,
    query.targetDateIsEmpty ? "empty" : query.targetDateIsNotEmpty ? "not_empty" : undefined
  );
};

export const serializeListQuery = (query: TProjectRequirementListQuery) =>
  [
    query.status,
    query.statusNotIn,
    query.requirementTypeId,
    query.requirementTypeIdNotIn,
    query.approvalState,
    query.approvalStateNotIn,
    query.priority,
    query.priorityNotIn,
    query.assigneeId,
    query.assigneeIdNotIn,
    query.title,
    query.titleNotContains,
    query.titleIsEmpty ? "1" : "",
    query.titleIsNotEmpty ? "1" : "",
    query.startDate,
    query.startDateFrom,
    query.startDateTo,
    query.startDateIsEmpty ? "1" : "",
    query.startDateIsNotEmpty ? "1" : "",
    query.targetDate,
    query.targetDateFrom,
    query.targetDateTo,
    query.targetDateIsEmpty ? "1" : "",
    query.targetDateIsNotEmpty ? "1" : "",
  ].join("|");

export const countListQueryFields = (query: TProjectRequirementListQuery) =>
  Object.values(query).filter((value) => Boolean(value)).length;
