import { API_BASE_URL } from "@plane/constants";
import { FileUploadService, generateFileUploadPayload, getFileMetaDataForUpload } from "@plane/services";
import type {
  TFileSignedURLResponse,
  TRequirementClarification,
  TRequirementClarificationAttachment,
  TRequirementClarificationBulkResponse,
  TRequirementClarificationDetail,
  TRequirementClarificationExportFormat,
  TRequirementClarificationOptions,
  TRequirementClarificationScope,
  TRequirementClarificationStatus,
  TRequirementClarificationWritePayload,
  TRequirementExcelImportResponse,
  TRequirementExcelValidation,
} from "@plane/types";
import { APIService } from "@/services/api.service";

const fileUploadService = new FileUploadService();

const extractDownloadFilename = (disposition: string | undefined, fallback: string) => {
  if (!disposition) return fallback;
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      return utf8Match[1];
    }
  }
  const plainMatch = /filename="?([^";]+)"?/i.exec(disposition);
  if (plainMatch?.[1]) return plainMatch[1];
  return fallback;
};

export class RequirementClarificationService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  private base(workspaceSlug: string, scope: TRequirementClarificationScope) {
    if (scope.kind === "project") {
      return `/api/workspaces/${workspaceSlug}/projects/${scope.projectId}/requirement-clarifications`;
    }
    return `/api/workspaces/${workspaceSlug}/products/${scope.productId}/requirement-clarifications`;
  }

  /** 基类已有公开的 request(config)，私有解包方法统一命名为 unwrap */
  private unwrap<T>(promise: Promise<{ data: T }>): Promise<T> {
    return promise
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  // --- CRUD 与 Options -------------------------------------------------------

  list(workspaceSlug: string, scope: TRequirementClarificationScope): Promise<TRequirementClarification[]> {
    return this.unwrap(this.get(`${this.base(workspaceSlug, scope)}/`));
  }

  options(workspaceSlug: string, scope: TRequirementClarificationScope): Promise<TRequirementClarificationOptions> {
    return this.unwrap(this.get(`${this.base(workspaceSlug, scope)}/options/`));
  }

  retrieve(
    workspaceSlug: string,
    scope: TRequirementClarificationScope,
    clarificationId: string
  ): Promise<TRequirementClarificationDetail> {
    return this.unwrap(this.get(`${this.base(workspaceSlug, scope)}/${clarificationId}/`));
  }

  create(
    workspaceSlug: string,
    scope: TRequirementClarificationScope,
    payload: TRequirementClarificationWritePayload
  ): Promise<TRequirementClarificationDetail> {
    return this.unwrap(this.post(`${this.base(workspaceSlug, scope)}/`, payload));
  }

  update(
    workspaceSlug: string,
    scope: TRequirementClarificationScope,
    clarificationId: string,
    payload: TRequirementClarificationWritePayload
  ): Promise<TRequirementClarificationDetail> {
    return this.unwrap(this.patch(`${this.base(workspaceSlug, scope)}/${clarificationId}/`, payload));
  }

  destroy(workspaceSlug: string, scope: TRequirementClarificationScope, clarificationId: string): Promise<void> {
    return this.unwrap(this.delete(`${this.base(workspaceSlug, scope)}/${clarificationId}/`));
  }

  // --- 批量操作 --------------------------------------------------------------

  bulkUpdateStatus(
    workspaceSlug: string,
    scope: TRequirementClarificationScope,
    clarificationIds: string[],
    status: TRequirementClarificationStatus
  ): Promise<TRequirementClarificationBulkResponse> {
    return this.unwrap(
      this.post(`${this.base(workspaceSlug, scope)}/bulk/status/`, {
        clarification_ids: clarificationIds,
        status,
      })
    );
  }

  bulkUpdateAssignee(
    workspaceSlug: string,
    scope: TRequirementClarificationScope,
    clarificationIds: string[],
    assigneeId: string
  ): Promise<TRequirementClarificationBulkResponse> {
    return this.unwrap(
      this.post(`${this.base(workspaceSlug, scope)}/bulk/assignee/`, {
        clarification_ids: clarificationIds,
        assignee_id: assigneeId,
      })
    );
  }

  bulkDelete(
    workspaceSlug: string,
    scope: TRequirementClarificationScope,
    clarificationIds: string[]
  ): Promise<{ deleted_ids: string[] }> {
    return this.unwrap(
      this.post(`${this.base(workspaceSlug, scope)}/bulk/delete/`, {
        clarification_ids: clarificationIds,
      })
    );
  }

  // --- 附件两步上传与下载 ----------------------------------------------------

  listAttachments(
    workspaceSlug: string,
    scope: TRequirementClarificationScope,
    clarificationId: string
  ): Promise<TRequirementClarificationAttachment[]> {
    return this.unwrap(this.get(`${this.base(workspaceSlug, scope)}/${clarificationId}/files/`));
  }

  async uploadAttachment(
    workspaceSlug: string,
    scope: TRequirementClarificationScope,
    clarificationId: string,
    file: File,
    onProgress?: (percent: number) => void,
    meta?: { name?: string; description?: string }
  ): Promise<TRequirementClarificationAttachment> {
    const fileMeta = await getFileMetaDataForUpload(file);
    const createPayload = {
      ...fileMeta,
      ...(meta?.name?.trim() ? { name: meta.name.trim() } : {}),
      ...(meta?.description !== undefined ? { description: meta.description } : {}),
    };
    const presigned = await this.unwrap<{
      upload_data: TFileSignedURLResponse["upload_data"];
      asset_id: string;
      asset: TRequirementClarificationAttachment;
    }>(this.post(`${this.base(workspaceSlug, scope)}/${clarificationId}/files/`, createPayload));

    const payload = generateFileUploadPayload(
      { upload_data: presigned.upload_data, asset_id: presigned.asset_id, asset_url: "" } as TFileSignedURLResponse,
      file
    );
    await fileUploadService.uploadFile(presigned.upload_data.url, payload, (progressEvent) => {
      if (!onProgress || !progressEvent.total) return;
      onProgress(Math.min(100, Math.round((progressEvent.loaded * 100) / progressEvent.total)));
    });

    return this.unwrap(
      this.patch(`${this.base(workspaceSlug, scope)}/${clarificationId}/files/${presigned.asset_id}/`, {})
    );
  }

  updateAttachmentMetadata(
    workspaceSlug: string,
    scope: TRequirementClarificationScope,
    clarificationId: string,
    assetId: string,
    data: { name?: string; description?: string }
  ): Promise<TRequirementClarificationAttachment> {
    return this.unwrap(
      this.patch(`${this.base(workspaceSlug, scope)}/${clarificationId}/files/${assetId}/`, data)
    );
  }

  deleteAttachment(
    workspaceSlug: string,
    scope: TRequirementClarificationScope,
    clarificationId: string,
    assetId: string
  ): Promise<void> {
    return this.unwrap(this.delete(`${this.base(workspaceSlug, scope)}/${clarificationId}/files/${assetId}/`));
  }

  getAttachmentDownloadUrl(
    workspaceSlug: string,
    scope: TRequirementClarificationScope,
    clarificationId: string,
    assetId: string
  ): Promise<{ download_url: string }> {
    return this.unwrap(this.get(`${this.base(workspaceSlug, scope)}/${clarificationId}/files/${assetId}/`));
  }

  // --- 澄清详情侧关联需求 ----------------------------------------------------

  linkDevRequirements(
    workspaceSlug: string,
    scope: TRequirementClarificationScope,
    clarificationId: string,
    requirementIds: string[]
  ): Promise<TRequirementClarificationDetail> {
    return this.unwrap(
      this.post(`${this.base(workspaceSlug, scope)}/${clarificationId}/dev-requirements/`, {
        requirement_ids: requirementIds,
      })
    );
  }

  unlinkDevRequirement(
    workspaceSlug: string,
    scope: TRequirementClarificationScope,
    clarificationId: string,
    requirementId: string
  ): Promise<void> {
    return this.unwrap(
      this.delete(`${this.base(workspaceSlug, scope)}/${clarificationId}/dev-requirements/${requirementId}/`)
    );
  }

  linkCustomerRequirements(
    workspaceSlug: string,
    projectId: string,
    clarificationId: string,
    customerRequirementIds: string[]
  ): Promise<TRequirementClarificationDetail> {
    return this.unwrap(
      this.post(
        `/api/workspaces/${workspaceSlug}/projects/${projectId}/requirement-clarifications/${clarificationId}/customer-requirements/`,
        { customer_requirement_ids: customerRequirementIds }
      )
    );
  }

  unlinkCustomerRequirement(
    workspaceSlug: string,
    projectId: string,
    clarificationId: string,
    customerRequirementId: string
  ): Promise<void> {
    return this.unwrap(
      this.delete(
        `/api/workspaces/${workspaceSlug}/projects/${projectId}/requirement-clarifications/${clarificationId}/customer-requirements/${customerRequirementId}/`
      )
    );
  }

  // --- 研发需求详情 / 客户需求详情反向关联 -----------------------------------

  listForDevRequirement(
    workspaceSlug: string,
    productId: string,
    requirementId: string,
    params?: { projectId?: string; candidates?: boolean }
  ): Promise<TRequirementClarification[]> {
    const query: Record<string, string> = {};
    if (params?.projectId) query.project_id = params.projectId;
    if (params?.candidates) query.candidates = "1";
    return this.unwrap(
      this.get(`/api/workspaces/${workspaceSlug}/products/${productId}/requirements/${requirementId}/clarifications/`, {
        params: query,
      })
    );
  }

  linkToDevRequirement(
    workspaceSlug: string,
    productId: string,
    requirementId: string,
    clarificationIds: string[],
    projectId?: string
  ): Promise<TRequirementClarification[]> {
    return this.unwrap(
      this.post(`/api/workspaces/${workspaceSlug}/products/${productId}/requirements/${requirementId}/clarifications/`, {
        clarification_ids: clarificationIds,
        ...(projectId ? { project_id: projectId } : {}),
      })
    );
  }

  unlinkFromDevRequirement(
    workspaceSlug: string,
    productId: string,
    requirementId: string,
    clarificationId: string,
    projectId?: string
  ): Promise<void> {
    return this.unwrap(
      this.delete(
        `/api/workspaces/${workspaceSlug}/products/${productId}/requirements/${requirementId}/clarifications/${clarificationId}/`,
        undefined,
        { params: projectId ? { project_id: projectId } : undefined }
      )
    );
  }

  listForCustomerRequirement(
    workspaceSlug: string,
    projectId: string,
    customerRequirementId: string,
    params?: { candidates?: boolean }
  ): Promise<TRequirementClarification[]> {
    return this.unwrap(
      this.get(
        `/api/workspaces/${workspaceSlug}/projects/${projectId}/customer-requirements/${customerRequirementId}/clarifications/`,
        { params: params?.candidates ? { candidates: "1" } : undefined }
      )
    );
  }

  linkToCustomerRequirement(
    workspaceSlug: string,
    projectId: string,
    customerRequirementId: string,
    clarificationIds: string[]
  ): Promise<TRequirementClarification[]> {
    return this.unwrap(
      this.post(
        `/api/workspaces/${workspaceSlug}/projects/${projectId}/customer-requirements/${customerRequirementId}/clarifications/`,
        { clarification_ids: clarificationIds }
      )
    );
  }

  unlinkFromCustomerRequirement(
    workspaceSlug: string,
    projectId: string,
    customerRequirementId: string,
    clarificationId: string
  ): Promise<void> {
    return this.unwrap(
      this.delete(
        `/api/workspaces/${workspaceSlug}/projects/${projectId}/customer-requirements/${customerRequirementId}/clarifications/${clarificationId}/`
      )
    );
  }

  // --- Excel 导出 / 模板 / 校验 / 导入 ---------------------------------------

  async downloadExcel(
    workspaceSlug: string,
    scope: TRequirementClarificationScope,
    options?: { template?: boolean; format?: TRequirementClarificationExportFormat }
  ): Promise<{ blob: Blob; filename: string }> {
    const params: Record<string, string> = {};
    if (options?.template) params.template = "1";
    else if (options?.format && options.format !== "standard") params.export_format = options.format;

    const response = await this.get(
      `${this.base(workspaceSlug, scope)}/excel/`,
      { params: Object.keys(params).length > 0 ? params : undefined },
      { responseType: "blob" }
    ).catch(async (error) => {
      const data = error?.response?.data;
      if (data instanceof Blob) {
        try {
          throw JSON.parse(await data.text());
        } catch (parsed) {
          if (parsed && typeof parsed === "object" && "error" in parsed) throw parsed;
          throw { error: "导出失败，请稍后重试。" };
        }
      }
      throw data ?? error;
    });
    const fallback = options?.template
      ? "需求澄清导入模板.xlsx"
      : options?.format === "tracking_list"
        ? "RequirementTrackingList.xlsx"
        : "需求澄清.xlsx";
    const filename = extractDownloadFilename(response.headers?.["content-disposition"], fallback);
    return { blob: response.data as Blob, filename };
  }

  validateExcel(
    workspaceSlug: string,
    scope: TRequirementClarificationScope,
    file: File
  ): Promise<TRequirementExcelValidation> {
    const formData = new FormData();
    formData.append("file", file);
    return this.unwrap(
      this.post(`${this.base(workspaceSlug, scope)}/excel/validate/`, formData, {
        headers: { "Content-Type": "multipart/form-data" },
      })
    );
  }

  importExcel(
    workspaceSlug: string,
    scope: TRequirementClarificationScope,
    file: File,
    rowKeys?: string[]
  ): Promise<TRequirementExcelImportResponse> {
    const formData = new FormData();
    formData.append("file", file);
    if (rowKeys && rowKeys.length > 0) {
      formData.append("row_keys", JSON.stringify(rowKeys));
    }
    return this.unwrap(
      this.post(`${this.base(workspaceSlug, scope)}/excel/import/`, formData, {
        headers: { "Content-Type": "multipart/form-data" },
      })
    );
  }
}
