import { API_BASE_URL } from "@plane/constants";
import type {
  TCreateRequirementModulePayload,
  TCustomerRequirementConsensusSummary,
  TCustomerRequirementLifecycleStage,
  TProjectRequirement,
  TProjectRequirementsResponse,
  TRequirement,
  TRequirementFilter,
  TRequirementIssue,
  TRequirementsResponse,
  TMoveRequirementModulePayload,
  TRequirementModule,
  TRisk,
  TUpdateRequirementModulePayload,
} from "@plane/types";
import { APIService } from "@/services/api.service";
import type { TBulkModuleItem, TBulkModuleResult } from "@/services/qa/module-bulk.types";
import type {
  TCustomerRequirement,
  TCustomerRequirementAcceptanceCriterion,
  TCustomerRequirementAnalysis,
  TCustomerRequirementAnalysisStance,
  TCustomerRequirementLinkedTestCase,
  TCustomerRequirementStatus,
  TCustomerRequirementVerifyMethod,
  TCustomerRequirementVerifyStatus,
  TCustomerRequirementWorkbenchData,
} from "@/types/customer-requirement";

/** 反方向关联从哪一侧看：工作项详情 / 研发需求详情 */
export type TCustomerRequirementLinkOwner = "issue" | "requirement";

/** 客户需求模块树：节点形状与需求模块一致，侧栏共用 */
export type TCustomerRequirementModuleTree = {
  modules: TRequirementModule[];
  /** 项目下全部客户需求数，「全部需求」的计数 */
  total: number;
  /** 没挂模块的客户需求数，「未归类」的计数 */
  unassigned: number;
  /** 受控时的研发模式名称；空表示该研发模式未配置任何模块、项目内可自由维护 */
  locked_by_dev_mode_name?: string | null;
};

