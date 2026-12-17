import { API_BASE_URL } from "@plane/constants";
import { FileUploadService, generateFileUploadPayload, getFileMetaDataForUpload } from "@plane/services";
import type {
  TCreateRequirementModulePayload,
  TFileSignedURLResponse,
  TProjectRequirement,
  TProjectRequirementsResponse,
  TRequirementIssue,
  TMoveRequirementModulePayload,
  TRequirementModule,
  TUpdateRequirementModulePayload,
} from "@plane/types";
import { APIService } from "@/services/api.service";
import type { TBulkModuleItem, TBulkModuleResult } from "@/services/qa/module-bulk.types";
import type {
  TCustomerRequirement,
  TCustomerRequirementActivity,
  TCustomerRequirementAttachment,
  TCustomerRequirementBulkResult,
  TCustomerRequirementConfiguration,
  TCustomerRequirementDecisionPayload,
  TCustomerRequirementDetail,
  TCustomerRequirementOptions,
  TCustomerRequirementReview,
  TCustomerRequirementStatusPayload,
  TCustomerRequirementSubmitReviewPayload,
  TCustomerRequirementWritePayload,
  TUpdateCustomerRequirementConfigurationPayload,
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

/**
 * 客户需求：项目级资源，权限沿用项目的「需求」那组 key。
 *
 * create / update / 评审动作都返回**完整详情**；批量动作返回改了的列表行 + 跳过的说明。
 * 列表一次全量返回（不带两段富文本），筛选 / 分页在前端做。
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

  // --- 工作区级全局客户需求字段配置（模板中心）--------------------------------

  getConfiguration(workspaceSlug: string): Promise<TCustomerRequirementConfiguration> {
    return this.unwrap(this.get(`/api/workspaces/${workspaceSlug}/customer-requirement-configuration/`));
  }

  updateConfiguration(
    workspaceSlug: string,
    payload: TUpdateCustomerRequirementConfigurationPayload
  ): Promise<TCustomerRequirementConfiguration> {
    return this.unwrap(this.put(`/api/workspaces/${workspaceSlug}/customer-requirement-configuration/`, payload));
  }

  // --- 需求本身 ---------------------------------------------------------------

  list(workspaceSlug: string, projectId: string): Promise<TCustomerRequirement[]> {
    return this.unwrap(this.get(`${this.base(workspaceSlug, projectId)}/`));
  }

  /** 来源 / 需求类型 / 优先级 / 关闭原因四本字典 */
  options(workspaceSlug: string, projectId: string): Promise<TCustomerRequirementOptions> {
    return this.unwrap(this.get(`${this.base(workspaceSlug, projectId)}/options/`));
  }

  retrieve(workspaceSlug: string, projectId: string, requirementId: string): Promise<TCustomerRequirementDetail> {
    return this.unwrap(this.get(`${this.base(workspaceSlug, projectId)}/${requirementId}/`));
  }

  create(
    workspaceSlug: string,
    projectId: string,
    payload: TCustomerRequirementWritePayload
  ): Promise<TCustomerRequirementDetail> {
    return this.unwrap(this.post(`${this.base(workspaceSlug, projectId)}/`, payload));
  }

  update(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    payload: Partial<TCustomerRequirementWritePayload>
  ): Promise<TCustomerRequirementDetail> {
    return this.unwrap(this.patch(`${this.base(workspaceSlug, projectId)}/${requirementId}/`, payload));
  }

  // --- 批量（详情里的单条操作也走这里，ids 只给一个）-----------------------------

  bulkSetModule(
    workspaceSlug: string,
    projectId: string,
    ids: string[],
    moduleId: string | null
  ): Promise<TCustomerRequirementBulkResult> {
    return this.unwrap(this.post(`${this.base(workspaceSlug, projectId)}/bulk/module/`, { ids, module_id: moduleId }));
  }

  bulkSetStatus(
    workspaceSlug: string,
    projectId: string,
    ids: string[],
    payload: TCustomerRequirementStatusPayload
  ): Promise<TCustomerRequirementBulkResult> {
    return this.unwrap(this.post(`${this.base(workspaceSlug, projectId)}/bulk/status/`, { ids, ...payload }));
  }

  bulkSubmitReview(
    workspaceSlug: string,
    projectId: string,
    ids: string[],
    payload: TCustomerRequirementSubmitReviewPayload
  ): Promise<TCustomerRequirementBulkResult> {
    return this.unwrap(this.post(`${this.base(workspaceSlug, projectId)}/bulk/submit-review/`, { ids, ...payload }));
  }

  bulkDelete(workspaceSlug: string, projectId: string, ids: string[]): Promise<{ deleted_ids: string[] }> {
    return this.unwrap(this.post(`${this.base(workspaceSlug, projectId)}/bulk/delete/`, { ids }));
  }

  // --- 评审 -------------------------------------------------------------------

  /** 全部轮次，新的在前 */
  listReviews(workspaceSlug: string, projectId: string, requirementId: string): Promise<TCustomerRequirementReview[]> {
    return this.unwrap(this.get(`${this.base(workspaceSlug, projectId)}/${requirementId}/reviews/`));
  }

  withdrawReview(workspaceSlug: string, projectId: string, requirementId: string): Promise<TCustomerRequirementDetail> {
    return this.unwrap(this.post(`${this.base(workspaceSlug, projectId)}/${requirementId}/reviews/withdraw/`, {}));
  }

  decideReview(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    payload: TCustomerRequirementDecisionPayload
  ): Promise<TCustomerRequirementDetail> {
    return this.unwrap(this.post(`${this.base(workspaceSlug, projectId)}/${requirementId}/reviews/decide/`, payload));
  }

  listActivities(
    workspaceSlug: string,
    projectId: string,
    requirementId: string
  ): Promise<TCustomerRequirementActivity[]> {
    return this.unwrap(this.get(`${this.base(workspaceSlug, projectId)}/${requirementId}/activities/`));
  }

  // --- 附件：两步预签名上传，口径同风险附件 --------------------------------------

  listFiles(workspaceSlug: string, projectId: string, requirementId: string): Promise<TCustomerRequirementAttachment[]> {
    return this.unwrap(this.get(`${this.base(workspaceSlug, projectId)}/${requirementId}/files/`));
  }

  /** 换预签名地址 → 直传 S3/MinIO → 标成已上传。最后一步不能省，后端只列 is_uploaded 的行 */
  async uploadFile(
    workspaceSlug: string,
    projectId: string,
    requirementId: string,
    file: File,
    onProgress?: (percentage: number) => void
  ): Promise<TCustomerRequirementAttachment> {
    const filesUrl = `${this.base(workspaceSlug, projectId)}/${requirementId}/files`;
    const metadata = await getFileMetaDataForUpload(file);
    const credentials = await this.unwrap<{ upload_data: TFileSignedURLResponse["upload_data"]; asset_id: string }>(
      this.post(`${filesUrl}/`, metadata)
    );
    const payload = generateFileUploadPayload(
      { upload_data: credentials.upload_data, asset_id: credentials.asset_id, asset_url: "" } as TFileSignedURLResponse,
      file
    );
    await new FileUploadService().uploadFile(credentials.upload_data.url, payload, (event) => {
      if (onProgress && event.total) onProgress(Math.round((event.loaded / event.total) * 100));
    });
    return this.unwrap(this.patch(`${filesUrl}/${credentials.asset_id}/uploaded/`, {}));
  }

  deleteFile(workspaceSlug: string, projectId: string, requirementId: string, assetId: string): Promise<void> {
    return this.unwrap(this.delete(`${this.base(workspaceSlug, projectId)}/${requirementId}/files/${assetId}/`));
  }

  getFileDownloadUrl(workspaceSlug: string, projectId: string, requirementId: string, assetId: string): Promise<string> {
    return this.unwrap<{ download_url: string }>(
      this.get(`${this.base(workspaceSlug, projectId)}/${requirementId}/files/${assetId}/download/`)
    ).then((data) => data?.download_url);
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
}
