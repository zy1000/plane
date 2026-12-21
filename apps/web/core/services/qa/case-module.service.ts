// plane imports
import { API_BASE_URL } from "@plane/constants";
// services
import type { TBulkModuleItem, TBulkModuleResult } from "@/services/qa/module-bulk.types";
import { APIService } from "@/services/api.service";

export class CaseModuleService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  /** 批量新建模块（缩进树），同级重名跳过 */
  async bulkCreateCaseModules(
    workspaceSlug: string,
    data: { repository: string; parent: string | null; items: TBulkModuleItem[] }
  ): Promise<TBulkModuleResult> {
    return this.post(`/api/workspaces/${workspaceSlug}/test/module/bulk/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getCaseModules(workspaceSlug: string, queries?: any): Promise<any> {
    return this.get(`/api/workspaces/${workspaceSlug}/test/module`, {
      params: queries,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async createCaseModule(workspaceSlug: string, data: any): Promise<any> {
    return this.post(`/api/workspaces/${workspaceSlug}/test/module`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getCaseModule(workspaceSlug: string, moduleId: string): Promise<any> {
    return this.get(`/api/workspaces/${workspaceSlug}/test/module/${moduleId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateCaseModule(workspaceSlug: string, moduleId: string, data: any): Promise<any> {
    return this.patch(`/api/workspaces/${workspaceSlug}/test/module/${moduleId}/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async deleteCaseModule(workspaceSlug: string, moduleId: string): Promise<any> {
    return this.delete(`/api/workspaces/${workspaceSlug}/test/module/?id=${moduleId}`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getModulesByRepositories(workspaceSlug: string, repositoryIds: string[]): Promise<any[]> {
    if (!repositoryIds.length) return [];
    return this.get(`/api/workspaces/${workspaceSlug}/test/module/`, {
      params: { repository_id__in: repositoryIds.join(",") },
    })
      .then((response) => response?.data ?? [])
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getUserModuleTree(queries?: Record<string, any>): Promise<any[]> {
    return this.get("/api/users/me/test/module-tree/", { params: queries })
      .then((response) => response?.data ?? [])
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async copyModule(
    workspaceSlug: string,
    data: { module_id: string; target_module_id?: string; repository_id?: string }
  ): Promise<any> {
    return this.post(`/api/workspaces/${workspaceSlug}/test/module/copy/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 移动模块（库内或同产品跨用例库）：target_parent_id 为空 = 根级；anchor_id + placement 指定插在某个同级模块前/后，不传则追加到末尾 */
  async moveModule(
    workspaceSlug: string,
    data: {
      module_id: string;
      target_parent_id: string | null;
      target_repository_id?: string | null;
      anchor_id?: string;
      placement?: "before" | "after";
    }
  ): Promise<any> {
    return this.post(`/api/workspaces/${workspaceSlug}/test/module/move/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }
}