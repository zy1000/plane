import { readZoneSkippedCount } from "@/helpers/network-zone.helper";
import type { AxiosRequestConfig } from "axios";
import { API_BASE_URL } from "@plane/constants";
import { generateFileUploadPayload, getFileMetaDataForUpload } from "@plane/services";
import type {
  IRelease,
  ILinkDetails,
  IReleaseOverdueRecord,
  ReleaseLink,
  TIssuesResponse,
  TFileSignedURLResponse,
  TProductReleasesResponse,
} from "@plane/types";
import type { TCycleOverdueByAssigneeResponse } from "@/services/cycle.service";
import { APIService } from "@/services/api.service";
import { FileUploadService } from "@/services/file-upload.service";

export class ReleaseService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  async getReleases(workspaceSlug: string, projectId: string): Promise<IRelease[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/releases/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 产品侧：关联了本产品的发布单列表（只读） */
  async getProductReleases(workspaceSlug: string, productId: string): Promise<TProductReleasesResponse> {
    return this.get(`/api/workspaces/${workspaceSlug}/products/${productId}/releases/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async createRelease(workspaceSlug: string, projectId: string, data: any): Promise<IRelease> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/releases/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateRelease(workspaceSlug: string, projectId: string, releaseId: string, data: any): Promise<any> {
    return this.put(`/api/workspaces/${workspaceSlug}/projects/${projectId}/releases/${releaseId}/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getReleaseDetails(workspaceSlug: string, projectId: string, releaseId: string): Promise<IRelease> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/releases/${releaseId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async patchRelease(
    workspaceSlug: string,
    projectId: string,
    releaseId: string,
    data: Partial<IRelease> & { status_change_reason?: string }
  ): Promise<IRelease> {
    return this.patch(`/api/workspaces/${workspaceSlug}/projects/${projectId}/releases/${releaseId}/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async deleteRelease(workspaceSlug: string, projectId: string, releaseId: string): Promise<any> {
    return this.delete(`/api/workspaces/${workspaceSlug}/projects/${projectId}/releases/${releaseId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getReleaseIssues(
    workspaceSlug: string,
    projectId: string,
    releaseId: string,
    queries?: any,
    config = {}
  ): Promise<TIssuesResponse> {
    return this.get(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/releases/${releaseId}/issues/`,
      { params: queries },
      config
    )
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async addIssuesToRelease(
    workspaceSlug: string,
    projectId: string,
    releaseId: string,
    data: { issues: string[] }
  ): Promise<void> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/releases/${releaseId}/issues/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async addReleasesToIssue(
    workspaceSlug: string,
    projectId: string,
    issueId: string,
    data: { releases: string[]; removed_releases?: string[] }
  ): Promise<void> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/issues/${issueId}/releases/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async removeIssuesFromReleaseBulk(
    workspaceSlug: string,
    projectId: string,
    releaseId: string,
    issueIds: string[]
  ): Promise<void> {
    const promiseDataUrls: any = [];
    issueIds.forEach((issueId) => {
      promiseDataUrls.push(
        this.delete(`/api/workspaces/${workspaceSlug}/projects/${projectId}/releases/${releaseId}/issues/${issueId}/`)
      );
    });
    await Promise.all(promiseDataUrls)
      .then((response) => response)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async removeReleasesFromIssueBulk(
    workspaceSlug: string,
    projectId: string,
    issueId: string,
    releaseIds: string[]
  ): Promise<void> {
    const promiseDataUrls: any = [];
    releaseIds.forEach((releaseId) => {
      promiseDataUrls.push(
        this.delete(`/api/workspaces/${workspaceSlug}/projects/${projectId}/releases/${releaseId}/issues/${issueId}/`)
      );
    });
    await Promise.all(promiseDataUrls)
      .then((response) => response)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async createReleaseLink(
    workspaceSlug: string,
    projectId: string,
    releaseId: string,
    data: Partial<ReleaseLink>
  ): Promise<ILinkDetails> {
    return this.post(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/releases/${releaseId}/release-links/`,
      data
    )
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response;
      });
  }

  async updateReleaseLink(
    workspaceSlug: string,
    projectId: string,
    releaseId: string,
    linkId: string,
    data: Partial<ReleaseLink>
  ): Promise<ILinkDetails> {
    return this.patch(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/releases/${releaseId}/release-links/${linkId}/`,
      data
    )
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response;
      });
  }

  async deleteReleaseLink(
    workspaceSlug: string,
    projectId: string,
    releaseId: string,
    linkId: string
  ): Promise<any> {
    return this.delete(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/releases/${releaseId}/release-links/${linkId}/`
    )
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async addReleaseToFavorites(
    workspaceSlug: string,
    projectId: string,
    data: { release: string }
  ): Promise<any> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/user-favorite-releases/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async removeReleaseFromFavorites(workspaceSlug: string, projectId: string, releaseId: string): Promise<any> {
    return this.delete(`/api/workspaces/${workspaceSlug}/projects/${projectId}/user-favorite-releases/${releaseId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getArchivedReleases(workspaceSlug: string, projectId: string): Promise<IRelease[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/archived-releases/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getArchivedReleaseDetails(
    workspaceSlug: string,
    projectId: string,
    releaseId: string
  ): Promise<IRelease> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/archived-releases/${releaseId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async archiveRelease(
    workspaceSlug: string,
    projectId: string,
    releaseId: string
  ): Promise<{
    archived_at: string;
  }> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/releases/${releaseId}/archive/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async restoreRelease(workspaceSlug: string, projectId: string, releaseId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/projects/${projectId}/releases/${releaseId}/archive/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getCycleList(workspaceSlug: string, projectId: string, releaseId: string): Promise<any> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/release/cycles/`, {
      params: { release_id: releaseId },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async selectCycleList(
    workspaceSlug: string,
    projectId: string,
    queries?: { page?: number; page_size?: number }
  ): Promise<any> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/release/select-cycle-list/`, {
      params: queries,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async associateCycle(
    workspaceSlug: string,
    projectId: string,
    data: { release_id: string; cycle_id: string }
  ): Promise<any> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/release/associate-cycle/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async cancelCycleAssociation(
    workspaceSlug: string,
    projectId: string,
    data: { release_id: string; cycle_id: string }
  ): Promise<any> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/release/cancel-cycle/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getReleasePlans(workspaceSlug: string, projectId: string, releaseId: string): Promise<any[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/release/plans/`, {
      params: { release_id: releaseId },
    })
      .then((response) => response?.data ?? [])
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 返回当前项目下尚未关联到指定 release 的测试计划（用于发布 -> 关联计划弹窗） */
  async getReleaseSelectablePlans(
    workspaceSlug: string,
    projectId: string,
    releaseId: string
  ): Promise<{ data: any[]; count: number }> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/release/select-plan-list/`, {
      params: { release_id: releaseId },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 将一组测试计划批量关联到当前 release */
  async associateReleasePlans(
    workspaceSlug: string,
    projectId: string,
    releaseId: string,
    planIds: string[]
  ): Promise<any> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/release/associate-plans/`, {
      release_id: releaseId,
      plan_ids: planIds,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 解除一组测试计划与当前 release 的关联 */
  async cancelReleasePlanAssociation(
    workspaceSlug: string,
    projectId: string,
    releaseId: string,
    planIds: string[]
  ): Promise<any> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/release/cancel-plan-association/`, {
      release_id: releaseId,
      plan_ids: planIds,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getReleaseStatistics(workspaceSlug: string, projectId: string, releaseId: string): Promise<any> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/release/statistics/`, {
      params: { release_id: releaseId },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getReleaseOverdueByAssignee(
    workspaceSlug: string,
    projectId: string,
    releaseId: string
  ): Promise<TCycleOverdueByAssigneeResponse> {
    return this.get(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/releases/${releaseId}/overdue-by-assignee/`
    )
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateNote(workspaceSlug: string, projectId: string, releaseId: string, note: string): Promise<any> {
    const data = { release_id: releaseId, note: note };
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/release/note/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async uploadReleaseFile(
    workspaceSlug: string,
    projectId: string,
    releaseId: string,
    file: File,
    uploadProgressHandler?: AxiosRequestConfig["onUploadProgress"]
  ): Promise<any> {
    const fileMetaData = await getFileMetaDataForUpload(file);
    const presignResponse = await this.post(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/release/file/upload/`,
      {
        ...fileMetaData,
        release_id: releaseId,
      }
    )
      .then((response) => response?.data as { upload_data: TFileSignedURLResponse["upload_data"]; asset_id: string })
      .catch((error) => {
        throw error?.response?.data;
      });

    if (!presignResponse?.upload_data || !presignResponse?.asset_id) {
      throw new Error("Failed to obtain presigned upload data");
    }

    const fileUploadPayload = generateFileUploadPayload(
      { upload_data: presignResponse.upload_data, asset_id: presignResponse.asset_id, asset_url: "" } as TFileSignedURLResponse,
      file
    );

    const fileUploader = new FileUploadService();
    await fileUploader.uploadFile(presignResponse.upload_data.url, fileUploadPayload, uploadProgressHandler);

    await this.patch(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/release/file/${presignResponse.asset_id}/uploaded/`,
      { attributes: fileMetaData }
    ).catch((error) => {
      throw error?.response?.data;
    });

    return { asset_id: presignResponse.asset_id };
  }

  async getReleaseFileList(
    workspaceSlug: string,
    projectId: string,
    releaseId: string,
    queries?: { page?: number; page_size?: number }
  ): Promise<any> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/release/file/list/`, {
      params: { release_id: releaseId, ...queries },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async deleteReleaseFile(workspaceSlug: string, projectId: string, fileId: string): Promise<any> {
    return this.delete(`/api/workspaces/${workspaceSlug}/projects/${projectId}/release/file/${fileId}/delete/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateReleaseFileMetadata(
    workspaceSlug: string,
    projectId: string,
    fileId: string,
    data: { name?: string; description?: string }
  ): Promise<any> {
    return this.patch(`/api/workspaces/${workspaceSlug}/projects/${projectId}/release/file/${fileId}/metadata/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 批量下载发布附件：后端打包成 zip 直接返回二进制流 */
  async batchDownloadReleaseFiles(
    workspaceSlug: string,
    projectId: string,
    releaseId: string,
    fileIds: string[]
  ): Promise<{ blob: Blob; skipped: number }> {
    return this.get(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/release/file/batch-download/`,
      { params: { release_id: releaseId, asset_ids: fileIds.join(",") } },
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

  async downloadReleaseFile(workspaceSlug: string, projectId: string, fileId: string): Promise<string> {
    return this.get(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/release/file/${fileId}/download/`
    )
      .then((response) => response?.data?.download_url as string)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 获取发布的逾期记录列表（按 started_at 降序，详见 docs/release-requirements.md §8） */
  async getReleaseOverdues(
    workspaceSlug: string,
    projectId: string,
    releaseId: string
  ): Promise<IReleaseOverdueRecord[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/releases/${releaseId}/overdues/`)
      .then((response) => response?.data ?? [])
      .catch((error) => {
        throw error?.response?.data;
      });
  }
}
