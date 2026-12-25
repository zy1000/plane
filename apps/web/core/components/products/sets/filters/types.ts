import type { CompleteOrEmpty, TSupportedOperators } from "@plane/types";
import { LOGICAL_OPERATOR } from "@plane/types";

/** 产品集列表富筛选可用的属性；值的匹配规则见 `match-product-set.ts` */
export type TProductSetFilterProperty =
  | "product_template"
  | "code"
  | "owner"
  | "created_by"
  | "updated_by"
  | "created_at"
  | "updated_at";

export const PRODUCT_SET_FILTER_PROPERTY_KEYS = [
  "product_template",
  "code",
  "owner",
  "created_by",
  "updated_by",
  "created_at",
  "updated_at",
] as const satisfies readonly TProductSetFilterProperty[];

/** 人员筛选里的「我」：存成占位值，匹配时换成当前用户 */
export const PRODUCT_SET_FILTER_ME = "__me__";
/** 「未设置」：字段为空的那一类 */
export const PRODUCT_SET_FILTER_NONE = "__none__";

export type TProductSetFilterConditionKey = `${TProductSetFilterProperty}__${TSupportedOperators}`;

export type TProductSetFilterConditionData = Partial<{
  [K in TProductSetFilterConditionKey]: string | boolean | number;
}>;

export type TProductSetFilterAndGroup = {
  [LOGICAL_OPERATOR.AND]: TProductSetFilterExpressionData[];
};

export type TProductSetFilterExpressionData = TProductSetFilterConditionData | TProductSetFilterAndGroup;

/** localStorage / 视图里存的扁平结构 */
export type TProductSetFilterExpression = CompleteOrEmpty<TProductSetFilterExpressionData>;
