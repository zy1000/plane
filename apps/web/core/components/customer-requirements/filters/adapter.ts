import { isEmpty } from "lodash-es";
import { FilterAdapter } from "@plane/shared-state";
import type { SingleOrArray, TFilterExpression, TFilterValue, TSupportedOperators } from "@plane/types";
import { LOGICAL_OPERATOR, MULTI_VALUE_OPERATORS } from "@plane/types";
import { createAndGroupNode, createConditionNode, isAndGroupNode, isConditionNode } from "@plane/utils";
import type {
  TCustomerRequirementFilterConditionData,
  TCustomerRequirementFilterExpression,
  TCustomerRequirementFilterExpressionData,
  TCustomerRequirementFilterProperty,
} from "./types";
import { CUSTOMER_REQUIREMENT_FILTER_PROPERTY_KEYS } from "./types";

type TProperty = TCustomerRequirementFilterProperty;

/**
 * 筛选行内部表达式树 ⇄ 视图里存的扁平对象。结构照风险的 adapter，只换了属性键。
 */
class CustomerRequirementFiltersAdapter extends FilterAdapter<TProperty, TCustomerRequirementFilterExpression> {
  toInternal(externalFilter: TCustomerRequirementFilterExpression): TFilterExpression<TProperty> | null {
    if (!externalFilter || isEmpty(externalFilter)) return null;
    try {
      return this._toInternal(externalFilter);
    } catch (error) {
      console.error("Failed to convert customer requirement filter to internal:", error);
      return null;
    }
  }

  toExternal(internalFilter: TFilterExpression<TProperty> | null): TCustomerRequirementFilterExpression {
    if (!internalFilter) return {};
    try {
      return this._toExternal(internalFilter);
    } catch (error) {
      console.error("Failed to convert customer requirement filter to external:", error);
      return {};
    }
  }

  private _toInternal(expression: TCustomerRequirementFilterExpressionData): TFilterExpression<TProperty> {
    if (!expression || isEmpty(expression)) throw new Error("Empty customer requirement filter expression");

    if (this._isConditionData(expression)) {
      const [property, operator, value] = this._extractCondition(expression);
      return createConditionNode({ property, operator, value });
    }

    if (LOGICAL_OPERATOR.AND in expression) {
      const children = (expression as { [LOGICAL_OPERATOR.AND]: TCustomerRequirementFilterExpressionData[] })[
        LOGICAL_OPERATOR.AND
      ];
      if (!Array.isArray(children) || children.length === 0) throw new Error("AND group must not be empty");
      return createAndGroupNode(children.map((child) => this._toInternal(child)));
    }

    throw new Error(`Unknown customer requirement filter keys [${Object.keys(expression).join(", ")}]`);
  }

  private _toExternal(expression: TFilterExpression<TProperty>): TCustomerRequirementFilterExpressionData {
    if (isConditionNode(expression)) {
      const value = Array.isArray(expression.value) ? expression.value.join(",") : expression.value;
      return { [`${expression.property}__${expression.operator}`]: value as string | boolean | number };
    }
    if (isAndGroupNode(expression)) {
      return { [LOGICAL_OPERATOR.AND]: expression.children.map((child) => this._toExternal(child)) };
    }
    throw new Error("Unknown customer requirement filter node");
  }

  private _splitKey(key: string): [string, string] | null {
    const index = key.lastIndexOf("__");
    if (index <= 0 || index === key.length - 2) return null;
    return [key.substring(0, index), key.substring(index + 2)];
  }

  private _isConditionData(data: unknown): data is TCustomerRequirementFilterConditionData {
    if (!data || typeof data !== "object" || isEmpty(data)) return false;
    const keys = Object.keys(data);
    if (keys.includes(LOGICAL_OPERATOR.AND)) return false;
    return keys.every((key) => {
      const parts = this._splitKey(key);
      if (!parts) return false;
      const prop = parts[0];
      return (
        prop.startsWith("cf:") ||
        (CUSTOMER_REQUIREMENT_FILTER_PROPERTY_KEYS as readonly string[]).includes(prop)
      );
    });
  }

  private _extractCondition(
    data: TCustomerRequirementFilterConditionData
  ): [TProperty, TSupportedOperators, SingleOrArray<TFilterValue>] {
    const keys = Object.keys(data);
    if (keys.length !== 1) throw new Error("Customer requirement filter condition must have exactly one key");
    const [property, operator] = this._splitKey(keys[0])!;
    const rawValue = data[keys[0] as keyof TCustomerRequirementFilterConditionData] as TFilterValue;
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

export const customerRequirementFiltersAdapter = new CustomerRequirementFiltersAdapter();
