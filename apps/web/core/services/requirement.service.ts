import { readZoneSkippedCount } from "@/helpers/network-zone.helper";
import { API_BASE_URL } from "@plane/constants";
import type {
  TCreateRequirementLibraryPayload,
  TCreateRequirementModulePayload,
  TCustomerRequirementOriginRef,
  TLinkableRequirementsResponse,
  TLinkableTestCasesResponse,
  TProductProject,
  TProjectRequirement,
  TProjectRequirementCreatePayload,
  TProjectRequirementCreateResponse,
  TProjectRequirementLinkResponse,
  TProjectRequirementModulesResponse,
  TProfileRequirementsResponse,
  TProjectRequirementsResponse,
  TRequirement,
  TRequirementApprovalAction,
  TRequirementApprovalInboxResponse,
  TRequirementAssetRef,
  TRequirementBaseline,
  TRequirementBaselineCompareResponse,
  TRequirementBaselineCreated,
  TRequirementBaselineEntriesResponse,
  TRequirementBaselinePayload,
  TRequirementBaselinePreview,
  TRequirementBaselinesResponse,
  TRequirementBatchSavePayload,
  TRequirementBatchSaveResponse,
  TRequirementBuiltinValues,
  TRequirementBulkUpdatePayload,
  TRequirementBulkUpdateResponse,
  TRequirementChangeItemsResponse,
  TRequirementChangeRequest,
  TRequirementChangeRequestDetail,
  TRequirementChangeRequestsResponse,
  TRequirementChangeStatus,
  TRequirementChangeType,
  TRequirementConfiguration,
  TRequirementContainerLinkPayload,
  TRequirementData,
  TRequirementExcelImportResponse,
  TRequirementExcelScope,
  TRequirementExcelValidation,
  TRequirementFilter,
  TRequirementImportableLibrary,
  TRequirementImportPayload,
  TRequirementImportResponse,
  TRequirementIssue,
  TRequirementItemStatus,
  TRequirementLibrary,
  TRequirementLibraryConfiguration,
  TRequirementModule,
  TRequirementModuleScope,
  TRequirementModuleTreeResponse,
  TRequirementProjectSubmitChangePayload,
  TRequirementBulkScopeMode,
  TRequirementBulkScopeResponse,
  TRequirementScopeResponse,
  TRequirementSource,
  TRequirementsResponse,
  TRequirementStatusUpdatePayload,
  TRequirementSubmitReviewPayload,
  TRequirementTestCase,
  TRequirementTrailResponse,
  TRequirementVersionsResponse,
  TSetRequirementModulePayload,
  TMoveRequirementModulePayload,
  TUpdateRequirementLibraryPayload,
  TUpdateRequirementModulePayload,
} from "@plane/types";
import type { TBulkDeleteModuleResult, TBulkModuleItem, TBulkModuleResult } from "@/services/qa/module-bulk.types";
import { APIService } from "@/services/api.service";

/** 标准库模块（工作区下给标准库分组的树）：节点形状与需求模块一致，侧栏共用 */
export type TRequirementLibraryModule = TRequirementModule;

export type TRequirementLibraryModuleTreeResponse = {
  modules: TRequirementLibraryModule[];
  /** 工作区全部标准库数，「全部标准库」的计数 */
  total: number;
  /** 没挂模块的标准库数，「未归类」的计数 */
  unassigned: number;
};

/**
 * 从 Content-Disposition 解析下载文件名，支持 RFC5987 的 `filename*=UTF-8''...`。
 * 与 services/issue/issue.service.ts 里那份同形 —— 后端也用的同一个响应头工具。
 */
function parseAttachmentFilename(disposition?: string): string | null {
  if (!disposition) return null;
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      return utf8Match[1];
    }
  }
  return disposition.match(/filename="?([^";]+)"?/i)?.[1] ?? null;
}

/**
 * responseType 是 blob 时，出错的响应体也会被当成 blob 收下来。不解回文本的话，调用方
 * 拿到的是一个没法读的 Blob，错误提示会变成一句「[object Blob]」。
 */
async function unwrapBlobError(error: any) {
  const data = error?.response?.data;
  if (data instanceof Blob) {
    try {
      return JSON.parse(await data.text());
    } catch {
      return { error: "导出失败，请稍后重试。" };
    }
  }
  return data;
}

/** 需求接口的作用域。product = 归属（可写），project = 引用（只读） */
export type TRequirementScope = { kind: "product" | "project"; id: string };

/** 需求归属主体：产品研发需求或项目客户需求（传字符串默认视为 productId，兼容旧调用） */
export type TRequirementOwnerTarget = string | { kind: "product" | "project_customer"; id: string };

/** 跨页「选择全部 N 条」带回的单行轻量门控摘要，供同操作栏的移动 / 删除 / 提审直接判定 */
export type TRequirementSelectionSummary = {
  id: string;
  version: number;
  is_reference: boolean;
  deletable: boolean;
  can_submit_review: boolean;
  module_id?: string | null;
  requirement_type_id?: string | null;
};

/** 项目需求配置：在产品配置的形状上多一份「当前用户能改哪些产品的需求内容」 */
export type TProjectRequirementConfiguration = TRequirementConfiguration & {
  editable_product_ids?: string[];
};

/** 需求列表的查询参数：项目需求页与 profile 需求 tab 共用同一套 */
export type TRequirementListParams = {
  cursor?: string;
  perPage?: number;
  search?: string;
  filters?: TRequirementFilter[];
  requirementTypeId?: string;
  /** 只看某个产品来的需求；逗号分隔多值 */
  productId?: string;
  /** 按需求级状态筛选；逗号分隔多值 */
  status?: string;
  statusNotIn?: string;
  title?: string;
  titleNotContains?: string;
  titleIsEmpty?: boolean;
  titleIsNotEmpty?: boolean;
  approvalState?: string;
  approvalStateNotIn?: string;
  priority?: string;
  priorityNotIn?: string;
  assigneeId?: string;
  assigneeIdNotIn?: string;
  requirementTypeIdNotIn?: string;
  startDate?: string;
  startDateFrom?: string;
  startDateTo?: string;
  startDateIsEmpty?: boolean;
  startDateIsNotEmpty?: boolean;
  targetDate?: string;
  targetDateFrom?: string;
  targetDateTo?: string;
  targetDateIsEmpty?: boolean;
  targetDateIsNotEmpty?: boolean;
  ids?: string[];
  /** 关联选择器用：排除已关联到该迭代的行 */
  exclude_cycle_id?: string;
  /** 关联选择器用：排除已关联到该发布单的行 */
  exclude_release_id?: string;
  /** 关联选择器用：排除已关联到该工作项的行 */
  exclude_issue_id?: string;
  /** 关联选择器用：排除已关联到该客户需求的行 */
  exclude_customer_requirement_id?: string;
  /** 关联选择器用：排除已关闭的需求（主列表不带 —— 项目页仍要看到已关闭需求） */
  excludeClosed?: boolean;
  /** 列头排序字段 key（内置列或根自定义字段 UUID）；不传保持默认排序 */
  orderBy?: string;
  order?: "asc" | "desc";
  /** 左侧模块树的过滤（含子模块）；模块归产品，项目侧只读 */
  moduleId?: string;
  /** profile「需求」tab：与本人关系 assigned / created / overdue，逗号分隔取并集 */
  userRelation?: string;
  /** 选择器「按编号或标题搜索」：只匹配 display_id / title，不扫自定义字段 */
  searchIn?: "id_title";
};

