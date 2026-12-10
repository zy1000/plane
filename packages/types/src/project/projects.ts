/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TLogoProps } from "../common";
import type { TDataDictionaryItemLite } from "../data-dictionary";
import type { TDevModeLite } from "../dev-mode";
import type { TUserPermissions } from "../enums";
import type { TIssueSchemeLite } from "../issue-scheme";
import type { TIssuePriorities } from "../issues";
import type { TStateGroups } from "../state";
import type { IUser, IUserLite } from "../users";
import type { IWorkspace } from "../workspace";

export enum EUserProjectRoles {
  ADMIN = 20,
  MEMBER = 15,
  GUEST = 5,
}

/** 项目关联的产品（ProductProject 关联表，只表达引用关系）；列表接口按 identifier 排序返回 */
export type TProjectLinkedProduct = {
  id: string;
  name: string;
  identifier: string;
  logo_props: TLogoProps | null;
};

export interface IPartialProject {
  id: string;
  name: string;
  identifier: string;
  sort_order: number | null;
  logo_props: TLogoProps;
  archived_at: string | null;
  workspace: IWorkspace | string;
  cycle_view: boolean;
  issue_views_view: boolean;
  module_view: boolean;
  page_view: boolean;
  inbox_view: boolean;
  release_view: boolean;
  review_view: boolean;
  /** 工时与工作项类型：项目设置里还没有开关入口，只有研发模式在管上限 */
  is_time_tracking_enabled?: boolean;
  is_issue_type_enabled?: boolean;
  guest_view_all_features?: boolean;
  project_lead?: IUserLite | string | null;
  bug_count?: number;
  cycle_count?: number;
  total_work_items?: number;
  started_work_items?: number;
  backlog_work_items?: number;
  un_started_work_items?: number;
  completed_work_items?: number;
  cancelled_work_items?: number;
  /** 当前用户在该项目下的细粒度权限键。列表接口只带几个常用 key，完整的进项目后取 project-members/me */
  permission_keys?: string[];
  /** 当前用户是不是本项目成员（列表接口带）。能不能进看 store 的 isProjectMember（成员 / 负责 / 白名单） */
  is_member?: boolean;
  // Timestamps
  created_at?: Date | string | null;
  updated_at?: Date | string | null;
  // actor
  created_by?: string;
  updated_by?: string;
  intake_count?: number;
  description_html?: string | null;
  /** 项目关联的产品（两个列表接口返回） */
  products?: TProjectLinkedProduct[];
  // ---- 0348 扩展字段：API 创建时必填（business_unit / business_category 除外），但 DB 可空（迁移前的存量项目为 null，编辑时必须补齐）----
  /** 项目代号，工作区内唯一 */
  code?: string | null;
  /** 研发项目编号：简道云同步来的项目取 rd_proj_no（形如 代号-YYNNN），本地自建的可空 */
  rd_project_no?: string | null;
  /** 所属BU（数据字典值 id，选填） */
  business_unit?: string | null;
  business_unit_detail?: TDataDictionaryItemLite | null;
  /** 研发产品经理（user id；只要求工作区成员，不进项目成员） */
  product_manager?: string | null;
  product_manager_detail?: IUserLite | null;
  /** 项目状态（数据字典值 id） */
  status?: string | null;
  status_detail?: TDataDictionaryItemLite | null;
  /** 项目类型（数据字典值 id） */
  project_type?: string | null;
  project_type_detail?: TDataDictionaryItemLite | null;
  /** 业务分类（数据字典值 id，0417 取代原产品类型） */
  business_category?: string | null;
  business_category_detail?: TDataDictionaryItemLite | null;
  /** YYYY-MM-DD */
  start_date?: string | null;
  /** YYYY-MM-DD */
  end_date?: string | null;
  // ---- 0433 列表「关闭项目」记录的字段；重新开启时清空。end_date 是计划日期，别混用 ----
  /** 实际完成日期 YYYY-MM-DD */
  actual_end_date?: string | null;
  close_note?: string;
  // ---- 0387 研发模式：创建时必选，创建后不可改 ----
  /** 研发模式 id */
  dev_mode?: string | null;
  /** 模式的组件开关是项目功能位的上限，侧栏与功能页都要读它 */
  dev_mode_detail?: TDevModeLite | null;
  // ---- 0418 工作项方案：只读，由后端建 / 由脱离接口换 ----
  /** 工作项方案 id */
  issue_scheme?: string | null;
  issue_scheme_detail?: TIssueSchemeLite | null;
  /** 跟随研发模式时本项目能用的类型 id（所属模式关联的类型）；项目自定义为 null（方案里的全部可用） */
  visible_issue_type_ids?: string[] | null;
}

export interface IProject extends IPartialProject {
  archive_in?: number;
  close_in?: number;
  // only for uploading the cover image
  cover_image_asset?: null;
  cover_image?: string;
  // only for rendering the cover image
  readonly cover_image_url?: string;
  default_assignee?: IUser | string | null;
  default_state?: string | null;
  description?: string;
  estimate?: string | null;
  anchor?: string | null;
  is_favorite?: boolean;
  members?: string[];
  timezone?: string;
  /** PMS 系统中的项目名称（可选） */
  pms_project_name?: string | null;
  /** 外部来源（如 "jiandaoyun_rd_project" = 简道云同步来的研发项目，风险编号由简道云生成） */
  external_source?: string | null;
  estimated_hours?: number | string | null;
  next_work_item_sequence?: number;
}

export type TProjectAnalyticsCountParams = {
  project_ids?: string;
  fields?: string;
};

