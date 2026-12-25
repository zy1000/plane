import { isEmpty } from "lodash-es";
import { FilterAdapter } from "@plane/shared-state";
import type { SingleOrArray, TFilterExpression, TFilterValue, TSupportedOperators } from "@plane/types";
import { LOGICAL_OPERATOR, MULTI_VALUE_OPERATORS } from "@plane/types";
import {
  createAndGroupNode,
  createConditionNode,
  isAndGroupNode,
  isConditionNode,
  isNoValueOperator,
} from "@plane/utils";
import type {
  TProductSetFilterConditionData,
  TProductSetFilterExpression,
  TProductSetFilterExpressionData,
  TProductSetFilterProperty,
} from "./types";
import { PRODUCT_SET_FILTER_PROPERTY_KEYS } from "./types";

/**
 * 产品集筛选行内部表达式树 ⇄ 本地存储 / 视图快照里的扁平对象。
 */
class ProductSetFiltersAdapter extends FilterAdapter<TProductSetFilterProperty, TProductSetFilterExpression> {
  toInternal(externalFilter: TProductSetFilterExpression): TFilterExpression<TProductSetFilterProperty> | null {
    if (!externalFilter || isEmpty(externalFilter)) return null;
    try {
      return this._toInternal(externalFilter);
    } catch (error) {
      console.error("Failed to convert product set filter to internal:", error);
      return null;
    }
  }

  toExternal(internalFilter: TFilterExpression<TProductSetFilterProperty> | null): TProductSetFilterExpression {
    if (!internalFilter) return {};
    try {
      return this._toExternal(internalFilter);
    } catch (error) {
      console.error("Failed to convert product set filter to external:", error);
      return {};
    }
  }

  private _toInternal(expression: TProductSetFilterExpressionData): TFilterExpression<TProductSetFilterProperty> {
    if (!expression || isEmpty(expression)) throw new Error("Empty product set filter expression");

    if (this._isConditionData(expression)) {
      const [property, operator, value] = this._extractCondition(expression);
      return createConditionNode({ property, operator, value });
    }

    if (LOGICAL_OPERATOR.AND in expression) {
      const children = (expression as { [LOGICAL_OPERATOR.AND]: TProductSetFilterExpressionData[] })[
        LOGICAL_OPERATOR.AND
      ];
      if (!Array.isArray(children) || children.length === 0) throw new Error("AND group must not be empty");
      return createAndGroupNode(children.map((child) => this._toInternal(child)));
    }

    throw new Error(`Unknown product set filter keys [${Object.keys(expression).join(", ")}]`);
  }

  private _toExternal(expression: TFilterExpression<TProductSetFilterProperty>): TProductSetFilterExpressionData {
    if (isConditionNode(expression)) {
      const value = isNoValueOperator(expression.operator)
        ? true
        : Array.isArray(expression.value)
          ? expression.value.join(",")
          : expression.value;
      return { [`${expression.property}__${expression.operator}`]: value as string | boolean | number };
    }
    if (isAndGroupNode(expression)) {
      return { [LOGICAL_OPERATOR.AND]: expression.children.map((child) => this._toExternal(child)) };
    }
    throw new Error("Unknown product set filter node");
  }

  private _splitKey(key: string): [string, string] | null {
    const index = key.lastIndexOf("__");
    if (index <= 0 || index === key.length - 2) return null;
    return [key.substring(0, index), key.substring(index + 2)];
  }

  private _isConditionData(data: unknown): data is TProductSetFilterConditionData {
    if (!data || typeof data !== "object" || isEmpty(data)) return false;
    const keys = Object.keys(data);
    if (keys.includes(LOGICAL_OPERATOR.AND)) return false;
    return keys.every((key) => {
      const parts = this._splitKey(key);
      return Boolean(parts) && PRODUCT_SET_FILTER_PROPERTY_KEYS.includes(parts![0] as TProductSetFilterProperty);
    });
  }

  private _extractCondition(
    data: TProductSetFilterConditionData
  ): [TProductSetFilterProperty, TSupportedOperators, SingleOrArray<TFilterValue>] {
    const keys = Object.keys(data);
    if (keys.length !== 1) throw new Error("Product set filter condition must have exactly one key");
    const [property, rawOperator] = this._splitKey(keys[0])!;
    const operator = rawOperator as TSupportedOperators;
    if (isNoValueOperator(operator)) {
      return [property as TProductSetFilterProperty, operator, undefined as unknown as TFilterValue];
    }
    const rawValue = data[keys[0] as keyof TProductSetFilterConditionData] as TFilterValue;
    const value =
      MULTI_VALUE_OPERATORS.includes(operator) && typeof rawValue === "string"
        ? this._splitValue(rawValue)
        : rawValue;
    return [property as TProductSetFilterProperty, operator, value];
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

export const productSetFiltersAdapter = new ProductSetFiltersAdapter();
