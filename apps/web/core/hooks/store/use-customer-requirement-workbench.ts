import { useCallback, useEffect, useRef, useState } from "react";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  TCustomerRequirementLifecycleStage,
  TCustomerRequirementOriginRef,
  TRequirement,
  TRequirementAssetRef,
  TRequirementBuiltinValues,
  TRequirementItemStatus,
  TRequirementStatusUpdatePayload,
} from "@plane/types";
import { pickBuiltinValues } from "@/components/requirements/requirement-builtin-fields";
import { CustomerRequirementService } from "@/services/customer-requirement.service";
import { RequirementClarificationService } from "@/services/requirement-clarification.service";
import { RequirementService } from "@/services/requirement.service";
import type {
  TCustomerRequirementAnalysisStance,
  TCustomerRequirementVerifyMethod,
  TCustomerRequirementVerifyStatus,
  TCustomerRequirementWorkbenchData,
} from "@/types/customer-requirement";

const crService = new CustomerRequirementService();
const reqService = new RequirementService();
const clarifService = new RequirementClarificationService();

const parseError = (err: unknown, fallback = "操作失败，请稍后重试。"): string => {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object") {
    const obj = err as { error?: string; detail?: string };
    if (obj.error) return obj.error;
    if (obj.detail) return obj.detail;
  }
  return fallback;
};

/**
 * 客户需求全宽详情工作台（含左侧 288px 快速切换卡片流）的状态与突变 Hook。
 *
 * 严格遵守单向事实来源：任何属性、分析、澄清、验收标准、关联或审批操作完成后，
 * 自动拉取最新 workbench 详情并将最新 TRequirement 同步至左侧快速切换列表。
 */
