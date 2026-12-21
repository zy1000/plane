import { useCallback } from "react";
import useSWR, { useSWRConfig } from "swr";
import type { TRequirementClarification } from "@plane/types";
import { RequirementClarificationService } from "@/services/requirement-clarification.service";

const service = new RequirementClarificationService();

export const devRequirementClarificationsKey = (
  workspaceSlug: string | undefined,
  productId: string | undefined,
  requirementId: string | undefined
) =>
  workspaceSlug && productId && requirementId
    ? `DEV_REQ_CLARIFICATIONS:${workspaceSlug}:${productId}:${requirementId}`
    : null;

export const customerRequirementClarificationsKey = (
  workspaceSlug: string | undefined,
  projectId: string | undefined,
  customerRequirementId: string | undefined
) =>
  workspaceSlug && projectId && customerRequirementId
    ? `CUST_REQ_CLARIFICATIONS:${workspaceSlug}:${projectId}:${customerRequirementId}`
    : null;

/** 研发需求详情里关联的需求澄清列表与增解关联 */
export const useDevRequirementClarifications = ({
  workspaceSlug,
  productId,
  requirementId,
  projectId,
}: {
  workspaceSlug: string | undefined;
  productId: string | undefined;
  requirementId: string | undefined;
  projectId?: string;
}) => {
  const key = devRequirementClarificationsKey(workspaceSlug, productId, requirementId);
  const { mutate: globalMutate } = useSWRConfig();

  const { data, isLoading, error, mutate } = useSWR<TRequirementClarification[]>(
    key,
    () => service.listForDevRequirement(workspaceSlug!, productId!, requirementId!, { projectId }),
    { revalidateOnFocus: false }
  );

  const linkClarifications = useCallback(
    async (clarificationIds: string[]) => {
      if (!workspaceSlug || !productId || !requirementId) return [];
      const next = await service.linkToDevRequirement(workspaceSlug, productId, requirementId, clarificationIds, projectId);
      await mutate(next, { revalidate: false });
      return next;
    },
    [workspaceSlug, productId, requirementId, projectId, mutate]
  );

  const unlinkClarification = useCallback(
    async (clarificationId: string) => {
      if (!workspaceSlug || !productId || !requirementId) return;
      await service.unlinkFromDevRequirement(workspaceSlug, productId, requirementId, clarificationId, projectId);
      await mutate((current) => (current ?? []).filter((item) => item.id !== clarificationId), { revalidate: false });
      void globalMutate((k) => typeof k === "string" && k.startsWith("CUST_REQ_CLARIFICATIONS:"));
    },
    [workspaceSlug, productId, requirementId, projectId, mutate, globalMutate]
  );

  return {
    clarifications: data ?? [],
    isLoading,
    hasError: Boolean(error),
    mutate,
    linkClarifications,
    unlinkClarification,
  };
};

/** 客户需求详情里关联的需求澄清列表与增解关联 */
export const useCustomerRequirementClarifications = ({
  workspaceSlug,
  projectId,
  customerRequirementId,
}: {
  workspaceSlug: string | undefined;
  projectId: string | undefined;
  customerRequirementId: string | undefined;
}) => {
  const key = customerRequirementClarificationsKey(workspaceSlug, projectId, customerRequirementId);

  const { data, isLoading, error, mutate } = useSWR<TRequirementClarification[]>(
    key,
    () => service.listForCustomerRequirement(workspaceSlug!, projectId!, customerRequirementId!),
    { revalidateOnFocus: false }
  );

  const linkClarifications = useCallback(
    async (clarificationIds: string[]) => {
      if (!workspaceSlug || !projectId || !customerRequirementId) return [];
      const next = await service.linkToCustomerRequirement(workspaceSlug, projectId, customerRequirementId, clarificationIds);
      await mutate(next, { revalidate: false });
      return next;
    },
    [workspaceSlug, projectId, customerRequirementId, mutate]
  );

  const unlinkClarification = useCallback(
    async (clarificationId: string) => {
      if (!workspaceSlug || !projectId || !customerRequirementId) return;
      await service.unlinkFromCustomerRequirement(workspaceSlug, projectId, customerRequirementId, clarificationId);
      await mutate((current) => (current ?? []).filter((item) => item.id !== clarificationId), { revalidate: false });
    },
    [workspaceSlug, projectId, customerRequirementId, mutate]
  );

  return {
    clarifications: data ?? [],
    isLoading,
    hasError: Boolean(error),
    mutate,
    linkClarifications,
    unlinkClarification,
  };
};
