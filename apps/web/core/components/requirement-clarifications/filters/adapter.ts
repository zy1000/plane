import { isEmpty } from "lodash-es";
import { FilterAdapter } from "@plane/shared-state";
import type { SingleOrArray, TFilterExpression, TFilterValue, TSupportedOperators } from "@plane/types";
import { LOGICAL_OPERATOR, MULTI_VALUE_OPERATORS } from "@plane/types";
import { createAndGroupNode, createConditionNode, isAndGroupNode, isConditionNode } from "@plane/utils";
import type {
  TClarificationFilterConditionData,
  TClarificationFilterExpression,
  TClarificationFilterExpressionData,
  TClarificationFilterProperty,
} from "./types";
import { CLARIFICATION_FILTER_PROPERTY_KEYS } from "./types";

type TProperty = TClarificationFilterProperty;

class ClarificationFiltersAdapter extends FilterAdapter<TProperty, TClarificationFilterExpression> {
  toInternal(externalFilter: TClarificationFilterExpression): TFilterExpression<TProperty> | null {
    if (!externalFilter || isEmpty(externalFilter)) return null;
    try {
      return this._toInternal(externalFilter);
    } catch {
      return null;
    }
  }

  toExternal(internalFilter: TFilterExpression<TProperty> | null): TClarificationFilterExpression {
    if (!internalFilter) return {};
    try {
      return this._toExternal(internalFilter);
    } catch {
      return {};
    }
  }

  private _toInternal(expression: TClarificationFilterExpressionData): TFilterExpression<TProperty> {
    if (!expression || isEmpty(expression)) throw new Error("Empty filter");
    if (this._isConditionData(expression)) {
      const [property, operator, value] = this._extractCondition(expression);
      return createConditionNode({ property, operator, value });
    }
    if (LOGICAL_OPERATOR.AND in expression) {
      const children = (expression as { [LOGICAL_OPERATOR.AND]: TClarificationFilterExpressionData[] })[
        LOGICAL_OPERATOR.AND
      ];
      if (!Array.isArray(children) || children.length === 0) throw new Error("Empty AND");
      return createAndGroupNode(children.map((child) => this._toInternal(child)));
    }
    throw new Error("Unknown filter");
  }

  private _toExternal(expression: TFilterExpression<TProperty>): TClarificationFilterExpressionData {
    if (isConditionNode(expression)) {
      const value = Array.isArray(expression.value) ? expression.value.join(",") : expression.value;
      return { [`${expression.property}__${expression.operator}`]: value as string | boolean | number };
    }
    if (isAndGroupNode(expression)) {
      return { [LOGICAL_OPERATOR.AND]: expression.children.map((child) => this._toExternal(child)) };
    }
    throw new Error("Unknown node");
  }

  private _splitKey(key: string): [string, string] | null {
    const index = key.lastIndexOf("__");
    if (index <= 0 || index === key.length - 2) return null;
    return [key.substring(0, index), key.substring(index + 2)];
  }

  private _isConditionData(data: unknown): data is TClarificationFilterConditionData {
    if (!data || typeof data !== "object" || isEmpty(data)) return false;
    const keys = Object.keys(data);
    if (keys.includes(LOGICAL_OPERATOR.AND)) return false;
    return keys.every((key) => {
      const parts = this._splitKey(key);
      if (!parts) return false;
      return (CLARIFICATION_FILTER_PROPERTY_KEYS as readonly string[]).includes(parts[0]);
    });
  }

  private _extractCondition(
    data: TClarificationFilterConditionData
  ): [TProperty, TSupportedOperators, SingleOrArray<TFilterValue>] {
    const keys = Object.keys(data);
    const [property, operator] = this._splitKey(keys[0])!;
    const rawValue = data[keys[0] as keyof TClarificationFilterConditionData] as TFilterValue;
    const value =
      MULTI_VALUE_OPERATORS.includes(operator as TSupportedOperators) && typeof rawValue === "string"
        ? this._splitValue(rawValue)
        : rawValue;
    return [property as TProperty, operator as TSupportedOperators, value];
  }

  private _splitValue(value: string): SingleOrArray<TFilterValue> {
    if (!value.includes(",")) return value;
    const parts = value
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    return parts.length === 1 ? parts[0] : parts;
  }
}

export const clarificationFiltersAdapter = new ClarificationFiltersAdapter();
