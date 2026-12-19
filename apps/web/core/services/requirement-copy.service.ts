import { API_BASE_URL } from "@plane/constants";
import type { TRequirementTypeSchema } from "@plane/types";
import { APIService } from "@/services/api.service";

export type TCopyCandidateProductType = {
  id: string;
  name: string;
  count: number;
};

export type TCopyCandidateProduct = {
  id: string;
  name: string;
  short_name?: string | null;
  identifier: string;
  is_set: boolean;
  product_template_id?: string | null;
  requirement_count: number;
  requirement_types: TCopyCandidateProductType[];
};

export type TCopyCandidatesResponse = {
  products: TCopyCandidateProduct[];
  requirement_types: TRequirementTypeSchema[];
};

export type TRequirementCopyPlacementMode = "auto" | "manual";
export type TRequirementCopyAssigneeMode = "none" | "preserve" | "specify";

export type TRequirementCopySourceBatchPayload = {
  source_product_id: string;
  requirement_ids: string[];
};

export type TRequirementCopyPayload = {
  sources: TRequirementCopySourceBatchPayload[];
  placement_mode: TRequirementCopyPlacementMode;
  target_module_id?: string | null;
  assignee_mode: TRequirementCopyAssigneeMode;
  assignee_id?: string | null;
};

export type TRequirementCopyResponse = {
  created_count: number;
  requirement_ids: string[];
};

export class RequirementCopyService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  private copyRoot(workspaceSlug: string, productId: string) {
    return `/api/workspaces/${workspaceSlug}/products/${productId}/requirements/copy`;
  }

  async getCandidates(workspaceSlug: string, productId: string): Promise<TCopyCandidatesResponse> {
    return this.get(`${this.copyRoot(workspaceSlug, productId)}/candidates/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async applyCopy(
    workspaceSlug: string,
    productId: string,
    payload: TRequirementCopyPayload
  ): Promise<TRequirementCopyResponse> {
    return this.post(`${this.copyRoot(workspaceSlug, productId)}/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }
}

export const requirementCopyService = new RequirementCopyService();
