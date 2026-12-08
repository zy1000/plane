import { useCallback, useEffect, useState } from "react";
import type { TProductCyclesResponse } from "@plane/types";
import { CycleService } from "@/services/cycle.service";

const cycleService = new CycleService();

const getErrorMessage = (error: unknown) => {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const payload = error as { error?: string; detail?: string };
    return payload.error ?? payload.detail ?? "Unable to load cycles.";
  }
  return "Unable to load cycles.";
};

const EMPTY_RESPONSE: TProductCyclesResponse = { linked_project_count: 0, cycles: [] };

/**
 * 关联了本产品的迭代（CycleProduct）。与 useProductReleases 对称。
 *
 * 迭代是项目级资源，这一侧只读：建迭代、改迭代都在项目侧完成。响应里带
 * linked_project_count 用于区分「产品还没关联项目」和「还没有迭代关联本产品」两档空态。
 */
export const useProductCycles = ({
  workspaceSlug,
  productId,
}: {
  workspaceSlug: string | undefined;
  productId: string | undefined;
}) => {
  const [data, setData] = useState<TProductCyclesResponse>(EMPTY_RESPONSE);
  const [isLoading, setIsLoading] = useState(Boolean(workspaceSlug && productId));
  const [error, setError] = useState<string | null>(null);

  const fetchCycles = useCallback(async () => {
    if (!workspaceSlug || !productId) return EMPTY_RESPONSE;
    setIsLoading(true);
    setError(null);
    try {
      const response = await cycleService.getProductCycles(workspaceSlug, productId);
      setData(response ?? EMPTY_RESPONSE);
      return response;
    } catch (requestError) {
      setError(getErrorMessage(requestError));
      throw requestError;
    } finally {
      setIsLoading(false);
    }
  }, [productId, workspaceSlug]);

  useEffect(() => {
    void fetchCycles().catch(() => undefined);
  }, [fetchCycles]);

  return { data, isLoading, error, fetchCycles };
};
