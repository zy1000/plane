import { API_BASE_URL } from "@plane/constants";
import type {
  TBulkCreateDataDictionaryItemsResponse,
  TBulkDeleteDataDictionaryItemsResponse,
  TBulkSetDataDictionaryItemCategoryResponse,
  TCreateDataDictionaryItemPayload,
  TCreateDataDictionaryPayload,
  TDataDictionary,
  TDataDictionaryCategory,
  TDataDictionaryItem,
  TDataDictionaryUsageResponse,
  TUpdateDataDictionaryItemPayload,
  TUpdateDataDictionaryPayload,
} from "@plane/types";
import { APIService } from "@/services/api.service";

/** 工作区级数据字典。列表接口一次返回全部字典及其值（`items` 已按 sort_order 排好）。 */
export class DataDictionaryService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  async list(workspaceSlug: string): Promise<TDataDictionary[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/data-dictionaries/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async create(workspaceSlug: string, payload: TCreateDataDictionaryPayload): Promise<TDataDictionary> {
    return this.post(`/api/workspaces/${workspaceSlug}/data-dictionaries/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async update(
    workspaceSlug: string,
    dictionaryId: string,
    payload: TUpdateDataDictionaryPayload
  ): Promise<TDataDictionary> {
    return this.patch(`/api/workspaces/${workspaceSlug}/data-dictionaries/${dictionaryId}/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async deleteDictionary(workspaceSlug: string, dictionaryId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/data-dictionaries/${dictionaryId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async createItem(
    workspaceSlug: string,
    dictionaryId: string,
    payload: TCreateDataDictionaryItemPayload
  ): Promise<TDataDictionaryItem> {
    return this.post(`/api/workspaces/${workspaceSlug}/data-dictionaries/${dictionaryId}/items/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateItem(
    workspaceSlug: string,
    dictionaryId: string,
    itemId: string,
    payload: TUpdateDataDictionaryItemPayload
  ): Promise<TDataDictionaryItem> {
    return this.patch(`/api/workspaces/${workspaceSlug}/data-dictionaries/${dictionaryId}/items/${itemId}/`, payload)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async deleteItem(workspaceSlug: string, dictionaryId: string, itemId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/data-dictionaries/${dictionaryId}/items/${itemId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 设置页「引用」列：每个值被多少活跃产品 / 项目引用 */
  async getUsage(workspaceSlug: string, dictionaryId: string): Promise<TDataDictionaryUsageResponse> {
    return this.get(`/api/workspaces/${workspaceSlug}/data-dictionaries/${dictionaryId}/usage/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 多行粘贴批量新增：重名走 skipped 不报错；给了 categoryId 时新值都归到该分类 */
  async bulkCreateItems(
    workspaceSlug: string,
    dictionaryId: string,
    labels: string[],
    categoryId?: string | null
  ): Promise<TBulkCreateDataDictionaryItemsResponse> {
    return this.post(`/api/workspaces/${workspaceSlug}/data-dictionaries/${dictionaryId}/items/bulk/`, {
      labels,
      category_id: categoryId ?? null,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 批量删除：仍被引用的值走 skipped 不报错 */
  async bulkDeleteItems(
    workspaceSlug: string,
    dictionaryId: string,
    itemIds: string[]
  ): Promise<TBulkDeleteDataDictionaryItemsResponse> {
    return this.post(`/api/workspaces/${workspaceSlug}/data-dictionaries/${dictionaryId}/items/bulk-delete/`, {
      item_ids: itemIds,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 批量设置分类：categoryId 为 null = 设为未分类 */
  async bulkSetItemCategory(
    workspaceSlug: string,
    dictionaryId: string,
    itemIds: string[],
    categoryId: string | null
  ): Promise<TBulkSetDataDictionaryItemCategoryResponse> {
    return this.post(`/api/workspaces/${workspaceSlug}/data-dictionaries/${dictionaryId}/items/bulk-category/`, {
      item_ids: itemIds,
      category_id: categoryId,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async createCategory(workspaceSlug: string, dictionaryId: string, name: string): Promise<TDataDictionaryCategory> {
    return this.post(`/api/workspaces/${workspaceSlug}/data-dictionaries/${dictionaryId}/categories/`, { name })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateCategory(
    workspaceSlug: string,
    dictionaryId: string,
    categoryId: string,
    name: string
  ): Promise<TDataDictionaryCategory> {
    return this.patch(`/api/workspaces/${workspaceSlug}/data-dictionaries/${dictionaryId}/categories/${categoryId}/`, {
      name,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async deleteCategory(workspaceSlug: string, dictionaryId: string, categoryId: string): Promise<void> {
    return this.delete(`/api/workspaces/${workspaceSlug}/data-dictionaries/${dictionaryId}/categories/${categoryId}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 「调整顺序」保存：categoryIds 是该字典全部分类调整后的顺序，返回排好序的分类 */
  async reorderCategories(
    workspaceSlug: string,
    dictionaryId: string,
    categoryIds: string[]
  ): Promise<TDataDictionaryCategory[]> {
    return this.post(`/api/workspaces/${workspaceSlug}/data-dictionaries/${dictionaryId}/categories/reorder/`, {
      category_ids: categoryIds,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 一次导出全部字典为 Excel：一个字典一个工作表 */
  async exportAll(workspaceSlug: string): Promise<Blob> {
    return this.get(`/api/workspaces/${workspaceSlug}/data-dictionaries/export/`, {
      responseType: "blob",
    })
      .then((response) => response?.data as Blob)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** 导出字典值为 Excel */
  async exportItems(workspaceSlug: string, dictionaryId: string): Promise<Blob> {
    return this.get(`/api/workspaces/${workspaceSlug}/data-dictionaries/${dictionaryId}/export/`, {
      responseType: "blob",
    })
      .then((response) => response?.data as Blob)
      .catch((error) => {
        throw error?.response?.data;
      });
  }
}
