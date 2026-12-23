// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TCreateRequirementModulePayload,
  TMoveRequirementModulePayload,
  TRequirementModule,
  TUpdateRequirementModulePayload,
} from "@plane/types";
// services
import type { TBulkModuleItem, TBulkModuleResult } from "@/services/qa/module-bulk.types";
import { APIService } from "@/services/api.service";

/** 用例库模块（产品下给用例库分组的树）：节点形状与需求模块一致，侧栏共用 */
export type TCaseRepositoryModule = TRequirementModule;

export type TCaseRepositoryModuleTreeResponse = {
  modules: TCaseRepositoryModule[];
  /** 产品下全部用例库数，「全部用例库」的计数 */
  total: number;
  /** 没挂模块的用例库数，「未归类」的计数 */
  unassigned: number;
  /** 产品下全部用例数，用例库列表页头的统计 */
  case_total: number;
};

export type TProjectCaseScopeProductEntry = {
  failed: boolean;
  can_manage_repository_modules?: boolean;
  can_manage_case_modules?: boolean;
  root_locked?: boolean;
  repositories: Array<{
    id: string;
    name: string;
    description?: string;
    module_id: string | null;
    case_count: number;
    module_count: number;
    created_at?: string | null;
    created_by?: { id: string; display_name: string } | null;
    is_reference?: boolean;
    source_set_id?: string | null;
    source_set_name?: string | null;
  }>;
  repository_modules: TCaseRepositoryModule[];
};

export type TProjectCaseScopeResponse = {
  products: Record<string, TProjectCaseScopeProductEntry>;
};

export class RepositoryService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  async getRepositories(workspaceSlug: string, queries?: any): Promise<any> {
    return this.get(`/api/workspaces/${workspaceSlug}/test/repository/`, {
      params: queries,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 批量获取项目所有关联产品的用例库与用例库模块树（替代逐产品 2N 并发请求） */
  async getProjectCaseScope(workspaceSlug: string, projectId: string): Promise<TProjectCaseScopeResponse> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/test/case-scope/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 批量新建用例库模块（缩进树），同级重名跳过 */
  async bulkCreateRepositoryModules(
    workspaceSlug: string,
    productId: string,
    data: { parent: string | null; items: TBulkModuleItem[] }
  ): Promise<TBulkModuleResult> {
    return this.post(`/api/workspaces/${workspaceSlug}/products/${productId}/test/repository-modules/bulk/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async createRepository(workspaceSlug: string, data: any): Promise<any> {
    return this.post(`/api/workspaces/${workspaceSlug}/test/repository/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateRepository(workspaceSlug: string, data: any): Promise<any> {
    return this.put(`/api/workspaces/${workspaceSlug}/test/repository/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async deleteRepository(workspaceSlug: string, data: { ids: string[] }): Promise<any> {
    return this.delete(`/api/workspaces/${workspaceSlug}/test/repository/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async listRepositoryModules(workspaceSlug: string, productId: string): Promise<TCaseRepositoryModuleTreeResponse> {
    return this.get(`/api/workspaces/${workspaceSlug}/products/${productId}/test/repository-modules/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async createRepositoryModule(
    workspaceSlug: string,
    productId: string,
    data: TCreateRequirementModulePayload
  ): Promise<TCaseRepositoryModule> {
    return this.post(`/api/workspaces/${workspaceSlug}/products/${productId}/test/repository-modules/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateRepositoryModule(
    workspaceSlug: string,
    productId: string,
    moduleId: string,
    data: TUpdateRequirementModulePayload
  ): Promise<TCaseRepositoryModule> {
    return this.patch(
      `/api/workspaces/${workspaceSlug}/products/${productId}/test/repository-modules/${moduleId}/`,
      data
    )
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async deleteRepositoryModule(workspaceSlug: string, productId: string, moduleId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/products/${productId}/test/repository-modules/${moduleId}/`)
      .then(() => undefined)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async moveRepositoryModule(
    workspaceSlug: string,
    productId: string,
    data: TMoveRequirementModulePayload
  ): Promise<TCaseRepositoryModule> {
    return this.post(`/api/workspaces/${workspaceSlug}/products/${productId}/test/repository-modules/move/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }



  async enumsList(workspaceSlug: string): Promise<any> {
    return this.get(`/api/workspaces/${workspaceSlug}/test/enums/`)
    .then((response) => response?.data)
    .catch((error) => {
      throw error?.response?.data;
    });
}
}