export type TProjectAnalyticsCount = Pick<IProject, "id"> & {
  total_issues?: number;
  completed_issues?: number;
  total_cycles?: number;
  total_members?: number;
  total_modules?: number;
};

export interface IProjectLite {
  id: string;
  name: string;
  identifier: string;
  rd_project_no?: string | null;
  logo_props: TLogoProps;
}

export interface IProjectMap {
  [id: string]: IProject;
}

export interface IProjectMemberLite {
  id: string;
  member__avatar_url: string;
  member__display_name: string;
  member_id: string;
}

export type TProjectMembership = {
  member: string;
  /** @deprecated 整数角色已退役，权限看 permission_keys / type_limits */
  role?: TUserPermissions | EUserProjectRoles;
  /** 角色（数据字典 job_role 的值 id）：用来「找人」；绑了这些角色的权限组对他同时生效 */
  job_role_ids?: string[];
  /** {key: [不适用的工作项类型 id]}：权限组按工作项类型限定的新建 / 编辑 / 删除 */
  type_limits?: Record<string, string[]>;
  /** 实例管理员 / 工作区 owner / 项目负责人：不看权限组，全部放行 */
  is_passthrough?: boolean;
  custom_role_ids?: string[];
  inherited_role_ids?: string[];
  /** 所持角色（直接 + 用户组继承）的来源角色模板 id；模式方案的工作流约束指向模板（`role_template:<id>`） */
  role_template_ids?: string[];
  role_sources?: IProjectRoleSource[];
  permission_keys?: string[];
} & (
  | {
      id: string;
      /** @deprecated */
      original_role?: EUserProjectRoles;
      created_at: string;
    }
  | {
      id: null;
      original_role?: null;
      created_at: null;
    }
);

export interface IProjectBulkAddFormData {
  /** role_ids 是权限组（可给模板 id），job_role_ids 是角色 */
  members: { member_id: string; role_ids?: string[]; job_role_ids?: string[] }[];
}

export type IProjectRoleSource = {
  type: "direct_role" | "group_role";
  role: { id: string; name: string };
  group: { id: string; name: string } | null;
};

export type IProjectMemberNavigationPreferences = {
  default_tab: string;
  hide_in_more_menu: string[];
};

export type IProjectMemberPreferencesUpdate = {
  navigation: IProjectMemberNavigationPreferences;
};

export type IProjectMemberPreferencesResponse = {
  preferences: {
    navigation: IProjectMemberNavigationPreferences;
  };
};

export type IProjectMemberPreferencesFullResponse = IProjectMemberPreferencesResponse & {
  project_id: string;
  member_id: string;
  workspace_id: string;
};

export interface IGithubRepository {
  id: string;
  full_name: string;
  html_url: string;
  url: string;
}

export interface GithubRepositoriesResponse {
  repositories: IGithubRepository[];
  total_count: number;
}

export type TProjectIssuesSearchParams = {
  search: string;
  parent?: boolean;
  issue_relation?: boolean;
  cycle?: boolean;
  release?: boolean;
  /** 排除已挂**该**需求的工作项（需求 ↔ 工作项是多对多，挂过别的需求不算） */
  exclude_requirement_id?: string;
  module?: string;
  sub_issue?: boolean;
  issue_id?: string;
  issue_type_id?: string;
  workspace_search: boolean;
  target_date?: string;
  epic?: boolean;
  limit?: number;
  offset?: number;
  my_work_items?: boolean;
  type_ids?: string;
  /** 「添加工作项」表格弹窗：true 时响应为 TWorkItemPickerResponse */
  paginated?: boolean;
  /** 配合 include_other_cycles：只排除已在这个迭代里的 */
  cycle_id?: string;
  include_other_cycles?: boolean;
  /** 配合 include_other_releases：只排除已在这个发布里的 */
  release_id?: string;
  include_other_releases?: boolean;
  /** 「加到阶段」：默认只列没挂阶段的；本阶段及其子阶段下的始终不出现 */
  stage?: boolean;
  stage_id?: string;
  /** 也列出挂在别的阶段上的（加进来即从原阶段移走） */
  include_other_stages?: boolean;
  /** 以下三项都是逗号分隔 */
  state_groups?: string;
  priorities?: string;
  assignee_ids?: string;
  order_by?: TWorkItemPickerOrderBy;
  order?: "asc" | "desc";
};

export type TWorkItemPickerOrderBy = "priority" | "sequence_id" | "target_date" | "created_at" | "updated_at";

export type TWorkItemPickerContainer = {
  id: string;
  name: string;
  /** 后端直接给中文标签（迭代状态本来就存中文，发布状态由后端转成标签） */
  status: string | null;
};

export type TWorkItemPickerRow = ISearchIssueResponse & {
  state_id: string;
  priority: TIssuePriorities;
  target_date: string | null;
  created_at: string;
  updated_at: string;
  assignee_ids: string[];
  cycle: TWorkItemPickerContainer | null;
  releases: TWorkItemPickerContainer[];
  /** 工作项自己挂的阶段（单选） */
  stage: { id: string; name: string } | null;
};

export type TWorkItemPickerResponse = {
  results: TWorkItemPickerRow[];
  total_count: number;
};

export interface ISearchIssueResponse {
  id: string;
  name: string;
  project_id: string;
  project__identifier: string;
  project__name: string;
  sequence_id: number;
  start_date: string | null;
  state__color: string;
  state__group: TStateGroups;
  state__name: string;
  workspace__slug: string;
  type_id: string;
}

export type TPartialProject = IPartialProject;

export type TProject = TPartialProject & IProject;
