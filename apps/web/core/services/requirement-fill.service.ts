import { API_BASE_URL } from "@plane/constants";
import type { TRequirementTypeSchema } from "@plane/types";
import { APIService } from "@/services/api.service";

export type TRequirementFillOverwriteMode = "non_empty" | "only_empty" | "full";
export type TRequirementFillExtraSubformMode = "ignore" | "append";

export type TFillCandidateProductType = {
  id: string;
  name: string;
  count: number;
};

export type TFillCandidateProduct = {
  id: string;
  name: string;
  short_name?: string | null;
  identifier: string;
  is_set: boolean;
  requirement_count: number;
  requirement_types: TFillCandidateProductType[];
};

export type TFillCandidatesResponse = {
  products: TFillCandidateProduct[];
  requirement_types: TRequirementTypeSchema[];
};

export type TFillFieldMappingPayload = {
  target_field: string;
  source_field: string;
};

export type TFillSubformChildMappingPayload = {
  target_field_id: string;
  source_field_id: string;
};

export type TFillSubformMappingPayload = {
  target_form_field_id: string;
  source_form_field_id: string;
  target_key_field_id: string;
  source_key_field_id: string;
  child_mappings: TFillSubformChildMappingPayload[];
};

export type TRequirementFillPreviewPayload = {
  source_product_id: string;
  target_requirement_type_id: string;
  source_requirement_type_id: string;
  target_match_key: string;
  source_match_key: string;
  overwrite_mode: TRequirementFillOverwriteMode;
  extra_subform_rows: TRequirementFillExtraSubformMode;
  field_mappings: TFillFieldMappingPayload[];
  subform_mappings: TFillSubformMappingPayload[];
};

export type TRequirementFillApplyPayload = TRequirementFillPreviewPayload & {
  selected_requirement_ids: string[];
};

export type TFillRootDiffItem = {
  field_id: string;
  field_name: string;
  old_display: string;
  new_display: string;
  changed: boolean;
};

export type TFillSubformCellDiff = {
  field_id: string;
  field_name: string;
  old_display: string;
  new_display: string;
  changed: boolean;
};

export type TFillSubformRowKind =
  | "updated"
  | "unchanged"
  | "target_unmatched"
  | "source_ignored"
  | "source_append"
  | "dup_error";

export type TFillSubformRowDiff = {
  row_kind: TFillSubformRowKind;
  target_key: string;
  source_key: string;
  cells: TFillSubformCellDiff[];
  note: string;
};

export type TFillSubformDiffGroup = {
  form_field_id: string;
  form_name: string;
  target_key_name: string;
  source_key_name: string;
  columns: { field_id: string; field_name: string }[];
  rows: TFillSubformRowDiff[];
};

export type TFillPreviewRowCategory = "updatable" | "partial" | "unmatched" | "issue" | "unchanged";

export type TFillPreviewRow = {
  requirement_id: string;
  target_display_id: string;
  target_title: string;
  approval_state: string;
  match_value: string;
  source_display_id: string | null;
  source_title: string | null;
  category: TFillPreviewRowCategory;
  status_code: string;
  pill_text: string;
  selectable: boolean;
  summary: string;
  errors: string[];
  root_diffs: TFillRootDiffItem[];
  subform_diffs: TFillSubformDiffGroup[];
};

export type TFillUnmatchedSourceRow = {
  id: string;
  display_id: string;
  match_value: string;
  title: string;
};

export type TFillPreviewCounts = {
  all: number;
  updatable: number;
  partial: number;
  unmatched: number;
  issue: number;
  unchanged: number;
  selectable: number;
};

export type TRequirementFillPreviewResponse = {
  counts: TFillPreviewCounts;
  results: TFillPreviewRow[];
  unmatched_source_rows: TFillUnmatchedSourceRow[];
};

export type TRequirementFillApplyResponse = {
  updated_count: number;
  updated_ids: string[];
};

export class RequirementFillService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  private fillRoot(workspaceSlug: string, productId: string) {
    return `/api/workspaces/${workspaceSlug}/products/${productId}/requirements/fill`;
  }

  async getCandidates(workspaceSlug: string, productId: string): Promise<TFillCandidatesResponse> {
    return this.get(`${this.fillRoot(workspaceSlug, productId)}/candidates/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async previewFill(
    workspaceSlug: string,
    productId: string,
    payload: TRequirementFillPreviewPayload
  ): Promise<TRequirementFillPreviewResponse> {
    return this.post(`${this.fillRoot(workspaceSlug, productId)}/preview/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async applyFill(
    workspaceSlug: string,
    productId: string,
    payload: TRequirementFillApplyPayload
  ): Promise<TRequirementFillApplyResponse> {
    return this.post(`${this.fillRoot(workspaceSlug, productId)}/apply/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }
}
