import type { TDataDictionary, TDataDictionaryItemLite } from "./data-dictionary";
import type { IUserLite } from "./users";

export type TRequirementClarificationStatus = "open" | "pending" | "closed";

export type TRequirementClarificationExportFormat = "standard" | "tracking_list";

export type TRequirementClarificationScopeType = "project" | "product";

export type TRequirementClarificationScope =
  | { kind: "project"; projectId: string }
  | { kind: "product"; productId: string };

export type TRequirementClarificationDevRequirementRef = {
  id: string;
  display_id: string;
  title: string;
  status: string;
  product_id: string | null;
  product_name: string | null;
};

export type TRequirementClarificationCustomerRequirementRef = {
  id: string;
  code: string;
  title: string;
  status: string;
  project_id: string;
};

export type TRequirementClarificationAttachment = {
  id: string;
  name: string;
  description?: string;
  size: number;
  type: string;
  is_uploaded: boolean;
  can_download: boolean;
  created_at: string;
  updated_at?: string | null;
  created_by_id: string | null;
  created_by_detail: IUserLite | null;
};

export type TRequirementClarificationActivity = {
  id: string;
  verb:
    | "created"
    | "updated"
    | "status_changed"
    | "linked"
    | "unlinked"
    | "attachment_uploaded"
    | "attachment_deleted"
    | string;
  field: string | null;
  old_value: string | null;
  new_value: string | null;
  batch_key: string | null;
  extra: Record<string, unknown>;
  actor: string | null;
  actor_detail: IUserLite | null;
  created_at: string;
};

export type TRequirementClarification = {
  id: string;
  code: string;
  scope_type: TRequirementClarificationScopeType;
  project_id: string | null;
  product_id: string | null;
  project_name: string | null;
  product_name: string | null;
  open_date: string;
  proposer_id: string | null;
  proposer_detail: IUserLite | null;
  proposer_ids: string[];
  proposers_detail: IUserLite[];
  assignee_id: string;
  assignee_detail: IUserLite | null;
  status: TRequirementClarificationStatus;
  close_date: string | null;
  ref_doc: string;
  page_section: string;
  original_requirement_stripped: string;
  question_stripped: string;
  answer_stripped: string;
  remark: string;
  product_category_ids: string[];
  product_categories_detail: TDataDictionaryItemLite[];
  dev_requirements: TRequirementClarificationDevRequirementRef[];
  customer_requirements: TRequirementClarificationCustomerRequirementRef[];
  attachment_count: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type TRequirementClarificationDetail = TRequirementClarification & {
  original_requirement_html: string;
  question_html: string;
  answer_html: string;
  attachments: TRequirementClarificationAttachment[];
  activities: TRequirementClarificationActivity[];
};

export type TRequirementClarificationPermissions = {
  can_view: boolean;
  can_create: boolean;
  can_edit: boolean;
  can_delete: boolean;
  can_export: boolean;
};

export type TRequirementClarificationOptions = {
  product_category: TDataDictionary | null;
  permissions: TRequirementClarificationPermissions;
};

export type TRequirementClarificationWritePayload = {
  open_date?: string;
  proposer_id?: string;
  proposer_ids?: string[];
  assignee_id?: string;
  status?: TRequirementClarificationStatus;
  close_date?: string | null;
  ref_doc?: string;
  page_section?: string;
  original_requirement_html?: string;
  question_html?: string;
  answer_html?: string;
  remark?: string;
  product_category_ids?: string[];
  dev_requirement_ids?: string[];
  customer_requirement_ids?: string[];
};

export type TRequirementClarificationBulkSkipped = {
  id: string;
  code: string;
  reason: string;
  message: string;
};

export type TRequirementClarificationBulkResponse = {
  updated_ids: string[];
  skipped: TRequirementClarificationBulkSkipped[];
  items: TRequirementClarification[];
};
