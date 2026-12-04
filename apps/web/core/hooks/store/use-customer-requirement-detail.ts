import { useCallback, useEffect, useRef, useState } from "react";
import { CustomerRequirementService } from "@/services/customer-requirement.service";
import type {
  TCustomerRequirementActivity,
  TCustomerRequirementAttachment,
  TCustomerRequirementDecisionPayload,
  TCustomerRequirementDetail,
  TCustomerRequirementReview,
  TCustomerRequirementSkipped,
  TCustomerRequirementStatusPayload,
  TCustomerRequirementSubmitReviewPayload,
  TCustomerRequirementWritePayload,
} from "@/types/customer-requirement";
import { getCustomerRequirementError } from "./use-customer-requirements";

const service = new CustomerRequirementService();

/** 详情里的单条动作走批量接口（ids 只给一个）：被跳过时把原因当错误抛出来 */
const assertNotSkipped = (skipped: TCustomerRequirementSkipped[]) => {
  if (skipped.length > 0) throw { error: `这条需求${skipped[0].message}，不能执行这个操作` };
};

/**
 * 一条客户需求的详情 + 评审轮次 + 变更历史 + 附件。抽屉与独立详情页共用。
 *
 * 每个动作成功后拿后端返回的详情整块替换，再把评审轮次与历史重拉一遍（它们随动作变）。
 * 动作失败直接抛给调用方（组件统一弹 toast）。
 */
