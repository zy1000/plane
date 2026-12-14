/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TLogoProps } from "../common";
import type { EPageAccess } from "../enums";
import type { TPageExtended } from "./extended";

export type TPageOwnerLite = {
  id: string;
  first_name?: string;
  last_name?: string;
  display_name: string;
  avatar?: string;
  avatar_url?: string;
};

export type TPage = {
  access: EPageAccess | undefined;
  archived_at: string | null | undefined;
  color: string | undefined;
  created_at: Date | undefined;
  created_by: string | undefined;
  description_json: object | undefined;
  description_html: string | undefined;
  id: string | undefined;
  is_favorite: boolean;
  is_locked: boolean;
  is_folder?: boolean;
  parent?: string | null;
  parent_name?: string | null;
  sort_order?: number;
  owned_by_detail?: TPageOwnerLite;
  view_props?: {
    full_width?: boolean;
  };
  label_ids: string[] | undefined;
  name: string | undefined;
  owned_by: string | undefined;
  project_ids?: string[] | undefined;
  updated_at: Date | undefined;
  updated_by: string | undefined;
  workspace: string | undefined;
  logo_props: TLogoProps | undefined;
  deleted_at: Date | undefined;
} & TPageExtended;

// page filters
export type TPageNavigationTabs = "public" | "private" | "archived";

export type TPageFiltersSortKey = "name" | "created_at" | "updated_at" | "opened_at";

export type TPageFiltersSortBy = "asc" | "desc";

export type TPageFilterProps = {
  created_at?: string[] | null;
  created_by?: string[] | null;
  favorites?: boolean;
  labels?: string[] | null;
};

export type TPageFilters = {
  searchQuery: string;
  sortKey: TPageFiltersSortKey;
  sortBy: TPageFiltersSortBy;
  filters?: TPageFilterProps;
};

export type TPageEmbedType = "mention" | "issue";

export type TPageVersionPrevious = {
  id: string;
  is_named: boolean;
  version_name: string;
  last_saved_at: string | null;
  owned_by: string | null;
  owned_by_detail?: TPageOwnerLite | null;
  description_html: string;
};

export type TPageVersion = {
  created_at: string;
  created_by: string;
  deleted_at: string | null;
  description_binary?: string | null;
  description_html?: string | null;
  description_json?: object;
  id: string;
  is_named?: boolean;
  version_name?: string;
  version_note?: string;
  word_count?: number;
  previous_version?: TPageVersionPrevious | null;
  last_saved_at: string;
  owned_by: string;
  owned_by_detail?: TPageOwnerLite;
  page: string;
  updated_at: string;
  updated_by: string;
  workspace: string;
};

export type TPageAttachment = {
  id: string;
  name: string;
  size: number;
  mime_type: string;
  asset_url: string;
  is_restricted: boolean;
  created_at: string;
  created_by: string;
  created_by_detail?: TPageOwnerLite;
};

export type TPaginatedArchivedPages = {
  count: number;
  page: number;
  per_page: number;
  total_pages: number;
  results: TPage[];
};

export type TDocumentPayload = {
  description_binary: string;
  description_html: string;
  description_json: object;
};

export type TWebhookConnectionQueryParams = {
  documentType: "project_page" | "team_page" | "workspace_page";
  projectId?: string;
  teamId?: string;
  workspaceSlug: string;
};