const buildRequirementListParams = (params: TRequirementListParams) => ({
  ...(params.cursor ? { cursor: params.cursor } : {}),
  ...(params.perPage ? { per_page: params.perPage } : {}),
  ...(params.search ? { search: params.search } : {}),
  ...(params.filters?.length ? { filters: JSON.stringify(params.filters) } : {}),
  ...(params.requirementTypeId ? { requirement_type_id: params.requirementTypeId } : {}),
  ...(params.productId ? { product_id: params.productId } : {}),
  ...(params.status ? { status: params.status } : {}),
  ...(params.statusNotIn ? { status__not_in: params.statusNotIn } : {}),
  ...(params.title ? { title: params.title } : {}),
  ...(params.titleNotContains ? { title__not_contains: params.titleNotContains } : {}),
  ...(params.titleIsEmpty ? { title__is_empty: "true" } : {}),
  ...(params.titleIsNotEmpty ? { title__is_not_empty: "true" } : {}),
  ...(params.approvalState ? { approval_state: params.approvalState } : {}),
  ...(params.approvalStateNotIn ? { approval_state__not_in: params.approvalStateNotIn } : {}),
  ...(params.priority ? { priority: params.priority } : {}),
  ...(params.priorityNotIn ? { priority__not_in: params.priorityNotIn } : {}),
  ...(params.assigneeId ? { assignee_id: params.assigneeId } : {}),
  ...(params.assigneeIdNotIn ? { assignee_id__not_in: params.assigneeIdNotIn } : {}),
  ...(params.requirementTypeIdNotIn ? { requirement_type_id__not_in: params.requirementTypeIdNotIn } : {}),
  ...(params.startDate ? { start_date: params.startDate } : {}),
  ...(params.startDateFrom ? { start_date_from: params.startDateFrom } : {}),
  ...(params.startDateTo ? { start_date_to: params.startDateTo } : {}),
  ...(params.startDateIsEmpty ? { start_date__is_empty: "true" } : {}),
  ...(params.startDateIsNotEmpty ? { start_date__is_not_empty: "true" } : {}),
  ...(params.targetDate ? { target_date: params.targetDate } : {}),
  ...(params.targetDateFrom ? { target_date_from: params.targetDateFrom } : {}),
  ...(params.targetDateTo ? { target_date_to: params.targetDateTo } : {}),
  ...(params.targetDateIsEmpty ? { target_date__is_empty: "true" } : {}),
  ...(params.targetDateIsNotEmpty ? { target_date__is_not_empty: "true" } : {}),
  ...(params.ids?.length ? { ids: params.ids.join(",") } : {}),
  ...(params.exclude_cycle_id ? { exclude_cycle_id: params.exclude_cycle_id } : {}),
  ...(params.exclude_release_id ? { exclude_release_id: params.exclude_release_id } : {}),
  ...(params.exclude_issue_id ? { exclude_issue_id: params.exclude_issue_id } : {}),
  ...(params.exclude_customer_requirement_id
    ? { exclude_customer_requirement_id: params.exclude_customer_requirement_id }
    : {}),
  ...(params.excludeClosed ? { exclude_closed: "true" } : {}),
  ...(params.orderBy ? { order_by: params.orderBy, order: params.order ?? "desc" } : {}),
  ...(params.moduleId ? { module_id: params.moduleId } : {}),
  ...(params.userRelation ? { user_relation: params.userRelation } : {}),
  ...(params.searchIn ? { search_in: params.searchIn } : {}),
});

