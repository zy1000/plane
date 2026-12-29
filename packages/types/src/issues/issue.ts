/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TIssuePriorities } from "../issues";
import type { TStateGroups } from "../state";
import type { TIssuePublicComment } from "./activity/issue_comment";
import type { TIssueAttachment } from "./issue_attachment";
import type { TIssueLink } from "./issue_link";
import type { TIssueReaction, IIssuePublicReaction, IPublicVote } from "./issue_reaction";
import type { TIssueRelationTypes } from "./issue_relation";

export enum EIssueLayoutTypes {
  LIST = "list",
  KANBAN = "kanban",
  CALENDAR = "calendar",
  GANTT = "gantt_chart",
  SPREADSHEET = "spreadsheet",
}

export enum EIssueServiceType {
  ISSUES = "issues",
  EPICS = "epics",
  WORK_ITEMS = "work-items",
}

export enum EIssuesStoreType {
  GLOBAL = "GLOBAL",
  PROFILE = "PROFILE",
  TEAM = "TEAM",
  PROJECT = "PROJECT",
  CYCLE = "CYCLE",
  MODULE = "MODULE",
  RELEASE = "RELEASE",
  TEAM_VIEW = "TEAM_VIEW",
  PROJECT_VIEW = "PROJECT_VIEW",
  ARCHIVED = "ARCHIVED",
  DEFAULT = "DEFAULT",
  WORKSPACE_DRAFT = "WORKSPACE_DRAFT",
  EPIC = "EPIC",
  TEAM_PROJECT_WORK_ITEMS = "TEAM_PROJECT_WORK_ITEMS",
}

/** 自定义附件字段单个文件项（工作项与需求共用结构） */
export type TCustomAttachmentItem = {
  asset_id: string;
  name: string;
  description?: string;
  type: string;
  size: number;
  created_by?: string | null;
  created_by_name?: string;
  created_at?: string | null;
  updated_at?: string | null;
  can_download?: boolean;
};

/** rich_text：值是 HTML 字符串（系统富文本编辑器的产物），空内容后端归一成 null */
export type TIssueExtraFieldType = "text" | "number" | "date" | "boolean" | "select" | "user" | "rich_text";

export type TIssueExtraFieldValue = {
  extra_field_id: string;
  value: string | string[] | number | boolean | null;
  field_type?: TIssueExtraFieldType;
};

/** 联动条件：选择字段选中其中任一值 */
export type TLinkageFieldCondition = { field_id: string; values: string[] };
/** 联动条件：工作项类型是其中之一（类型库类型的 id）。只出现在字段库的规则里，绑定到类型后由后端去掉 */
export type TLinkageTypeCondition = { type_ids: string[] };
export type TLinkageCondition = TLinkageFieldCondition | TLinkageTypeCondition;
/** 一条规则内的条件全部满足才命中 */
export type TLinkageRule = { conditions: TLinkageCondition[] };
/**
 * `options` 是逐个选的值；`categories` 是按分类选的分类名（放行该分类下当前的全部值，之后分类里增减值自动生效）。
 * 只有引用数据字典的选择字段才能按分类选。
 */
export type TLinkageOptionsRule = TLinkageRule & { options: string[]; categories?: string[] };

export type TFieldLinkage = {
  /** 命中任一规则时显示 */
  visibility?: { rules: TLinkageRule[] };
  /** 取命中规则可选项的并集，都不命中时无可选项 */
  options?: { rules: TLinkageOptionsRule[] };
};

export type TIssueTypeExtraField = {
  id: string;
  name: string;
  description?: string;
  logo_props?: Record<string, unknown>;
  field_type: TIssueExtraFieldType;
  is_required?: boolean;
  is_default?: boolean;
  is_active?: boolean;
  sort_order?: number;
  options?: Record<string, unknown>;
  default_value?: unknown;
  validation?: Record<string, unknown>;
  linkage?: TFieldLinkage;
};

export type TBaseIssue = {
  id: string;
  sequence_id: number;
  name: string;
  sort_order: number;

  state_id: string | null;
  priority: TIssuePriorities | null;
  label_ids: string[];
  assignee_ids: string[];
  estimate_point: string | null;

  sub_issues_count: number;
  attachment_count: number;
  link_count: number;

  project_id: string | null;
  parent_id: string | null;
  cycle_id: string | null;
  module_ids: string[] | null;
  release_ids: string[] | null;
  /** 仅新建弹窗暂存：工作项建成后另调接口挂上这些客户需求，不随创建请求提交、接口也不返回 */
  customer_requirement_ids?: string[];
  type_id: string | null;
  type_name?: string | null;
  /** 产品 / 产品模块（需求模块）：第一个关联产品的镜像；*_name 由列表接口随行带出，只读 */
  product_id: string | null;
  product_name?: string | null;
  product_module_id: string | null;
  product_module_name?: string | null;
  /** 全部关联产品（缺陷可多个、至少一个；其余类型至多一个），按关联顺序 */
  product_ids?: string[];
  /** 各关联行上的产品模块（只含填了的） */
  product_module_ids?: string[];
  /** 详情接口带出的关联明细；新建 / 编辑时作为整组写入（传了就忽略 product_id） */
  products?: TIssueProductLink[];
  /** 只写：列表按产品 / 模块分组拖拽换组，后端在库里的完整关联上计算新的一组 */
  product_move?: {
    from_product?: string | null;
    to_product?: string | null;
    from_module?: string | null;
    to_module?: string | null;
  };
  /** 项目阶段（ProjectStage）；与迭代上的阶段互不派生 */
  stage_id: string | null;
  stage_name?: string | null;
  /** 缺陷来源的测试计划（同项目），非必填；只在缺陷类型上展示 */
  test_plan_id: string | null;

  created_at: string;
  updated_at: string;
  start_date: string | null;
  target_date: string | null;
  completed_at: string | null;
  archived_at: string | null;

  created_by: string;
  updated_by: string;

  is_draft: boolean;
  is_epic?: boolean;
  is_intake?: boolean;

  extra_field_values?: TIssueExtraFieldValue[];
};

