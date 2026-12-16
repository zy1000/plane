import { useCallback, useEffect, useRef, useState } from "react";
import { CustomerRequirementService } from "@/services/customer-requirement.service";
import type {
  TCustomerRequirement,
  TCustomerRequirementBulkResult,
  TCustomerRequirementOptions,
  TCustomerRequirementStatusPayload,
  TCustomerRequirementSubmitReviewPayload,
  TCustomerRequirementWritePayload,
} from "@/types/customer-requirement";

const service = new CustomerRequirementService();

export const EMPTY_CUSTOMER_REQUIREMENT_OPTIONS: TCustomerRequirementOptions = {
  source: null,
  requirement_type: null,
  priority: null,
  close_reason: null,
  fields: [],
  builtin_fields: [],
};

const EMPTY_OPTIONS = EMPTY_CUSTOMER_REQUIREMENT_OPTIONS;

/** 后端的错误码 → 界面上的话；没有对应的回落到服务端原文 */
const ERROR_MESSAGES: Record<string, string> = {
  CUSTOMER_REQUIREMENT_TITLE_REQUIRED: "请填写标题",
  CUSTOMER_REQUIREMENT_DESCRIPTION_REQUIRED: "请填写描述",
  CUSTOMER_REQUIREMENT_MEMBER_NOT_IN_PROJECT: "所选人员不是本项目成员",
  CUSTOMER_REQUIREMENT_MODULE_NOT_IN_PROJECT: "所选模块不属于本项目",
  CUSTOMER_REQUIREMENT_DICTIONARY_ITEM_INVALID: "所选的值已不在数据字典里，请重新选择",
  CUSTOMER_REQUIREMENT_CLOSE_REASON_REQUIRED: "请选择关闭原因",
  CUSTOMER_REQUIREMENT_REVIEWERS_REQUIRED: "请至少选择一名评审人",
  CUSTOMER_REQUIREMENT_REVIEWERS_NOT_ALLOWED: "无需评审时不用选评审人",
  CUSTOMER_REQUIREMENT_REQUIRED_COUNT_REQUIRED: "请填写需要通过的人数",
  CUSTOMER_REQUIREMENT_REQUIRED_COUNT_TOO_LARGE: "需要通过的人数不能超过评审人数",
  CUSTOMER_REQUIREMENT_REVIEW_COMMENT_REQUIRED: "不通过时请填写评审意见",
};

/**
 * 后端抛的是 `error?.response?.data`：领域错误是 `{error, code}`（error 已是中文），
 * 序列化器错误是 `{字段: ["码"]}`。归一成一句能直接给人看的话。
 */
const extractFirstStringError = (node: unknown): string | null => {
  if (typeof node === "string" && node.trim()) return ERROR_MESSAGES[node] ?? node;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = extractFirstStringError(item);
      if (found) return found;
    }
  } else if (node && typeof node === "object") {
    for (const val of Object.values(node as Record<string, unknown>)) {
      const found = extractFirstStringError(val);
      if (found) return found;
    }
  }
  return null;
};

