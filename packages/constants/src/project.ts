/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { PROJECT_MEMBER_ACCESS } from "./permission-access";
import { PERMISSION_KEYS } from "./permission-keys.generated";
import type {
  TDataDictionaryColorKey,
  TProjectDisplayProperties,
  TProjectDisplayPropertyKey,
  TProjectOrderByOptions,
} from "@plane/types";
// local imports

export const GROUP_CHOICES = {
  backlog: {
    key: "backlog",
    i18n_label: "workspace_projects.state.backlog",
  },
  unstarted: {
    key: "unstarted",
    i18n_label: "workspace_projects.state.unstarted",
  },
  started: {
    key: "started",
    i18n_label: "workspace_projects.state.started",
  },
  completed: {
    key: "completed",
    i18n_label: "workspace_projects.state.completed",
  },
  cancelled: {
    key: "cancelled",
    i18n_label: "workspace_projects.state.cancelled",
  },
};

export const PROJECT_AUTOMATION_MONTHS = [
  { i18n_label: "workspace_projects.common.months_count", value: 1 },
  { i18n_label: "workspace_projects.common.months_count", value: 3 },
  { i18n_label: "workspace_projects.common.months_count", value: 6 },
  { i18n_label: "workspace_projects.common.months_count", value: 9 },
  { i18n_label: "workspace_projects.common.months_count", value: 12 },
];

export const PROJECT_ORDER_BY_OPTIONS: {
  key: TProjectOrderByOptions;
  i18n_label: string;
}[] = [
  {
    key: "sort_order",
    i18n_label: "workspace_projects.sort.manual",
  },
  {
    key: "name",
    i18n_label: "workspace_projects.sort.name",
  },
  {
    key: "created_at",
    i18n_label: "workspace_projects.sort.created_at",
  },
  {
    key: "start_date",
    i18n_label: "workspace_projects.sort.start_date",
  },
  {
    key: "end_date",
    i18n_label: "workspace_projects.sort.end_date",
  },
  {
    key: "members_length",
    i18n_label: "workspace_projects.sort.members_length",
  },
];

/**
 * 项目列表表格可开关的列，顺序即「显示属性」面板与表格里的列序
 * （研发项目编号、项目代号排在固定的项目名称列之前，其余列排在项目名称之后，操作列固定最后）。
 * 排序键为空的列表头不可点击排序。
 */
export const PROJECT_DISPLAY_PROPERTIES: {
  key: TProjectDisplayPropertyKey;
  i18n_label: string;
  orderByKey?: Extract<TProjectOrderByOptions, "name" | "created_at" | "start_date" | "end_date" | "members_length">;
}[] = [
  { key: "rd_project_no", i18n_label: "workspace_projects.fields.rd_project_no" },
  { key: "code", i18n_label: "workspace_projects.fields.code" },
  { key: "project_type", i18n_label: "workspace_projects.fields.project_type" },
  { key: "business_category", i18n_label: "workspace_projects.fields.business_category" },
  { key: "status", i18n_label: "workspace_projects.fields.status_short" },
  { key: "business_unit", i18n_label: "workspace_projects.fields.business_unit" },
  { key: "dev_mode", i18n_label: "workspace_projects.fields.dev_mode" },
  { key: "lead", i18n_label: "workspace_projects.fields.project_lead" },
  { key: "product_manager", i18n_label: "workspace_projects.fields.product_manager" },
  { key: "start_date", i18n_label: "workspace_projects.fields.start_date", orderByKey: "start_date" },
  { key: "end_date", i18n_label: "workspace_projects.fields.end_date", orderByKey: "end_date" },
  { key: "actual_end_date", i18n_label: "workspace_projects.close.actual_end_date_short" },
  { key: "duration", i18n_label: "workspace_projects.fields.duration" },
  { key: "created_at", i18n_label: "workspace_projects.fields.created_at", orderByKey: "created_at" },
  { key: "members_count", i18n_label: "workspace_projects.fields.members_count", orderByKey: "members_length" },
];

export const DEFAULT_PROJECT_DISPLAY_PROPERTIES: TProjectDisplayProperties = {
  rd_project_no: true,
  code: true,
  project_type: true,
  business_category: false,
  status: true,
  business_unit: false,
  dev_mode: true,
  lead: true,
  product_manager: false,
  start_date: true,
  end_date: true,
  actual_end_date: false,
  duration: false,
  created_at: false,
  members_count: false,
};

/** 完成日期已过但项目状态是这些值时不算逾期（按字典值标签判断） */
export const PROJECT_CLOSED_STATUS_LABELS = ["已完成", "已取消"];

