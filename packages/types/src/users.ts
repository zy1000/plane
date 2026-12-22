/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TUserPermissions } from "./enums";
import type { IIssueActivity, TIssuePriorities, TStateGroups } from ".";
import type { TLoginMediums } from "./instance";
import type { TRequirementApprovalState, TRequirementItemStatus, TRequirementPriority } from "./requirement";

/**
 * @description The start of the week for the user
 * @enum {number}
 */
export enum EStartOfTheWeek {
  SUNDAY = 0,
  MONDAY = 1,
  TUESDAY = 2,
  WEDNESDAY = 3,
  THURSDAY = 4,
  FRIDAY = 5,
  SATURDAY = 6,
}

export interface IUserLite {
  avatar_url: string;
  display_name: string;
  email?: string;
  first_name: string;
  id: string;
  is_bot: boolean;
  last_name: string;
  joining_date?: string;
  // 人员扩展信息（只有工作区成员列表接口带）
  employee_id?: string | null;
  department?: string | null;
  department_id?: string | null;
  department_name?: string | null;
  leader?: IUserLeader | null;
  ad_account?: string | null;
  last_login_time?: string | null;
  // 大网 / 小网归属（只有工作区成员列表的管理员视图带）；null = 未绑定
  network_zone?: TNetworkZone | null;
}

/** 大网 wan（能上互联网）/ 小网 lan（纯内网） */
export type TNetworkZone = "wan" | "lan";

export type IUserLeader = {
  id: string;
  display_name: string;
  avatar_url?: string | null;
};
export interface IUser extends IUserLite {
  // only for uploading the cover image
  cover_image_asset?: string | null;
  cover_image?: string | null;
  // only for rendering the cover image
  cover_image_url: string | null;
  date_joined: string;
  email: string;
  is_active: boolean;
  is_email_verified: boolean;
  is_password_autoset: boolean;
  is_tour_completed: boolean;
  mobile_number: string | null;
  last_workspace_id: string;
  user_timezone: string;
  username: string;
  last_login_medium: TLoginMediums;
  theme: IUserTheme;
}

export interface IUserAccount {
  provider_account_id: string;
  provider: string;
  created_at: Date;
  updated_at: Date;
}

export type TUserProfile = {
  id: string | undefined;
  user: string | undefined;
  role: string | undefined;
  last_workspace_id: string | undefined;
  theme: {
    theme: string | undefined;
    primary: string | undefined;
    background: string | undefined;
    darkPalette: boolean | undefined;
  };
  onboarding_step: TOnboardingSteps;
  is_onboarded: boolean;
  is_tour_completed: boolean;
  use_case: string | undefined;
  billing_address_country: string | undefined;
  billing_address: string | undefined;
  has_billing_address: boolean;
  has_marketing_email_consent: boolean;
  language: string;
  created_at: Date | string;
  updated_at: Date | string;
  start_of_the_week: EStartOfTheWeek;
};

export interface IInstanceAdminStatus {
  is_instance_admin: boolean;
}

export interface IUserSettings {
  id: string | undefined;
  email: string | undefined;
  workspace: {
    last_workspace_id: string | undefined;
    last_workspace_slug: string | undefined;
    last_workspace_name: string | undefined;
    last_workspace_logo: string | undefined;
    fallback_workspace_id: string | undefined;
    fallback_workspace_slug: string | undefined;
    invites: number | undefined;
  };
}

export interface IUserTheme {
  theme: string | undefined; // 'light', 'dark', 'custom', etc.
  primary?: string | undefined;
  background?: string | undefined;
  darkPalette?: boolean | undefined;
}

export interface IUserMemberLite extends IUserLite {
  email?: string;
}

export interface IUserActivity {
  created_date: string;
  activity_count: number;
}

export interface IUserPriorityDistribution {
  priority: TIssuePriorities;
  priority_count: number;
}

export interface IUserStateDistribution {
  state_group: TStateGroups;
  state_count: number;
}

