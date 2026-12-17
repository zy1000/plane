import type { TProduct } from "@plane/types";

export type TProductOrderByKey =
  | "created_at"
  | "updated_at"
  | "name"
  | "start_date"
  | "o_phase_close_date"
  | "v_phase_close_date";

export type TProductOrderByOptions = TProductOrderByKey | `-${TProductOrderByKey}`;

export const DEFAULT_PRODUCT_ORDER_BY: TProductOrderByOptions = "-created_at";

const I18N = "workspace_products.sort";

export const PRODUCT_ORDER_BY_OPTIONS: {
  key: TProductOrderByKey;
  i18n_label: string;
  defaultDirection: "asc" | "desc";
}[] = [
  { key: "created_at", i18n_label: `${I18N}.created_at`, defaultDirection: "desc" },
  { key: "updated_at", i18n_label: `${I18N}.updated_at`, defaultDirection: "desc" },
  { key: "name", i18n_label: `${I18N}.name`, defaultDirection: "asc" },
  { key: "start_date", i18n_label: `${I18N}.start_date`, defaultDirection: "asc" },
  { key: "o_phase_close_date", i18n_label: `${I18N}.o_phase_close_date`, defaultDirection: "asc" },
  { key: "v_phase_close_date", i18n_label: `${I18N}.v_phase_close_date`, defaultDirection: "asc" },
];

export const PRODUCT_SORTABLE_COLUMN_KEYS = new Set<string>([
  "start_date",
  "o_phase_close_date",
  "v_phase_close_date",
  "created_at",
  "updated_at",
]);

export const toProductOrderBy = (key: TProductOrderByKey, direction: "asc" | "desc"): TProductOrderByOptions =>
  (direction === "desc" ? `-${key}` : key) as TProductOrderByOptions;

export const parseProductOrderBy = (orderBy: TProductOrderByOptions | undefined) => {
  const value = orderBy ?? DEFAULT_PRODUCT_ORDER_BY;
  const isDescending = value.startsWith("-");
  const key = (isDescending ? value.slice(1) : value) as TProductOrderByKey;
  return { key, direction: isDescending ? ("desc" as const) : ("asc" as const) };
};

export const getDefaultProductOrderDirection = (key: TProductOrderByKey): "asc" | "desc" =>
  PRODUCT_ORDER_BY_OPTIONS.find((option) => option.key === key)?.defaultDirection ?? "asc";

const VALID_KEYS = new Set<string>(PRODUCT_ORDER_BY_OPTIONS.map((item) => item.key));

export const isValidProductOrderBy = (value: unknown): value is TProductOrderByOptions => {
  if (typeof value !== "string" || !value) return false;
  return VALID_KEYS.has(value.startsWith("-") ? value.slice(1) : value);
};

const ZH_COLLATOR = new Intl.Collator("zh-CN");

/** 客户端按选定字段排序；日期缺失项统一排在末尾 */
export const orderProducts = (
  products: TProduct[],
  orderBy: TProductOrderByOptions | undefined
): TProduct[] => {
  if (products.length <= 1) return products;
  const { key, direction } = parseProductOrderBy(orderBy);
  const factor = direction === "desc" ? -1 : 1;

  if (key === "name") {
    return [...products].sort((a, b) => ZH_COLLATOR.compare(a.name, b.name) * factor);
  }

  return [...products].sort((a, b) => {
    const rawA = a[key] ?? "";
    const rawB = b[key] ?? "";
    if (!rawA && !rawB) return 0;
    if (!rawA) return 1;
    if (!rawB) return -1;
    return (rawA < rawB ? -1 : rawA > rawB ? 1 : 0) * factor;
  });
};