/**
 * 项目状态在列表里始终以彩色标签显示。字典没开「彩色显示」或值没指定颜色时，
 * 按预置状态的标签兜底一套颜色；不在表里的标签用灰色。
 */
export const PROJECT_STATUS_DEFAULT_COLORS: Record<string, TDataDictionaryColorKey> = {
  待启动: "gray",
  活跃中: "green",
  维护: "amber",
  已完成: "blue",
  已暂停: "orange",
  已取消: "red",
};

export const PROJECT_ERROR_MESSAGES = {
  permissionError: {
    i18n_title: "workspace_projects.error.permission",
    i18n_message: undefined,
  },
  cycleDeleteError: {
    i18n_title: "error",
    i18n_message: "workspace_projects.error.cycle_delete",
  },
  moduleDeleteError: {
    i18n_title: "error",
    i18n_message: "workspace_projects.error.module_delete",
  },
  issueDeleteError: {
    i18n_title: "error",
    i18n_message: "workspace_projects.error.issue_delete",
  },
};

/**
 * 通用项目权限接口在 403 时返回的 `error` 字段。
 * 用于前端区分「权限不足」与「其他业务失败」。
 */
export function isProjectPermissionError(error: unknown): boolean {
  const raw =
    typeof error === "object" && error !== null && "error" in error ? (error as { error?: unknown }).error : undefined;
  const msg = raw === undefined || raw === null ? "" : String(raw).trim();
  if (!msg) return false;
  if (msg === "You don't have the required permissions.") return true;
  if (msg === "您没有所需的项目权限。") return true;
  if (msg === "You don't have the required workspace permissions.") return true;
  if (msg === "You are not allowed to comment on the issue") return true;
  return false;
}

/**
 * 删除工作项接口的权限错误判断，兼容旧版「仅创建者或管理员可删除」文案。
 */
export function isWorkItemDeletePermissionError(error: unknown): boolean {
  if (isProjectPermissionError(error)) return true;

  const raw =
    typeof error === "object" && error !== null && "error" in error ? (error as { error?: unknown }).error : undefined;
  const msg = raw === undefined || raw === null ? "" : String(raw).trim();
  if (!msg) return false;

  if (msg === "Only admin or creator can delete the work item") return true;
  if (msg.startsWith("Only admin or creator can delete the ")) return true;

  return false;
}

export enum EProjectFeatureKey {
  WORK_ITEMS = "work_items",
  CYCLES = "cycles",
  MODULES = "modules",
  VIEWS = "views",
  PAGES = "pages",
  INTAKE = "intake",
  OVERVIEW = "overview",
}

/** 邀请项目成员，与后端 PermissionKey.PROJECT_MEMBER_INVITE 一致 */
export const PROJECT_MEMBER_INVITE_PERMISSION_KEY = "project.member.manage" as const;

export const PROJECT_GROUP_GRANT_VIEW_PERMISSION_KEY = PROJECT_MEMBER_ACCESS;
export const PROJECT_GROUP_GRANT_EDIT_PERMISSION_KEY = "project.member.manage" as const;

/**
 * 项目概览页（/projects/:id/overview）：没有自己的 key，持有项目里任一「查看」类 key 即可看；
 * 与后端 registry.PROJECT_VIEW_KEYS 一致。
 */
export const PROJECT_OVERVIEW_VIEW_PERMISSION_KEYS: string[] = Object.values(PERMISSION_KEYS).filter(
  (key) => key.startsWith("project.") && key.endsWith(".view")
);

/**
 * 项目工作项 / 缺陷页面查看权限常量，与后端 PermissionKey.PROJECT_*_VIEW 一致。
 *
 * PROJECT_REQUIREMENTS_VIEW 原先守的是研发需求页（/dev-requirements），该页面已
 * 下线，前端暂无消费方；key 保留 —— 它已写进线上角色配置与后端权限种子，删常量
 * 不省任何东西，反而丢掉这层对应关系的记录。
 */
export const PROJECT_WORK_ITEMS_VIEW_PERMISSION_KEY = "project.issue.view" as const;
export const PROJECT_REQUIREMENTS_VIEW_PERMISSION_KEY = "project.requirement.view" as const;
export const PROJECT_DEFECTS_VIEW_PERMISSION_KEY = "project.defect.view" as const;

/**
 * 产品需求进项目（/projects/:id/requirements），与后端
 * PermissionKey.PROJECT_REQUIREMENT_LINK_* / PROJECT_PRODUCT_LINK_MANAGE 一致。
 */
