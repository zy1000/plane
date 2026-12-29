import { useCallback, useEffect, useRef, useState } from "react";
import type {
  TRequirementClarificationDetail,
  TRequirementClarificationScope,
  TRequirementClarificationWritePayload,
} from "@plane/types";
import { RequirementClarificationService } from "@/services/requirement-clarification.service";
import { getClarificationError } from "./use-requirement-clarifications";

const service = new RequirementClarificationService();

export const useRequirementClarificationDetail = (
  workspaceSlug: string | undefined,
  scope: TRequirementClarificationScope | undefined,
  clarificationId: string | undefined
) => {
  const scopeKey = scope ? (scope.kind === "project" ? `project:${scope.projectId}` : `product:${scope.productId}`) : "";
  const [detail, setDetail] = useState<TRequirementClarificationDetail | null>(null);
  const [isLoading, setIsLoading] = useState(Boolean(workspaceSlug && scope && clarificationId));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  const reload = useCallback(async (options?: { silent?: boolean }) => {
    if (!workspaceSlug || !scope || !clarificationId) {
      setDetail(null);
      setIsLoading(false);
      return null;
    }
    const silent = Boolean(options?.silent);
    const requestId = ++requestIdRef.current;
    setError(null);
    if (!silent) setIsLoading(true);
    try {
      const next = await service.retrieve(workspaceSlug, scope, clarificationId);
      if (requestId !== requestIdRef.current) return null;
      setDetail(next);
      return next;
    } catch (requestError) {
      if (requestId !== requestIdRef.current) return null;
      if (!silent) setError(getClarificationError(requestError, "加载需求澄清详情失败"));
      return null;
    } finally {
      if (!silent && requestId === requestIdRef.current) setIsLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceSlug, scopeKey, clarificationId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const update = useCallback(
    async (payload: TRequirementClarificationWritePayload): Promise<TRequirementClarificationDetail> => {
      if (!workspaceSlug || !scope || !clarificationId) throw new Error("缺少参数");
      setIsSaving(true);
      try {
        const updated = await service.update(workspaceSlug, scope, clarificationId, payload);
        setDetail(updated);
        return updated;
      } finally {
        setIsSaving(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspaceSlug, scopeKey, clarificationId]
  );

  const linkDevRequirements = useCallback(
    async (requirementIds: string[]) => {
      if (!workspaceSlug || !scope || !clarificationId) throw new Error("缺少参数");
      const updated = await service.linkDevRequirements(workspaceSlug, scope, clarificationId, requirementIds);
      setDetail(updated);
      return updated;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspaceSlug, scopeKey, clarificationId]
  );

  const unlinkDevRequirement = useCallback(
    async (requirementId: string) => {
      if (!workspaceSlug || !scope || !clarificationId) return null;
      await service.unlinkDevRequirement(workspaceSlug, scope, clarificationId, requirementId);
      return reload();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspaceSlug, scopeKey, clarificationId, reload]
  );

  const linkCustomerRequirements = useCallback(
    async (customerRequirementIds: string[]) => {
      if (!workspaceSlug || !scope || scope.kind !== "project" || !clarificationId) throw new Error("缺少参数");
      const updated = await service.linkCustomerRequirements(
        workspaceSlug,
        scope.projectId,
        clarificationId,
        customerRequirementIds
      );
      setDetail(updated);
      return updated;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspaceSlug, scopeKey, clarificationId]
  );

  const unlinkCustomerRequirement = useCallback(
    async (customerRequirementId: string) => {
      if (!workspaceSlug || !scope || scope.kind !== "project" || !clarificationId) return null;
      await service.unlinkCustomerRequirement(workspaceSlug, scope.projectId, clarificationId, customerRequirementId);
      return reload();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspaceSlug, scopeKey, clarificationId, reload]
  );

  return {
    detail,
    setDetail,
    isLoading,
    isSaving,
    error,
    reload,
    update,
    linkDevRequirements,
    unlinkDevRequirement,
    linkCustomerRequirements,
    unlinkCustomerRequirement,
  };
};
