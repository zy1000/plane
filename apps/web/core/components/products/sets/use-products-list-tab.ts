import { useParams, useSearchParams } from "react-router";
import { useGlobalView } from "@/hooks/store/use-global-view";
import { useWorkspace } from "@/hooks/store/use-workspace";
import {
  getProductViewKind,
  PRODUCT_VIEW_KIND_PRODUCTS,
  PRODUCT_VIEW_KIND_SETS,
  readStoredProductActiveKind,
} from "../views/product-view-kinds";

const ACTIVE_SETS_TAB_ID = "all";
const ACTIVE_PRODUCTS_TAB_ID = "kind:products";

const readStoredActiveProductTab = (workspaceSlug: string): string | null => {
  if (typeof window === "undefined" || !workspaceSlug) return null;
  try {
    return window.localStorage.getItem(`plane:view-tabs:ws:${workspaceSlug}:products:active`);
  } catch {
    return null;
  }
};

/**
 * 产品管理列表页当前是否展示「产品集」页签：
 * 1. URL 显式带了 `?tab=products` 或 `?tab=sets` 时直接以 URL 为准；
 * 2. URL 未带 `tab`（如从侧边栏进入 `/:slug/products`）时，同步按 `?view=` > 默认视图偏好 > 上次停留记录判定，
 *    支持同时识别「产品集」与「全部产品」两类自定义视图，避免首帧闪跳。
 */
export const useIsProductSetsTab = () => {
  const { workspaceSlug } = useParams();
  const [searchParams] = useSearchParams();
  const { getProjectNavigationPreferences } = useWorkspace();
  const { getViewDetailsById } = useGlobalView();

  const tab = searchParams.get("tab");
  if (tab === "products") return false;
  if (tab === "sets") return true;

  const slug = workspaceSlug ?? "";
  const storedKind = readStoredProductActiveKind(slug);

  const resolveTabId = (tabId: string): boolean => {
    if (tabId === ACTIVE_SETS_TAB_ID) return true;
    if (tabId === ACTIVE_PRODUCTS_TAB_ID) return false;
    const view = getViewDetailsById(tabId);
    if (view) return getProductViewKind(view) === PRODUCT_VIEW_KIND_SETS;
    return storedKind !== PRODUCT_VIEW_KIND_PRODUCTS;
  };

  const requestedViewId = searchParams.get("view");
  if (requestedViewId) {
    return resolveTabId(requestedViewId);
  }

  const defaultViewId = slug
    ? getProjectNavigationPreferences(slug)?.preferences?.views?.products?.default_view_id
    : null;
  if (defaultViewId) {
    return resolveTabId(defaultViewId);
  }

  const stored = readStoredActiveProductTab(slug);
  if (stored) {
    return resolveTabId(stored);
  }

  return true;
};