export const PROJECT_REQUIREMENT_LINK_VIEW_PERMISSION_KEY = "project.requirement.view" as const;
export const PROJECT_REQUIREMENT_LINK_MANAGE_PERMISSION_KEY = "project.requirement.edit" as const;
export const PROJECT_PRODUCT_LINK_MANAGE_PERMISSION_KEY = "project.product.manage" as const;

/** 客户需求权限常量（从研发需求独立拆出） */
export const PROJECT_CUSTOMER_REQUIREMENT_VIEW_PERMISSION_KEY = "project.customer_requirement.view" as const;
export const PROJECT_CUSTOMER_REQUIREMENT_CREATE_PERMISSION_KEY = "project.customer_requirement.create" as const;
export const PROJECT_CUSTOMER_REQUIREMENT_EDIT_PERMISSION_KEY = "project.customer_requirement.edit" as const;
export const PROJECT_CUSTOMER_REQUIREMENT_DELETE_PERMISSION_KEY = "project.customer_requirement.delete" as const;
export const PROJECT_CUSTOMER_REQUIREMENT_EXPORT_PERMISSION_KEY = "project.customer_requirement.export" as const;
export const PROJECT_CUSTOMER_REQUIREMENT_SUBMIT_PERMISSION_KEY = "project.customer_requirement.submit" as const;
export const PROJECT_CUSTOMER_REQUIREMENT_MODULE_MANAGE_PERMISSION_KEY =
  "project.customer_requirement_module.manage" as const;

/** 项目收集页权限常量，与后端 PermissionKey.INTAKE_VIEW 一致 */
export const PROJECT_INTAKE_VIEW_PERMISSION_KEY = "project.intake.view" as const;

/** 项目公告权限常量，与后端 PermissionKey.PROJECT_ANNOUNCEMENT_* 一致 */
export const PROJECT_ANNOUNCEMENT_CREATE_PERMISSION_KEY = "project.announcement.manage" as const;
export const PROJECT_ANNOUNCEMENT_DELETE_PERMISSION_KEY = "project.announcement.manage" as const;

/** 项目文件库页权限常量，与后端 PermissionKey.PROJECT_FILESTORE_* 一致（浏览下载随 view，上传 / 改名 / 移动随 edit） */
export const PROJECT_ASSET_VIEW_PERMISSION_KEY = "project.filestore.view" as const;
export const PROJECT_ASSET_UPLOAD_PERMISSION_KEY = "project.filestore.edit" as const;
export const PROJECT_ASSET_EDIT_PERMISSION_KEY = "project.filestore.edit" as const;
export const PROJECT_ASSET_DELETE_PERMISSION_KEY = "project.filestore.delete" as const;
export const PROJECT_ASSET_DOWNLOAD_PERMISSION_KEY = "project.filestore.view" as const;

/** 迭代权限常量，与后端 PermissionKey.SPRINTS_* 一致 */
export const PROJECT_SPRINTS_VIEW_PERMISSION_KEY = "project.cycle.view" as const;
export const PROJECT_SPRINTS_CREATE_PERMISSION_KEY = "project.cycle.create" as const;
export const PROJECT_SPRINTS_EDIT_PERMISSION_KEY = "project.cycle.edit" as const;
export const PROJECT_SPRINTS_DELETE_PERMISSION_KEY = "project.cycle.delete" as const;
export const PROJECT_SPRINTS_ARCHIVE_PERMISSION_KEY = "project.cycle.archive" as const;
export const PROJECT_SPRINTS_ISSUE_MANAGE_PERMISSION_KEY = "project.cycle.edit" as const;
export const PROJECT_SPRINTS_PLAN_MANAGE_PERMISSION_KEY = "project.cycle.edit" as const;
export const PROJECT_SPRINTS_FILE_UPLOAD_PERMISSION_KEY = "project.cycle.edit" as const;
export const PROJECT_SPRINTS_FILE_DELETE_PERMISSION_KEY = "project.cycle.edit" as const;
export const PROJECT_SPRINTS_FILE_DOWNLOAD_PERMISSION_KEY = "project.cycle.view" as const;
export const PROJECT_SPRINTS_COMMENT_CREATE_PERMISSION_KEY = "project.cycle.view" as const;

