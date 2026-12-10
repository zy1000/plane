import type { TLogoProps } from "./common";

/**
 * 产品分类（界面叫「产品模板」）：工作区级（如电表、水表），每个模板维护两份一级模块清单。
 *
 * 2026-12-03 起：产品选一个产品模板，产品的需求模块树第一层 = 需求一级模块，产品下每个用例库
 * 第一层 = 用例一级模块，由后端实时同步，产品里不能对第一层增 / 改名 / 删，只能在其下建子模块。
 * 标准需求库 / 模板用例库也可打上产品模板（可改），只用于导入配对：产品只能导入同模板的库。
 */

/** 打了这个模板的库类型：标准需求库 / 模板用例库；一级模块所在的清单也用这组值 */
export type TProductCategoryLibraryKind = "requirement" | "case";

export type TProductCategoryModule = {
  id: string;
  name: string;
  /** 所在清单：requirement = 需求一级模块，case = 用例一级模块 */
  kind: TProductCategoryLibraryKind;
  sort_order: number;
  /** 所有用该模板的产品里，这个一级模块整棵子树下的条目数（需求清单是需求数，用例清单是产品下各用例库的用例数） */
  item_count: number;
};

/** 打了这个模板的库（标准需求库在前，模板用例库在后），只用于导入配对 */
export type TProductCategoryLibrary = {
  id: string;
  name: string;
  kind: TProductCategoryLibraryKind;
  /** 用例库为 null */
  requirement_type_detail: {
    id: string;
    name: string;
    logo_props?: Partial<TLogoProps>;
  } | null;
};

export type TProductCategoryProduct = {
  id: string;
  name: string;
  short_name?: string | null;
  identifier: string;
  is_set: boolean;
};

export type TProductCategory = {
  id: string;
  name: string;
  sort_order: number;
  /** 需求一级模块，已按 sort_order 排好 */
  modules: TProductCategoryModule[];
  /** 用例一级模块，已按 sort_order 排好 */
  case_modules: TProductCategoryModule[];
  /** 正在用这个模板的产品（含产品集），按名称排序；只含当前用户看得到的 */
  products: TProductCategoryProduct[];
  /** 正在用这个模板的产品总数（含当前用户看不到的）；一级模块的增删改排同步到这么多个产品 */
  product_total: number;
  libraries: TProductCategoryLibrary[];
  created_at: string;
  updated_at: string;
};

export type TProductCategoryNamePayload = {
  name: string;
};

/** 删除模板被拦：409 PRODUCT_CATEGORY_IN_USE，列出在用的产品与打了它的库 */
export type TProductCategoryInUseError = {
  error?: string;
  code: "PRODUCT_CATEGORY_IN_USE";
  /** 只列当前用户看得到的产品，其余只报个数 */
  products: { id: string; name: string; short_name?: string | null; is_set: boolean }[];
  hidden_product_count?: number;
  libraries: { id: string; name: string; kind: TProductCategoryLibraryKind }[];
};

/**
 * 删除一级模块被拦：409 PRODUCT_CATEGORY_MODULE_IN_USE，列出该模块下还有内容的产品。
 * kind = requirement：产品的需求模块树；case：产品下名为 repository_name 的用例库。
 */
export type TProductCategoryModuleInUseProduct = {
  /** 产品 id */
  id: string;
  name: string;
  short_name?: string | null;
  kind: TProductCategoryLibraryKind;
  repository_name: string | null;
  child_count: number;
  item_count: number;
};

export type TProductCategoryModuleInUseError = {
  error?: string;
  code: "PRODUCT_CATEGORY_MODULE_IN_USE";
  /** 只列当前用户看得到的产品，其余只报个数 */
  products: TProductCategoryModuleInUseProduct[];
  hidden_product_count?: number;
};

/** 模块名最长 30 */
export const PRODUCT_CATEGORY_MODULE_NAME_MAX_LENGTH = 30;

/** 批量添加一级模块：已有 / 本次重复 / 超过 30 字的跳过 */
export type TProductCategoryModuleSkipReason = "exists" | "duplicate" | "too_long";

export type TProductCategoryBulkModulesResponse = {
  category: TProductCategory;
  created: string[];
  skipped: { name: string; reason: TProductCategoryModuleSkipReason }[];
};
