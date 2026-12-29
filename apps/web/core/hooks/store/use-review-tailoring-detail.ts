import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  TActReviewTailoringPayload,
  TAddReviewTailoringAxesPayload,
  TReviewTailoringCellPayload,
  TReviewTailoringDetail,
  TReviewTailoringItem,
  TReviewTailoringModeStage,
  TSubmitReviewTailoringPayload,
  TUpdateReviewTailoringHeaderPayload,
} from "@plane/types";
import { EReviewTailoringStatus, REVIEW_TAILORING_EDITABLE_STATUSES } from "@plane/types";
import { ReviewTailoringService } from "@/services/review-tailoring.service";
import { getTailoringError } from "./use-review-tailorings";

const service = new ReviewTailoringService();

/** 跟着所属评审一起裁掉的活动，原因留空时填这一句，免得提交签批时逐条补原因 */
const PARENT_CUT_REASON = "随所属评审裁剪";

/**
 * 所属评审在同一张表里被裁掉的评审活动（格子 id）。评审没了活动不能单独保留，
 * 这些格子只能是「裁剪」。挪过阶段的活动已经脱离原评审，不算。与后端 `_cascade_parent_cut` 同一口径。
 */
export const getParentCutIds = (items: TReviewTailoringItem[]): Set<string> => {
  const cutRoots = new Set(
    items.filter((item) => !item.selected).map((item) => `${item.product_id}:${item.stage_id}:${item.template_id}`)
  );
  const ids = new Set<string>();
  for (const item of items) {
    if (!item.parent_template_id || item.origin_stage_id) continue;
    if (cutRoots.has(`${item.product_id}:${item.stage_id}:${item.parent_template_id}`)) ids.add(item.id);
  }
  return ids;
};

/**
 * 勾选改完之后统一收尾：
 * - 所属评审被裁掉的活动跟着裁掉（原因空着就填「随所属评审裁剪」）；
 * - 保留的格子不留裁剪原因，否则明细表会显示成「要做，但原因是…」。
 */
const normalizeCells = (items: TReviewTailoringItem[]): TReviewTailoringItem[] => {
  const parentCut = getParentCutIds(items);
  return items.map((item) => {
    if (parentCut.has(item.id) && item.selected) return { ...item, selected: false, reason: item.reason || PARENT_CUT_REASON };
    if (item.selected && item.reason) return { ...item, reason: "" };
    return item;
  });
};

/**
 * 裁剪表详情 + 矩阵的本地编辑。
 *
 * 勾选不是逐格自动保存 —— 矩阵一次要点几十下，每下发一个请求既慢又会让「父子联动」
 * 在网络往返里闪。改动先攒在本地（`isDirty`），由用户点保存或提交签批时一次发出。
 *
 * 所有动作的响应都是完整详情，直接整块替换本地状态，不再补一次拉取。
 */
