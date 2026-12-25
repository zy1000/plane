import type { TProductSet } from "@plane/types";

export type TProductSetOrderByKey =
  | "created_at"
  | "updated_at"
  | "name"
  | "requirements"
  | "cases"
  | "open_defects";

export type TProductSetOrderByOptions = TProductSetOrderByKey | `-${TProductSetOrderByKey}`;

export const DEFAULT_PRODUCT_SET_ORDER_BY: TProductSetOrderByOptions = "-created_at";

const SET_I18N = "workspace_product_sets.fields";

export const PRODUCT_SET_ORDER_BY_OPTIONS: {
  key: TProductSetOrderByKey;
  i18n_label: string;
  defaultDirection: "asc" | "desc";
}[] = [
  { key: "created_at", i18n_label: `${SET_I18N}.created_at`, defaultDirection: "desc" },
  { key: "updated_at", i18n_label: `${SET_I18N}.updated_at`, defaultDirection: "desc" },
  { key: "name", i18n_label: `${SET_I18N}.name`, defaultDirection: "asc" },
  { key: "requirements", i18n_label: `${SET_I18N}.requirements`, defaultDirection: "desc" },
  { key: "cases", i18n_label: `${SET_I18N}.cases`, defaultDirection: "desc" },
  { key: "open_defects", i18n_label: `${SET_I18N}.open_defects`, defaultDirection: "desc" },
];

export const PRODUCT_SET_SORTABLE_COLUMN_KEYS = new Set<string>([
  "requirements",
  "cases",
  "open_defects",
  "created_at",
  "updated_at",
]);

export const toProductSetOrderBy = (
  key: TProductSetOrderByKey,
  direction: "asc" | "desc"
): TProductSetOrderByOptions => (direction === "desc" ? `-${key}` : key) as TProductSetOrderByOptions;

export const parseProductSetOrderBy = (orderBy: TProductSetOrderByOptions | undefined) => {
  const value = orderBy ?? DEFAULT_PRODUCT_SET_ORDER_BY;
  const isDescending = value.startsWith("-");
  const key = (isDescending ? value.slice(1) : value) as TProductSetOrderByKey;
  return { key, direction: isDescending ? ("desc" as const) : ("asc" as const) };
};

export const getDefaultProductSetOrderDirection = (key: TProductSetOrderByKey): "asc" | "desc" =>
  PRODUCT_SET_ORDER_BY_OPTIONS.find((option) => option.key === key)?.defaultDirection ?? "desc";

const VALID_KEYS = new Set<string>(PRODUCT_SET_ORDER_BY_OPTIONS.map((item) => item.key));

export const isValidProductSetOrderBy = (value: unknown): value is TProductSetOrderByOptions => {
  if (typeof value !== "string" || !value) return false;
  return VALID_KEYS.has(value.startsWith("-") ? value.slice(1) : value);
};

const ZH_COLLATOR = new Intl.Collator("zh-CN");

const COUNT_FIELD_BY_KEY: Partial<Record<TProductSetOrderByKey, "requirement_count" | "case_count" | "open_defect_count">> = {
  requirements: "requirement_count",
  cases: "case_count",
  open_defects: "open_defect_count",
};

/** 客户端按选定字段排序产品集列表 */
export const orderProductSets = (
  productSets: TProductSet[],
  orderBy: TProductSetOrderByOptions | undefined
): TProductSet[] => {
  if (productSets.length <= 1) return productSets;
  const { key, direction } = parseProductSetOrderBy(orderBy);
  const factor = direction === "desc" ? -1 : 1;

  if (key === "name") {
    return [...productSets].sort((a, b) => ZH_COLLATOR.compare(a.name, b.name) * factor);
  }

  const countField = COUNT_FIELD_BY_KEY[key];
  if (countField) {
    return [...productSets].sort((a, b) => ((a[countField] ?? 0) - (b[countField] ?? 0)) * factor);
  }

  const dateKey = key as "created_at" | "updated_at";
  return [...productSets].sort((a, b) => {
    const rawA = a[dateKey] ?? "";
    const rawB = b[dateKey] ?? "";
    if (!rawA && !rawB) return 0;
    if (!rawA) return 1;
    if (!rawB) return -1;
    return (rawA < rawB ? -1 : rawA > rawB ? 1 : 0) * factor;
  });
};
