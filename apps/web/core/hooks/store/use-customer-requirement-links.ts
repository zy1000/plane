/**
 * 客户需求 ↔ 工作项 / 研发需求的关联列表（局部 SWR，不进 MobX root store，写法同 use-requirement-issues）。
 *
 * 三处入口同一份数据：客户需求详情（两个块）、工作项详情（关联客户需求）、研发需求详情（客户需求块）。
 * 同一层关联从两个方向各有一份缓存：加 / 解之后除了刷新本列表，还要把对面方向受影响的那几份标成失效
 * （比如在客户需求详情里点开工作项抽屉、在抽屉里解除，客户需求那边的「工作项」块得跟着变）。
 * 客户需求详情的活动等非 SWR 的数据由调用方在回调里重拉。
 */
import { useCallback, useMemo } from "react";
import useSWR, { mutate as globalMutate } from "swr";
import type { TProjectRequirement, TRequirementIssue } from "@plane/types";
import type { TCustomerRequirementLinkOwner } from "@/services/customer-requirement.service";
import { CustomerRequirementService } from "@/services/customer-requirement.service";
import type { TCustomerRequirement } from "@/types/customer-requirement";

const service = new CustomerRequirementService();

const linkedIssuesKey = (workspaceSlug: string, projectId: string, requirementId: string) =>
  `customer-requirement-issues-${workspaceSlug}-${projectId}-${requirementId}`;
const linkedDevRequirementsKey = (workspaceSlug: string, projectId: string, requirementId: string) =>
  `customer-requirement-dev-requirements-${workspaceSlug}-${projectId}-${requirementId}`;
const ownerKey = (owner: TCustomerRequirementLinkOwner, workspaceSlug: string, projectId: string, ownerId: string) =>
  `owner-customer-requirements-${owner}-${workspaceSlug}-${projectId}-${ownerId}`;

/** 把对面方向的几份缓存标成失效：挂着的列表会重拉，没挂着的下次打开时重拉 */
const invalidate = (keys: string[]) => {
  keys.forEach((key) => void globalMutate(key));
};

type TScope = {
  workspaceSlug: string | undefined;
  projectId: string | undefined;
};

/** 客户需求详情「工作项」块 */
export const useCustomerRequirementLinkedIssues = ({
  workspaceSlug,
  projectId,
  requirementId,
}: TScope & { requirementId: string | undefined }) => {
  const ready = Boolean(workspaceSlug && projectId && requirementId);
  const { data, isLoading, mutate } = useSWR(
    ready ? linkedIssuesKey(workspaceSlug!, projectId!, requirementId!) : null,
    () => service.listLinkedIssues(workspaceSlug!, projectId!, requirementId!)
  );
  const issues: TRequirementIssue[] = useMemo(() => data ?? [], [data]);

  /** 失败往上抛，由调用方就地提示 */
  const linkIssues = useCallback(
    async (issueIds: string[]) => {
      if (!ready || issueIds.length === 0) return;
      await service.linkIssues(workspaceSlug!, projectId!, requirementId!, issueIds);
      await mutate();
      invalidate(issueIds.map((issueId) => ownerKey("issue", workspaceSlug!, projectId!, issueId)));
    },
    [mutate, projectId, ready, requirementId, workspaceSlug]
  );

  const unlinkIssue = useCallback(
    async (issueId: string) => {
      if (!ready) return;
      await service.unlinkIssue(workspaceSlug!, projectId!, requirementId!, issueId);
      await mutate();
      invalidate([ownerKey("issue", workspaceSlug!, projectId!, issueId)]);
    },
    [mutate, projectId, ready, requirementId, workspaceSlug]
  );

  return { issues, isLoading, linkIssues, unlinkIssue };
};

/** 客户需求详情「研发需求」块 */
export const useCustomerRequirementLinkedDevRequirements = ({
  workspaceSlug,
  projectId,
  requirementId,
}: TScope & { requirementId: string | undefined }) => {
  const ready = Boolean(workspaceSlug && projectId && requirementId);
  const { data, isLoading, mutate } = useSWR(
    ready ? linkedDevRequirementsKey(workspaceSlug!, projectId!, requirementId!) : null,
    () => service.listLinkedDevRequirements(workspaceSlug!, projectId!, requirementId!)
  );
  const requirements: TProjectRequirement[] = useMemo(() => data ?? [], [data]);

  const linkRequirements = useCallback(
    async (devRequirementIds: string[]) => {
      if (!ready || devRequirementIds.length === 0) return;
      await service.linkDevRequirements(workspaceSlug!, projectId!, requirementId!, devRequirementIds);
      await mutate();
      invalidate(devRequirementIds.map((id) => ownerKey("requirement", workspaceSlug!, projectId!, id)));
    },
    [mutate, projectId, ready, requirementId, workspaceSlug]
  );

  const unlinkRequirement = useCallback(
    async (devRequirementId: string) => {
      if (!ready) return;
      await service.unlinkDevRequirement(workspaceSlug!, projectId!, requirementId!, devRequirementId);
      await mutate();
      invalidate([ownerKey("requirement", workspaceSlug!, projectId!, devRequirementId)]);
    },
    [mutate, projectId, ready, requirementId, workspaceSlug]
  );

  return { requirements, isLoading, linkRequirements, unlinkRequirement };
};

/** 工作项详情「关联客户需求」、研发需求详情「客户需求」块：某个工作项 / 研发需求在某个项目里挂了哪些客户需求 */
export const useOwnerCustomerRequirements = ({
  workspaceSlug,
  projectId,
  owner,
  ownerId,
  enabled = true,
}: TScope & { owner: TCustomerRequirementLinkOwner; ownerId: string | undefined; enabled?: boolean }) => {
  const ready = Boolean(enabled && workspaceSlug && projectId && ownerId);
  const { data, error, isLoading, mutate } = useSWR(
    ready ? ownerKey(owner, workspaceSlug!, projectId!, ownerId!) : null,
    () => service.listByOwner(workspaceSlug!, projectId!, owner, ownerId!),
    // 产品侧逐个项目拉时，没权限的项目会 403：不重试，按「看不到」处理
    { shouldRetryOnError: false }
  );
  const customerRequirements: TCustomerRequirement[] = useMemo(() => data ?? [], [data]);
  /** 对面方向：客户需求详情里对应的那个块 */
  const customerSideKey = useCallback(
    (customerRequirementId: string) =>
      owner === "issue"
        ? linkedIssuesKey(workspaceSlug!, projectId!, customerRequirementId)
        : linkedDevRequirementsKey(workspaceSlug!, projectId!, customerRequirementId),
    [owner, projectId, workspaceSlug]
  );

  const linkCustomerRequirements = useCallback(
    async (customerRequirementIds: string[]) => {
      if (!ready || customerRequirementIds.length === 0) return;
      await service.linkToOwner(workspaceSlug!, projectId!, owner, ownerId!, customerRequirementIds);
      await mutate();
      invalidate(customerRequirementIds.map((id) => customerSideKey(id)));
    },
    [customerSideKey, mutate, owner, ownerId, projectId, ready, workspaceSlug]
  );

  const unlinkCustomerRequirement = useCallback(
    async (customerRequirementId: string) => {
      if (!ready) return;
      await service.unlinkFromOwner(workspaceSlug!, projectId!, owner, ownerId!, customerRequirementId);
      await mutate();
      invalidate([customerSideKey(customerRequirementId)]);
    },
    [customerSideKey, mutate, owner, ownerId, projectId, ready, workspaceSlug]
  );

  return { customerRequirements, isLoading, hasError: Boolean(error), linkCustomerRequirements, unlinkCustomerRequirement };
};