export const useReviewTailoringDetail = (
  workspaceSlug: string | undefined,
  projectId: string | undefined,
  tailoringId: string | undefined
) => {
  const [detail, setDetail] = useState<TReviewTailoringDetail | null>(null);
  const [items, setItems] = useState<TReviewTailoringItem[]>([]);
  const [isLoading, setIsLoading] = useState(Boolean(workspaceSlug && projectId && tailoringId));
  const [isMutating, setIsMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | undefined>(undefined);
  const [isDirty, setIsDirty] = useState(false);

  const apply = useCallback((next: TReviewTailoringDetail) => {
    setDetail(next);
    setItems(next.items);
    setIsDirty(false);
  }, []);

  const fetchDetail = useCallback(async () => {
    if (!workspaceSlug || !projectId || !tailoringId) return undefined;
    setIsLoading(true);
    setError(null);
    setErrorCode(undefined);
    try {
      const response = await service.retrieve(workspaceSlug, projectId, tailoringId);
      apply(response);
      return response;
    } catch (requestError) {
      const parsed = getTailoringError(requestError);
      setError(parsed.message);
      setErrorCode(parsed.code);
      throw requestError;
    } finally {
      setIsLoading(false);
    }
  }, [workspaceSlug, projectId, tailoringId, apply]);

  useEffect(() => {
    void fetchDetail().catch(() => undefined);
  }, [fetchDetail]);

  /** 所属评审被裁掉、只能是「裁剪」的活动格子 */
  const parentCutIds = useMemo(() => getParentCutIds(items), [items]);

  const isEditable = useMemo(
    () => Boolean(detail && REVIEW_TAILORING_EDITABLE_STATUSES.includes(detail.status)),
    [detail]
  );

  /** 改一个格子，本地立刻生效，保存时再一起发给服务端 */
  const setCell = useCallback(
    (itemId: string, patch: { selected?: boolean; reason?: string }) => {
      setItems((current) =>
        normalizeCells(current.map((item) => (item.id === itemId ? { ...item, ...patch } : item)))
      );
      setIsDirty(true);
    },
    []
  );

  /** 一次改一批格子的勾选（批量保留 / 裁剪） */
  const setCells = useCallback((itemIds: string[], selected: boolean) => {
    if (itemIds.length === 0) return;
    const targets = new Set(itemIds);
    setItems((current) =>
      normalizeCells(current.map((item) => (targets.has(item.id) ? { ...item, selected } : item)))
    );
    setIsDirty(true);
  }, []);

  /**
   * 把一批评审活动格子挪到本项目的另一个阶段（父子皆可）。本地立刻挪（矩阵换行、原处留「已移至」预览，签批生效后不再显示），保存时
   * 随勾选一起发 `stage_id`。`origin_stage` 记纵轴上本来那一格：第一次挪走时记下，再挪不变，
   * 挪回原处清空 —— 与后端 `_move_cells` 同一口径。标题开头的阶段名跟着换成目标阶段的，
   * 保存后以服务端回来的为准。
   */
  const moveCells = useCallback((itemIds: string[], stage: TReviewTailoringModeStage) => {
    if (itemIds.length === 0) return;
    const targets = new Set(itemIds);
    // 挪回原处的活动重新归到原评审下：评审裁着的话跟着裁掉（normalizeCells）
    setItems((current) =>
      normalizeCells(current.map((item) => {
        if (!targets.has(item.id) || item.stage_id === stage.id) return item;
        const homeId = item.origin_stage_id ?? item.stage_id;
        const homeLabel = item.origin_stage_label ?? item.stage_label;
        const backHome = stage.id === homeId;
        return {
          ...item,
          stage_id: stage.id,
          stage_label: stage.name,
          stage_sort_order: stage.sort_order,
          stage_parent_id: stage.parent_id,
          stage_depth: stage.depth,
          title: item.title.startsWith(item.stage_label)
            ? `${stage.name}${item.title.slice(item.stage_label.length)}`
            : item.title,
          origin_stage_id: backHome ? null : homeId,
          origin_stage_label: backHome ? null : homeLabel,
        };
      }))
    );
    setIsDirty(true);
  }, []);

  /** 给一批格子统一填裁剪原因（明细表的「批量填写原因」） */
  const setReasonForMany = useCallback((itemIds: string[], reason: string) => {
    const targets = new Set(itemIds);
    setItems((current) => current.map((item) => (targets.has(item.id) ? { ...item, reason } : item)));
    setIsDirty(true);
  }, []);

  const run = useCallback(
    async (action: () => Promise<TReviewTailoringDetail>) => {
      setIsMutating(true);
      try {
        const next = await action();
        apply(next);
        return next;
      } finally {
        setIsMutating(false);
      }
    },
    [apply]
  );

  /**
   * 和服务端那份相比真正变过的格子。矩阵格子上的角标、底部「N 处改动」都数它 ——
   * 勾了又勾回去的格子不算改动，`isDirty` 只说明「动过」，不说明「还有差异」。
   */
  const dirtyIds = useMemo(() => {
    const original = new Map((detail?.items ?? []).map((item) => [item.id, item]));
    const ids = new Set<string>();
    for (const item of items) {
      const before = original.get(item.id);
      if (
        !before ||
        before.selected !== item.selected ||
        before.reason !== item.reason ||
        before.stage_id !== item.stage_id
      )
        ids.add(item.id);
    }
    return ids;
  }, [detail, items]);

  /** 只发真正变过的格子，别把几百个没动过的一起推上去；阶段只在挪过时才带 */
  const buildDirtyCells = useCallback((): TReviewTailoringCellPayload[] => {
    const original = new Map((detail?.items ?? []).map((item) => [item.id, item]));
    return items
      .filter((item) => dirtyIds.has(item.id))
      .map((item) => ({
        id: item.id,
        selected: item.selected,
        reason: item.reason,
        ...(original.get(item.id)?.stage_id !== item.stage_id ? { stage_id: item.stage_id } : {}),
      }));
  }, [detail, items, dirtyIds]);

  const saveCells = useCallback(async () => {
    if (!workspaceSlug || !projectId || !tailoringId) return undefined;
    const cells = buildDirtyCells();
    if (cells.length === 0) {
      setIsDirty(false);
      return detail ?? undefined;
    }
    return run(() => service.saveCells(workspaceSlug, projectId, tailoringId, cells));
  }, [workspaceSlug, projectId, tailoringId, buildDirtyCells, detail, run]);

  const updateHeader = useCallback(
    async (payload: TUpdateReviewTailoringHeaderPayload) => {
      if (!workspaceSlug || !projectId || !tailoringId) return undefined;
      return run(() => service.updateHeader(workspaceSlug, projectId, tailoringId, payload));
    },
    [workspaceSlug, projectId, tailoringId, run]
  );

  /** 评审与产品一次加完，只打一次接口、只回一份详情 */
  const addAxes = useCallback(
    async (payload: TAddReviewTailoringAxesPayload) => {
      if (!workspaceSlug || !projectId || !tailoringId) return undefined;
      return run(() => service.addAxes(workspaceSlug, projectId, tailoringId, payload));
    },
    [workspaceSlug, projectId, tailoringId, run]
  );

  const removeProduct = useCallback(
    async (productId: string) => {
      if (!workspaceSlug || !projectId || !tailoringId) return undefined;
      return run(() => service.removeProduct(workspaceSlug, projectId, tailoringId, productId));
    },
    [workspaceSlug, projectId, tailoringId, run]
  );

  const removeReview = useCallback(
    async (templateId: string) => {
      if (!workspaceSlug || !projectId || !tailoringId) return undefined;
      return run(() => service.removeReview(workspaceSlug, projectId, tailoringId, templateId));
    },
    [workspaceSlug, projectId, tailoringId, run]
  );

  /** 提交签批前先把未保存的勾选落库，否则服务端校验的是旧矩阵 */
  const submit = useCallback(
    async (payload: TSubmitReviewTailoringPayload) => {
      if (!workspaceSlug || !projectId || !tailoringId) return undefined;
      const cells = buildDirtyCells();
      return run(async () => {
        if (cells.length > 0) await service.saveCells(workspaceSlug, projectId, tailoringId, cells);
        return service.submit(workspaceSlug, projectId, tailoringId, payload);
      });
    },
    [workspaceSlug, projectId, tailoringId, buildDirtyCells, run]
  );

  const withdraw = useCallback(async () => {
    if (!workspaceSlug || !projectId || !tailoringId) return undefined;
    return run(() => service.withdraw(workspaceSlug, projectId, tailoringId));
  }, [workspaceSlug, projectId, tailoringId, run]);

  const act = useCallback(
    async (payload: TActReviewTailoringPayload) => {
      if (!workspaceSlug || !projectId || !tailoringId) return undefined;
      return run(() => service.act(workspaceSlug, projectId, tailoringId, payload));
    },
    [workspaceSlug, projectId, tailoringId, run]
  );

  const revise = useCallback(async () => {
    if (!workspaceSlug || !projectId || !tailoringId) return undefined;
    return run(() => service.revise(workspaceSlug, projectId, tailoringId));
  }, [workspaceSlug, projectId, tailoringId, run]);

  const cancelRevision = useCallback(async () => {
    if (!workspaceSlug || !projectId || !tailoringId) return undefined;
    return run(() => service.cancelRevision(workspaceSlug, projectId, tailoringId));
  }, [workspaceSlug, projectId, tailoringId, run]);

  /** 删除整张表。只有从未生效的草稿能删，服务端会再拦一次 */
  const deleteTailoring = useCallback(async () => {
    if (!workspaceSlug || !projectId || !tailoringId) return;
    setIsMutating(true);
    try {
      await service.destroy(workspaceSlug, projectId, tailoringId);
    } finally {
      setIsMutating(false);
    }
  }, [workspaceSlug, projectId, tailoringId]);

  /** 丢弃未保存的改动，回到服务端那份 */
  const resetCells = useCallback(() => {
    setItems(detail?.items ?? []);
    setIsDirty(false);
  }, [detail]);

  return {
    detail,
    items,
    isLoading,
    isMutating,
    isDirty,
    dirtyIds,
    parentCutIds,
    isEditable,
    isPending: detail?.status === EReviewTailoringStatus.PENDING,
    error,
    errorCode,
    fetchDetail,
    setCell,
    setCells,
    moveCells,
    setReasonForMany,
    resetCells,
    saveCells,
    updateHeader,
    addAxes,
    removeProduct,
    removeReview,
    submit,
    withdraw,
    act,
    revise,
    cancelRevision,
    deleteTailoring,
  };
};

export type TReviewTailoringDetailStore = ReturnType<typeof useReviewTailoringDetail>;
