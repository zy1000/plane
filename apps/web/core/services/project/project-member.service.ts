/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// types
import { API_BASE_URL } from "@plane/constants";
import type { IProjectBulkAddFormData, TProjectMembership } from "@plane/types";
// services
import { APIService } from "@/services/api.service";

/** 成员的权限组（本项目权限组 id）与角色（数据字典 job_role 的值 id） */
export type TProjectMemberAccess = { custom_role_ids: string[]; job_role_ids: string[] };

export type TProjectBulkAddPayload = IProjectBulkAddFormData & {
  /** 已在项目中的活跃成员直接跳过，不覆盖其原有角色与权限组 */
  skip_existing?: boolean;
};

export type TProjectMemberImportRowStatus = "valid" | "skip" | "error";

export type TProjectMemberImportRow = {
  row_number: number;
  status: TProjectMemberImportRowStatus;
  raw_identifier: string;
  raw_job_roles: string;
  raw_groups: string;
  member: {
    id: string;
    display_name: string;
    employee_id: string;
    avatar_url: string | null;
    department: string;
  } | null;
  job_roles: { id: string; label: string }[];
  job_roles_inherited: boolean;
  groups: { id: string; name: string; source: "template" | "project" }[];
  errors: string[];
  skip_reason: string | null;
};

export type TProjectMemberImportValidation = {
  total_count: number;
  valid_count: number;
  skip_count: number;
  error_count: number;
  ignored_headers: string[];
  rows: TProjectMemberImportRow[];
};

function parseAttachmentFilename(disposition: string | undefined): string | null {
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

async function unwrapBlobError(error: any) {
  const data = error?.response?.data;
  if (data instanceof Blob) {
    try {
      return JSON.parse(await data.text());
    } catch {
      return undefined;
    }
  }
  return data;
}

export class ProjectMemberService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  async fetchProjectMembers(workspaceSlug: string, projectId: string): Promise<TProjectMembership[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/members/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async bulkAddMembersToProject(
    workspaceSlug: string,
    projectId: string,
    data: TProjectBulkAddPayload
  ): Promise<TProjectMembership[]> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/members/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async projectMemberMe(workspaceSlug: string, projectId: string): Promise<TProjectMembership> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/project-members/me/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response;
      });
  }

  async getProjectMember(workspaceSlug: string, projectId: string, memberId: string): Promise<TProjectMembership> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/members/${memberId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateProjectMember(
    workspaceSlug: string,
    projectId: string,
    memberId: string,
    data: Partial<TProjectMembership>
  ): Promise<TProjectMembership> {
    return this.patch(`/api/workspaces/${workspaceSlug}/projects/${projectId}/members/${memberId}/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async deleteProjectMember(workspaceSlug: string, projectId: string, memberId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/projects/${projectId}/members/${memberId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /**
   * 整份替换成员的权限组（custom_role_ids，可给模板 id）和 / 或角色（job_role_ids）；没传的那一项不动。
   * memberId 是项目成员行 id。
   */
  async updateMemberAccess(
    workspaceSlug: string,
    projectId: string,
    memberId: string,
    data: { custom_role_ids?: string[]; job_role_ids?: string[] }
  ): Promise<TProjectMemberAccess> {
    return this.put(`/api/workspaces/${workspaceSlug}/projects/${projectId}/members/${memberId}/custom-roles/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /**
   * 批量设置角色：member_ids 是用户 id；mode=append 在各自原有角色上追加，replace 整份替换。
   * 返回 {用户 id: 角色 id 列表}。
   */
  async bulkSetJobRoles(
    workspaceSlug: string,
    projectId: string,
    data: { member_ids: string[]; job_role_ids: string[]; mode: "append" | "replace" }
  ): Promise<Record<string, string[]>> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/members/job-roles/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getMyPermissionKeys(workspaceSlug: string, projectId: string): Promise<string[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/my-permission-keys/`)
      .then((response) => (response?.data?.permission_keys as string[]) ?? [])
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 下载项目成员 Excel 导入模板 */
  async downloadImportTemplate(
    workspaceSlug: string,
    projectId: string
  ): Promise<{ blob: Blob; filename: string }> {
    return this.get(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/members/import/template/`,
      {},
      { responseType: "blob" }
    )
      .then((response) => ({
        blob: response?.data as Blob,
        filename: parseAttachmentFilename(response?.headers?.["content-disposition"]) ?? "成员导入模板.xlsx",
      }))
      .catch(async (error) => {
        throw await unwrapBlobError(error);
      });
  }

  /** 上传成员 Excel 做逐行校验，不写库 */
  async validateImportExcel(
    workspaceSlug: string,
    projectId: string,
    file: File
  ): Promise<TProjectMemberImportValidation> {
    const formData = new FormData();
    formData.append("file", file);
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/members/import/validate/`, formData, {
      headers: { "Content-Type": "multipart/form-data" },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }
}

const projectMemberService = new ProjectMemberService();

export default projectMemberService;
