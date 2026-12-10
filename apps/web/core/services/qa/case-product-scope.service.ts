// plane imports
import { API_BASE_URL } from "@plane/constants";
// services
import { APIService } from "@/services/api.service";

/**
 * 产品集用例的使用范围（产品集侧）与引用用例「转为自有」（集内产品侧）。
 * 规则见后端 utils/case_product_scope.py。
 */

/** 使用范围弹窗里的一个集内产品 */
export type TCaseScopeProduct = {
  id: string;
  name: string;
  short_name?: string | null;
  identifier: string;
  in_scope: boolean;
  /** 这个产品已把这条用例转为自有时，自有那条的编号；此时不能再勾 */
  converted_code: string | null;
};

export type TCaseBulkScopeMode = "add" | "remove" | "replace";

export type TCaseBulkScopeResponse = {
  updated: number;
  skipped: { case_id: string; product_id: string }[];
  scope_product_ids: Record<string, string[]>;
};

export type TConvertReferencedCasesResponse = {
  converted: { id: string; new_id: string; code: string }[];
  failed: { id: string; error?: string }[];
};

export class CaseProductScopeService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  async getCaseScope(workspaceSlug: string, productSetId: string, caseId: string): Promise<{ products: TCaseScopeProduct[] }> {
    return this.get(`/api/workspaces/${workspaceSlug}/products/${productSetId}/test/case/${caseId}/scope/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async setCaseScope(
    workspaceSlug: string,
    productSetId: string,
    caseId: string,
    productIds: string[]
  ): Promise<{ scope_product_ids: string[]; products: TCaseScopeProduct[] }> {
    return this.put(`/api/workspaces/${workspaceSlug}/products/${productSetId}/test/case/${caseId}/scope/`, {
      product_ids: productIds,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async bulkSetCaseScope(
    workspaceSlug: string,
    productSetId: string,
    payload: { case_ids: string[]; product_ids: string[]; mode: TCaseBulkScopeMode }
  ): Promise<TCaseBulkScopeResponse> {
    return this.post(`/api/workspaces/${workspaceSlug}/products/${productSetId}/test/case/bulk-scope/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 转换后编号预览：{用例 id: MP01-TC-4-1} */
  async previewConvertReferencedCases(
    workspaceSlug: string,
    productId: string,
    caseIds: string[]
  ): Promise<{ codes: Record<string, string> }> {
    return this.get(`/api/workspaces/${workspaceSlug}/products/${productId}/test/referenced-cases/convert/`, {
      params: { case_ids: caseIds.join(",") },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async convertReferencedCases(
    workspaceSlug: string,
    productId: string,
    payload: { case_ids: string[]; repository_id: string }
  ): Promise<TConvertReferencedCasesResponse> {
    return this.post(`/api/workspaces/${workspaceSlug}/products/${productId}/test/referenced-cases/convert/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }
}
