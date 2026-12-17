import { useCallback, useEffect, useState } from "react";
import type { TCreateProductPayload, TProduct, TUpdateProductPayload } from "@plane/types";
import { ProductService } from "@/services/product.service";

const productService = new ProductService();

const inFlightBySlug = new Map<string, Promise<TProduct[]>>();
const cachedProductsBySlug = new Map<string, TProduct[]>();

/** 同一工作区的列表请求还没回来时复用它：开发模式下 effect 执行两遍、多处同时调用都只发一次 */
const listProducts = (workspaceSlug: string) => {
  const pending = inFlightBySlug.get(workspaceSlug);
  if (pending) return pending;
  const request = productService.list(workspaceSlug).finally(() => inFlightBySlug.delete(workspaceSlug));
  inFlightBySlug.set(workspaceSlug, request);
  return request;
};

const upsertProduct = (products: TProduct[], productToUpsert: TProduct) => {
  const productIndex = products.findIndex((product) => product.id === productToUpsert.id);
  if (productIndex === -1) return [productToUpsert, ...products];

  return products.map((product) => (product.id === productToUpsert.id ? productToUpsert : product));
};

const getErrorMessage = (error: unknown) => {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const payload = error as { error?: string; detail?: string };
    return payload.error ?? payload.detail ?? "Unable to load products.";
  }
  return "Unable to load products.";
};

export const useProducts = (workspaceSlug: string | undefined) => {
  const [products, setProducts] = useState<TProduct[]>(() =>
    workspaceSlug ? (cachedProductsBySlug.get(workspaceSlug) ?? []) : []
  );
  const [isLoading, setIsLoading] = useState(
    Boolean(workspaceSlug && !cachedProductsBySlug.has(workspaceSlug))
  );
  const [isDetailLoading, setIsDetailLoading] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailErrorProductId, setDetailErrorProductId] = useState<string | null>(null);

  const commitProducts = useCallback(
    (updater: (current: TProduct[]) => TProduct[]) => {
      setProducts((current) => {
        const next = updater(current);
        if (workspaceSlug) cachedProductsBySlug.set(workspaceSlug, next);
        return next;
      });
    },
    [workspaceSlug]
  );

  const fetchProducts = useCallback(async () => {
    if (!workspaceSlug) return [];
    if (!cachedProductsBySlug.has(workspaceSlug)) {
      setIsLoading(true);
    }
    setError(null);
    try {
      const response = await listProducts(workspaceSlug);
      // 列表接口不含产品集。详情页单独取回的产品集（fetchProduct）要留着，
      // 否则列表晚于详情返回时会把当前产品集冲掉，详情页一直停在加载态
      commitProducts((current) => [...current.filter((product) => product.is_set), ...response]);
      return response;
    } catch (requestError) {
      setError(getErrorMessage(requestError));
      throw requestError;
    } finally {
      setIsLoading(false);
    }
  }, [commitProducts, workspaceSlug]);

  useEffect(() => {
    if (workspaceSlug && cachedProductsBySlug.has(workspaceSlug)) {
      setProducts(cachedProductsBySlug.get(workspaceSlug) ?? []);
      setIsLoading(false);
    }
    void fetchProducts().catch(() => undefined);
  }, [fetchProducts, workspaceSlug]);

  const fetchProduct = useCallback(
    async (productId: string) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsDetailLoading(true);
      setDetailError(null);
      setDetailErrorProductId(null);
      try {
        const response = await productService.retrieve(workspaceSlug, productId);
        commitProducts((current) => upsertProduct(current, response));
        return response;
      } catch (requestError) {
        setDetailError(getErrorMessage(requestError));
        setDetailErrorProductId(productId);
        throw requestError;
      } finally {
        setIsDetailLoading(false);
      }
    },
    [commitProducts, workspaceSlug]
  );

  const createProduct = useCallback(
    async (payload: TCreateProductPayload) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsMutating(true);
      try {
        const response = await productService.create(workspaceSlug, payload);
        commitProducts((current) => [response, ...current.filter((product) => product.id !== response.id)]);
        return response;
      } finally {
        setIsMutating(false);
      }
    },
    [commitProducts, workspaceSlug]
  );

  const updateProduct = useCallback(
    async (productId: string, payload: TUpdateProductPayload) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsMutating(true);
      try {
        const response = await productService.update(workspaceSlug, productId, payload);
        commitProducts((current) => upsertProduct(current, response));
        return response;
      } finally {
        setIsMutating(false);
      }
    },
    [commitProducts, workspaceSlug]
  );

  const deleteProduct = useCallback(
    async (productId: string) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      setIsMutating(true);
      try {
        await productService.deleteProduct(workspaceSlug, productId);
        commitProducts((current) => current.filter((product) => product.id !== productId));
        setDetailError(null);
        setDetailErrorProductId(null);
      } finally {
        setIsMutating(false);
      }
    },
    [commitProducts, workspaceSlug]
  );

  return {
    products,
    isLoading,
    isDetailLoading,
    isMutating,
    error,
    detailError,
    detailErrorProductId,
    fetchProducts,
    fetchProduct,
    createProduct,
    updateProduct,
    deleteProduct,
  };
};
