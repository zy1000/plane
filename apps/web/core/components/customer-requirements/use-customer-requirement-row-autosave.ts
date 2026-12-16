import { useCallback, useEffect, useRef, useState } from "react";
import { cloneDeep } from "lodash-es";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TRequirementData } from "@plane/types";
import { getCustomerRequirementError } from "@/hooks/store/use-customer-requirements";
import type {
  TCustomerRequirement,
  TCustomerRequirementDetail,
  TCustomerRequirementWritePayload,
} from "@/types/customer-requirement";

type TSaveFn = (
  requirementId: string,
  payload: Partial<TCustomerRequirementWritePayload>
) => Promise<TCustomerRequirementDetail>;

/**
 * 客户需求网格的逐格自动保存队列（按行串行）：
 * - 对 data 的高频修改（尤其是子表单增删行、连改多格）在本地乐观缓存最新整份 data 并串行 PATCH；
 * - 保存失败时弹错误提示并回滚本地乐观草稿，不静默吞错；
 * - 当原为「已通过」的行因内容/自定义字段改动被服务端重置回「草稿」时给出明确提示。
 */
export const useCustomerRequirementRowAutosave = ({
  requirements,
  onSave,
  onModuleChanged,
}: {
  requirements: TCustomerRequirement[];
  onSave: TSaveFn;
  onModuleChanged?: () => void;
}) => {
  const rowsByIdRef = useRef<Map<string, TCustomerRequirement>>(new Map());
  useEffect(() => {
    rowsByIdRef.current = new Map(requirements.map((row) => [row.id, row]));
  }, [requirements]);

  const [optimisticData, setOptimisticData] = useState<Record<string, TRequirementData>>({});
  const optimisticDataRef = useRef<Record<string, TRequirementData>>({});
  const queuesRef = useRef<Map<string, Promise<void>>>(new Map());
  const inFlightCountRef = useRef<Map<string, number>>(new Map());

  const getData = useCallback(
    (requirement: TCustomerRequirement): TRequirementData =>
      optimisticData[requirement.id] ?? requirement.data ?? {},
    [optimisticData]
  );

  const enqueuePatch = useCallback(
    (
      requirementId: string,
      payload: Partial<TCustomerRequirementWritePayload>,
      options?: { isModuleChange?: boolean }
    ) => {
      const prevRow = rowsByIdRef.current.get(requirementId);
      const wasApproved = prevRow?.review_status === "approved";
      const count = (inFlightCountRef.current.get(requirementId) ?? 0) + 1;
      inFlightCountRef.current.set(requirementId, count);

      const previousTask = queuesRef.current.get(requirementId) ?? Promise.resolve();
      const nextTask = previousTask
        .catch(() => undefined)
        .then(async () => {
          try {
            const saved = await onSave(requirementId, payload);
            if (options?.isModuleChange) onModuleChanged?.();
            if (wasApproved && saved.review_status === "draft") {
              setToast({
                type: TOAST_TYPE.INFO,
                title: `${saved.code} 内容已修改，评审已回到草稿`,
              });
            }
          } catch (error) {
            setToast({
              type: TOAST_TYPE.ERROR,
              title: "保存失败",
              message: getCustomerRequirementError(error),
            });
            // 失败时清掉乐观 data，回退到服务端最新行
            delete optimisticDataRef.current[requirementId];
            setOptimisticData((curr) => {
              if (!(requirementId in curr)) return curr;
              const copy = { ...curr };
              delete copy[requirementId];
              return copy;
            });
          } finally {
            const remaining = (inFlightCountRef.current.get(requirementId) ?? 1) - 1;
            if (remaining <= 0) {
              inFlightCountRef.current.delete(requirementId);
              delete optimisticDataRef.current[requirementId];
              setOptimisticData((curr) => {
                if (!(requirementId in curr)) return curr;
                const copy = { ...curr };
                delete copy[requirementId];
                return copy;
              });
            } else {
              inFlightCountRef.current.set(requirementId, remaining);
            }
          }
        });

      queuesRef.current.set(requirementId, nextTask);
    },
    [onModuleChanged, onSave]
  );

  const updateData = useCallback(
    (requirementId: string, updater: (current: TRequirementData) => TRequirementData) => {
      const base =
        optimisticDataRef.current[requirementId] ??
        cloneDeep(rowsByIdRef.current.get(requirementId)?.data ?? {});
      const nextData = updater(base);
      optimisticDataRef.current[requirementId] = nextData;
      setOptimisticData((curr) => ({ ...curr, [requirementId]: nextData }));
      enqueuePatch(requirementId, { data: nextData });
    },
    [enqueuePatch]
  );

  const updateBuiltin = useCallback(
    (
      requirementId: string,
      patch: Partial<TCustomerRequirementWritePayload>,
      options?: { isModuleChange?: boolean }
    ) => {
      enqueuePatch(requirementId, patch, options);
    },
    [enqueuePatch]
  );

  return {
    getData,
    updateData,
    updateBuiltin,
  };
};
