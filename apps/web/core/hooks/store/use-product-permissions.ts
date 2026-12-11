import { useCallback, useMemo } from "react";
import useSWR from "swr";
import { useOptionalProductsContext } from "@/components/products/context";
import { ProductService } from "@/services/product.service";

const productService = new ProductService();
const EMPTY_KEYS: string[] = [];

/**
 * 读取当前用户在指定产品上的有效项目权限键并集（后端按产品所有关联项目实时计算的 my_permission_keys）。
 *
 * 同时兼容两种入口：
 * - 产品入口（挂有 ProductsProvider）：直接复用上下文里已加载的产品对象，不额外发请求；
 * - 项目入口（如 /projects/:projectId/testhub/products/:productId/... 未挂 ProductsProvider）：
 *   通过 SWR 调用 productService.retrieve 拉取，确保与后端并集口径完全一致。
 */
export const useProductPermissions = (workspaceSlug?: string, productId?: string) => {
  const slug = workspaceSlug ? String(workspaceSlug) : "";
  const pid = productId ? String(productId) : "";
  const productsCtx = useOptionalProductsContext();

  const contextProduct = useMemo(
    () => (pid ? productsCtx?.products.find((item) => item.id === pid) : undefined),
    [pid, productsCtx?.products]
  );

  // ProductsProvider 正在拉列表时等它回来，避免并发重复打单条详情接口
  const shouldFetchDirect = Boolean(slug && pid && !contextProduct && (!productsCtx || !productsCtx.isLoading));

  const { data: fetchedProduct, isLoading: isDirectLoading } = useSWR(
    shouldFetchDirect ? ["PRODUCT_PERMISSIONS", slug, pid] : null,
    () => productService.retrieve(slug, pid),
    { revalidateOnFocus: false }
  );

  const product = contextProduct ?? fetchedProduct;
  const permissionKeys = product?.my_permission_keys ?? EMPTY_KEYS;
  const permissionSet = useMemo(() => new Set(permissionKeys), [permissionKeys]);

  const isLoading = Boolean(slug && pid && !product && ((productsCtx && productsCtx.isLoading) || isDirectLoading));
  const fetched = Boolean(product || (!isLoading && slug && pid));

  const hasPermission = useCallback((key: string) => permissionSet.has(key), [permissionSet]);
  const hasAnyPermission = useCallback(
    (keys: readonly string[]) => keys.some((key) => permissionSet.has(key)),
    [permissionSet]
  );

  return {
    product,
    permissionKeys,
    isLoading,
    fetched,
    hasPermission,
    hasAnyPermission,
  };
};