export class RequirementService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  /**
   * 作用域前缀。产品是需求的**归属**，项目只是**引用** —— 两个作用域下的能力完全
   * 不同（项目侧没有任何内容写入口），所以不要拿它当通用的「换个 id 就行」开关。
   */
  private scopeRoot(workspaceSlug: string, scope: TRequirementScope) {
    const segment = scope.kind === "product" ? "products" : "projects";
    return `/api/workspaces/${workspaceSlug}/${segment}/${scope.id}`;
  }

  private resolveOwnerTarget(target: TRequirementOwnerTarget): { kind: "product" | "project_customer"; id: string } {
    return typeof target === "string" ? { kind: "product", id: target } : target;
  }

  /** 产品研发需求或项目客户需求条目的作用域前缀 */
  private requirementsRoot(workspaceSlug: string, target: TRequirementOwnerTarget) {
    const resolved = this.resolveOwnerTarget(target);
    if (resolved.kind === "project_customer") {
      return `/api/workspaces/${workspaceSlug}/projects/${resolved.id}/customer-requirements`;
    }
    return `${this.scopeRoot(workspaceSlug, { kind: "product", id: resolved.id })}/requirements`;
  }

  /** 项目引用的需求 */
  private projectRequirementsRoot(workspaceSlug: string, projectId: string) {
    return `${this.scopeRoot(workspaceSlug, { kind: "project", id: projectId })}/requirements`;
  }

  /** 迭代关联的需求 */
  private cycleRequirementsRoot(workspaceSlug: string, projectId: string, cycleId: string) {
    return `${this.scopeRoot(workspaceSlug, { kind: "project", id: projectId })}/cycles/${cycleId}/requirements`;
  }

  /** 发布单关联的需求 */
  private releaseRequirementsRoot(workspaceSlug: string, projectId: string, releaseId: string) {
    return `${this.scopeRoot(workspaceSlug, { kind: "project", id: projectId })}/releases/${releaseId}/requirements`;
  }

  /** 需求关联的工作项。方向与容器关联相反：需求是主语，工作项是宾语 */
  private requirementIssuesRoot(workspaceSlug: string, projectId: string, requirementId: string) {
    return `${this.scopeRoot(workspaceSlug, { kind: "project", id: projectId })}/requirements/${requirementId}/issues`;
  }

  /** 工作项关联的需求。同一张 RequirementIssue 表的另一个方向，服务端复用容器关联基类 */
  private issueRequirementsRoot(workspaceSlug: string, projectId: string, issueId: string) {
    return `${this.scopeRoot(workspaceSlug, { kind: "project", id: projectId })}/issues/${issueId}/requirements`;
  }

  /**
   * 需求关联的测试用例。**产品作用域**，与工作项关联（项目作用域）不同 —— 用例的
   * project 来自 repository 且可空（共享用例库），一条需求的关联用例横跨它进过的所有
   * 项目，按单个项目切开表达不出来。用例侧的反向入口在 services/qa/case.service.ts。
   */
  private requirementTestCasesRoot(workspaceSlug: string, productId: string, requirementId: string) {
    return `${this.requirementsRoot(workspaceSlug, productId)}/${requirementId}/test-cases`;
  }

  /** 变更单的作用域前缀：支持产品研发需求与项目客户需求 */
  private changeRequestsRoot(workspaceSlug: string, target: TRequirementOwnerTarget) {
    const resolved = this.resolveOwnerTarget(target);
    if (resolved.kind === "project_customer") {
      return `/api/workspaces/${workspaceSlug}/projects/${resolved.id}/customer-requirement-change-requests`;
    }
    return `${this.scopeRoot(workspaceSlug, { kind: "product", id: resolved.id })}/requirement-change-requests`;
  }

  /** 基线快照的作用域前缀 */
  private baselinesRoot(workspaceSlug: string, productId: string) {
    return `${this.scopeRoot(workspaceSlug, { kind: "product", id: productId })}/requirement-baselines`;
  }

  /**
   * Excel 导入 / 导出的作用域前缀。产品需求、项目客户需求与标准库条目共用同一组 handler
   * （后端挂在 BaseRequirementRowViewSet 上），这里把三条路径收敛成一个分派。
   */
  private excelRoot(workspaceSlug: string, scope: TRequirementExcelScope, entityId: string) {
    if (scope === "product") return `${this.requirementsRoot(workspaceSlug, entityId)}/excel`;
    if (scope === "project_customer") {
      return `${this.requirementsRoot(workspaceSlug, { kind: "project_customer", id: entityId })}/excel`;
    }
    return `/api/workspaces/${workspaceSlug}/requirement-libraries/${entityId}/items/excel`;
  }

  /* --- 需求 Excel 导入 / 导出 ------------------------------------------- */

  /**
   * 导出（或下载空模板）。
   *
   * 返回 blob 而不是让浏览器直接跳转：接口带鉴权头，`window.open` 拿不到；而且出错时
   * 后端返回的是 JSON，需要在这里解回来（见下面的 catch）。
   */
  async exportRequirementsExcel(
    workspaceSlug: string,
    scope: TRequirementExcelScope,
    entityId: string,
    params?: {
      search?: string;
      filters?: TRequirementFilter[];
      /** 类型视图导出单个 Sheet；默认视图不传，按需求类型分 Sheet 导全部 */
      requirementTypeIds?: string[];
      /** 只出表头的空模板 */
      template?: boolean;
    }
  ): Promise<{ blob: Blob; filename: string }> {
    return this.get(
      `${this.excelRoot(workspaceSlug, scope, entityId)}/`,
      {
        params: {
          ...(params?.search ? { search: params.search } : {}),
          ...(params?.filters?.length ? { filters: JSON.stringify(params.filters) } : {}),
          ...(params?.requirementTypeIds?.length
            ? { requirement_type_id: params.requirementTypeIds.join(",") }
            : {}),
          ...(params?.template ? { template: "1" } : {}),
        },
      },
      { responseType: "blob" }
    )
      .then((response) => ({
        blob: response?.data as Blob,
        filename: parseAttachmentFilename(response?.headers?.["content-disposition"]) ?? "需求.xlsx",
      }))
      .catch(async (error) => {
        throw await unwrapBlobError(error);
      });
  }

  /** 上传文件做逐行校验，不写库。返回的结果直接喂给预览表格 */
  async validateRequirementExcelImport(
    workspaceSlug: string,
    scope: TRequirementExcelScope,
    entityId: string,
    formData: FormData
  ): Promise<TRequirementExcelValidation> {
    return this.post(`${this.excelRoot(workspaceSlug, scope, entityId)}/validate/`, formData, {
      headers: { "Content-Type": "multipart/form-data" },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 导出导入校验错误报告（原模板结构回写 Sheet + 汇总错误清单 Sheet） */
  async exportRequirementExcelErrorReport(
    workspaceSlug: string,
    scope: TRequirementExcelScope,
    entityId: string,
    formData: FormData
  ): Promise<{ blob: Blob; filename: string }> {
    return this.post(`${this.excelRoot(workspaceSlug, scope, entityId)}/error-report/`, formData, {
      headers: { "Content-Type": "multipart/form-data" },
      responseType: "blob",
    })
      .then((response) => ({
        blob: response?.data as Blob,
        filename: parseAttachmentFilename(response?.headers?.["content-disposition"]) ?? "导入错误报告.xlsx",
      }))
      .catch(async (error) => {
        throw await unwrapBlobError(error);
      });
  }

  /** 正式导入。row_keys 省略表示导入全部通过校验的行 */
  async importRequirementsExcel(
    workspaceSlug: string,
    scope: TRequirementExcelScope,
    entityId: string,
    formData: FormData
  ): Promise<TRequirementExcelImportResponse> {
    return this.post(`${this.excelRoot(workspaceSlug, scope, entityId)}/import/`, formData, {
      headers: { "Content-Type": "multipart/form-data" },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /* --- 需求标准库 ------------------------------------------------------- */

  async listLibraries(workspaceSlug: string): Promise<TRequirementLibrary[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/requirement-libraries/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getLibrary(workspaceSlug: string, libraryId: string): Promise<TRequirementLibrary> {
    return this.get(`/api/workspaces/${workspaceSlug}/requirement-libraries/${libraryId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async createLibrary(workspaceSlug: string, payload: TCreateRequirementLibraryPayload): Promise<TRequirementLibrary> {
    return this.post(`/api/workspaces/${workspaceSlug}/requirement-libraries/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateLibrary(
    workspaceSlug: string,
    libraryId: string,
    payload: TUpdateRequirementLibraryPayload
  ): Promise<TRequirementLibrary> {
    return this.patch(`/api/workspaces/${workspaceSlug}/requirement-libraries/${libraryId}/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async deleteLibrary(workspaceSlug: string, libraryId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/requirement-libraries/${libraryId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 保存标准库顺序：全部库，或某个模块下的那几个（其余库位置不动） */
  async reorderLibraries(workspaceSlug: string, libraryIds: string[]): Promise<void> {
    return this.post(`/api/workspaces/${workspaceSlug}/requirement-libraries/reorder/`, { library_ids: libraryIds })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /* --- 标准库模块（给标准库分组的树） --------------------------------------- */

  async listLibraryModules(workspaceSlug: string): Promise<TRequirementLibraryModuleTreeResponse> {
    return this.get(`/api/workspaces/${workspaceSlug}/requirement-library-modules/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async createLibraryModule(
    workspaceSlug: string,
    data: TCreateRequirementModulePayload
  ): Promise<TRequirementLibraryModule> {
    return this.post(`/api/workspaces/${workspaceSlug}/requirement-library-modules/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateLibraryModule(
    workspaceSlug: string,
    moduleId: string,
    data: TUpdateRequirementModulePayload
  ): Promise<TRequirementLibraryModule> {
    return this.patch(`/api/workspaces/${workspaceSlug}/requirement-library-modules/${moduleId}/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 删除模块连带删子模块；模块下的标准库回到「未归类」 */
  async deleteLibraryModule(workspaceSlug: string, moduleId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/requirement-library-modules/${moduleId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async moveLibraryModule(
    workspaceSlug: string,
    data: TMoveRequirementModulePayload
  ): Promise<TRequirementLibraryModule> {
    return this.post(`/api/workspaces/${workspaceSlug}/requirement-library-modules/move/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 批量新建（缩进树），同级重名跳过 */
  async bulkCreateLibraryModules(
    workspaceSlug: string,
    data: { parent: string | null; items: TBulkModuleItem[] }
  ): Promise<TBulkModuleResult> {
    return this.post(`/api/workspaces/${workspaceSlug}/requirement-library-modules/bulk/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 批量删除标准库分组模块（级联删除子模块，挂靠的标准库回到未归类） */
  async bulkDeleteLibraryModules(workspaceSlug: string, moduleIds: string[]): Promise<TBulkDeleteModuleResult> {
    return this.post(`/api/workspaces/${workspaceSlug}/requirement-library-modules/bulk-delete/`, {
      module_ids: moduleIds,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getLibraryConfiguration(
    workspaceSlug: string,
    libraryId: string
  ): Promise<TRequirementLibraryConfiguration> {
    return this.get(`/api/workspaces/${workspaceSlug}/requirement-libraries/${libraryId}/configuration/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async listLibraryItems(
    workspaceSlug: string,
    libraryId: string,
    params: {
      cursor?: string;
      perPage?: number;
      search?: string;
      filters?: TRequirementFilter[];
      /** 按 id 直取，供父项选择器回显不在当前页的行 */
      ids?: string[];
      /** 藏掉已经导进该产品的条目 —— 导入弹窗的候选池用，必须在服务端剔除才能保住分页 */
      excludeImportedIntoProduct?: string;
      /** 按模块过滤（含子模块）；`"none"` = 只看未挂靠的条目；不传 = 全部 */
      moduleId?: string;
      /** 列头排序字段 key 与方向 */
      orderBy?: string;
      order?: "asc" | "desc";
    } = {}
  ): Promise<TRequirementsResponse> {
    return this.get(`/api/workspaces/${workspaceSlug}/requirement-libraries/${libraryId}/items/`, {
      params: {
        ...(params.cursor ? { cursor: params.cursor } : {}),
        ...(params.perPage ? { per_page: params.perPage } : {}),
        ...(params.search ? { search: params.search } : {}),
        ...(params.filters?.length ? { filters: JSON.stringify(params.filters) } : {}),
        ...(params.ids?.length ? { ids: params.ids.join(",") } : {}),
        ...(params.excludeImportedIntoProduct
          ? { exclude_imported_into_product: params.excludeImportedIntoProduct }
          : {}),
        ...(params.moduleId ? { module_id: params.moduleId } : {}),
        ...(params.orderBy ? { order_by: params.orderBy, order: params.order ?? "desc" } : {}),
      },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 与 listLibraryItems 同样的筛选口径，只回命中的 id、不分页（导入弹窗跨页全选用） */
  async listLibraryItemIds(
    workspaceSlug: string,
    libraryId: string,
    params: {
      search?: string;
      filters?: TRequirementFilter[];
      moduleId?: string;
      excludeImportedIntoProduct?: string;
    } = {}
  ): Promise<string[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/requirement-libraries/${libraryId}/items/`, {
      params: {
        ids_only: "true",
        ...(params.search ? { search: params.search } : {}),
        ...(params.filters?.length ? { filters: JSON.stringify(params.filters) } : {}),
        ...(params.excludeImportedIntoProduct
          ? { exclude_imported_into_product: params.excludeImportedIntoProduct }
          : {}),
        ...(params.moduleId ? { module_id: params.moduleId } : {}),
      },
    })
      .then((response) => (response?.data?.ids ?? []) as string[])
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 与 listLibraryItemIds 同端点，返回带门控摘要的 items（标准库列表底栏「选择全部 N 条」用） */
  async listLibraryItemSummaries(
    workspaceSlug: string,
    libraryId: string,
    params: {
      search?: string;
      filters?: TRequirementFilter[];
      moduleId?: string;
      excludeImportedIntoProduct?: string;
    } = {}
  ): Promise<TRequirementSelectionSummary[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/requirement-libraries/${libraryId}/items/`, {
      params: {
        ids_only: "true",
        ...(params.search ? { search: params.search } : {}),
        ...(params.filters?.length ? { filters: JSON.stringify(params.filters) } : {}),
        ...(params.excludeImportedIntoProduct
          ? { exclude_imported_into_product: params.excludeImportedIntoProduct }
          : {}),
        ...(params.moduleId ? { module_id: params.moduleId } : {}),
      },
    })
      .then((response) => (response?.data?.items ?? []) as TRequirementSelectionSummary[])
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async createLibraryItem(
    workspaceSlug: string,
    libraryId: string,
    payload: {
      data: TRequirementData;
      /** 手填编号，必填非空、库内唯一（服务端校验，不校验格式） */
      code: string;
      before_id?: string;
      after_id?: string;
    }
  ): Promise<TRequirement> {
    return this.post(`/api/workspaces/${workspaceSlug}/requirement-libraries/${libraryId}/items/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateLibraryItem(
    workspaceSlug: string,
    libraryId: string,
    itemId: string,
    payload: {
      data: TRequirementData;
      builtin?: TRequirementBuiltinValues;
      version: number;
      /** 手填编号；不带 = 不改 */
      code?: string;
      /** 需求级附件整组替换；不带 = 不改 */
      attachments?: TRequirementAssetRef[];
    }
  ): Promise<TRequirement> {
    return this.patch(
      `/api/workspaces/${workspaceSlug}/requirement-libraries/${libraryId}/items/${itemId}/`,
      payload
    )
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async deleteLibraryItem(workspaceSlug: string, libraryId: string, itemId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/requirement-libraries/${libraryId}/items/${itemId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async bulkDeleteLibraryItems(workspaceSlug: string, libraryId: string, itemIds: string[]): Promise<void> {
    return this.post(`/api/workspaces/${workspaceSlug}/requirement-libraries/${libraryId}/items/bulk-delete/`, {
      ids: itemIds,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async bulkSaveLibraryItems(
    workspaceSlug: string,
    libraryId: string,
    payload: TRequirementBatchSavePayload
  ): Promise<TRequirementBatchSaveResponse> {
    return this.post(
      `/api/workspaces/${workspaceSlug}/requirement-libraries/${libraryId}/items/bulk-save/`,
      payload
    )
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async bulkUpdateLibraryItems(
    workspaceSlug: string,
    libraryId: string,
    payload: TRequirementBulkUpdatePayload
  ): Promise<TRequirementBulkUpdateResponse> {
    return this.post(
      `/api/workspaces/${workspaceSlug}/requirement-libraries/${libraryId}/items/bulk-update/`,
      payload
    )
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /* --- 需求模块（标准库 / 产品各一棵独立的树） ----------------------------- */

  /** 模块树的 URL 根：库、产品与项目客户需求三组前缀，由 scope 分派 */
  private modulesRoot(workspaceSlug: string, scope: TRequirementModuleScope) {
    if ("libraryId" in scope) {
      return `/api/workspaces/${workspaceSlug}/requirement-libraries/${scope.libraryId}/modules`;
    }
    if ("projectCustomerId" in scope) {
      return `/api/workspaces/${workspaceSlug}/projects/${scope.projectCustomerId}/customer-requirement-modules`;
    }
    return `/api/workspaces/${workspaceSlug}/products/${scope.productId}/requirement-modules`;
  }

  /** 批量挂靠/移动端点挂在条目路由下，与模块树的前缀不同 */
  private setModuleRoot(workspaceSlug: string, scope: TRequirementModuleScope) {
    if ("libraryId" in scope) {
      return `/api/workspaces/${workspaceSlug}/requirement-libraries/${scope.libraryId}/items/set-module`;
    }
    if ("projectCustomerId" in scope) {
      return `/api/workspaces/${workspaceSlug}/projects/${scope.projectCustomerId}/customer-requirements/set-module`;
    }
    return `/api/workspaces/${workspaceSlug}/products/${scope.productId}/requirements/set-module`;
  }

  /** 一次拿整棵树 + 子树累加计数 + 作用域总数（「全部」节点的计数） */
  async listRequirementModules(
    workspaceSlug: string,
    scope: TRequirementModuleScope
  ): Promise<TRequirementModuleTreeResponse> {
    return this.get(`${this.modulesRoot(workspaceSlug, scope)}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async createRequirementModule(
    workspaceSlug: string,
    scope: TRequirementModuleScope,
    payload: TCreateRequirementModulePayload
  ): Promise<TRequirementModule> {
    return this.post(`${this.modulesRoot(workspaceSlug, scope)}/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateRequirementModule(
    workspaceSlug: string,
    scope: TRequirementModuleScope,
    moduleId: string,
    payload: TUpdateRequirementModulePayload
  ): Promise<TRequirementModule> {
    return this.patch(`${this.modulesRoot(workspaceSlug, scope)}/${moduleId}/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 批量新建：在 parent（null = 一级）下按缩进树建一批模块，同级重名跳过 */
  async bulkCreateRequirementModules(
    workspaceSlug: string,
    scope: TRequirementModuleScope,
    payload: { parent: string | null; items: TBulkModuleItem[] }
  ): Promise<TBulkModuleResult> {
    return this.post(`${this.modulesRoot(workspaceSlug, scope)}/bulk/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 拖拽移动模块（换父级 + 同级排序），同级序号由后端整组重排 */
  async moveRequirementModule(
    workspaceSlug: string,
    scope: TRequirementModuleScope,
    payload: TMoveRequirementModulePayload
  ): Promise<TRequirementModule> {
    return this.post(`${this.modulesRoot(workspaceSlug, scope)}/move/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 删除模块会连带删掉子模块；模块下的需求不删，回到「全部」 */
  async deleteRequirementModule(
    workspaceSlug: string,
    scope: TRequirementModuleScope,
    moduleId: string
  ): Promise<void> {
    return this.delete(`${this.modulesRoot(workspaceSlug, scope)}/${moduleId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 批量删除模块（级联硬删子模块，关联需求回到未归类） */
  async bulkDeleteRequirementModules(
    workspaceSlug: string,
    scope: TRequirementModuleScope,
    moduleIds: string[]
  ): Promise<TBulkDeleteModuleResult> {
    return this.post(`${this.modulesRoot(workspaceSlug, scope)}/bulk-delete/`, {
      module_ids: moduleIds,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 批量挂靠/移动需求到模块；module_id 显式传 null = 移回「全部」 */
  async setRequirementModule(
    workspaceSlug: string,
    scope: TRequirementModuleScope,
    payload: TSetRequirementModulePayload
  ): Promise<{ updated_ids: string[] }> {
    return this.post(`${this.setModuleRoot(workspaceSlug, scope)}/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 工作项「产品模块」选择器：项目关联产品的全量模块树（走项目权限，不要求产品成员） */
  async listProjectProductRequirementModules(
    workspaceSlug: string,
    projectId: string,
    productId: string
  ): Promise<TRequirementModuleTreeResponse> {
    return this.get(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/products/${productId}/requirement-modules/`
    )
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 批量获取项目所有关联产品的全量需求模块树（替代逐产品 N 路请求） */
  async listProjectProductRequirementModulesBulk(
    workspaceSlug: string,
    projectId: string
  ): Promise<{ modules_by_product: Record<string, TRequirementModule[]> }> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/product-requirement-modules/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 项目需求页左侧的只读模块树（按产品分组，只含已关联需求涉及的模块） */
  async listProjectRequirementModules(
    workspaceSlug: string,
    projectId: string
  ): Promise<TProjectRequirementModulesResponse> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/requirement-modules/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /* --- 需求配置（字段/需求类型） ------------------------------------------ */

  private configurationRoot(workspaceSlug: string, target: TRequirementOwnerTarget) {
    const resolved = this.resolveOwnerTarget(target);
    if (resolved.kind === "project_customer") {
      return `/api/workspaces/${workspaceSlug}/projects/${resolved.id}/customer-requirement-configuration`;
    }
    return `/api/workspaces/${workspaceSlug}/products/${resolved.id}/requirement-configuration`;
  }

  /**
   * 配置只读：写权限、待审计数与网格字段/需求类型。
   *
   * 没有写端点 —— 评审人与通过规则随每次提交评审给定（见 submitReview）。
   */
  async getConfiguration(
    workspaceSlug: string,
    target: TRequirementOwnerTarget
  ): Promise<TRequirementConfiguration> {
    return this.get(`${this.configurationRoot(workspaceSlug, target)}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /* --- 产品需求 / 项目客户需求条目 ---------------------------------------- */

  async getRequirement(
    workspaceSlug: string,
    target: TRequirementOwnerTarget,
    requirementId: string
  ): Promise<TRequirement> {
    return this.get(`${this.requirementsRoot(workspaceSlug, target)}/${requirementId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async listRequirements(
    workspaceSlug: string,
    target: TRequirementOwnerTarget,
    params: {
      cursor?: string;
      perPage?: number;
      search?: string;
      filters?: TRequirementFilter[];
      /** 按需求类型切视图必须走服务端过滤 —— 条目是游标分页的 */
      requirementTypeId?: string;
      /** 按 id 直取，供父项选择器回显不在当前页的行 */
      ids?: string[];
      /** 关联选择器（父项下拉等）用：排除已关闭的需求。带 ids 回显时服务端豁免 */
      excludeClosed?: boolean;
      /** 状态多值筛选（CSV，如 "not_started,projected"） */
      status?: string;
      /** 按模块过滤（含子模块）；"none" = 只看未挂靠的需求；不传 = 全部（含未挂靠的需求） */
      moduleId?: string;
      /** 产品属于某个产品集时：只看自有 / 只看从产品集引用的 */
      source?: TRequirementSource;
      /** 客户需求选择器：排除已关联到工作项/研发需求的行 */
      excludeIssueId?: string;
      excludeRequirementId?: string;
      /** 客户需求全生命周期工作台筛选 */
      customerCategoryId?: string;
      lifecycleStage?: string;
      effectiveApprovalState?: string;
      quickKpi?: string;
      pendingAuthorId?: string;
      /** 列头排序字段 key 与方向 */
      orderBy?: string;
      order?: "asc" | "desc";
    } = {}
  ): Promise<TRequirementsResponse> {
    return this.get(`${this.requirementsRoot(workspaceSlug, target)}/`, {
      params: {
        ...(params.cursor ? { cursor: params.cursor } : {}),
        ...(params.perPage ? { per_page: params.perPage } : {}),
        ...(params.search ? { search: params.search } : {}),
        ...(params.filters?.length ? { filters: JSON.stringify(params.filters) } : {}),
        ...(params.requirementTypeId ? { requirement_type_id: params.requirementTypeId } : {}),
        ...(params.ids?.length ? { ids: params.ids.join(",") } : {}),
        ...(params.excludeClosed ? { exclude_closed: "true" } : {}),
        ...(params.status ? { status: params.status } : {}),
        ...(params.moduleId ? { module_id: params.moduleId } : {}),
        ...(params.source ? { source: params.source } : {}),
        ...(params.excludeIssueId ? { exclude_issue_id: params.excludeIssueId } : {}),
        ...(params.excludeRequirementId ? { exclude_requirement_id: params.excludeRequirementId } : {}),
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
        ...(params.orderBy ? { order_by: params.orderBy, order: params.order ?? "desc" } : {}),
      },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 与 listRequirements 同筛选口径，返回全部命中行的轻量门控摘要，供底部批量条「选择全部 N 条」跨页全选用 */
  async listRequirementIds(
    workspaceSlug: string,
    target: TRequirementOwnerTarget,
    params: {
      search?: string;
      filters?: TRequirementFilter[];
      requirementTypeId?: string;
      moduleId?: string;
      source?: TRequirementSource;
      customerCategoryId?: string;
      lifecycleStage?: string;
      effectiveApprovalState?: string;
      quickKpi?: string;
      pendingAuthorId?: string;
    } = {}
  ): Promise<TRequirementSelectionSummary[]> {
    return this.get(`${this.requirementsRoot(workspaceSlug, target)}/`, {
      params: {
        ids_only: "true",
        ...(params.search ? { search: params.search } : {}),
        ...(params.filters?.length ? { filters: JSON.stringify(params.filters) } : {}),
        ...(params.requirementTypeId ? { requirement_type_id: params.requirementTypeId } : {}),
        ...(params.moduleId ? { module_id: params.moduleId } : {}),
        ...(params.source ? { source: params.source } : {}),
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
    })
      .then((response) => (response?.data?.items ?? []) as TRequirementSelectionSummary[])
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 批量修改需求的公共属性及单类型自定义字段 */
  async bulkUpdateRequirements(
    workspaceSlug: string,
    target: TRequirementOwnerTarget,
    payload: TRequirementBulkUpdatePayload
  ): Promise<TRequirementBulkUpdateResponse> {
    return this.post(`${this.requirementsRoot(workspaceSlug, target)}/bulk-update/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /* --- 产品集：使用范围（产品集侧）与引用（产品侧） --------------------------- */

  /** 使用范围浮层：集内每个产品勾没勾、它那一份的状态、是否已转为自有 */
  async getRequirementScope(
    workspaceSlug: string,
    productSetId: string,
    requirementId: string
  ): Promise<TRequirementScopeResponse> {
    return this.get(`${this.requirementsRoot(workspaceSlug, productSetId)}/${requirementId}/scope/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 把使用范围整份换成这批产品 */
  async setRequirementScope(
    workspaceSlug: string,
    productSetId: string,
    requirementId: string,
    productIds: string[]
  ): Promise<TRequirementScopeResponse> {
    return this.put(`${this.requirementsRoot(workspaceSlug, productSetId)}/${requirementId}/scope/`, {
      product_ids: productIds,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 批量设置使用范围（产品集需求列表勾选多行后用） */
  async bulkSetRequirementScope(
    workspaceSlug: string,
    productSetId: string,
    payload: { requirement_ids: string[]; product_ids: string[]; mode: TRequirementBulkScopeMode }
  ): Promise<TRequirementBulkScopeResponse> {
    return this.post(`${this.requirementsRoot(workspaceSlug, productSetId)}/bulk-scope/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 转为自有的确认框：转换后会拿到的编号 */
  async previewConvertReferencedRequirement(
    workspaceSlug: string,
    productId: string,
    requirementId: string
  ): Promise<{ display_id: string }> {
    return this.get(
      `/api/workspaces/${workspaceSlug}/products/${productId}/referenced-requirements/${requirementId}/convert/`
    )
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 转为自有：返回本产品新建的那条需求（编号 MP01-3-1） */
  async convertReferencedRequirement(
    workspaceSlug: string,
    productId: string,
    requirementId: string
  ): Promise<TRequirement> {
    return this.post(
      `/api/workspaces/${workspaceSlug}/products/${productId}/referenced-requirements/${requirementId}/convert/`
    )
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async createRequirement(
    workspaceSlug: string,
    target: TRequirementOwnerTarget,
    payload: {
      data?: TRequirementData;
      builtin?: Partial<TRequirementBuiltinValues>;
      /** 新行绑定哪个需求类型 —— 项目客户需求省略时服务端使用工作区默认客户需求类型 */
      requirement_type_id?: string;
      before_id?: string;
      after_id?: string;
      /** 左侧树选中模块后新建自动挂靠 */
      module_id?: string | null;
      attachments?: TRequirementAssetRef[];
      customer_category_id?: string | null;
      customer_source_id?: string | null;
      customer_stakeholder_ids?: string[];
      origin_ref?: TCustomerRequirementOriginRef;
      assignee_ids?: string[];
      first_acceptance_criterion?: string;
    }
  ): Promise<TRequirement> {
    return this.post(`${this.requirementsRoot(workspaceSlug, target)}/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 本产品还没导过的库条目 id，按库分组。导入弹窗的可导条数、三态与「勾整库」都靠它 */
  async listImportableLibraryItems(
    workspaceSlug: string,
    productId: string
  ): Promise<TRequirementImportableLibrary[]> {
    return this.get(`${this.requirementsRoot(workspaceSlug, productId)}/importable-library-items/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 从标准库导入条目，成为本产品下绑定该库需求类型的需求 */
  async importLibraryItems(
    workspaceSlug: string,
    productId: string,
    payload: TRequirementImportPayload
  ): Promise<TRequirementImportResponse> {
    return this.post(`${this.requirementsRoot(workspaceSlug, productId)}/import/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /**
   * 更新一条需求。
   *
   * builtin 必须整组传：后端按缺省值补齐没传的列，漏传等于把它清空。
   */
  async updateRequirement(
    workspaceSlug: string,
    target: TRequirementOwnerTarget,
    requirementId: string,
    payload: {
      data?: TRequirementData;
      builtin: Partial<TRequirementBuiltinValues>;
      version: number;
      /** 需求级附件整组替换；不带 = 不改 */
      attachments?: TRequirementAssetRef[];
      customer_category_id?: string | null;
      customer_source_id?: string | null;
      customer_stakeholder_ids?: string[];
      origin_ref?: TCustomerRequirementOriginRef;
      assignee_ids?: string[];
    }
  ): Promise<TRequirement> {
    return this.patch(`${this.requirementsRoot(workspaceSlug, target)}/${requirementId}/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /**
   * 改需求级交付状态（产品研发需求 / 项目客户需求共用）。
   *
   * 与内容 PATCH 分开：不带 version、不进内容 diff；项目客户需求关闭时支持附带关闭原因与说明。
   */
  async updateRequirementStatus(
    workspaceSlug: string,
    target: TRequirementOwnerTarget,
    requirementId: string,
    statusOrPayload: TRequirementItemStatus | TRequirementStatusUpdatePayload
  ): Promise<TRequirement> {
    const body: TRequirementStatusUpdatePayload =
      typeof statusOrPayload === "string" ? { status: statusOrPayload } : statusOrPayload;
    return this.patch(`${this.requirementsRoot(workspaceSlug, target)}/${requirementId}/status/`, body)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /**
   * 一条需求的变更轨迹：内容变更与字段结构变更并成一条时间线。
   *
   * 字段结构那一半来自需求类型的修订链，一次类型编辑只写一行，这里在读的时候并进来 ——
   * 所以同一条 schema 记录会在该类型下每条需求里都出现，渲染时必须让它视觉后退。
   */
  async listRequirementTrail(
    workspaceSlug: string,
    target: TRequirementOwnerTarget,
    requirementId: string,
    params: { cursor?: string; perPage?: number; kind?: "content" | "schema" } = {}
  ): Promise<TRequirementTrailResponse> {
    return this.get(`${this.requirementsRoot(workspaceSlug, target)}/${requirementId}/trail/`, {
      params: {
        ...(params.cursor ? { cursor: params.cursor } : {}),
        ...(params.perPage ? { per_page: params.perPage } : {}),
        ...(params.kind ? { kind: params.kind } : {}),
      },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async deleteRequirement(
    workspaceSlug: string,
    target: TRequirementOwnerTarget,
    requirementId: string
  ): Promise<void> {
    return this.delete(`${this.requirementsRoot(workspaceSlug, target)}/${requirementId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async bulkDeleteRequirements(
    workspaceSlug: string,
    target: TRequirementOwnerTarget,
    requirementIds: string[]
  ): Promise<void> {
    return this.post(`${this.requirementsRoot(workspaceSlug, target)}/bulk-delete/`, {
      ids: requirementIds,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async bulkSaveRequirements(
    workspaceSlug: string,
    target: TRequirementOwnerTarget,
    payload: TRequirementBatchSavePayload
  ): Promise<TRequirementBatchSaveResponse> {
    return this.post(`${this.requirementsRoot(workspaceSlug, target)}/bulk-save/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }
  /* --- 变更单 ----------------------------------------------------------- */

  async listChangeRequests(
    workspaceSlug: string,
    target: TRequirementOwnerTarget,
    params: {
      cursor?: string;
      perPage?: number;
      status?: TRequirementChangeStatus;
      /** all = 全部，mine = 我提交的，to_review = 等我审批的 */
      scope?: "all" | "mine" | "to_review";
      /** 「这条需求被哪些单改过」 */
      requirementId?: string;
    } = {}
  ): Promise<TRequirementChangeRequestsResponse> {
    return this.get(`${this.changeRequestsRoot(workspaceSlug, target)}/`, {
      params: {
        ...(params.cursor ? { cursor: params.cursor } : {}),
        ...(params.perPage ? { per_page: params.perPage } : {}),
        ...(params.status ? { status: params.status } : {}),
        ...(params.scope && params.scope !== "all" ? { scope: params.scope } : {}),
        ...(params.requirementId ? { requirement_id: params.requirementId } : {}),
      },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getChangeRequest(
    workspaceSlug: string,
    target: TRequirementOwnerTarget,
    changeRequestId: string
  ): Promise<TRequirementChangeRequestDetail> {
    return this.get(`${this.changeRequestsRoot(workspaceSlug, target)}/${changeRequestId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 条目多到详情内联不下时才走这里；N 通常是个位数 */
  async listChangeItems(
    workspaceSlug: string,
    target: TRequirementOwnerTarget,
    changeRequestId: string,
    params: {
      cursor?: string;
      perPage?: number;
      changeType?: TRequirementChangeType;
      requirementTypeId?: string;
    } = {}
  ): Promise<TRequirementChangeItemsResponse> {
    return this.get(`${this.changeRequestsRoot(workspaceSlug, target)}/${changeRequestId}/items/`, {
      params: {
        ...(params.cursor ? { cursor: params.cursor } : {}),
        ...(params.perPage ? { per_page: params.perPage } : {}),
        ...(params.changeType ? { change_type: params.changeType } : {}),
        ...(params.requirementTypeId ? { requirement_type_id: params.requirementTypeId } : {}),
      },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /**
   * 提交 1..N 条需求进入评审。
   *
   * 没有单条的提交端点：行上带 pending_change_request_id，单条提交就是 items.length === 1，
   * 单条撤回就是对那个 id 调 cancel。一条代码路径，单条与批量不会走偏。
   *
   * 评审人与通过规则随本次提交给定，只对这一张变更单有效；规则为 none 时服务端直接
   * 返回 status === "approved" 的单。
   */
  async submitReview(
    workspaceSlug: string,
    target: TRequirementOwnerTarget,
    payload: TRequirementSubmitReviewPayload
  ): Promise<TRequirementChangeRequest> {
    return this.post(`${this.changeRequestsRoot(workspaceSlug, target)}/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async actOnChangeRequest(
    workspaceSlug: string,
    target: TRequirementOwnerTarget,
    changeRequestId: string,
    payload: { action: TRequirementApprovalAction; comment?: string; revert?: boolean }
  ): Promise<TRequirementChangeRequest> {
    return this.post(`${this.changeRequestsRoot(workspaceSlug, target)}/${changeRequestId}/act/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async cancelChangeRequest(
    workspaceSlug: string,
    target: TRequirementOwnerTarget,
    changeRequestId: string
  ): Promise<TRequirementChangeRequest> {
    return this.post(`${this.changeRequestsRoot(workspaceSlug, target)}/${changeRequestId}/cancel/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /* --- 单条需求的版本 ---------------------------------------------------- */

  async listRequirementVersions(
    workspaceSlug: string,
    target: TRequirementOwnerTarget,
    requirementId: string,
    params: { cursor?: string; perPage?: number } = {}
  ): Promise<TRequirementVersionsResponse> {
    return this.get(`${this.requirementsRoot(workspaceSlug, target)}/${requirementId}/versions/`, {
      params: {
        ...(params.cursor ? { cursor: params.cursor } : {}),
        ...(params.perPage ? { per_page: params.perPage } : {}),
      },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /**
   * 回滚到某个已通过版本。
   *
   * 不撤销审批：版本链一条不动，回滚完这条需求是 modified，要不要真的退回那一版由随后
   * 的评审说了算。所以它返回的是普通的行，调用方按更新行处理即可。
   */
  async rollbackRequirement(
    workspaceSlug: string,
    target: TRequirementOwnerTarget,
    requirementId: string,
    version: number
  ): Promise<TRequirement> {
    return this.post(`${this.requirementsRoot(workspaceSlug, target)}/${requirementId}/rollback/`, {
      version,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /* --- 待我审批 --------------------------------------------------------- */

  /**
   * 跨产品 / 跨项目聚合当前用户名下的变更单。
   *
   * 产品页头部用 productId 收窄，项目客户需求页头部用 projectId 收窄。
   */
  async listMyApprovals(
    workspaceSlug: string,
    params: { tab?: "pending" | "processed"; productId?: string; projectId?: string } = {}
  ): Promise<TRequirementApprovalInboxResponse> {
    return this.get(`/api/workspaces/${workspaceSlug}/requirement-approvals/`, {
      params: {
        ...(params.tab ? { tab: params.tab } : {}),
        ...(params.productId ? { product_id: params.productId } : {}),
        ...(params.projectId ? { project_id: params.projectId } : {}),
      },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /* --- 基线快照 --------------------------------------------------------- */

  async listBaselines(
    workspaceSlug: string,
    productId: string,
    params: { cursor?: string; perPage?: number } = {}
  ): Promise<TRequirementBaselinesResponse> {
    return this.get(`${this.baselinesRoot(workspaceSlug, productId)}/`, {
      params: {
        ...(params.cursor ? { cursor: params.cursor } : {}),
        ...(params.perPage ? { per_page: params.perPage } : {}),
      },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /**
   * 打基线前先算一遍：会纳入多少条、哪些没纳入、哪些纳入的不是当前内容。
   *
   * 与真正落库共用服务端同一份判定，所以预览说的数字就是最后会写进去的数字。
   */
  async previewBaseline(
    workspaceSlug: string,
    productId: string,
    payload: TRequirementBaselinePayload = {}
  ): Promise<TRequirementBaselinePreview> {
    return this.post(`${this.baselinesRoot(workspaceSlug, productId)}/?preview=1`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async createBaseline(
    workspaceSlug: string,
    productId: string,
    payload: TRequirementBaselinePayload
  ): Promise<TRequirementBaselineCreated> {
    return this.post(`${this.baselinesRoot(workspaceSlug, productId)}/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getBaseline(workspaceSlug: string, productId: string, baselineId: string): Promise<TRequirementBaseline> {
    return this.get(`${this.baselinesRoot(workspaceSlug, productId)}/${baselineId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 基线内容不可改，能改的只有名字和说明 */
  async updateBaseline(
    workspaceSlug: string,
    productId: string,
    baselineId: string,
    payload: { name?: string; description?: string }
  ): Promise<TRequirementBaseline> {
    return this.patch(`${this.baselinesRoot(workspaceSlug, productId)}/${baselineId}/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async deleteBaseline(workspaceSlug: string, productId: string, baselineId: string): Promise<void> {
    return this.delete(`${this.baselinesRoot(workspaceSlug, productId)}/${baselineId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async listBaselineRequirements(
    workspaceSlug: string,
    productId: string,
    baselineId: string,
    params: { cursor?: string; perPage?: number; requirementTypeId?: string } = {}
  ): Promise<TRequirementBaselineEntriesResponse> {
    return this.get(`${this.baselinesRoot(workspaceSlug, productId)}/${baselineId}/requirements/`, {
      params: {
        ...(params.cursor ? { cursor: params.cursor } : {}),
        ...(params.perPage ? { per_page: params.perPage } : {}),
        ...(params.requirementTypeId ? { requirement_type_id: params.requirementTypeId } : {}),
      },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async compareBaselines(
    workspaceSlug: string,
    productId: string,
    baselineId: string,
    toBaselineId: string,
    params: { cursor?: string; perPage?: number } = {}
  ): Promise<TRequirementBaselineCompareResponse> {
    return this.get(`${this.baselinesRoot(workspaceSlug, productId)}/${baselineId}/compare/`, {
      params: {
        to: toBaselineId,
        ...(params.cursor ? { cursor: params.cursor } : {}),
        ...(params.perPage ? { per_page: params.perPage } : {}),
      },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /* --- 项目 ↔ 产品 ------------------------------------------------------ */

  async listProjectProducts(workspaceSlug: string, projectId: string): Promise<TProductProject[]> {
    return this.get(`${this.scopeRoot(workspaceSlug, { kind: "project", id: projectId })}/products/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 一次调用同时增删，与工作项挂模块的接口同形 */
  async updateProjectProducts(
    workspaceSlug: string,
    projectId: string,
    payload: { products?: string[]; removed_products?: string[] }
  ): Promise<{ message: string }> {
    return this.post(`${this.scopeRoot(workspaceSlug, { kind: "project", id: projectId })}/products/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 产品侧：这个产品被哪些项目引用 */
  async listProductProjects(workspaceSlug: string, productId: string): Promise<TProductProject[]> {
    return this.get(`${this.scopeRoot(workspaceSlug, { kind: "product", id: productId })}/projects/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 产品侧一次增删关联项目，与项目侧 updateProjectProducts 对称 */
  async updateProductProjects(
    workspaceSlug: string,
    productId: string,
    payload: { projects?: string[]; removed_projects?: string[] }
  ): Promise<{ message: string }> {
    return this.post(`${this.scopeRoot(workspaceSlug, { kind: "product", id: productId })}/projects/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /* --- 项目 ↔ 需求 ------------------------------------------------------ */

  /**
   * 项目网格渲染自定义列所需的需求类型与字段。形状与产品的 configuration 一致，但 can_edit 恒为 false；
   * 内容能不能改按行所属产品看 editable_product_ids，写入走各产品的 bulk-save。
   */
  async getProjectRequirementConfiguration(
    workspaceSlug: string,
    projectId: string
  ): Promise<TProjectRequirementConfiguration> {
    return this.get(`${this.scopeRoot(workspaceSlug, { kind: "project", id: projectId })}/requirement-configuration/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async listProjectRequirements(
    workspaceSlug: string,
    projectId: string,
    params: TRequirementListParams = {}
  ): Promise<TProjectRequirementsResponse> {
    return this.get(`${this.projectRequirementsRoot(workspaceSlug, projectId)}/`, {
      params: buildRequirementListParams(params),
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** profile「需求」tab：某成员负责或创建的产品需求，跨产品；筛选参数与项目需求页同一套 */
  async listUserRequirements(
    workspaceSlug: string,
    userId: string,
    params: TRequirementListParams = {}
  ): Promise<TProfileRequirementsResponse> {
    return this.get(`/api/workspaces/${workspaceSlug}/user-requirements/${userId}/`, {
      params: buildRequirementListParams(params),
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /**
   * 候选池：可以关联进本项目的需求。
   *
   * 当前用户看得见的全部产品下、且尚未关联进本项目的需求，已关联本项目的产品排在前面。
   * extra_stats.by_product 跟着搜索与类型走、不随 productId 变化，弹窗据此画产品分组。
   */
  async listLinkableRequirements(
    workspaceSlug: string,
    projectId: string,
    params: {
      cursor?: string;
      perPage?: number;
      search?: string;
      requirementTypeId?: string;
      productId?: string;
    } = {}
  ): Promise<TLinkableRequirementsResponse> {
    return this.get(`${this.scopeRoot(workspaceSlug, { kind: "project", id: projectId })}/linkable-requirements/`, {
      params: {
        ...(params.cursor ? { cursor: params.cursor } : {}),
        ...(params.perPage ? { per_page: params.perPage } : {}),
        ...(params.search ? { search: params.search } : {}),
        ...(params.requirementTypeId ? { requirement_type_id: params.requirementTypeId } : {}),
        ...(params.productId ? { product_id: params.productId } : {}),
      },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 关联一批需求；所属产品还没关联本项目的，服务端一并关联，返回里带这批产品 id */
  async linkRequirementsToProject(
    workspaceSlug: string,
    projectId: string,
    payload: { requirements: string[] }
  ): Promise<TProjectRequirementLinkResponse> {
    return this.post(`${this.projectRequirementsRoot(workspaceSlug, projectId)}/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 项目页「提研发需求」：建在所选产品下，产品和需求一并关联进本项目（一个事务） */
  async createProjectRequirement(
    workspaceSlug: string,
    projectId: string,
    payload: TProjectRequirementCreatePayload
  ): Promise<TProjectRequirementCreateResponse> {
    return this.post(`${this.projectRequirementsRoot(workspaceSlug, projectId)}/create-in-product/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 解除关联。软删关联行 —— 需求本体、版本、审批历史一律不动 */
  async unlinkRequirementFromProject(
    workspaceSlug: string,
    projectId: string,
    requirementId: string
  ): Promise<void> {
    return this.delete(`${this.projectRequirementsRoot(workspaceSlug, projectId)}/${requirementId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /**
   * 改本项目内的排序 / 需求级交付状态（项目侧写入口，权限是项目的
   * project.requirement_link.manage）。
   *
   * status 写在需求本体上，跨项目共享一份；任意方向可改，closed 选回任意非 closed
   * 值即重开。返回该行的项目侧整行（与列表同口径），调用方直接就地替换。
   */
  async updateProjectRequirement(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    payload: { sort_order?: number; status?: TRequirementItemStatus }
  ): Promise<TProjectRequirement> {
    return this.patch(`${this.projectRequirementsRoot(workspaceSlug, projectId)}/${requirementId}/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /**
   * 项目侧发起变更单。
   *
   * 变更单本身仍是产品作用域、评审人与规则由提交人本次指定 —— 项目只是提单入口。
   * 需求内容与已批准版本一致时服务端会以 REQUIREMENT_NO_CHANGES 拒绝，那是对的：
   * 没有变化就没有可审的东西。
   */
  async submitChangeFromProject(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    payload: TRequirementProjectSubmitChangePayload
  ): Promise<TRequirementChangeRequest> {
    return this.post(`${this.projectRequirementsRoot(workspaceSlug, projectId)}/${requirementId}/changes/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 需求侧：改这条需求进了哪些项目 */
  async updateRequirementProjects(
    workspaceSlug: string,
    productId: string,
    requirementId: string,
    payload: { projects?: string[]; removed_projects?: string[] }
  ): Promise<{ message: string }> {
    return this.post(`${this.requirementsRoot(workspaceSlug, productId)}/${requirementId}/projects/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /* --- 迭代/发布单 ↔ 需求（容器关联） ------------------------------------ */

  /** 迭代已关联的需求列表。行形状与项目需求列表一致，但不带分面 */
  async listCycleRequirements(
    workspaceSlug: string,
    projectId: string,
    cycleId: string,
    params: { cursor?: string; perPage?: number } = {}
  ): Promise<TProjectRequirementsResponse> {
    return this.get(`${this.cycleRequirementsRoot(workspaceSlug, projectId, cycleId)}/`, {
      params: {
        ...(params.cursor ? { cursor: params.cursor } : {}),
        ...(params.perPage ? { per_page: params.perPage } : {}),
      },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 批量关联需求进迭代。需求必须先关联本项目，否则服务端 409；阶段升档由服务端重算 */
  async linkRequirementsToCycle(
    workspaceSlug: string,
    projectId: string,
    cycleId: string,
    payload: TRequirementContainerLinkPayload
  ): Promise<{ message: string }> {
    return this.post(`${this.cycleRequirementsRoot(workspaceSlug, projectId, cycleId)}/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 解除需求与迭代的关联。软删关联行，阶段降档与留痕由服务端重算 */
  async unlinkRequirementFromCycle(
    workspaceSlug: string,
    projectId: string,
    cycleId: string,
    requirementId: string
  ): Promise<void> {
    return this.delete(`${this.cycleRequirementsRoot(workspaceSlug, projectId, cycleId)}/${requirementId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 发布单已关联的需求列表。行形状与项目需求列表一致，但不带分面 */
  async listReleaseRequirements(
    workspaceSlug: string,
    projectId: string,
    releaseId: string,
    params: { cursor?: string; perPage?: number } = {}
  ): Promise<TProjectRequirementsResponse> {
    return this.get(`${this.releaseRequirementsRoot(workspaceSlug, projectId, releaseId)}/`, {
      params: {
        ...(params.cursor ? { cursor: params.cursor } : {}),
        ...(params.perPage ? { per_page: params.perPage } : {}),
      },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 批量关联需求进发布单。需求必须先关联本项目，否则服务端 409；阶段升档由服务端重算 */
  async linkRequirementsToRelease(
    workspaceSlug: string,
    projectId: string,
    releaseId: string,
    payload: TRequirementContainerLinkPayload
  ): Promise<{ message: string }> {
    return this.post(`${this.releaseRequirementsRoot(workspaceSlug, projectId, releaseId)}/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 解除需求与发布单的关联。软删关联行，阶段降档与留痕由服务端重算 */
  async unlinkRequirementFromRelease(
    workspaceSlug: string,
    projectId: string,
    releaseId: string,
    requirementId: string
  ): Promise<void> {
    return this.delete(`${this.releaseRequirementsRoot(workspaceSlug, projectId, releaseId)}/${requirementId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /* --- 需求 ↔ 工作项（RequirementIssue） --------------------------------- */

  /** 需求已关联的工作项列表。轻量行（含归档，前端按 archived_at 置灰），不走工作项网格链路 */
  async listRequirementIssues(
    workspaceSlug: string,
    projectId: string,
    requirementId: string
  ): Promise<TRequirementIssue[]> {
    return this.get(`${this.requirementIssuesRoot(workspaceSlug, projectId, requirementId)}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /**
   * 批量关联已有工作项。需求必须先关联本项目，否则 409 REQUIREMENT_NOT_LINKED_TO_PROJECT；
   * 已关闭的需求 409 REQUIREMENT_CLOSED。多对多：工作项已挂别的需求不算冲突，已挂本需求
   * 的由服务端幂等吸收。
   */
  async linkIssuesToRequirement(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    issueIds: string[]
  ): Promise<{ message: string }> {
    return this.post(`${this.requirementIssuesRoot(workspaceSlug, projectId, requirementId)}/`, { issues: issueIds })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 解除工作项与需求的关联。软删关联行，阶段回落由服务端重算 */
  async unlinkIssueFromRequirement(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    issueId: string
  ): Promise<void> {
    return this.delete(`${this.requirementIssuesRoot(workspaceSlug, projectId, requirementId)}/${issueId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /* --- 工作项 ↔ 需求（RequirementIssue 的工作项侧） ------------------------ */

  /** 工作项已关联的需求列表。行形状与迭代关联需求列表一致（分页信封，一条工作项挂的需求是个位数） */
  async listIssueRequirements(
    workspaceSlug: string,
    projectId: string,
    issueId: string,
    params: { cursor?: string; perPage?: number } = {}
  ): Promise<TProjectRequirementsResponse> {
    return this.get(`${this.issueRequirementsRoot(workspaceSlug, projectId, issueId)}/`, {
      params: {
        ...(params.cursor ? { cursor: params.cursor } : {}),
        ...(params.perPage ? { per_page: params.perPage } : {}),
      },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 批量把需求挂到工作项上。需求必须先关联本项目（409 REQUIREMENT_NOT_LINKED_TO_PROJECT）、非已关闭（409 REQUIREMENT_CLOSED） */
  async linkRequirementsToIssue(
    workspaceSlug: string,
    projectId: string,
    issueId: string,
    payload: TRequirementContainerLinkPayload
  ): Promise<{ message: string }> {
    return this.post(`${this.issueRequirementsRoot(workspaceSlug, projectId, issueId)}/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 解除工作项与某条需求的关联。软删关联行，不影响需求状态 */
  async unlinkRequirementFromIssue(
    workspaceSlug: string,
    projectId: string,
    issueId: string,
    requirementId: string
  ): Promise<void> {
    return this.delete(`${this.issueRequirementsRoot(workspaceSlug, projectId, issueId)}/${requirementId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /* --- 需求 ↔ 测试用例（RequirementTestCase） ----------------------------- */

  /** 需求已关联的用例列表。轻量行、无分页 —— 与关联工作项同取舍：人手挂的量级，一次给完 */
  async listRequirementTestCases(
    workspaceSlug: string,
    productId: string,
    requirementId: string
  ): Promise<TRequirementTestCase[]> {
    return this.get(`${this.requirementTestCasesRoot(workspaceSlug, productId, requirementId)}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /**
   * 候选池：能挂到这条需求上、且尚未挂上的用例。范围 = 需求已关联项目下的用例库 +
   * project 为空的共享库。需要写权限（会露出项目侧内容）。
   */
  async listLinkableTestCases(
    workspaceSlug: string,
    productId: string,
    requirementId: string,
    params: {
      search?: string;
      repository_id?: string;
      /** 项目侧抽屉必传：把池子收窄到本项目 + 共享库，不露出需求其他项目的用例 */
      project_id?: string;
      cursor?: string;
      perPage?: number;
    } = {}
  ): Promise<TLinkableTestCasesResponse> {
    const { perPage, ...rest } = params;
    return this.get(`${this.requirementsRoot(workspaceSlug, productId)}/${requirementId}/linkable-test-cases/`, {
      params: { ...rest, per_page: perPage },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /**
   * 批量关联已有用例。全有或全无 —— 任一条不在作用域内 → 409
   * REQUIREMENT_TEST_CASE_LINK_REJECTED，conflicts[].reason 给出原因
   * （NOT_FOUND / PROJECT_OUT_OF_SCOPE），调用方据此提示。
   */
  async linkTestCasesToRequirement(
    workspaceSlug: string,
    productId: string,
    requirementId: string,
    caseIds: string[]
  ): Promise<{ message: string }> {
    return this.post(`${this.requirementTestCasesRoot(workspaceSlug, productId, requirementId)}/`, {
      test_cases: caseIds,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 解除用例与需求的关联。软删关联行；已关闭的需求同样可以解除（closed 保护内容不保护关联） */
  async unlinkTestCaseFromRequirement(
    workspaceSlug: string,
    productId: string,
    requirementId: string,
    caseId: string
  ): Promise<void> {
    return this.delete(`${this.requirementTestCasesRoot(workspaceSlug, productId, requirementId)}/${caseId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /* --- 需求级附件 --------------------------------------------------------- */

  /**
   * 多选打 ZIP。产品需求与标准库条目共用同一个 handler（挂在 BaseRequirementRowViewSet 上），
   * 这里只是把两条路径收敛成一个分派。上传 / 单个下载走工作区级资产端点，不在这里。
   */
  async batchDownloadRequirementAttachments(
    workspaceSlug: string,
    scope: { kind: "product" | "project_customer" | "library"; id: string },
    requirementId: string,
    assetIds: string[]
  ): Promise<{ blob: Blob; skipped: number }> {
    const root =
      scope.kind === "library"
        ? `/api/workspaces/${workspaceSlug}/requirement-libraries/${scope.id}/items/${requirementId}`
        : `${this.requirementsRoot(workspaceSlug, { kind: scope.kind, id: scope.id })}/${requirementId}`;
    return this.get(
      `${root}/attachments/batch-download/`,
      { params: { asset_ids: assetIds.join(",") } },
      { responseType: "blob" }
    )
      .then((response) => ({
        blob: response?.data as Blob,
        skipped: readZoneSkippedCount(response?.headers),
      }))
      .catch((error) => {
        throw error?.response?.data;
      });
  }
}