/** 项目视图列表 / 详情页：视图是工作项 / 缺陷 / 需求列表的保存筛选，随这三者任一的查看权限（与后端 IssueViewViewSet 一致） */
export const PROJECT_VIEWS_VIEW_PERMISSION_KEYS: string[] = [
  "project.issue.view",
  "project.defect.view",
  "project.requirement.view",
];
export const PROJECT_VIEWS_CREATE_PERMISSION_KEY = PROJECT_MEMBER_ACCESS;
export const PROJECT_VIEWS_EDIT_PERMISSION_KEY = PROJECT_MEMBER_ACCESS;
export const PROJECT_VIEWS_DELETE_PERMISSION_KEY = PROJECT_MEMBER_ACCESS;

/** 项目笔记权限常量，与后端 PermissionKey.NOTE_* 一致 */
export const PROJECT_NOTES_VIEW_PERMISSION_KEY = "project.page.view" as const;
export const PROJECT_NOTES_CREATE_PERMISSION_KEY = "project.page.create" as const;
export const PROJECT_NOTES_EDIT_PERMISSION_KEY = "project.page.edit" as const;
export const PROJECT_NOTES_DELETE_PERMISSION_KEY = "project.page.delete" as const;
export const PROJECT_NOTES_ARCHIVE_PERMISSION_KEY = "project.page.edit" as const;
export const PROJECT_NOTES_LOCK_PERMISSION_KEY = "project.page.edit" as const;
export const PROJECT_NOTES_ACCESS_MANAGE_PERMISSION_KEY = "project.page.edit" as const;
export const PROJECT_NOTES_VERSION_VIEW_PERMISSION_KEY = "project.page.view" as const;

/** @deprecated use PROJECT_NOTES_VIEW_PERMISSION_KEY */
export const PROJECT_PAGES_VIEW_PERMISSION_KEY = PROJECT_NOTES_VIEW_PERMISSION_KEY;

/** 项目模块页权限常量，与后端 PermissionKey.MODULES_VIEW 一致 */
export const PROJECT_MODULES_VIEW_PERMISSION_KEY = "project.module.view" as const;
/** 与后端 PermissionKey.MODULES_CREATE 一致 */
export const PROJECT_MODULES_CREATE_PERMISSION_KEY = "project.module.create" as const;
/** 与后端 PermissionKey.MODULES_EDIT 一致 */
export const PROJECT_MODULES_EDIT_PERMISSION_KEY = "project.module.edit" as const;
/** 与后端 PermissionKey.MODULES_DELETE 一致 */
export const PROJECT_MODULES_DELETE_PERMISSION_KEY = "project.module.delete" as const;
/** 与后端 PermissionKey.MODULES_ARCHIVE 一致 */
export const PROJECT_MODULES_ARCHIVE_PERMISSION_KEY = "project.module.archive" as const;
/** 与后端 PermissionKey.MODULES_ISSUE_MANAGE 一致：模块与工作项的关联管理 */
export const PROJECT_MODULES_ISSUE_MANAGE_PERMISSION_KEY = "project.module.edit" as const;

/** 项目发布页权限常量，与后端 PermissionKey.RELEASES_VIEW / RELEASES_CREATE 一致 */
export const PROJECT_RELEASES_VIEW_PERMISSION_KEY = "project.release.view" as const;
export const PROJECT_RELEASES_CREATE_PERMISSION_KEY = "project.release.create" as const;
export const PROJECT_RELEASES_EDIT_PERMISSION_KEY = "project.release.edit" as const;
export const PROJECT_RELEASES_DELETE_PERMISSION_KEY = "project.release.delete" as const;

/** 发布归档/恢复权限常量，与后端 PermissionKey.RELEASES_ARCHIVE 一致 */
export const PROJECT_RELEASES_ARCHIVE_PERMISSION_KEY = "project.release.archive" as const;
/** 与后端 PermissionKey.RELEASES_ISSUE_MANAGE 一致：发布与工作项的关联管理 */
export const PROJECT_RELEASES_ISSUE_MANAGE_PERMISSION_KEY = "project.release.edit" as const;
/** 与后端 PermissionKey.RELEASES_CYCLE_MANAGE 一致：发布与迭代的关联管理 */
export const PROJECT_RELEASES_CYCLE_MANAGE_PERMISSION_KEY = "project.release.edit" as const;
/** 与后端 PermissionKey.RELEASES_PLAN_MANAGE 一致：发布与测试计划的关联管理 */
export const PROJECT_RELEASES_PLAN_MANAGE_PERMISSION_KEY = "project.release.edit" as const;
/** 发布附件权限常量，与后端 PermissionKey.RELEASES_FILE_* 一致 */
export const PROJECT_RELEASES_FILE_UPLOAD_PERMISSION_KEY = "project.release.edit" as const;
export const PROJECT_RELEASES_FILE_DELETE_PERMISSION_KEY = "project.release.edit" as const;
export const PROJECT_RELEASES_FILE_DOWNLOAD_PERMISSION_KEY = "project.release.view" as const;
/** 发布评论权限常量，与后端 PermissionKey.RELEASES_COMMENT_CREATE 一致 */
export const PROJECT_RELEASES_COMMENT_CREATE_PERMISSION_KEY = "project.release.view" as const;