export const getCustomerRequirementError = (error: unknown, fallback = "操作失败，请重试"): string => {
  if (error && typeof error === "object") {
    const payload = error as Record<string, unknown>;
    const message = payload.error ?? payload.detail;
    if (typeof message === "string") return message;
    const nested = extractFirstStringError(payload);
    if (nested) return nested;
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
};

/**
 * 项目的全部客户需求 + 四本字典。局部 state，不进 MobX root store —— 口径同风险。
 *
 * 列表一次全量拉（不带富文本），筛选 / 分页在前端做。批量动作的响应带回改了的行，
 * 就地替换，不整表重拉；抽屉里保存后用 `applyRequirement` 回灌那一行。
 */
export const useCustomerRequirements = (workspaceSlug: string | undefined, projectId: string | undefined) => {
  const [requirements, setRequirements] = useState<TCustomerRequirement[]>([]);
  const [options, setOptions] = useState<TCustomerRequirementOptions>(EMPTY_OPTIONS);
  const [isLoading, setIsLoading] = useState(Boolean(workspaceSlug && projectId));
  const [isMutating, setIsMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 请求代际号：从 A 项目切到 B 时 A 的列表还在飞，晚到的不能把 B 的列表盖掉 */
  const requestIdRef = useRef(0);

  const fetchAll = useCallback(async () => {
    if (!workspaceSlug || !projectId) return;
    const requestId = ++requestIdRef.current;
    setError(null);
    try {
      const [nextRequirements, nextOptions] = await Promise.all([
        service.list(workspaceSlug, projectId),
        service.options(workspaceSlug, projectId),
      ]);
      if (requestId !== requestIdRef.current) return;
      setRequirements(nextRequirements);
      setOptions(nextOptions);
    } catch (requestError) {
      if (requestId !== requestIdRef.current) return;
      setError(getCustomerRequirementError(requestError, "客户需求没有加载出来"));
    } finally {
      if (requestId === requestIdRef.current) setIsLoading(false);
    }
  }, [workspaceSlug, projectId]);

  useEffect(() => {
    setIsLoading(Boolean(workspaceSlug && projectId));
    void fetchAll();
  }, [fetchAll, workspaceSlug, projectId]);

  /** 回灌若干行：详情是列表行的超集，直接覆盖；列表里没有的插到最前面 */
  const applyRequirements = useCallback((rows: TCustomerRequirement[]) => {
    if (rows.length === 0) return;
    setRequirements((current) => {
      const byId = new Map(rows.map((row) => [row.id, row]));
      const merged = current.map((row) => {
        const next = byId.get(row.id);
        if (!next) return row;
        byId.delete(row.id);
        return { ...row, ...next };
      });
      return [...byId.values(), ...merged];
    });
  }, []);

  const applyRequirement = useCallback(
    (row: TCustomerRequirement) => applyRequirements([row]),
    [applyRequirements]
  );

  const removeRequirements = useCallback((ids: string[]) => {
    const removed = new Set(ids);
    setRequirements((current) => current.filter((row) => !removed.has(row.id)));
  }, []);

  const mutate = useCallback(
    async <T,>(run: (slug: string, project: string) => Promise<T>): Promise<T> => {
      if (!workspaceSlug || !projectId) throw new Error("Missing workspace or project.");
      setIsMutating(true);
      try {
        return await run(workspaceSlug, projectId);
      } finally {
        setIsMutating(false);
      }
    },
    [workspaceSlug, projectId]
  );

  const createRequirement = useCallback(
    (payload: TCustomerRequirementWritePayload) =>
      mutate(async (slug, project) => {
        const created = await service.create(slug, project, payload);
        applyRequirements([created]);
        return created;
      }),
    [mutate, applyRequirements]
  );

  /** 列表逐格行内即时编辑：单行 PATCH，不锁定整页 isMutating，成功后就地回灌 */
  const updateRequirementRow = useCallback(
    async (requirementId: string, payload: Partial<TCustomerRequirementWritePayload>) => {
      if (!workspaceSlug || !projectId) throw new Error("Missing workspace or project.");
      const updated = await service.update(workspaceSlug, projectId, requirementId, payload);
      applyRequirements([updated]);
      return updated;
    },
    [workspaceSlug, projectId, applyRequirements]
  );

  /** 批量动作共用：把改了的行并回列表，原样把结果（含跳过的说明）交给调用方提示 */
  const runBulk = useCallback(
    (run: (slug: string, project: string) => Promise<TCustomerRequirementBulkResult>) =>
      mutate(async (slug, project) => {
        const result = await run(slug, project);
        applyRequirements(result.results);
        return result;
      }),
    [mutate, applyRequirements]
  );

  const setModule = useCallback(
    (ids: string[], moduleId: string | null) =>
      runBulk((slug, project) => service.bulkSetModule(slug, project, ids, moduleId)),
    [runBulk]
  );

  const setStatus = useCallback(
    (ids: string[], payload: TCustomerRequirementStatusPayload) =>
      runBulk((slug, project) => service.bulkSetStatus(slug, project, ids, payload)),
    [runBulk]
  );

  const submitReview = useCallback(
    (ids: string[], payload: TCustomerRequirementSubmitReviewPayload) =>
      runBulk((slug, project) => service.bulkSubmitReview(slug, project, ids, payload)),
    [runBulk]
  );

  const deleteRequirements = useCallback(
    (ids: string[]) =>
      mutate(async (slug, project) => {
        const result = await service.bulkDelete(slug, project, ids);
        removeRequirements(result.deleted_ids);
        return result.deleted_ids;
      }),
    [mutate, removeRequirements]
  );

  return {
    requirements,
    options,
    isLoading,
    isMutating,
    error,
    refresh: fetchAll,
    createRequirement,
    updateRequirementRow,
    setModule,
    setStatus,
    submitReview,
    deleteRequirements,
    applyRequirement,
    removeRequirements,
  };
};

export type TCustomerRequirementsStore = ReturnType<typeof useCustomerRequirements>;
