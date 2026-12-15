/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { API_BASE_URL } from "@plane/constants";
import { APIService } from "@/services/api.service";

export type TPageRelationEntityType = "issue" | "requirement" | "customer_requirement" | "cycle" | "release";
export type TPageRelationSource = "mention" | "manual";

export type TPageRelatedEntityItem = {
  relation_id?: string;
  entity_type: TPageRelationEntityType;
  entity_id: string;
  code: string;
  title: string;
  status_label: string;
  status_color: string;
  status_group: string;
  type_name: string;
  assignee_name: string;
  assignee_ids: string[];
  project_id: string;
  product_id: string | null;
  is_archived: boolean;
  source?: TPageRelationSource;
  has_inline_ref?: boolean;
  is_manual?: boolean;
  created_at?: string | null;
};

export type TPageRelationsResponse = {
  issues: TPageRelatedEntityItem[];
  requirements: TPageRelatedEntityItem[];
  customer_requirements: TPageRelatedEntityItem[];
  cycles: TPageRelatedEntityItem[];
  releases: TPageRelatedEntityItem[];
  total_count: number;
  view_permissions: Record<TPageRelationEntityType, boolean>;
};

export type TEntityLinkedPageItem = {
  relation_id: string;
  page_id: string;
  name: string;
  access: number;
  folder_path: string;
  source: TPageRelationSource;
  has_inline_ref: boolean;
  is_manual: boolean;
  owned_by_id: string | null;
  owner_display_name: string;
  updated_at: string | null;
  created_at: string | null;
  project_id: string;
  project_name: string;
};

export type TEntityLinkedPagesResponse = {
  results: TEntityLinkedPageItem[];
  docs_enabled: boolean;
  can_view_docs: boolean;
};

const ENTITY_URL_SEGMENTS: Record<TPageRelationEntityType, string> = {
  issue: "issues",
  requirement: "requirements",
  customer_requirement: "customer-requirements",
  cycle: "cycles",
  release: "releases",
};

export class PageRelationService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  async listForPage(
    workspaceSlug: string,
    projectId: string,
    pageId: string
  ): Promise<TPageRelationsResponse> {
    return this.get(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/relations/`
    )
      .then((res) => res?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async addForPage(
    workspaceSlug: string,
    projectId: string,
    pageId: string,
    payload: { entity_type: TPageRelationEntityType; entity_ids: string[] }
  ): Promise<TPageRelationsResponse> {
    return this.post(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/relations/`,
      payload
    )
      .then((res) => res?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async removeForPage(
    workspaceSlug: string,
    projectId: string,
    pageId: string,
    entityType: TPageRelationEntityType,
    entityId: string
  ): Promise<TPageRelationsResponse> {
    return this.delete(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/${pageId}/relations/${entityType}/${entityId}/`
    )
      .then((res) => res?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async resolveEntities(
    workspaceSlug: string,
    projectId: string,
    items: { entity_type: TPageRelationEntityType; entity_id: string }[]
  ): Promise<{ results: TPageRelatedEntityItem[] }> {
    return this.post(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/pages/resolve-entities/`,
      { items }
    )
      .then((res) => res?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async listPagesForEntity(
    entityType: TPageRelationEntityType,
    workspaceSlug: string,
    projectId: string,
    entityId: string
  ): Promise<TEntityLinkedPagesResponse> {
    const segment = ENTITY_URL_SEGMENTS[entityType];
    return this.get(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/${segment}/${entityId}/pages/`
    )
      .then((res) => res?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async linkPagesToEntity(
    entityType: TPageRelationEntityType,
    workspaceSlug: string,
    projectId: string,
    entityId: string,
    pageIds: string[]
  ): Promise<TEntityLinkedPagesResponse> {
    const segment = ENTITY_URL_SEGMENTS[entityType];
    return this.post(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/${segment}/${entityId}/pages/`,
      { page_ids: pageIds }
    )
      .then((res) => res?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async unlinkPageFromEntity(
    entityType: TPageRelationEntityType,
    workspaceSlug: string,
    projectId: string,
    entityId: string,
    pageId: string
  ): Promise<TEntityLinkedPagesResponse> {
    const segment = ENTITY_URL_SEGMENTS[entityType];
    return this.delete(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/${segment}/${entityId}/pages/${pageId}/`
    )
      .then((res) => res?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }
}

export const pageRelationService = new PageRelationService();
