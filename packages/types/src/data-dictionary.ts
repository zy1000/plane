/**
 * 工作区级数据字典：字典头（DataDictionary）+ 字典值（DataDictionaryItem）。
 * 10 个系统字典由后端预置（is_system=true，key 不可改、不可删）：产品的阶段/类别/状态/研发等级、项目的所属BU/状态/类型引用其值，
 * 项目代号（Project.code，字符串列）按 label 取自 project_code。
 */

export enum EProductDictionaryKey {
  STAGE = "product_stage",
  CATEGORY = "product_category",
  STATUS = "product_status",
  HARDWARE_LEVEL = "product_hardware_level",
  STRUCTURE_LEVEL = "product_structure_level",
  SOFTWARE_LEVEL = "product_software_level",
}

/** 项目引用的 5 个系统字典（CODE 不是 FK：Project.code 存的是它某个值的 label） */
export enum EProjectDictionaryKey {
  BUSINESS_UNIT = "project_business_unit",
  STATUS = "project_status",
  PROJECT_TYPE = "project_type",
  BUSINESS_CATEGORY = "project_business_category",
  CODE = "project_code",
}

/** 字典值的分类：每个字典自己一份清单，一个值至多属于一个分类 */
export type TDataDictionaryCategory = {
  id: string;
  dictionary: string;
  name: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type TDataDictionaryItem = {
  id: string;
  dictionary: string;
  label: string;
  /** 预设色 key（见 @plane/constants 的 DATA_DICTIONARY_COLOR_KEYS）或 #rrggbb 小写；空串 = 未指定 */
  color: string;
  /** 所属分类；null = 未分类 */
  category_id: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

/** 产品 / 项目 `*_detail`：id / label / dictionary / color，外加所属字典的彩色开关（列表页拿不到字典头） */
export type TDataDictionaryItemLite = Pick<TDataDictionaryItem, "id" | "label" | "dictionary" | "color"> & {
  is_colored: boolean;
};

export type TDataDictionary = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  is_system: boolean;
  /** 开启后该字典的值在所有使用处渲染成彩色标签；关着时一律纯文本 */
  is_colored: boolean;
  sort_order: number;
  /** 后端已按 sort_order 排好 */
  items: TDataDictionaryItem[];
  /** 该字典的分类清单，后端已按 sort_order 排好 */
  categories: TDataDictionaryCategory[];
  created_at: string;
  updated_at: string;
};

export type TCreateDataDictionaryPayload = {
  key: string;
  name: string;
  description?: string | null;
};

export type TUpdateDataDictionaryPayload = Partial<{
  name: string;
  description: string | null;
  is_colored: boolean;
}>;

export type TCreateDataDictionaryItemPayload = {
  label: string;
  color?: string;
  category_id?: string | null;
  /** 不传 = 追加到末尾；插到中间时由前端取前后邻居的中点 */
  sort_order?: number;
};

export type TUpdateDataDictionaryItemPayload = {
  label?: string;
  color?: string;
  category_id?: string | null;
  sort_order?: number;
};

/** 批量设置分类：category_id 为 null = 设为未分类 */
export type TBulkSetDataDictionaryItemCategoryResponse = {
  updated: string[];
  category_id: string | null;
};

/** 设置页「引用」列：每个值被多少活跃产品 / 项目引用（count），以及会不会挡住删除（blocking，含软删 / 模板的 FK 引用） */
export type TDataDictionaryItemUsage = {
  item_id: string;
  count: number;
  blocking: boolean;
};

/** 引用方实体：产品字典 → product，项目字典（含 project_code）→ project，自定义字典没有引用方 */
export type TDataDictionaryUsageEntity = "product" | "project" | null;

/**
 * 引用该字典作为选项来源的工作项字段。
 * library = 通用字段库字段（binding_count 是绑定它的类型数）；type = 类型私有字段
 * （issue_type_name 必有；project_name 为自定义项目名，类型库里的类型为 null）。
 */
export type TDataDictionaryFieldUsage = {
  id: string;
  name: string;
  source: "library" | "type";
  binding_count: number | null;
  issue_type_name: string | null;
  project_name: string | null;
};

export type TDataDictionaryUsageResponse = {
  entity: TDataDictionaryUsageEntity;
  items: TDataDictionaryItemUsage[];
  /** 被字段引用的字典不能删除 */
  fields?: TDataDictionaryFieldUsage[];
};

export type TBulkCreateDataDictionaryItemsSkipReason = "existing" | "blank" | "too_long";

/** 批量新增：重名不报错走 skipped */
export type TBulkCreateDataDictionaryItemsResponse = {
  created: TDataDictionaryItem[];
  skipped: { label: string; reason: TBulkCreateDataDictionaryItemsSkipReason }[];
  summary: {
    requested: number;
    created: number;
    skipped_existing: number;
    skipped_blank: number;
    skipped_too_long: number;
  };
};

/** 批量删除：仍被引用的值跳过，不报错 */
export type TBulkDeleteDataDictionaryItemsResponse = {
  deleted: string[];
  skipped: { id: string; label: string; reason: "in_use" }[];
};

/** 设置页值列表的排序：手动顺序（sort_order）/ 名称 / 最近添加 */
export type TDataDictionaryItemsSort = "manual" | "name" | "recent";

export type TDataDictionaryErrorCode =
  | "DATA_DICTIONARY_KEY_INVALID"
  | "DATA_DICTIONARY_KEY_ALREADY_EXISTS"
  | "DATA_DICTIONARY_NAME_ALREADY_EXISTS"
  | "DATA_DICTIONARY_ITEM_ALREADY_EXISTS"
  | "DATA_DICTIONARY_CATEGORY_ALREADY_EXISTS"
  | "DATA_DICTIONARY_CATEGORY_NOT_FOUND"
  | "DATA_DICTIONARY_CATEGORY_CHANGED"
  | "DATA_DICTIONARY_SYSTEM_PROTECTED"
  | "DATA_DICTIONARY_ITEM_IN_USE"
  | "DATA_DICTIONARY_FIELD_BOUND";
