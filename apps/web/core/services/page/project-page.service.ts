/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { API_BASE_URL } from "@plane/constants";
import { EFileAssetType } from "@plane/types";
import type { TDocumentPayload, TPage, TPageAttachment, TPaginatedArchivedPages } from "@plane/types";
import { APIService } from "@/services/api.service";
import { FileService } from "@/services/file.service";

export type TProjectPagesSummary = {
  public_pages: number;
  private_pages: number;
  archived_pages: number;
};

export type TProjectPageSearchMatch = {
  id: string;
  match_in: "title" | "content" | "both";
  snippet: string;
};

export class ProjectPageService extends APIService {
  private fileService: FileService;

  constructor() {
    super(API_BASE_URL);
    this.fileService = new FileService();
  }

  async fetchSummary(workspaceSlug: string, projectId: string): Promise<TProjectPagesSummary> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages-summary/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async fetchAll(workspaceSlug: string, projectId: string): Promise<TPage[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async searchPages(
    workspaceSlug: string,
    projectId: string,
    query: string
  ): Promise<TProjectPageSearchMatch[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/search/`, {
      params: { q: trimmed },
    })
      .then((response) => (Array.isArray(response?.data?.results) ? response.data.results : []))
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async fetchArchivedPaginated(
    workspaceSlug: string,
    projectId: string,
    params?: { search?: string; page?: number; per_page?: number }
  ): Promise<TPaginatedArchivedPages> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/archived/`, {
      params,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async fetchById(workspaceSlug: string, projectId: string, pageId: string, trackVisit = true): Promise<TPage> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/`, {
      params: {
        track_visit: trackVisit,
      },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async create(workspaceSlug: string, projectId: string, data: Partial<TPage>): Promise<TPage> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async update(workspaceSlug: string, projectId: string, pageId: string, data: Partial<TPage>): Promise<TPage> {
    return this.patch(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async moveNode(
    workspaceSlug: string,
    projectId: string,
    pageId: string,
    data: { parent?: string | null; sort_order?: number }
  ): Promise<TPage> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/move/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateAccess(
    workspaceSlug: string,
    projectId: string,
    pageId: string,
    data: Pick<TPage, "access">
  ): Promise<{ access: number; affected_ids?: string[] }> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/access/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async remove(workspaceSlug: string, projectId: string, pageId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async fetchFavorites(workspaceSlug: string, projectId: string): Promise<TPage[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/favorite-pages/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async addToFavorites(workspaceSlug: string, projectId: string, pageId: string): Promise<void> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/favorite-pages/${pageId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async removeFromFavorites(workspaceSlug: string, projectId: string, pageId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/projects/${projectId}/favorite-pages/${pageId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async fetchArchived(workspaceSlug: string, projectId: string): Promise<TPage[]> {
    return this.fetchArchivedPaginated(workspaceSlug, projectId, { page: 1, per_page: 100 }).then(
      (res) => res?.results ?? []
    );
  }

  async archive(
    workspaceSlug: string,
    projectId: string,
    pageId: string
  ): Promise<{
    archived_at: string;
    affected_ids?: string[];
  }> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/archive/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async restore(
    workspaceSlug: string,
    projectId: string,
    pageId: string
  ): Promise<{ unarchived_ids?: string[]; parent?: string | null }> {
    return this.delete(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/archive/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async lock(workspaceSlug: string, projectId: string, pageId: string): Promise<void> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/lock/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async unlock(workspaceSlug: string, projectId: string, pageId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/lock/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async fetchDescriptionBinary(workspaceSlug: string, projectId: string, pageId: string): Promise<ArrayBuffer> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/description/`, {
      headers: {
        "Content-Type": "application/octet-stream",
      },
      responseType: "arraybuffer",
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateDescription(
    workspaceSlug: string,
    projectId: string,
    pageId: string,
    data: TDocumentPayload
  ): Promise<any> {
    return this.patch(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/description/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error;
      });
  }

  async duplicate(workspaceSlug: string, projectId: string, pageId: string): Promise<TPage> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/duplicate/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async move(workspaceSlug: string, projectId: string, pageId: string, _newProjectId: string): Promise<void> {
    return this.post(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/move/`, {})
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async fetchAttachments(workspaceSlug: string, projectId: string, pageId: string): Promise<TPageAttachment[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/attachments/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async uploadAttachment(
    workspaceSlug: string,
    projectId: string,
    pageId: string,
    file: File
  ): Promise<{ assetId: string; assetUrl: string }> {
    const res = await this.fileService.uploadProjectAsset(
      workspaceSlug,
      projectId,
      {
        entity_type: EFileAssetType.PAGE_ATTACHMENT,
        entity_identifier: pageId,
      },
      file
    );
    return {
      assetId: res.asset_id,
      assetUrl: res.asset_url,
    };
  }

  async deleteAttachment(workspaceSlug: string, projectId: string, assetId: string): Promise<void> {
    return this.fileService.deleteNewAsset(
      `/api/assets/v2/workspaces/${workspaceSlug}/projects/${projectId}/${assetId}/`
    );
  }

  getAttachmentUrl(workspaceSlug: string, projectId: string, assetId: string): string {
    return `${API_BASE_URL}/api/assets/v2/workspaces/${workspaceSlug}/projects/${projectId}/${assetId}/`;
  }

  getAttachmentDownloadUrl(workspaceSlug: string, projectId: string, assetId: string): string {
    return `${API_BASE_URL}/api/assets/v2/workspaces/${workspaceSlug}/projects/${projectId}/download/${assetId}/`;
  }
}
