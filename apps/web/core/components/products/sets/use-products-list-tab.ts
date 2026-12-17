import { useParams, useSearchParams } from "react-router";
import { useWorkspace } from "@/hooks/store/use-workspace";

const ACTIVE_SETS_TAB_ID = "all";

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
 *    避免首帧先渲染「产品集」再异步跳转到「全部产品」造成画面闪跳。
 */
export const useIsProductSetsTab = () => {
  const { workspaceSlug } = useParams();
  const [searchParams] = useSearchParams();
  const { getProjectNavigationPreferences } = useWorkspace();

  const tab = searchParams.get("tab");
  if (tab === "products") return false;
  if (tab === "sets") return true;

  if (searchParams.has("view")) return false;

  const slug = workspaceSlug ?? "";
  const defaultViewId = slug
    ? getProjectNavigationPreferences(slug)?.preferences?.views?.products?.default_view_id
    : null;
  if (defaultViewId) {
    return defaultViewId === ACTIVE_SETS_TAB_ID;
  }

  const stored = readStoredActiveProductTab(slug);
  if (stored && stored !== ACTIVE_SETS_TAB_ID) {
    return false;
  }

  return true;
};
