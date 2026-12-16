import { useCallback } from "react";
import useSWR from "swr";
import type { TProductSet, TProductSetPayload } from "@plane/types";
import { ProductSetService } from "@/services/product-set.service";

const productSetService = new ProductSetService();

const EMPTY_PRODUCT_SETS: TProductSet[] = [];

export const getProductSetsKey = (workspaceSlug: string) => `product-sets-${workspaceSlug}`;

/** 后端的业务拒绝：{ error, code, ... } 或序列化器的 { 字段: [错误码] } */
export type TProductSetRequestError = { error?: string; code?: string } & Record<string, unknown>;

/**
 * 产品集列表 + 增删改。汇总数字（集内产品、需求数…）只有列表接口给，所以每次写操作后整份重拉，
 * 不在本地拼；产品集数量少，重拉一次的代价可以忽略。
 */
export const useProductSets = (workspaceSlug: string | undefined) => {
  const { data, error, isLoading, mutate } = useSWR(
    workspaceSlug ? getProductSetsKey(workspaceSlug) : null,
    workspaceSlug
      ? async () => {
          try {
            return await productSetService.list(workspaceSlug);
          } catch (requestError) {
            throw requestError ?? new Error("Unable to load product sets.");
          }
        }
      : null,
    { revalidateOnFocus: false }
  );

  const productSets = data ?? EMPTY_PRODUCT_SETS;

  const fetchProductSets = useCallback(async () => (await mutate()) ?? EMPTY_PRODUCT_SETS, [mutate]);

  const createProductSet = useCallback(
    async (payload: TProductSetPayload) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      const created = await productSetService.create(workspaceSlug, payload);
      await mutate();
      return created;
    },
    [mutate, workspaceSlug]
  );

  const updateProductSet = useCallback(
    async (productSetId: string, payload: Partial<TProductSetPayload>) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      await productSetService.update(workspaceSlug, productSetId, payload);
      await mutate();
    },
    [mutate, workspaceSlug]
  );

  const deleteProductSet = useCallback(
    async (productSetId: string) => {
      if (!workspaceSlug) throw new Error("Workspace is required.");
      await productSetService.remove(workspaceSlug, productSetId);
      await mutate(
        (current) => (current ?? EMPTY_PRODUCT_SETS).filter((productSet) => productSet.id !== productSetId),
        { revalidate: false }
      );
    },
    [mutate, workspaceSlug]
  );

  return {
    productSets,
    isLoading,
    hasError: Boolean(error),
    fetchProductSets,
    createProductSet,
    updateProductSet,
    deleteProductSet,
  };
};
