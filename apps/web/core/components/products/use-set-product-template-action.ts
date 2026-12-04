import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router";
import { useOptionalProductsContext } from "./context";
import { buildProductSettingsPath } from "./settings/navigation";

/**
 * 导入弹窗空态里「设置产品模板」按钮的去处：产品集打开产品集编辑弹窗（产品集详情页挂着它），
 * 普通产品去产品设置页（带 returnTo，存完能回来）。
 */
export const useSetProductTemplateAction = (workspaceSlug: string | undefined, productId: string | undefined) => {
  const context = useOptionalProductsContext();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();

  return useCallback(() => {
    if (!workspaceSlug || !productId) return;
    const productSet = context?.sets.productSets.find((item) => item.id === productId);
    if (productSet) {
      context?.openProductSetModal(productSet);
      return;
    }
    navigate(buildProductSettingsPath({ currentPath: `${pathname}${search}`, productId, workspaceSlug }));
  }, [context, navigate, pathname, productId, search, workspaceSlug]);
};