export const useCustomerRequirementDetail = (
  workspaceSlug: string | undefined,
  projectId: string | undefined,
  requirementId: string | null | undefined
) => {
  const [detail, setDetail] = useState<TCustomerRequirementDetail | null>(null);
  const [reviews, setReviews] = useState<TCustomerRequirementReview[]>([]);
  const [activities, setActivities] = useState<TCustomerRequirementActivity[]>([]);
  const [attachments, setAttachments] = useState<TCustomerRequirementAttachment[]>([]);
  const [isLoading, setIsLoading] = useState(Boolean(requirementId));
  const [isMutating, setIsMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 作用域代际号：换了一条需求后，上一条晚到的响应不能落进来 */
  const scopeRef = useRef(0);
  /** 当前是哪一条。详情之外发起的动作（加 / 解关联）回调可能晚到，靠它认出自己已经过期 */
  const currentKeyRef = useRef("");
  currentKeyRef.current = `${workspaceSlug}/${projectId}/${requirementId}`;

  const hasScope = Boolean(workspaceSlug && projectId && requirementId);

  useEffect(() => {
    const scope = ++scopeRef.current;
    setDetail(null);
    setReviews([]);
    setActivities([]);
    setAttachments([]);
    setError(null);
    if (!workspaceSlug || !projectId || !requirementId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    Promise.all([
      service.retrieve(workspaceSlug, projectId, requirementId),
      service.listReviews(workspaceSlug, projectId, requirementId),
      service.listActivities(workspaceSlug, projectId, requirementId),
      service.listFiles(workspaceSlug, projectId, requirementId),
    ])
      .then(([nextDetail, nextReviews, nextActivities, nextAttachments]) => {
        if (scope !== scopeRef.current) return;
        setDetail(nextDetail);
        setReviews(nextReviews);
        setActivities(nextActivities);
        setAttachments(nextAttachments);
      })
      .catch((requestError) => {
        if (scope === scopeRef.current) setError(getCustomerRequirementError(requestError, "这条需求没有加载出来"));
      })
      .finally(() => {
        if (scope === scopeRef.current) setIsLoading(false);
      });
  }, [workspaceSlug, projectId, requirementId]);

  /** 动作之后：评审轮次、历史跟着变，重拉；失败不打断主动作 */
  const refreshTrail = useCallback(
    async (scope: number) => {
      if (!workspaceSlug || !projectId || !requirementId) return;
      try {
        const [nextReviews, nextActivities] = await Promise.all([
          service.listReviews(workspaceSlug, projectId, requirementId),
          service.listActivities(workspaceSlug, projectId, requirementId),
        ]);
        if (scope !== scopeRef.current) return;
        setReviews(nextReviews);
        setActivities(nextActivities);
      } catch {
        // 下次打开会补上
      }
    },
    [workspaceSlug, projectId, requirementId]
  );

  /**
   * 详情之外的动作（加 / 解关联）改了历史：重拉轮次与历史。
   * 闭包里记着创建它时是哪一条；调用时已经换成别的需求（请求晚到）就丢掉，不能把旧需求的历史填进新需求。
   */
  const reloadTrail = useCallback(async () => {
    if (currentKeyRef.current !== `${workspaceSlug}/${projectId}/${requirementId}`) return;
    await refreshTrail(scopeRef.current);
  }, [projectId, refreshTrail, requirementId, workspaceSlug]);

  /** 跑一个返回详情的动作：替换详情、重拉轮次与历史。没有作用域时直接抛错 */
  const runAction = useCallback(
    async (
      action: (slug: string, project: string, id: string) => Promise<TCustomerRequirementDetail>
    ): Promise<TCustomerRequirementDetail> => {
      if (!workspaceSlug || !projectId || !requirementId) throw new Error("Missing requirement scope.");
      const scope = scopeRef.current;
      setIsMutating(true);
      try {
        const next = await action(workspaceSlug, projectId, requirementId);
        if (scope === scopeRef.current) setDetail(next);
        await refreshTrail(scope);
        return next;
      } finally {
        setIsMutating(false);
      }
    },
    [workspaceSlug, projectId, requirementId, refreshTrail]
  );

  const updateRequirement = useCallback(
    (payload: Partial<TCustomerRequirementWritePayload>) =>
      runAction((slug, project, id) => service.update(slug, project, id, payload)),
    [runAction]
  );

  const setStatus = useCallback(
    (payload: TCustomerRequirementStatusPayload) =>
      runAction(async (slug, project, id) => {
        assertNotSkipped((await service.bulkSetStatus(slug, project, [id], payload)).skipped);
        return service.retrieve(slug, project, id);
      }),
    [runAction]
  );

  const submitReview = useCallback(
    (payload: TCustomerRequirementSubmitReviewPayload) =>
      runAction(async (slug, project, id) => {
        assertNotSkipped((await service.bulkSubmitReview(slug, project, [id], payload)).skipped);
        return service.retrieve(slug, project, id);
      }),
    [runAction]
  );

  const withdrawReview = useCallback(
    () => runAction((slug, project, id) => service.withdrawReview(slug, project, id)),
    [runAction]
  );

  const decideReview = useCallback(
    (payload: TCustomerRequirementDecisionPayload) =>
      runAction((slug, project, id) => service.decideReview(slug, project, id, payload)),
    [runAction]
  );

  const deleteRequirement = useCallback(async () => {
    if (!workspaceSlug || !projectId || !requirementId) return;
    setIsMutating(true);
    try {
      await service.bulkDelete(workspaceSlug, projectId, [requirementId]);
    } finally {
      setIsMutating(false);
    }
  }, [workspaceSlug, projectId, requirementId]);

  // --- 附件：增删算改内容，已通过的会退回草稿，所以传完 / 删完都把详情重取一遍 -------

  const uploadAttachment = useCallback(
    (file: File, onProgress?: (percentage: number) => void) => {
      const scope = scopeRef.current;
      return runAction(async (slug, project, id) => {
        const asset = await service.uploadFile(slug, project, id, file, onProgress);
        // 传的途中换了一条需求：这个附件不属于现在显示的这条
        if (scope === scopeRef.current) setAttachments((current) => [...current, asset]);
        return service.retrieve(slug, project, id);
      });
    },
    [runAction]
  );

  const deleteAttachment = useCallback(
    (assetId: string) => {
      const scope = scopeRef.current;
      return runAction(async (slug, project, id) => {
        await service.deleteFile(slug, project, id, assetId);
        if (scope === scopeRef.current) setAttachments((current) => current.filter((item) => item.id !== assetId));
        return service.retrieve(slug, project, id);
      });
    },
    [runAction]
  );

  const getAttachmentUrl = useCallback(
    async (assetId: string) => {
      if (!workspaceSlug || !projectId || !requirementId) return undefined;
      return service.getFileDownloadUrl(workspaceSlug, projectId, requirementId, assetId);
    },
    [workspaceSlug, projectId, requirementId]
  );

  return {
    hasScope,
    detail,
    reviews,
    activities,
    attachments,
    isLoading,
    isMutating,
    error,
    updateRequirement,
    setStatus,
    submitReview,
    withdrawReview,
    decideReview,
    deleteRequirement,
    uploadAttachment,
    deleteAttachment,
    getAttachmentUrl,
    reloadTrail,
  };
};