type IssueRelation = {
  id: string;
  name: string;
  project_id: string;
  relation_type: TIssueRelationTypes;
  sequence_id: number;
};

export type TIssue = TBaseIssue & {
  description_html?: string;
  is_subscribed?: boolean;
  parent?: Partial<TBaseIssue>;
  issue_reactions?: TIssueReaction[];
  issue_attachments?: TIssueAttachment[];
  issue_link?: TIssueLink[];
  issue_relation?: IssueRelation[];
  issue_related?: IssueRelation[];
  type_extra_fields?: TIssueTypeExtraField[];
  // tempId is used for optimistic updates. It is not a part of the API response.
  tempId?: string;
  // sourceIssueId is used to store the original issue id when creating a copy of an issue. Used in cloning property values. It is not a part of the API response.
  sourceIssueId?: string;
  state__group?: TStateGroups | null;
  /** 列表接口随行带出的项目代号；跨项目列表里项目未必在 store 中，拼编号用它兜底 */
  project_identifier?: string | null;
};

export type TIssueMap = {
  [issue_id: string]: TIssue;
};

export type TIssueResponseResults =
  | TBaseIssue[]
  | {
      [key: string]: {
        results:
          | TBaseIssue[]
          | {
              [key: string]: {
                results: TBaseIssue[];
                total_results: number;
              };
            };
        total_results: number;
      };
    };

export type TIssuesResponse = {
  grouped_by: string;
  next_cursor: string;
  prev_cursor: string;
  next_page_results: boolean;
  prev_page_results: boolean;
  total_count: number;
  count: number;
  total_pages: number;
  extra_stats: null;
  results: TIssueResponseResults;
  total_results: number;
};

export type TBulkIssueProperties = Pick<
  TIssue,
  | "state_id"
  | "priority"
  | "label_ids"
  | "assignee_ids"
  | "start_date"
  | "target_date"
  | "module_ids"
  | "cycle_id"
  | "estimate_point"
>;

/** 工作项 ↔ 产品关联行（每行一个产品 + 该产品下可选的一个产品模块） */
export type TIssueProductLink = {
  product_id: string;
  product_module_id: string | null;
  product_name?: string;
  product_short_name?: string | null;
  /** 开发编号 */
  product_identifier?: string;
  product_code?: string;
  product_is_set?: boolean;
  product_module_name?: string | null;
};

export type TIssueProductsResponse = {
  product_id: string | null;
  product_module_id: string | null;
  product_ids: string[];
  products: TIssueProductLink[];
};

export type TBulkOperationsPayload = {
  issue_ids: string[];
  properties: Partial<TBulkIssueProperties>;
};

export type TWorkItemWidgets =
  | "sub-work-items"
  | "relations"
  | "links"
  | "attachments"
  | "qa-cases"
  | "requirements"
  | "customer-requirements"
  | "documents"
  | "risks"
  | "products";

export type TIssueServiceType = EIssueServiceType.ISSUES | EIssueServiceType.EPICS | EIssueServiceType.WORK_ITEMS;

export interface IPublicIssue extends Pick<
  TIssue,
  | "description_html"
  | "created_at"
  | "updated_at"
  | "created_by"
  | "id"
  | "name"
  | "priority"
  | "state_id"
  | "project_id"
  | "sequence_id"
  | "sort_order"
  | "start_date"
  | "target_date"
  | "cycle_id"
  | "module_ids"
  | "label_ids"
  | "assignee_ids"
  | "attachment_count"
  | "sub_issues_count"
  | "link_count"
  | "estimate_point"
> {
  comments: TIssuePublicComment[];
  reaction_items: IIssuePublicReaction[];
  vote_items: IPublicVote[];
}

type TPublicIssueResponseResults =
  | IPublicIssue[]
  | {
      [key: string]: {
        results:
          | IPublicIssue[]
          | {
              [key: string]: {
                results: IPublicIssue[];
                total_results: number;
              };
            };
        total_results: number;
      };
    };

export type TPublicIssuesResponse = {
  grouped_by: string;
  next_cursor: string;
  prev_cursor: string;
  next_page_results: boolean;
  prev_page_results: boolean;
  total_count: number;
  count: number;
  total_pages: number;
  extra_stats: null;
  results: TPublicIssueResponseResults;
};

export interface IWorkItemPeekOverview {
  embedIssue?: boolean;
  embedRemoveCurrentNotification?: () => void;
  is_draft?: boolean;
  storeType?: EIssuesStoreType;
}
