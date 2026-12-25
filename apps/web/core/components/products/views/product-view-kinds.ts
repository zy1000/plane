import type { TInPageView } from "@/components/views/in-page";

/**
 * 产品管理页里并排的两类视图：产品集 / 全部产品。
 * 分类落在视图的 `display_properties.kind` 里（`sets` 表示产品集视图；没有该键的老视图默认归「全部产品」）。
 */
export type TProductViewKind = "sets" | "products";

export const PRODUCT_VIEW_KIND_SETS: TProductViewKind = "sets";
export const PRODUCT_VIEW_KIND_PRODUCTS: TProductViewKind = "products";

export const getProductViewKind = (view: Pick<TInPageView, "display_properties">): TProductViewKind => {
  const kind = (view.display_properties as { kind?: string } | null | undefined)?.kind;
  return kind === PRODUCT_VIEW_KIND_SETS ? PRODUCT_VIEW_KIND_SETS : PRODUCT_VIEW_KIND_PRODUCTS;
};

const getActiveKindStorageKey = (workspaceSlug: string) =>
  `plane:view-tabs:ws:${workspaceSlug}:products:active-kind`;

export const readStoredProductActiveKind = (workspaceSlug: string): TProductViewKind | null => {
  if (typeof window === "undefined" || !workspaceSlug) return null;
  try {
    const value = window.localStorage.getItem(getActiveKindStorageKey(workspaceSlug));
    if (value === PRODUCT_VIEW_KIND_SETS || value === PRODUCT_VIEW_KIND_PRODUCTS) return value;
    return null;
  } catch {
    return null;
  }
};

export const writeStoredProductActiveKind = (workspaceSlug: string, kind: TProductViewKind) => {
  if (typeof window === "undefined" || !workspaceSlug) return;
  try {
    window.localStorage.setItem(getActiveKindStorageKey(workspaceSlug), kind);
  } catch {
    // 隐私模式等场景忽略写入失败
  }
};
