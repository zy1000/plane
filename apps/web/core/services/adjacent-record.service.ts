import { API_BASE_URL } from "@plane/constants";
import { APIService } from "@/services/api.service";

export type TAdjacentRecordItem = {
  id: string;
  identifier?: string;
  title?: string;
  project_id?: string;
  is_archived?: boolean;
};

export type TAdjacentRecordsResponse = {
  prev: TAdjacentRecordItem | null;
  next: TAdjacentRecordItem | null;
};

class AdjacentRecordService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  async getIssueAdjacent(
    workspaceSlug: string,
    projectId: string,
    issueId: string,
    scope?: string
  ): Promise<TAdjacentRecordsResponse> {
    return this.get(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/issues/${issueId}/adjacent/`,
      scope ? { params: { scope } } : undefined
    )
      .then((res) => res?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getProductRequirementAdjacent(
    workspaceSlug: string,
    productId: string,
    requirementId: string
  ): Promise<TAdjacentRecordsResponse> {
    return this.get(`/api/workspaces/${workspaceSlug}/products/${productId}/requirements/${requirementId}/adjacent/`)
      .then((res) => res?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getCustomerRequirementAdjacent(
    workspaceSlug: string,
    projectId: string,
    requirementId: string
  ): Promise<TAdjacentRecordsResponse> {
    return this.get(
      `/api/workspaces/${workspaceSlug}/projects/${projectId}/customer-requirements/${requirementId}/adjacent/`
    )
      .then((res) => res?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getLibraryRequirementAdjacent(
    workspaceSlug: string,
    libraryId: string,
    requirementId: string
  ): Promise<TAdjacentRecordsResponse> {
    return this.get(
      `/api/workspaces/${workspaceSlug}/requirement-libraries/${libraryId}/items/${requirementId}/adjacent/`
    )
      .then((res) => res?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getClarificationAdjacent(
    workspaceSlug: string,
    scope: { kind: "project" | "product"; id: string },
    clarificationId: string
  ): Promise<TAdjacentRecordsResponse> {
    const prefix =
      scope.kind === "project"
        ? `/api/workspaces/${workspaceSlug}/projects/${scope.id}`
        : `/api/workspaces/${workspaceSlug}/products/${scope.id}`;
    return this.get(`${prefix}/requirement-clarifications/${clarificationId}/adjacent/`)
      .then((res) => res?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async getRiskAdjacent(
    workspaceSlug: string,
    projectId: string,
    riskId: string
  ): Promise<TAdjacentRecordsResponse> {
    return this.get(`/api/workspaces/${workspaceSlug}/projects/${projectId}/risks/${riskId}/adjacent/`)
      .then((res) => res?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }
}

export const adjacentRecordService = new AdjacentRecordService();
