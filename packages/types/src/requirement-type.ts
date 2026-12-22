import type { TLogoProps } from "./common";
import type { IUserLite } from "./users";
import type {
  TRequirementBuiltinFieldConfig,
  TRequirementBuiltinFieldPayload,
  TRequirementField,
  TRequirementFieldDraft,
  TRequirementFieldType,
  TRequirementValue,
} from "./requirement";

/** 需求类型作用域：dev = 研发需求（产品/标准库）；customer = 客户需求（项目） */
export type TRequirementTypeScope = "dev" | "customer";

/** 新建客户需求类型时可勾选的预置常用字段 */
export type TCustomerRequirementPresetFieldKey = "acceptance" | "source" | "category";

/**
 * 需求类型：工作区级的字段定义源。
 *
 * 它只定义字段结构 —— 没有状态、审批、版本、明细行，也不归属产品或项目。
 */
export type TRequirementType = {
  id: string;
  workspace_id: string;
  scope: TRequirementTypeScope;
  name: string;
  /** 纯文本，不是 HTML */
  description: string;
  owner_id: string;
  owner_detail: IUserLite;
  field_count: number;
  /** 有多少个标准库引用了它 —— 删除守卫与研发需求列表页的「被使用」列看这个 */
  library_count: number;
  /** 有多少条需求引用了它 —— 客户需求列表页与删除守卫看这个 */
  requirement_count?: number;
  is_active: boolean;
  sort_order: number;
  /** 图标配置，与工作项类型同形状：{ icon: { name, color, background_color } } */
  logo_props: Partial<TLogoProps>;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  updated_by: string | null;
};

export type TCreateRequirementTypePayload = {
  scope?: TRequirementTypeScope;
  name: string;
  description?: string;
  owner_id?: string;
  is_active?: boolean;
  logo_props?: Partial<TLogoProps>;
  /** 仅 scope="customer" 新建时生效：自动创建对应的客户需求预置字段 */
  preset_fields?: TCustomerRequirementPresetFieldKey[];
};

export type TUpdateRequirementTypePayload = Partial<
  Pick<TRequirementType, "name" | "description" | "is_active" | "owner_id" | "sort_order" | "logo_props">
>;

export type TRequirementTypeConfiguration = {
  requirement_type: TRequirementType;
  fields: TRequirementField[];
  /** 内置字段布局（服务端已归一化，恒 7 项）。旧后端/旧缓存可能没有 */
  builtin_fields?: TRequirementBuiltinFieldConfig[];
  /** 新建字段的 client_id -> 服务端 id */
  created_field_ids: Record<string, string>;
  /** 字段 id -> 有非空值的需求条数（含子字段），字段回收站用。旧后端可能没有 */
  field_value_counts?: Record<string, number>;
};

export type TRequirementTypeConfigurationPayload = {
  /** 乐观锁基准 = requirement_type.updated_at */
  expected_updated_at: string;
  /** 名称、描述与图标跟字段在同一次请求里保存，共用同一把锁 */
  requirement_type?: Partial<Pick<TRequirementType, "name" | "description" | "is_active" | "logo_props">>;
  fields: TRequirementFieldDraft[];
  /** 内置字段布局；position 是与 fields 根字段合并后的统一下标。编辑器恒发送 */
  builtin_fields?: TRequirementBuiltinFieldPayload[];
  /** 删字段会清掉引用该类型的明细行里的数据，需二次确认 */
  confirm_data_loss?: boolean;
};

/** 通用字段的定义部分：根字段与表单子字段同形状 */
export type TRequirementFieldDefinitionNode = {
  id: string;
  name: string;
  field_type: TRequirementFieldType;
  is_required: boolean;
  config: TRequirementField["config"];
  default_value: TRequirementValue;
  sort_order: number;
};

/** 绑定了某个通用字段的需求类型 */
export type TRequirementFieldDefinitionUsage = {
  requirement_type_id: string;
  name: string;
  logo_props?: Partial<TLogoProps>;
};

/**
 * 需求通用字段库里的一个字段。定义全工作区统一，保存后同步到绑定它的需求类型；
 * 排序、纳入标准库、启停不在这里，各类型自己定。
 */
export type TRequirementFieldDefinition = TRequirementFieldDefinitionNode & {
  /** 表单的子字段，只有一层 */
  children: TRequirementFieldDefinitionNode[];
  used_by: TRequirementFieldDefinitionUsage[];
  created_at: string;
  updated_at: string;
};

export type TRequirementFieldDefinitionPayload = Omit<TRequirementFieldDefinitionNode, "id" | "sort_order"> & {
  /** 带 id 的是已有子字段（保住 id，值才不丢），不带的是新增，没出现的会被删除 */
  children: Array<Omit<TRequirementFieldDefinitionNode, "id" | "sort_order"> & { id?: string }>;
  /** 保存会清掉已有字段值时需二次确认 */
  confirm_data_loss?: boolean;
};

/** 保存通用字段会清值时 409 带回的影响面：按需求类型列出受影响的需求条数 */
export type TRequirementFieldLibraryDataLoss = {
  code: "REQUIREMENT_FIELD_LIBRARY_DATA_LOSS";
  error: string;
  affected_requirement_count: number;
  affected: Array<TRequirementFieldDefinitionUsage & { affected_requirement_count: number }>;
};