/** 把统一 Requirement 行规范化为外围关联选择器兼容的 TCustomerRequirement 形状 */
const toCustomerRequirementCompat = (row: TRequirement): TCustomerRequirement => ({
  id: row.id,
  project: row.project_id ?? undefined,
  project_id: row.project_id,
  code: row.display_id ?? row.code ?? "",
  display_id: row.display_id,
  title: row.title,
  description_html: row.description_html ?? "",
  data: row.data ?? {},
  module_id: row.module_id,
  module_name: row.module_name,
  requirement_type_id: row.requirement_type_id,
  owner_id: row.assignee_id,
  assignee_id: row.assignee_id,
  owner_detail: null,
  priority: row.priority,
  status: row.status as TCustomerRequirementStatus,
  close_reason_id: row.close_reason_id ?? null,
  close_reason_detail: row.close_reason_detail ?? null,
  close_reason_note: row.close_reason_note ?? "",
  closed_at: row.closed_at ?? null,
  review_status: row.approval_state,
  approval_state: row.approval_state,
  approved_version: row.approved_version,
  created_by: row.created_by,
  updated_by: row.updated_by,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

/**
 * 客户需求关联与选择器适配服务。
 * 主列表 / 详情 / 变更审批 / 版本 / Excel 已统一走 RequirementService({ kind: "project_customer", id: projectId })；
 * 这里保留外围关联接口（工作项 / 研发需求双向关联）以及给外围选择器拉取客户需求清单的兼容方法。
 */
export class CustomerRequirementService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  private base(workspaceSlug: string, projectId: string) {
    return `/api/workspaces/${workspaceSlug}/projects/${projectId}/customer-requirements`;
  }

  private moduleBase(workspaceSlug: string, projectId: string) {
    return `/api/workspaces/${workspaceSlug}/projects/${projectId}/customer-requirement-modules`;
  }

  /** 取响应体；失败时抛后端给的错误体。基类已有公开的 request(config)，不能重名 */
  private unwrap<T>(promise: Promise<{ data: T }>): Promise<T> {
    return promise
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /**
   * 顺着游标分页拉取项目下的客户需求列表，并转换成外围选择器（工作项 / 研发需求 / 澄清 / 文档）
   * 通用的轻量结构。
   */
  async list(
    workspaceSlug: string,
    projectId: string,
    params: { excludeClosed?: boolean } = {}
  ): Promise<TCustomerRequirement[]> {
    const url = `${this.base(workspaceSlug, projectId)}/`;
    const rows: TCustomerRequirement[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await this.unwrap<TRequirementsResponse | TCustomerRequirement[]>(
        this.get(url, {
          params: {
            per_page: 100,
            ...(params.excludeClosed ? { exclude_closed: "true" } : {}),
            ...(cursor ? { cursor } : {}),
          },
        })
      );
      if (Array.isArray(page)) return page;
      rows.push(...(page?.results ?? []).map(toCustomerRequirementCompat));
      if (!page?.next_page_results || !page.next_cursor) return rows;
      cursor = page.next_cursor;
    }
  }

  // --- 关联：工作项 / 研发需求（三处入口同一份数据，规则在后端 utils/customer_requirement_link.py） ---

  private projectBase(workspaceSlug: string, projectId: string) {
    return `/api/workspaces/${workspaceSlug}/projects/${projectId}`;
  }

  /** 客户需求 → 工作项：行与研发需求的「工作项」块同形（含归档，前端置灰） */
  listLinkedIssues(workspaceSlug: string, projectId: string, requirementId: string): Promise<TRequirementIssue[]> {
    return this.unwrap(this.get(`${this.base(workspaceSlug, projectId)}/${requirementId}/issues/`));
  }

  linkIssues(workspaceSlug: string, projectId: string, requirementId: string, issueIds: string[]): Promise<unknown> {
    return this.unwrap(this.post(`${this.base(workspaceSlug, projectId)}/${requirementId}/issues/`, { issues: issueIds }));
  }

  unlinkIssue(workspaceSlug: string, projectId: string, requirementId: string, issueId: string): Promise<unknown> {
    return this.unwrap(this.delete(`${this.base(workspaceSlug, projectId)}/${requirementId}/issues/${issueId}/`));
  }

  /**
   * 客户需求 → 研发需求：接口是分页信封（行与工作项详情「关联需求」同形），每页上限 100。
   * 关联条数没有上限（选择弹窗能跨页多选），这里顺着 next_cursor 拉完，块里的计数和解除才是全的。
   */
  async listLinkedDevRequirements(
    workspaceSlug: string,
    projectId: string,
    requirementId: string
  ): Promise<TProjectRequirement[]> {
    const url = `${this.base(workspaceSlug, projectId)}/${requirementId}/dev-requirements/`;
    const rows: TProjectRequirement[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await this.unwrap<TProjectRequirementsResponse>(
        this.get(url, { params: { per_page: 100, ...(cursor ? { cursor } : {}) } })
      );
      rows.push(...(page?.results ?? []));
      if (!page?.next_page_results || !page.next_cursor) return rows;
      cursor = page.next_cursor;
    }
  }

  linkDevRequirements(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    devRequirementIds: string[]
  ): Promise<unknown> {
    return this.unwrap(
      this.post(`${this.base(workspaceSlug, projectId)}/${requirementId}/dev-requirements/`, {
        requirements: devRequirementIds,
      })
    );
  }

  unlinkDevRequirement(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    devRequirementId: string
  ): Promise<unknown> {
    return this.unwrap(
      this.delete(`${this.base(workspaceSlug, projectId)}/${requirementId}/dev-requirements/${devRequirementId}/`)
    );
  }

  /**
   * 反方向：某个工作项 / 研发需求挂了哪些客户需求。``owner`` 指明从哪一侧看：
   * issue = 工作项详情，requirement = 研发需求详情（项目侧；产品侧按需求进过的项目逐个调）。
   */
  private ownerBase(workspaceSlug: string, projectId: string, owner: TCustomerRequirementLinkOwner, ownerId: string) {
    const segment = owner === "issue" ? "issues" : "requirements";
    return `${this.projectBase(workspaceSlug, projectId)}/${segment}/${ownerId}/customer-requirements`;
  }

  listByOwner(
    workspaceSlug: string,
    projectId: string,
    owner: TCustomerRequirementLinkOwner,
    ownerId: string
  ): Promise<TCustomerRequirement[]> {
    return this.unwrap(this.get(`${this.ownerBase(workspaceSlug, projectId, owner, ownerId)}/`));
  }

  linkToOwner(
    workspaceSlug: string,
    projectId: string,
    owner: TCustomerRequirementLinkOwner,
    ownerId: string,
    customerRequirementIds: string[]
  ): Promise<unknown> {
    return this.unwrap(
      this.post(`${this.ownerBase(workspaceSlug, projectId, owner, ownerId)}/`, {
        customer_requirements: customerRequirementIds,
      })
    );
  }

  unlinkFromOwner(
    workspaceSlug: string,
    projectId: string,
    owner: TCustomerRequirementLinkOwner,
    ownerId: string,
    customerRequirementId: string
  ): Promise<unknown> {
    return this.unwrap(
      this.delete(`${this.ownerBase(workspaceSlug, projectId, owner, ownerId)}/${customerRequirementId}/`)
    );
  }

  // --- 模块树 -----------------------------------------------------------------

  listModules(workspaceSlug: string, projectId: string): Promise<TCustomerRequirementModuleTree> {
    return this.unwrap(this.get(`${this.moduleBase(workspaceSlug, projectId)}/`));
  }

  createModule(
    workspaceSlug: string,
    projectId: string,
    payload: TCreateRequirementModulePayload
  ): Promise<TRequirementModule> {
    return this.unwrap(this.post(`${this.moduleBase(workspaceSlug, projectId)}/`, payload));
  }

  updateModule(
    workspaceSlug: string,
    projectId: string,
    moduleId: string,
    payload: TUpdateRequirementModulePayload
  ): Promise<TRequirementModule> {
    return this.unwrap(this.patch(`${this.moduleBase(workspaceSlug, projectId)}/${moduleId}/`, payload));
  }

  deleteModule(workspaceSlug: string, projectId: string, moduleId: string): Promise<void> {
    return this.unwrap(this.delete(`${this.moduleBase(workspaceSlug, projectId)}/${moduleId}/`));
  }

  moveModule(
    workspaceSlug: string,
    projectId: string,
    payload: TMoveRequirementModulePayload
  ): Promise<TRequirementModule> {
    return this.unwrap(this.post(`${this.moduleBase(workspaceSlug, projectId)}/move/`, payload));
  }

  /** 批量新建（缩进树），同级重名跳过 */
  bulkCreateModules(
    workspaceSlug: string,
    projectId: string,
    payload: { parent: string | null; items: TBulkModuleItem[] }
  ): Promise<TBulkModuleResult> {
    return this.unwrap(this.post(`${this.moduleBase(workspaceSlug, projectId)}/bulk/`, payload));
  }

  // --- 全生命周期工作台扩展接口 ------------------------------------------------

  getWorkbench(
    workspaceSlug: string,
    projectId: string,
    requirementId: string
  ): Promise<TCustomerRequirementWorkbenchData> {
    return this.unwrap(this.get(`${this.base(workspaceSlug, projectId)}/${requirementId}/workbench/`));
  }

  updateLifecycleStage(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    lifecycleStage: TCustomerRequirementLifecycleStage | null
  ): Promise<{
    id: string;
    lifecycle_stage: TCustomerRequirementLifecycleStage;
    lifecycle_stage_override: TCustomerRequirementLifecycleStage | null;
  }> {
    return this.unwrap(
      this.patch(`${this.base(workspaceSlug, projectId)}/${requirementId}/lifecycle-stage/`, {
        lifecycle_stage: lifecycleStage,
      })
    );
  }

  // --- 多人需求分析与一键转澄清 ------------------------------------------------

  listAnalyses(
    workspaceSlug: string,
    projectId: string,
    requirementId: string
  ): Promise<TCustomerRequirementAnalysis[]> {
    return this.unwrap(this.get(`${this.base(workspaceSlug, projectId)}/${requirementId}/analyses/`));
  }

  upsertAnalysis(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    payload: {
      stance: TCustomerRequirementAnalysisStance;
      content: string;
      assumptions: string[];
      role_label?: string;
    }
  ): Promise<{
    analysis: TCustomerRequirementAnalysis;
    analyses: TCustomerRequirementAnalysis[];
    consensus_summary: TCustomerRequirementConsensusSummary;
    lifecycle_stage: TCustomerRequirementLifecycleStage;
  }> {
    return this.unwrap(this.post(`${this.base(workspaceSlug, projectId)}/${requirementId}/analyses/`, payload));
  }

  deleteAnalysis(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    analysisId: string
  ): Promise<void> {
    return this.unwrap(
      this.delete(`${this.base(workspaceSlug, projectId)}/${requirementId}/analyses/${analysisId}/`)
    );
  }

  linkAnalysisClarification(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    analysisId: string,
    clarificationId: string
  ): Promise<TCustomerRequirementAnalysis> {
    return this.unwrap(
      this.post(
        `${this.base(workspaceSlug, projectId)}/${requirementId}/analyses/${analysisId}/link-clarification/`,
        { clarification_id: clarificationId }
      )
    );
  }

  // --- 结构化验收标准（AC） ----------------------------------------------------

  listAcceptanceCriteria(
    workspaceSlug: string,
    projectId: string,
    requirementId: string
  ): Promise<TCustomerRequirementAcceptanceCriterion[]> {
    return this.unwrap(this.get(`${this.base(workspaceSlug, projectId)}/${requirementId}/acceptance-criteria/`));
  }

  createAcceptanceCriterion(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    payload: {
      text: string;
      method: TCustomerRequirementVerifyMethod | string;
      test_case_id?: string | null;
      test_case_code?: string;
    }
  ): Promise<TCustomerRequirementAcceptanceCriterion> {
    return this.unwrap(
      this.post(`${this.base(workspaceSlug, projectId)}/${requirementId}/acceptance-criteria/`, payload)
    );
  }

  updateAcceptanceCriterion(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    acId: string,
    payload: {
      text?: string;
      method?: TCustomerRequirementVerifyMethod | string;
      test_case_id?: string | null;
      test_case_code?: string;
      status?: TCustomerRequirementVerifyStatus;
    }
  ): Promise<TCustomerRequirementAcceptanceCriterion> {
    return this.unwrap(
      this.patch(`${this.base(workspaceSlug, projectId)}/${requirementId}/acceptance-criteria/${acId}/`, payload)
    );
  }

  deleteAcceptanceCriterion(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    acId: string
  ): Promise<void> {
    return this.unwrap(
      this.delete(`${this.base(workspaceSlug, projectId)}/${requirementId}/acceptance-criteria/${acId}/`)
    );
  }

  // --- 测试用例 & 项目风险关联 -------------------------------------------------

  listLinkedTestCases(
    workspaceSlug: string,
    projectId: string,
    requirementId: string
  ): Promise<TCustomerRequirementLinkedTestCase[]> {
    return this.unwrap(this.get(`${this.base(workspaceSlug, projectId)}/${requirementId}/test-cases/`));
  }

  listCandidateTestCases(
    workspaceSlug: string,
    projectId: string,
    params: {
      customerRequirementId?: string;
      productId?: string;
      repositoryId?: string;
      search?: string;
    } = {}
  ): Promise<TCustomerRequirementLinkedTestCase[]> {
    return this.unwrap(
      this.get(`${this.projectBase(workspaceSlug, projectId)}/customer-requirement-candidate-cases/`, {
        params: {
          ...(params.customerRequirementId ? { customer_requirement_id: params.customerRequirementId } : {}),
          ...(params.productId ? { product_id: params.productId } : {}),
          ...(params.repositoryId ? { repository_id: params.repositoryId } : {}),
          ...(params.search ? { search: params.search } : {}),
        },
      })
    );
  }

  linkTestCases(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    testCaseIds: string[]
  ): Promise<TCustomerRequirementLinkedTestCase[]> {
    return this.unwrap(
      this.post(`${this.base(workspaceSlug, projectId)}/${requirementId}/test-cases/`, {
        test_cases: testCaseIds,
      })
    );
  }

  unlinkTestCase(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    testCaseId: string
  ): Promise<void> {
    return this.unwrap(
      this.delete(`${this.base(workspaceSlug, projectId)}/${requirementId}/test-cases/${testCaseId}/`)
    );
  }

  listLinkedRisks(workspaceSlug: string, projectId: string, requirementId: string): Promise<TRisk[]> {
    return this.unwrap(this.get(`${this.base(workspaceSlug, projectId)}/${requirementId}/risks/`));
  }

  linkRisks(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    riskIds: string[]
  ): Promise<TRisk[]> {
    return this.unwrap(
      this.post(`${this.base(workspaceSlug, projectId)}/${requirementId}/risks/`, {
        risks: riskIds,
      })
    );
  }

  unlinkRisk(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    riskId: string
  ): Promise<void> {
    return this.unwrap(
      this.delete(`${this.base(workspaceSlug, projectId)}/${requirementId}/risks/${riskId}/`)
    );
  }

  // --- CSV 台账导出 -----------------------------------------------------------

  async exportCsv(
    workspaceSlug: string,
    projectId: string,
    params: {
      search?: string;
      filters?: TRequirementFilter[];
      moduleId?: string | null;
      customerCategoryId?: string;
      lifecycleStage?: string;
      effectiveApprovalState?: string;
      quickKpi?: string;
      pendingAuthorId?: string;
    } = {}
  ): Promise<{ blob: Blob; filename: string }> {
    return this.get(
      `${this.base(workspaceSlug, projectId)}/csv/`,
      {
        params: {
          ...(params.search ? { search: params.search } : {}),
          ...(params.filters?.length ? { filters: JSON.stringify(params.filters) } : {}),
          ...(params.moduleId ? { module_id: params.moduleId } : {}),
          ...(params.customerCategoryId && params.customerCategoryId !== "all"
            ? { customer_category_id: params.customerCategoryId }
            : {}),
          ...(params.lifecycleStage && params.lifecycleStage !== "all"
            ? { lifecycle_stage: params.lifecycleStage }
            : {}),
          ...(params.effectiveApprovalState && params.effectiveApprovalState !== "all"
            ? { effective_approval_state: params.effectiveApprovalState }
            : {}),
          ...(params.quickKpi && params.quickKpi !== "all" ? { quick_kpi: params.quickKpi } : {}),
          ...(params.pendingAuthorId && params.pendingAuthorId !== "all"
            ? { pending_author_id: params.pendingAuthorId }
            : {}),
        },
      },
      { responseType: "blob" }
    )
      .then((response) => {
        const disposition = response?.headers?.["content-disposition"] as string | undefined;
        let filename = "客户需求台账.csv";
        if (disposition) {
          const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
          if (utf8Match?.[1]) {
            try {
              filename = decodeURIComponent(utf8Match[1]);
            } catch {
              filename = utf8Match[1];
            }
          } else {
            filename = disposition.match(/filename="?([^";]+)"?/i)?.[1] ?? filename;
          }
        }
        return { blob: response?.data as Blob, filename };
      })
      .catch(async (error) => {
        const data = error?.response?.data;
        if (data instanceof Blob) {
          try {
            throw JSON.parse(await data.text());
          } catch {
            throw { error: "导出 CSV 失败，请稍后重试。" };
          }
        }
        throw data;
      });
  }
}
