/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ICycle } from "./cycle";
import type { TIssue } from "./issues/issue";
import type { IModule } from "./module";
import type { TPage } from "./page";
import type { IProject } from "./project";
import type { IUser } from "./users";
import type { IWorkspace } from "./workspace";

export type TSearchEntities =
  | "user_mention"
  | "issue"
  | "project"
  | "cycle"
  | "release"
  | "module"
  | "page"
  | "requirement"
  | "customer_requirement";

export type TUserSearchResponse = {
  member__avatar_url: IUser["avatar_url"];
  member__display_name: IUser["display_name"];
  member__id: IUser["id"];
};

export type TProjectSearchResponse = {
  name: IProject["name"];
  id: IProject["id"];
  identifier: IProject["identifier"];
  logo_props: IProject["logo_props"];
  workspace__slug: IWorkspace["slug"];
};

export type TIssueSearchResponse = {
  name: TIssue["name"];
  id: TIssue["id"];
  sequence_id: TIssue["sequence_id"];
  project__identifier: IProject["identifier"];
  project_id: TIssue["project_id"];
  priority: TIssue["priority"];
  state_id: TIssue["state_id"];
  state__name?: string | null;
  state__color?: string | null;
  state__group?: string | null;
  type_id: TIssue["type_id"];
  type__name?: string | null;
};

export type TCycleSearchResponse = {
  name: ICycle["name"];
  id: ICycle["id"];
  project_id: ICycle["project_id"];
  project__identifier: IProject["identifier"];
  status: ICycle["status"];
  workspace__slug: IWorkspace["slug"];
  owned_by__display_name?: string | null;
};

export type TRequirementSearchResponse = {
  id: string;
  title: string;
  display_id: string;
  status: string;
  priority: string | null;
  product_id: string | null;
  project_id: string;
  type_name?: string;
  assignee_name?: string;
};

export type TCustomerRequirementSearchResponse = {
  id: string;
  code: string;
  title: string;
  status: string;
  project_id: string;
  owner_name?: string;
};

export type TReleaseSearchResponse = {
  id: string;
  name: string;
  project_id: string;
  product_id?: string | null;
  status: string;
  status_label?: string;
  lead_name?: string;
};

export type TModuleSearchResponse = {
  name: IModule["name"];
  id: IModule["id"];
  project_id: IModule["project_id"];
  project__identifier: IProject["identifier"];
  status: IModule["status"];
  workspace__slug: IWorkspace["slug"];
};

export type TPageSearchResponse = {
  name: TPage["name"];
  id: TPage["id"];
  logo_props: TPage["logo_props"];
  projects__id: TPage["project_ids"];
  workspace__slug: IWorkspace["slug"];
};

export type TSearchResponse = {
  cycle?: TCycleSearchResponse[];
  issue?: TIssueSearchResponse[];
  module?: TModuleSearchResponse[];
  page?: TPageSearchResponse[];
  project?: TProjectSearchResponse[];
  user_mention?: TUserSearchResponse[];
  requirement?: TRequirementSearchResponse[];
  customer_requirement?: TCustomerRequirementSearchResponse[];
  release?: TReleaseSearchResponse[];
};

export type TSearchEntityRequestPayload = {
  count: number;
  project_id?: string;
  query_type: TSearchEntities[];
  query: string;
  team_id?: string;
  issue_id?: string;
};