/**
 * 评审裁剪页权限常量，与后端 PermissionKey.PROJECT_REVIEW_TAILORING_* 一致。
 * 没有「签批」key —— 能不能签批由「是不是本轮签批人」判定，见后端 act_on_tailoring。
 */
export const PROJECT_REVIEW_TAILORING_VIEW_PERMISSION_KEY = "project.review_tailoring.view" as const;
export const PROJECT_REVIEW_TAILORING_MANAGE_PERMISSION_KEY = "project.review_tailoring.manage" as const;
/** 读接受任一：只配了维护的角色不该被读挡住，口径同后端 TAILORING_READ_KEYS */
export const PROJECT_REVIEW_TAILORING_READ_PERMISSION_KEYS = [
  PROJECT_REVIEW_TAILORING_VIEW_PERMISSION_KEY,
  PROJECT_REVIEW_TAILORING_MANAGE_PERMISSION_KEY,
];

/**
 * 阶段评审页权限常量，与后端 PermissionKey.PROJECT_STAGE_REVIEW_* 一致。
 * 与裁剪分开给 key —— 裁剪决定「要做哪些评审」，执行评审的是另一拨人。
 */
export const PROJECT_STAGE_REVIEW_VIEW_PERMISSION_KEY = "project.stage_review.view" as const;
export const PROJECT_STAGE_REVIEW_MANAGE_PERMISSION_KEY = "project.stage_review.edit" as const;
/** 读接受任一：只配了维护的角色不该被读挡住，口径同后端 STAGE_REVIEW_READ_KEYS */
export const PROJECT_STAGE_REVIEW_READ_PERMISSION_KEYS = [
  PROJECT_STAGE_REVIEW_VIEW_PERMISSION_KEY,
  PROJECT_STAGE_REVIEW_MANAGE_PERMISSION_KEY,
];

/**
 * 项目阶段页权限常量，与后端 PermissionKey.PROJECT_STAGE_* 一致（PMS-101 替代原 milestone.*）。
 */
export const PROJECT_STAGE_VIEW_PERMISSION_KEY = "project.stage.view" as const;
export const PROJECT_STAGE_MANAGE_PERMISSION_KEY = "project.stage.manage" as const;
/** 读接受任一：只配了维护的角色不该被读挡住，口径同后端 PROJECT_STAGE_READ_KEYS */
export const PROJECT_STAGE_READ_PERMISSION_KEYS = [
  PROJECT_STAGE_VIEW_PERMISSION_KEY,
  PROJECT_STAGE_MANAGE_PERMISSION_KEY,
];

/** 测试管理查看权限常量，与后端 PermissionKey.QA_*_VIEW 一致 */
export const PROJECT_QA_PLAN_VIEW_PERMISSION_KEY = "project.test_plan.view" as const;
export const PROJECT_QA_REPORT_VIEW_PERMISSION_KEY = "project.test_report.view" as const;

/** 项目「测试」页签只剩测试计划 / 测试报告（用例、用例评审 2026-11 挪到产品下） */
export const PROJECT_QA_VIEW_PERMISSION_KEYS = [
  PROJECT_QA_PLAN_VIEW_PERMISSION_KEY,
  PROJECT_QA_REPORT_VIEW_PERMISSION_KEY,
] as const;

export const PROJECT_ARCHIVES_VIEW_PERMISSION_KEYS = [
  PROJECT_SPRINTS_VIEW_PERMISSION_KEY,
  PROJECT_MODULES_VIEW_PERMISSION_KEY,
  PROJECT_RELEASES_VIEW_PERMISSION_KEY,
] as const;

/** 项目公开发布权限常量，与后端 PermissionKey.PROJECT_PUBLISH_* 一致 */
export const PROJECT_PUBLISH_VIEW_PERMISSION_KEY = PROJECT_MEMBER_ACCESS;
export const PROJECT_PUBLISH_CREATE_PERMISSION_KEY = "project.settings.edit" as const;
/** 关闭 / 重新开启项目与后端 ProjectCloseReopenEndpoint 同一把 key（改状态属于项目设置） */
export const PROJECT_SETTINGS_EDIT_PERMISSION_KEY = "project.settings.edit" as const;