export interface IUserActivityResponse {
  count: number;
  extra_stats: null;
  next_cursor: string;
  next_page_results: boolean;
  prev_cursor: string;
  prev_page_results: boolean;
  results: IIssueActivity[];
  total_pages: number;
  total_results: number;
}

export type UserAuth = {
  isMember: boolean;
  isOwner: boolean;
  isGuest: boolean;
};

export type TOnboardingSteps = {
  profile_complete: boolean;
  workspace_create: boolean;
  workspace_invite: boolean;
  workspace_join: boolean;
};

export interface IUserProfileData {
  assigned_issues: number;
  /** 我负责的产品需求总数（含已发布 / 已关闭） */
  assigned_requirements: number;
  completed_issues: number;
  completed_this_week_issues: number;
  completed_today_issues: number;
  created_issues: number;
  high_priority_pending_issues: number;
  open_assigned_issues: number;
  open_assigned_non_defect_issues: number;
  open_created_issues: number;
  open_subscribed_issues: number;
  open_defect_issues: number;
  open_assigned_requirements: number;
  overdue_issues: number;
  overdue_requirements: number;
  pending_issues: number;
  pending_approval_issues: number;
  pending_execution_cases: number;
  pending_requirement_approvals: number;
  pending_review_cases: number;
  priority_distribution: IUserPriorityDistribution[];
  requirement_approval_distribution: Record<TRequirementApprovalState, number>;
  /** 挂在我负责的需求（不含已关闭）下的工作项，按工作项去重 */
  requirement_issue_completion: { cancelled: number; completed: number; total: number };
  requirement_status_distribution: Record<TRequirementItemStatus, number>;
  responsible_cycles: number;
  responsible_releases: number;
  state_distribution: IUserStateDistribution[];
  subscribed_issues: number;
  today_pending_issues: number;
  unscheduled_pending_issues: number;
  unscheduled_requirements: number;
  week_pending_issues: number;
}

export type TProfileMetricKey =
  | "today_pending_issues"
  | "week_pending_issues"
  | "overdue_issues"
  | "unscheduled_pending_issues"
  | "pending_approval_issues"
  | "pending_execution_cases"
  | "pending_review_cases"
  | "responsible_cycles"
  | "responsible_releases"
  | "assigned_issues"
  | "created_issues"
  | "subscribed_issues"
  | "open_assigned_issues"
  | "open_created_issues"
  | "open_subscribed_issues"
  | "open_defect_issues"
  | "open_assigned_non_defect_issues"
  | "open_assigned_requirements"
  | "overdue_requirements"
  | "unscheduled_requirements"
  | "pending_requirement_approvals";

/** 需求侧指标的树按产品聚合，节点 type 为 product */
export type TProfileMetricTreeNodeType = "project" | "plan" | "review" | "product";

export interface IProfileMetricTreeNode {
  children?: IProfileMetricTreeNode[];
  count: number;
  id: string;
  name: string;
  project_id: string;
  type: TProfileMetricTreeNodeType;
}

export interface IProfileMetricTreeResponse {
  count: number;
  nodes: IProfileMetricTreeNode[];
}

export interface IProfileMetricProject {
  id: string;
  identifier: string;
  name: string;
}

export interface IProfileMetricUser {
  avatar_url: string;
  display_name: string;
  id: string;
}

export interface IProfileMetricProduct {
  id: string;
  identifier: string;
  name: string;
}

export interface IProfileMetricRequirement {
  approval_state: TRequirementApprovalState;
  /** 产品标识 + 序号（KF01A008-12）或项目客户需求编号（EUR24-UR-1） */
  display_id: string | null;
  entity_type: "requirement";
  id: string;
  priority: TRequirementPriority;
  product: IProfileMetricProduct | null;
  project?: IProfileMetricProject | null;
  start_date: string | null;
  status: TRequirementItemStatus;
  target_date: string | null;
  title: string;
}

export interface IProfileMetricRequirementChange {
  approval_type: "none" | "any" | "all" | "n_of_m";
  created_at: string;
  created_by: IProfileMetricUser | null;
  created_count: number;
  deleted_count: number;
  entity_type: "requirement_change";
  id: string;
  product: IProfileMetricProduct | null;
  project?: IProfileMetricProject | null;
  required_count: number | null;
  sequence_id: number;
  status: string;
  updated_count: number;
}

