import type {
  IUserLite,
  TDataDictionary,
  TDataDictionaryItemLite,
  TRequirementApprovalState,
  TRequirementApprovalType,
  TRequirementBuiltinFieldConfig,
  TRequirementData,
  TRequirementField,
  TRequirementFieldWritePayload,
  TRequirementPriority,
  TRiskAttachment,
} from "@plane/types";

/**
 * 客户需求（项目「需求」页里与研发需求并排的另一类视图）。
 * 统一到 Requirement(project=...) 引擎后，此文件主要服务于外围关联行 / 选择器与关闭弹窗的类型兼容。
 */

export const CUSTOMER_REQUIREMENT_STATUSES = ["not_started", "projected", "in_progress", "closed"] as const;
export type TCustomerRequirementStatus = (typeof CUSTOMER_REQUIREMENT_STATUSES)[number] | "initiated";

export const CUSTOMER_REQUIREMENT_REVIEW_STATUSES = ["draft", "in_review", "approved", "modified"] as const;
export type TCustomerRequirementReviewStatus =
  | TRequirementApprovalState
  | "rejected";

/** 一轮评审的结局；撤回的轮次留着记录，但不算结论 */
export type TCustomerRequirementRoundStatus = "in_review" | "approved" | "rejected" | "withdrawn";
export type TCustomerRequirementDecision = "pending" | "approved" | "rejected";

/** 来源 / 需求类型 / 优先级 / 关闭原因：四本系统字典 + 工作区全局自定义字段与内置列布局 */
export const CUSTOMER_REQUIREMENT_DICTIONARY_FIELDS = ["source", "requirement_type", "priority", "close_reason"] as const;
export type TCustomerRequirementDictionaryField = (typeof CUSTOMER_REQUIREMENT_DICTIONARY_FIELDS)[number];
export type TCustomerRequirementOptions = Record<TCustomerRequirementDictionaryField, TDataDictionary | null> & {
  fields?: TRequirementField[];
  builtin_fields?: TRequirementBuiltinFieldConfig[];
};

export type TCustomerRequirementBuiltinKey =
  | "description_html"
  | "acceptance_criteria_html"
  | "status"
  | "review"
  | "requirement_type"
  | "source"
  | "priority"
  | "owner";

export type TCustomerRequirementConfiguration = {
  updated_at: string;
  fields: TRequirementField[];
  builtin_fields: TRequirementBuiltinFieldConfig[];
  created_field_ids?: Record<string, string>;
  field_value_counts?: Record<string, number>;
};

export type TUpdateCustomerRequirementConfigurationPayload = {
  expected_updated_at: string | null;
  fields: TRequirementFieldWritePayload[];
  builtin_fields?: {
    key: string;
    show_in_library: boolean;
    position: number;
  }[];
  confirm_data_loss?: boolean;
};

/** 列表行：带描述、验收标准与自定义字段 data，支持表格列显隐与逐格行内编辑 */
export type TCustomerRequirement = {
  id: string;
  workspace?: string;
  project?: string;
  project_id?: string | null;
  code: string;
  display_id?: string | null;
  title: string;
  description_html: string;
  acceptance_criteria_html?: string;
  data: TRequirementData;
  module_id: string | null;
  module_name?: string | null;
  requirement_type_id?: string | null;
  requirement_type_name?: string | null;
  owner_id: string | null;
  assignee_id?: string | null;
  owner_detail: IUserLite | null;
  assignee_detail?: IUserLite | null;
  source_id?: string | null;
  source_detail?: TDataDictionaryItemLite | null;
  requirement_type_detail?: TDataDictionaryItemLite | null;
  priority?: TRequirementPriority;
  priority_id?: string | null;
  priority_detail?: TDataDictionaryItemLite | null;
  status: TCustomerRequirementStatus;
  close_reason_id: string | null;
  close_reason_detail: TDataDictionaryItemLite | null;
  close_reason_note: string;
  closed_at: string | null;
  review_status: TCustomerRequirementReviewStatus;
  approval_state?: TRequirementApprovalState;
  approved_version?: number | null;
  /** 当前这一轮提交时选的评审人；草稿时为空 */
  reviewer_ids?: string[];
  /** 当前这一轮是谁提交的：只有提交人能撤回 */
  review_submitted_by?: string | null;
  /** 结论落定（已通过 / 不通过）的时间 */
  reviewed_at?: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
};

export type TCustomerRequirementReviewer = {
  id: string;
  reviewer: string;
  reviewer_detail: IUserLite | null;
  decision: TCustomerRequirementDecision;
  comment: string;
  decided_at: string | null;
};

export type TCustomerRequirementReview = {
  id: string;
  round: number;
  approval_type: TRequirementApprovalType;
  required_count: number | null;
  status: TCustomerRequirementRoundStatus;
  submitted_by: string | null;
  submitted_by_detail: IUserLite | null;
  submitted_at: string;
  concluded_at: string | null;
  reviewers: TCustomerRequirementReviewer[];
};

export type TCustomerRequirementDetail = TCustomerRequirement & {
  description_html: string;
  acceptance_criteria_html: string;
  current_review: TCustomerRequirementReview | null;
};

export type TCustomerRequirementActivity = {
  id: string;
  requirement: string;
  actor: string | null;
  actor_detail: IUserLite | null;
  verb: string;
  field: string | null;
  old_value: string | null;
  new_value: string | null;
  comment: string;
  extra: Record<string, unknown>;
  created_at: string;
};

/** 新建 / 部分更新。状态、评审、关闭原因各有自己的动作接口，不从这里改 */
export type TCustomerRequirementWritePayload = {
  title: string;
  description_html: string;
  acceptance_criteria_html?: string;
  module_id?: string | null;
  owner_id?: string | null;
  source_id?: string | null;
  requirement_type_id?: string | null;
  priority_id?: string | null;
  data?: TRequirementData;
};

export type TCustomerRequirementStatusPayload = {
  status: TCustomerRequirementStatus;
  /** 改成已关闭时必填 */
  close_reason_id?: string | null;
  close_reason_note?: string;
};

/** none 时 reviewer_ids 为空；n_of_m 时 required_count 在 1..reviewer_ids.length */
export type TCustomerRequirementSubmitReviewPayload = {
  approval_type: TRequirementApprovalType;
  required_count: number | null;
  reviewer_ids: string[];
};

export type TCustomerRequirementDecisionPayload = {
  /** 评审人打开页面时看到的那一轮：后端比对，轮次已经换了就拒绝（内容可能改过） */
  review_id: string;
  decision: Exclude<TCustomerRequirementDecision, "pending">;
  /** 不通过时必填 */
  comment?: string;
};

/** 批量操作逐条判定：不符合条件的跳过并说明原因 */
export type TCustomerRequirementSkipped = { id: string; code: string; reason: string; message: string };
export type TCustomerRequirementBulkResult = {
  results: TCustomerRequirement[];
  skipped: TCustomerRequirementSkipped[];
};

/** 附件的形状与风险附件一致，附件区组件直接共用 */
export type TCustomerRequirementAttachment = TRiskAttachment;
