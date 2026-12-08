/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TLogoProps } from "../common";
import type { TIssue } from "../issues/issue";
import type { IUserLite } from "../users";
import type { IIssueFilterOptions } from "../view-props";

export type TCycleGroups = "not_started" | "in_progress" | "testing" | "returned" | "completed" | "cancelled";
export type TCycleOverdueTrigger = "system" | "user";
export type TCycleOverduePhase = "dev" | "test";

export interface ICycleOverdueRecord {
  id: string;
  cycle: string;
  phase: TCycleOverduePhase;
  started_at: string;
  ended_at: string | null;
  triggered_by: TCycleOverdueTrigger;
  snapshot_owner: string | null;
  snapshot_owner_detail: IUserLite | null;
  snapshot_status: string;
  created_at: string;
  updated_at: string;
}

export type TCycleCompletionChartDistribution = {
  [key: string]: number | null;
};

export type TCycleDistributionBase = {
  total_issues: number;
  pending_issues: number;
  completed_issues: number;
};

export type TCycleEstimateDistributionBase = {
  total_estimates: number;
  pending_estimates: number;
  completed_estimates: number;
};

export type TCycleAssigneesDistribution = {
  assignee_id: string | null;
  avatar_url: string | null;
  first_name: string | null;
  last_name: string | null;
  display_name: string | null;
};

export type TCycleLabelsDistribution = {
  color: string | null;
  label_id: string | null;
  label_name: string | null;
};

export type TCycleDistribution = {
  assignees: (TCycleAssigneesDistribution & TCycleDistributionBase)[];
  completion_chart: TCycleCompletionChartDistribution;
  labels: (TCycleLabelsDistribution & TCycleDistributionBase)[];
};

export type TCycleEstimateDistribution = {
  assignees: (TCycleAssigneesDistribution & TCycleEstimateDistributionBase)[];
  completion_chart: TCycleCompletionChartDistribution;
  labels: (TCycleLabelsDistribution & TCycleEstimateDistributionBase)[];
};
export type TCycleProgress = {
  date: string;
  started: number;
  actual: number;
  pending: number;
  ideal: number | null;
  scope: number;
  completed: number;
  unstarted: number;
  backlog: number;
  cancelled: number;
};

export type TProgressSnapshot = {
  total_issues: number;
  completed_issues: number;
  backlog_issues: number;
  started_issues: number;
  unstarted_issues: number;
  cancelled_issues: number;
  total_estimate_points?: number;
  completed_estimate_points?: number;
  backlog_estimate_points: number;
  started_estimate_points: number;
  unstarted_estimate_points: number;
  cancelled_estimate_points: number;
  distribution?: TCycleDistribution;
  estimate_distribution?: TCycleEstimateDistribution;
};

/** calculateCycleProgress 需要的最小字段：ICycle 与产品侧迭代行（TProductCycle）都满足 */
export type TCycleProgressSource = Partial<TProgressSnapshot> & {
  progress_snapshot?: TProgressSnapshot | null;
  total_requirements?: number;
  completed_requirements?: number;
  cancelled_requirements?: number;
};

export interface IProjectDetails {
  id: string;
}

export interface ICycle extends TProgressSnapshot {
  progress_snapshot: TProgressSnapshot | undefined;
  /** 关联需求计数：已发布算完成、已关闭算取消，与工作项计数合并算完成率 */
  total_requirements?: number;
  completed_requirements?: number;
  cancelled_requirements?: number;

  created_at?: string;
  created_by?: string;
  description: string;
  suggested_test_scope?: string | null;
  end_date: string | null;
  test_handoff_date: string | null;
  id: string;
  is_favorite?: boolean;
  has_active_overdue?: boolean;
  has_overdue_history?: boolean;
  has_active_dev_overdue?: boolean;
  has_active_test_overdue?: boolean;
  has_dev_overdue_history?: boolean;
  has_test_overdue_history?: boolean;
  active_overdue_phase?: TCycleOverduePhase | null;
  name: string;
  owned_by_id: string;
  project_id: string;
  status?: TCycleGroups;
  sort_order: number;
  start_date: string | null;
  sub_issues?: number;
  updated_at?: string;
  updated_by?: string;
  archived_at: string | null;
  assignee_ids?: string[];
  release_id?: string | null;
  /** 所属项目阶段（ProjectStage），与工作项上的阶段互不派生 */
  stage_id?: string | null;
  /** 关联产品（1 个或多个；存量迭代可能为空），候选是项目已关联的非产品集产品 */
  product_ids?: string[];
  view_props: {
    filters: IIssueFilterOptions;
  };
  workspace_id: string;
  project_detail: IProjectDetails;
  progress: any[];
  version: number;
  plans: any;
}

export interface CycleIssueResponse {
  id: string;
  issue_detail: TIssue;
  created_at: Date;
  updated_at: Date;
  created_by: string;
  updated_by: string;
  project: string;
  workspace: string;
  issue: string;
  cycle: string;
  sub_issues_count: number;
}

export type SelectCycleType = (ICycle & { actionType: "edit" | "delete" | "create-issue" }) | undefined;

export type CycleDateCheckData = {
  start_date: string;
  end_date: string;
  cycle_id?: string;
};

export type TCycleEstimateType = "issues" | "points";
export type TCyclePlotType = "burndown" | "burnup";

export type TPublicCycle = {
  id: string;
  name: string;
  status: string;
};

/** 产品侧迭代列表行：关联了本产品的迭代（GET /workspaces/:slug/products/:productId/cycles/） */
export type TProductCycle = {
  id: string;
  name: string;
  /** 后端原值（中文），前端用 normalizeCycleStatus 转成 TCycleGroups */
  status: string;
  start_date: string | null;
  end_date: string | null;
  test_handoff_date: string | null;
  project_id: string;
  project_detail: { id: string; name: string; identifier: string; logo_props?: TLogoProps } | null;
  owned_by_id: string | null;
  owned_by_detail: { id: string; display_name: string; avatar_url: string | null } | null;
  /** 转移未完成工作项时冻结的计数；有快照时进度按快照算，口径同项目侧列表 */
  progress_snapshot?: TProgressSnapshot | null;
  total_issues: number;
  completed_issues: number;
  cancelled_issues: number;
  /** 关联需求计数：已发布算完成、已关闭算取消，与工作项计数合并算完成率 */
  total_requirements?: number;
  completed_requirements?: number;
  cancelled_requirements?: number;
  created_at: string;
};

export type TProductCyclesResponse = {
  /** 当前用户可见的关联项目数——为 0 时展示「未关联项目」空态而非「无迭代」 */
  linked_project_count: number;
  cycles: TProductCycle[];
};

export type TProgressChartData = {
  date: string;
  scope: number;
  completed: number;
  backlog: number;
  started: number;
  unstarted: number;
  cancelled: number;
  pending: number;
  ideal: number;
  actual: number;
}[];