export interface IProfileMetricWorkItem {
  approval_to_state: {
    color: string;
    id: string;
    name: string;
  } | null;
  entity_type: "work_item";
  id: string;
  priority: TIssuePriorities;
  project: IProfileMetricProject;
  sequence_id: number;
  state: {
    color: string;
    group: TStateGroups;
    id: string;
    name: string;
  } | null;
  target_date: string | null;
  title: string;
}

export interface IProfileMetricCycle {
  end_date: string | null;
  entity_type: "cycle";
  id: string;
  owner: IProfileMetricUser | null;
  project: IProfileMetricProject;
  start_date: string | null;
  status: string | null;
  title: string;
}

export interface IProfileMetricRelease extends Omit<IProfileMetricCycle, "entity_type"> {
  entity_type: "release";
}

export interface IProfileMetricExecutionCase {
  assignee: IProfileMetricUser | null;
  case_id: string;
  code: string;
  entity_type: "execution_case";
  id: string;
  plan: { id: string; name: string };
  priority: string;
  project: IProfileMetricProject;
  result: string;
  title: string;
}

export interface IProfileMetricReviewCase {
  case_id: string;
  code: string;
  entity_type: "review_case";
  id: string;
  is_re_review: boolean;
  personal_review_status: string;
  priority: string;
  /** 用例评审 2026-11 起归产品：project 恒为 null，看 product */
  project: IProfileMetricProject | null;
  product: IProfileMetricProduct | null;
  review: { id: string; name: string };
  title: string;
}

export type TProfileMetricItem =
  | IProfileMetricWorkItem
  | IProfileMetricCycle
  | IProfileMetricRelease
  | IProfileMetricExecutionCase
  | IProfileMetricReviewCase
  | IProfileMetricRequirement
  | IProfileMetricRequirementChange;

export interface IProfileMetricItemsResponse {
  count: number;
  data: TProfileMetricItem[];
}

export interface IUserProfileProjectSegregation {
  can_view_project_contributions: boolean;
  project_data: {
    assigned_issues: number;
    completed_issues: number;
    created_issues: number;
    id: string;
    pending_issues: number;
  }[];
  /** 参与的产品：owner / 项目或测试负责人 / 产品成员 / 名下有未闭环需求 */
  product_data: {
    assigned_requirements: number;
    id: string;
    identifier: string;
    logo_props: TLogoProps | null;
    name: string;
    short_name?: string | null;
  }[];
  user_data: Pick<IUser, "avatar_url" | "cover_image_url" | "display_name" | "first_name" | "last_name"> & {
    date_joined: Date;
    user_timezone: string;
  };
}

/** 当前用户在工作区里能进的项目：accessible 恒为 true（成员 / 负责 / 白名单），member = 是不是成员表里的人 */
export interface IUserProjectsRole {
  [projectId: string]: { accessible: boolean; member: boolean };
}

export interface IUserEmailNotificationSettings {
  property_change: boolean;
  state_change: boolean;
  comment: boolean;
  mention: boolean;
  issue_completed: boolean;
}

export type TProfileViews = "assigned" | "created" | "subscribed" | "overdue" | "work_items" | "defects";

export type TPublicMember = {
  id: string;
  member: string;
  member__display_name: string;
  member__avatar: string;
};

// export interface ICurrentUser {
//   id: readonly string;
//   avatar: string;
//   first_name: string;
//   last_name: string;
//   username: string;
//   email: string;
//   mobile_number: string;
//   is_email_verified: boolean;
//   is_tour_completed: boolean;
//   onboarding_step: TOnboardingSteps;
//   is_onboarded: boolean;
//   role: string;
// }

// export interface ICustomTheme {
//   background: string;
//   text: string;
//   primary: string;
//   sidebarBackground: string;
//   sidebarText: string;
//   darkPalette: boolean;
//   palette: string;
//   theme: string;
// }

// export interface ICurrentUserSettings {
//   theme: ICustomTheme;
// }
