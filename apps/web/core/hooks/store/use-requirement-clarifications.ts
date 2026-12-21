import { useCallback, useEffect, useRef, useState } from "react";
import type {
  TRequirementClarification,
  TRequirementClarificationBulkResponse,
  TRequirementClarificationDetail,
  TRequirementClarificationOptions,
  TRequirementClarificationScope,
  TRequirementClarificationStatus,
  TRequirementClarificationWritePayload,
} from "@plane/types";
import { RequirementClarificationService } from "@/services/requirement-clarification.service";

const service = new RequirementClarificationService();

export const EMPTY_CLARIFICATION_OPTIONS: TRequirementClarificationOptions = {
  product_category: null,
  permissions: {
    can_view: true,
    can_create: false,
    can_edit: false,
    can_delete: false,
    can_export: false,
  },
};

const extractFirstString = (node: unknown): string | null => {
  if (typeof node === "string" && node.trim()) return node;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = extractFirstString(item);
      if (found) return found;
    }
  } else if (node && typeof node === "object") {
    for (const val of Object.values(node as Record<string, unknown>)) {
      const found = extractFirstString(val);
      if (found) return found;
    }
  }
  return null;
};

export const getClarificationError = (error: unknown, fallback = "操作失败，请重试"): string => {
  if (error && typeof error === "object") {
    const payload = error as Record<string, unknown>;
    const msg = payload.error ?? payload.detail;
    if (typeof msg === "string" && msg.trim()) return msg;
    const nested = extractFirstString(payload);
    if (nested) return nested;
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
};

export const useRequirementClarifications = (
  workspaceSlug: string | undefined,
  scope: TRequirementClarificationScope | undefined
) => {
  const scopeKey = scope ? (scope.kind === "project" ? `project:${scope.projectId}` : `product:${scope.productId}`) : "";
  const [clarifications, setClarifications] = useState<TRequirementClarification[]>([]);
  const [options, setOptions] = useState<TRequirementClarificationOptions>(EMPTY_CLARIFICATION_OPTIONS);
  const [isLoading, setIsLoading] = useState(Boolean(workspaceSlug && scope));
  const [isMutating, setIsMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  const fetchAll = useCallback(async () => {
    if (!workspaceSlug || !scope) return;
    const requestId = ++requestIdRef.current;
    setError(null);
    setIsLoading(true);
    try {
      const [rows, nextOptions] = await Promise.all([
        service.list(workspaceSlug, scope),
        service.options(workspaceSlug, scope),
      ]);
      if (requestId !== requestIdRef.current) return;
      setClarifications(rows);
      setOptions(nextOptions);
    } catch (requestError) {
      if (requestId !== requestIdRef.current) return;
      setError(getClarificationError(requestError, "加载需求澄清失败"));
    } finally {
      if (requestId === requestIdRef.current) setIsLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceSlug, scopeKey]);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  const applyItem = useCallback((item: TRequirementClarification) => {
    setClarifications((current) => {
      const index = current.findIndex((row) => row.id === item.id);
      if (index === -1) return [item, ...current];
      const next = [...current];
      next[index] = item;
      return next;
    });
  }, []);

  const removeItems = useCallback((ids: string[]) => {
    const idSet = new Set(ids);
    setClarifications((current) => current.filter((row) => !idSet.has(row.id)));
  }, []);

  const createItem = useCallback(
    async (payload: TRequirementClarificationWritePayload): Promise<TRequirementClarificationDetail> => {
      if (!workspaceSlug || !scope) throw new Error("缺少作用域参数");
      setIsMutating(true);
      try {
        const created = await service.create(workspaceSlug, scope, payload);
        applyItem(created);
        return created;
      } finally {
        setIsMutating(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspaceSlug, scopeKey, applyItem]
  );

  const deleteItem = useCallback(
    async (clarificationId: string) => {
      if (!workspaceSlug || !scope) return;
      setIsMutating(true);
      try {
        await service.destroy(workspaceSlug, scope, clarificationId);
        removeItems([clarificationId]);
      } finally {
        setIsMutating(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspaceSlug, scopeKey, removeItems]
  );

  const bulkStatus = useCallback(
    async (ids: string[], status: TRequirementClarificationStatus): Promise<TRequirementClarificationBulkResponse> => {
      if (!workspaceSlug || !scope) throw new Error("缺少作用域参数");
      setIsMutating(true);
      try {
        const result = await service.bulkUpdateStatus(workspaceSlug, scope, ids, status);
        result.items.forEach(applyItem);
        return result;
      } finally {
        setIsMutating(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspaceSlug, scopeKey, applyItem]
  );

  const bulkAssignee = useCallback(
    async (ids: string[], assigneeId: string): Promise<TRequirementClarificationBulkResponse> => {
      if (!workspaceSlug || !scope) throw new Error("缺少作用域参数");
      setIsMutating(true);
      try {
        const result = await service.bulkUpdateAssignee(workspaceSlug, scope, ids, assigneeId);
        result.items.forEach(applyItem);
        return result;
      } finally {
        setIsMutating(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspaceSlug, scopeKey, applyItem]
  );

  const bulkDelete = useCallback(
    async (ids: string[]) => {
      if (!workspaceSlug || !scope) throw new Error("缺少作用域参数");
      setIsMutating(true);
      try {
        const result = await service.bulkDelete(workspaceSlug, scope, ids);
        removeItems(result.deleted_ids);
        return result;
      } finally {
        setIsMutating(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspaceSlug, scopeKey, removeItems]
  );

  return {
    clarifications,
    options,
    isLoading,
    isMutating,
    error,
    fetchAll,
    applyItem,
    removeItems,
    createItem,
    deleteItem,
    bulkStatus,
    bulkAssignee,
    bulkDelete,
  };
};