export const useCustomerRequirementWorkbench = ({
  workspaceSlug,
  projectId,
  requirementId,
}: {
  workspaceSlug: string | undefined;
  projectId: string | undefined;
  requirementId: string | undefined;
}) => {
  const [data, setData] = useState<TCustomerRequirementWorkbenchData | null>(null);
  const [isLoading, setIsLoading] = useState(Boolean(workspaceSlug && projectId && requirementId));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [railItems, setRailItems] = useState<TRequirement[]>([]);
  const [isRailLoading, setIsRailLoading] = useState(false);

  const wbSeqRef = useRef(0);
  const railSeqRef = useRef(0);

  const syncRailItem = useCallback((updated: TRequirement) => {
    setRailItems((prev) => {
      if (!prev.length) return [updated];
      const exists = prev.some((r) => r.id === updated.id);
      if (!exists) return [updated, ...prev];
      return prev.map((r) => (r.id === updated.id ? updated : r));
    });
  }, []);

  const fetchRailItems = useCallback(async () => {
    if (!workspaceSlug || !projectId) return [];
    const seq = ++railSeqRef.current;
    setIsRailLoading(true);
    try {
      const target = { kind: "project_customer" as const, id: projectId };
      const all: TRequirement[] = [];
      let cursor: string | undefined;
      for (;;) {
        const page = await reqService.listRequirements(workspaceSlug, target, {
          perPage: 100,
          cursor,
        });
        all.push(...(page.results ?? []));
        if (!page.next_page_results || !page.next_cursor || all.length >= 500) break;
        cursor = page.next_cursor;
      }
      if (seq === railSeqRef.current) {
        setRailItems(all);
      }
      return all;
    } catch {
      return [];
    } finally {
      if (seq === railSeqRef.current) {
        setIsRailLoading(false);
      }
    }
  }, [projectId, workspaceSlug]);

  const fetchWorkbench = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!workspaceSlug || !projectId || !requirementId) return null;
      const seq = ++wbSeqRef.current;
      if (!opts?.silent) {
        setIsLoading(true);
      }
      setError(null);
      try {
        const res = await crService.getWorkbench(workspaceSlug, projectId, requirementId);
        if (seq === wbSeqRef.current) {
          setData(res);
          syncRailItem(res.requirement);
        }
        return res;
      } catch (err) {
        if (seq === wbSeqRef.current) {
          setError(parseError(err, "加载客户需求详情失败。"));
        }
        return null;
      } finally {
        if (seq === wbSeqRef.current) {
          setIsLoading(false);
        }
      }
    },
    [projectId, requirementId, syncRailItem, workspaceSlug]
  );

  useEffect(() => {
    void fetchRailItems();
  }, [fetchRailItems]);

  useEffect(() => {
    setData(null);
    void fetchWorkbench();
  }, [fetchWorkbench]);

  const patchRequirement = useCallback(
    async (patch: {
      builtin?: Partial<TRequirementBuiltinValues>;
      customer_category_id?: string | null;
      customer_source_id?: string | null;
      customer_stakeholder_ids?: string[];
      origin_ref?: TCustomerRequirementOriginRef;
      assignee_ids?: string[];
      attachments?: TRequirementAssetRef[];
    }) => {
      if (!workspaceSlug || !projectId || !data?.requirement) return null;
      const cur = data.requirement;
      setIsSaving(true);
      try {
        const mergedBuiltin: TRequirementBuiltinValues = {
          ...pickBuiltinValues(cur),
          ...(patch.builtin ?? {}),
          ...(patch.assignee_ids !== undefined
            ? { assignee_id: patch.assignee_ids[0] ?? null }
            : {}),
        };
        const updated = await reqService.updateRequirement(
          workspaceSlug,
          { kind: "project_customer", id: projectId },
          cur.id,
          {
            builtin: mergedBuiltin,
            version: cur.version,
            ...(patch.customer_category_id !== undefined
              ? { customer_category_id: patch.customer_category_id }
              : {}),
            ...(patch.customer_source_id !== undefined
              ? { customer_source_id: patch.customer_source_id }
              : {}),
            ...(patch.customer_stakeholder_ids !== undefined
              ? { customer_stakeholder_ids: patch.customer_stakeholder_ids }
              : {}),
            ...(patch.origin_ref !== undefined ? { origin_ref: patch.origin_ref } : {}),
            ...(patch.assignee_ids !== undefined ? { assignee_ids: patch.assignee_ids } : {}),
            ...(patch.attachments !== undefined ? { attachments: patch.attachments } : {}),
          }
        );
        syncRailItem(updated);
        await fetchWorkbench({ silent: true });
        return updated;
      } catch (err) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: "保存失败",
          message: parseError(err),
        });
        return null;
      } finally {
        setIsSaving(false);
      }
    },
    [data?.requirement, fetchWorkbench, projectId, syncRailItem, workspaceSlug]
  );

  const updateModule = useCallback(
    async (moduleId: string | null) => {
      if (!workspaceSlug || !projectId || !data?.requirement) return false;
      try {
        await reqService.setRequirementModule(
          workspaceSlug,
          { projectCustomerId: projectId },
          { requirement_ids: [data.requirement.id], module_id: moduleId }
        );
        await fetchWorkbench({ silent: true });
        return true;
      } catch (err) {
        setToast({ type: TOAST_TYPE.ERROR, title: "更新模块失败", message: parseError(err) });
        return false;
      }
    },
    [data?.requirement, fetchWorkbench, projectId, workspaceSlug]
  );

  const updateStatus = useCallback(
    async (statusOrPayload: TRequirementItemStatus | TRequirementStatusUpdatePayload) => {
      if (!workspaceSlug || !projectId || !data?.requirement) return null;
      setIsSaving(true);
      try {
        const updated = await reqService.updateRequirementStatus(
          workspaceSlug,
          { kind: "project_customer", id: projectId },
          data.requirement.id,
          statusOrPayload
        );
        syncRailItem(updated);
        await fetchWorkbench({ silent: true });
        return updated;
      } catch (err) {
        setToast({ type: TOAST_TYPE.ERROR, title: "更新状态失败", message: parseError(err) });
        throw err;
      } finally {
        setIsSaving(false);
      }
    },
    [data?.requirement, fetchWorkbench, projectId, syncRailItem, workspaceSlug]
  );

  const updateLifecycleStage = useCallback(
    async (stage: TCustomerRequirementLifecycleStage | null) => {
      if (!workspaceSlug || !projectId || !data?.requirement) return false;
      try {
        await crService.updateLifecycleStage(workspaceSlug, projectId, data.requirement.id, stage);
        await fetchWorkbench({ silent: true });
        return true;
      } catch (err) {
        setToast({ type: TOAST_TYPE.ERROR, title: "更新阶段失败", message: parseError(err) });
        return false;
      }
    },
    [data?.requirement, fetchWorkbench, projectId, workspaceSlug]
  );

  const discardChanges = useCallback(async () => {
    if (!workspaceSlug || !projectId || !data?.requirement?.approved_version) return false;
    setIsSaving(true);
    try {
      const updated = await reqService.rollbackRequirement(
        workspaceSlug,
        { kind: "project_customer", id: projectId },
        data.requirement.id,
        data.requirement.approved_version
      );
      syncRailItem(updated);
      await fetchWorkbench({ silent: true });
      setToast({
        type: TOAST_TYPE.SUCCESS,
        title: "已放弃改动",
        message: `已恢复至基线 v${data.requirement.approved_version}`,
      });
      return true;
    } catch (err) {
      setToast({ type: TOAST_TYPE.ERROR, title: "放弃改动失败", message: parseError(err) });
      return false;
    } finally {
      setIsSaving(false);
    }
  }, [data?.requirement, fetchWorkbench, projectId, syncRailItem, workspaceSlug]);

  // --- 需求分析 ---
  const saveAnalysis = useCallback(
    async (payload: {
      stance: TCustomerRequirementAnalysisStance;
      content: string;
      assumptions: string[];
      role_label?: string;
    }) => {
      if (!workspaceSlug || !projectId || !data?.requirement) return false;
      setIsSaving(true);
      try {
        await crService.upsertAnalysis(workspaceSlug, projectId, data.requirement.id, payload);
        await fetchWorkbench({ silent: true });
        setToast({ type: TOAST_TYPE.SUCCESS, title: "已保存需求分析并更新共识" });
        return true;
      } catch (err) {
        setToast({ type: TOAST_TYPE.ERROR, title: "保存需求分析失败", message: parseError(err) });
        return false;
      } finally {
        setIsSaving(false);
      }
    },
    [data?.requirement, fetchWorkbench, projectId, workspaceSlug]
  );

  const deleteAnalysis = useCallback(
    async (analysisId: string) => {
      if (!workspaceSlug || !projectId || !data?.requirement) return false;
      try {
        await crService.deleteAnalysis(workspaceSlug, projectId, data.requirement.id, analysisId);
        await fetchWorkbench({ silent: true });
        return true;
      } catch (err) {
        setToast({ type: TOAST_TYPE.ERROR, title: "删除失败", message: parseError(err) });
        return false;
      }
    },
    [data?.requirement, fetchWorkbench, projectId, workspaceSlug]
  );

  const bindAnalysisClarification = useCallback(
    async (analysisId: string, clarificationId: string) => {
      if (!workspaceSlug || !projectId || !data?.requirement) return false;
      try {
        await crService.linkAnalysisClarification(
          workspaceSlug,
          projectId,
          data.requirement.id,
          analysisId,
          clarificationId
        );
        await fetchWorkbench({ silent: true });
        return true;
      } catch (err) {
        setToast({ type: TOAST_TYPE.ERROR, title: "回写澄清单关联失败", message: parseError(err) });
        return false;
      }
    },
    [data?.requirement, fetchWorkbench, projectId, workspaceSlug]
  );

  // --- 验收标准 ---
  const addAcceptanceCriterion = useCallback(
    async (payload: {
      text: string;
      method: TCustomerRequirementVerifyMethod | string;
      test_case_id?: string | null;
      test_case_code?: string;
    }) => {
      if (!workspaceSlug || !projectId || !data?.requirement) return false;
      try {
        await crService.createAcceptanceCriterion(
          workspaceSlug,
          projectId,
          data.requirement.id,
          payload
        );
        await fetchWorkbench({ silent: true });
        return true;
      } catch (err) {
        setToast({ type: TOAST_TYPE.ERROR, title: "添加验收标准失败", message: parseError(err) });
        return false;
      }
    },
    [data?.requirement, fetchWorkbench, projectId, workspaceSlug]
  );

  const patchAcceptanceCriterion = useCallback(
    async (
      acId: string,
      payload: {
        text?: string;
        method?: TCustomerRequirementVerifyMethod | string;
        test_case_id?: string | null;
        test_case_code?: string;
        status?: TCustomerRequirementVerifyStatus;
      }
    ) => {
      if (!workspaceSlug || !projectId || !data?.requirement) return false;
      try {
        await crService.updateAcceptanceCriterion(
          workspaceSlug,
          projectId,
          data.requirement.id,
          acId,
          payload
        );
        await fetchWorkbench({ silent: true });
        return true;
      } catch (err) {
        setToast({ type: TOAST_TYPE.ERROR, title: "更新验收标准失败", message: parseError(err) });
        return false;
      }
    },
    [data?.requirement, fetchWorkbench, projectId, workspaceSlug]
  );

  const removeAcceptanceCriterion = useCallback(
    async (acId: string) => {
      if (!workspaceSlug || !projectId || !data?.requirement) return false;
      try {
        await crService.deleteAcceptanceCriterion(
          workspaceSlug,
          projectId,
          data.requirement.id,
          acId
        );
        await fetchWorkbench({ silent: true });
        return true;
      } catch (err) {
        setToast({ type: TOAST_TYPE.ERROR, title: "删除验收标准失败", message: parseError(err) });
        return false;
      }
    },
    [data?.requirement, fetchWorkbench, projectId, workspaceSlug]
  );

  // --- 上下游关联 ---
  const linkDevRequirements = useCallback(
    async (devReqIds: string[]) => {
      if (!workspaceSlug || !projectId || !data?.requirement || !devReqIds.length) return false;
      try {
        await crService.linkDevRequirements(workspaceSlug, projectId, data.requirement.id, devReqIds);
        await fetchWorkbench({ silent: true });
        return true;
      } catch (err) {
        setToast({ type: TOAST_TYPE.ERROR, title: "关联研发需求失败", message: parseError(err) });
        return false;
      }
    },
    [data?.requirement, fetchWorkbench, projectId, workspaceSlug]
  );

  const unlinkDevRequirement = useCallback(
    async (devReqId: string) => {
      if (!workspaceSlug || !projectId || !data?.requirement) return false;
      try {
        await crService.unlinkDevRequirement(workspaceSlug, projectId, data.requirement.id, devReqId);
        await fetchWorkbench({ silent: true });
        return true;
      } catch (err) {
        setToast({ type: TOAST_TYPE.ERROR, title: "取消关联失败", message: parseError(err) });
        return false;
      }
    },
    [data?.requirement, fetchWorkbench, projectId, workspaceSlug]
  );

  const linkIssues = useCallback(
    async (issueIds: string[]) => {
      if (!workspaceSlug || !projectId || !data?.requirement || !issueIds.length) return false;
      try {
        await crService.linkIssues(workspaceSlug, projectId, data.requirement.id, issueIds);
        await fetchWorkbench({ silent: true });
        return true;
      } catch (err) {
        setToast({ type: TOAST_TYPE.ERROR, title: "关联工作项失败", message: parseError(err) });
        return false;
      }
    },
    [data?.requirement, fetchWorkbench, projectId, workspaceSlug]
  );

  const unlinkIssue = useCallback(
    async (issueId: string) => {
      if (!workspaceSlug || !projectId || !data?.requirement) return false;
      try {
        await crService.unlinkIssue(workspaceSlug, projectId, data.requirement.id, issueId);
        await fetchWorkbench({ silent: true });
        return true;
      } catch (err) {
        setToast({ type: TOAST_TYPE.ERROR, title: "取消关联失败", message: parseError(err) });
        return false;
      }
    },
    [data?.requirement, fetchWorkbench, projectId, workspaceSlug]
  );

  const linkTestCases = useCallback(
    async (caseIds: string[]) => {
      if (!workspaceSlug || !projectId || !data?.requirement || !caseIds.length) return false;
      try {
        await crService.linkTestCases(workspaceSlug, projectId, data.requirement.id, caseIds);
        await fetchWorkbench({ silent: true });
        return true;
      } catch (err) {
        setToast({ type: TOAST_TYPE.ERROR, title: "关联测试用例失败", message: parseError(err) });
        return false;
      }
    },
    [data?.requirement, fetchWorkbench, projectId, workspaceSlug]
  );

  const unlinkTestCase = useCallback(
    async (caseId: string) => {
      if (!workspaceSlug || !projectId || !data?.requirement) return false;
      try {
        await crService.unlinkTestCase(workspaceSlug, projectId, data.requirement.id, caseId);
        await fetchWorkbench({ silent: true });
        return true;
      } catch (err) {
        setToast({ type: TOAST_TYPE.ERROR, title: "取消关联用例失败", message: parseError(err) });
        return false;
      }
    },
    [data?.requirement, fetchWorkbench, projectId, workspaceSlug]
  );

  const linkRisks = useCallback(
    async (riskIds: string[]) => {
      if (!workspaceSlug || !projectId || !data?.requirement || !riskIds.length) return false;
      try {
        await crService.linkRisks(workspaceSlug, projectId, data.requirement.id, riskIds);
        await fetchWorkbench({ silent: true });
        return true;
      } catch (err) {
        setToast({ type: TOAST_TYPE.ERROR, title: "关联风险失败", message: parseError(err) });
        return false;
      }
    },
    [data?.requirement, fetchWorkbench, projectId, workspaceSlug]
  );

  const unlinkRisk = useCallback(
    async (riskId: string) => {
      if (!workspaceSlug || !projectId || !data?.requirement) return false;
      try {
        await crService.unlinkRisk(workspaceSlug, projectId, data.requirement.id, riskId);
        await fetchWorkbench({ silent: true });
        return true;
      } catch (err) {
        setToast({ type: TOAST_TYPE.ERROR, title: "取消关联风险失败", message: parseError(err) });
        return false;
      }
    },
    [data?.requirement, fetchWorkbench, projectId, workspaceSlug]
  );

  const unlinkClarification = useCallback(
    async (clarificationId: string) => {
      if (!workspaceSlug || !projectId || !data?.requirement) return false;
      try {
        await clarifService.unlinkFromCustomerRequirement(
          workspaceSlug,
          projectId,
          data.requirement.id,
          clarificationId
        );
        await fetchWorkbench({ silent: true });
        return true;
      } catch (err) {
        setToast({ type: TOAST_TYPE.ERROR, title: "取消关联需求澄清失败", message: parseError(err) });
        return false;
      }
    },
    [data?.requirement, fetchWorkbench, projectId, workspaceSlug]
  );

  return {
    data,
    requirement: data?.requirement ?? null,
    isLoading,
    isSaving,
    error,
    railItems,
    isRailLoading,
    fetchWorkbench,
    fetchRailItems,
    patchRequirement,
    updateModule,
    updateStatus,
    updateLifecycleStage,
    discardChanges,
    saveAnalysis,
    deleteAnalysis,
    bindAnalysisClarification,
    addAcceptanceCriterion,
    patchAcceptanceCriterion,
    removeAcceptanceCriterion,
    linkDevRequirements,
    unlinkDevRequirement,
    linkIssues,
    unlinkIssue,
    linkTestCases,
    unlinkTestCase,
    linkRisks,
    unlinkRisk,
    unlinkClarification,
  };
};
