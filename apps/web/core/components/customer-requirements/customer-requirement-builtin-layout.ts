import {
  AlignLeft,
  CheckCircle2,
  CircleDot,
  FileCheck2,
  Flag,
  Hash,
  Layers,
  Tag,
  Type,
  UserRound,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { TRequirementBuiltinFieldConfig, TRequirementField } from "@plane/types";
import type { TBuiltinFieldRowMeta } from "@/components/requirements/requirement-builtin-field-row";
import {
  REQUIREMENT_GRID_COLUMN_WIDTH,
  REQUIREMENT_GRID_DESCRIPTION_COLUMN_WIDTH,
} from "@/components/requirements/requirement-grid-shared";
import type { TCustomerRequirementBuiltinKey } from "@/types/customer-requirement";

const SORT_ORDER_STEP = 1000;

export type TCustomerBuiltinColumnDef = {
  key: TCustomerRequirementBuiltinKey;
  label: string;
  typeLabel: string;
  icon: LucideIcon;
  required?: boolean;
  defaultHiddenInGrid?: boolean;
  defaultWidth: number;
};

export const CUSTOMER_PINNED_BUILTIN_COLUMNS: Array<{ key: string } & TBuiltinFieldRowMeta> = [
  { key: "code", label: "编号", typeLabel: "单行文本", icon: Hash, required: true },
  { key: "title", label: "标题", typeLabel: "单行文本", icon: Type, required: true },
];

export const CUSTOMER_ORDERABLE_BUILTIN_COLUMNS: TCustomerBuiltinColumnDef[] = [
  {
    key: "description_html",
    label: "描述",
    typeLabel: "富文本",
    icon: AlignLeft,
    required: true,
    defaultHiddenInGrid: true,
    defaultWidth: REQUIREMENT_GRID_DESCRIPTION_COLUMN_WIDTH,
  },
  {
    key: "acceptance_criteria_html",
    label: "验收标准",
    typeLabel: "富文本",
    icon: FileCheck2,
    defaultHiddenInGrid: true,
    defaultWidth: REQUIREMENT_GRID_DESCRIPTION_COLUMN_WIDTH,
  },
  {
    key: "status",
    label: "状态",
    typeLabel: "选择器",
    icon: CircleDot,
    defaultWidth: REQUIREMENT_GRID_COLUMN_WIDTH,
  },
  {
    key: "review",
    label: "评审",
    typeLabel: "评审状态",
    icon: CheckCircle2,
    defaultWidth: REQUIREMENT_GRID_COLUMN_WIDTH,
  },
  {
    key: "requirement_type",
    label: "需求类型",
    typeLabel: "数据字典",
    icon: Layers,
    defaultWidth: REQUIREMENT_GRID_COLUMN_WIDTH,
  },
  {
    key: "source",
    label: "来源",
    typeLabel: "数据字典",
    icon: Tag,
    defaultWidth: REQUIREMENT_GRID_COLUMN_WIDTH,
  },
  {
    key: "priority",
    label: "优先级",
    typeLabel: "数据字典",
    icon: Flag,
    defaultWidth: REQUIREMENT_GRID_COLUMN_WIDTH,
  },
  {
    key: "owner",
    label: "负责人",
    typeLabel: "成员",
    icon: UserRound,
    defaultWidth: REQUIREMENT_GRID_COLUMN_WIDTH,
  },
];

export const CUSTOMER_BUILTIN_COLUMNS_META_MAP: Record<string, TBuiltinFieldRowMeta> = Object.fromEntries(
  CUSTOMER_ORDERABLE_BUILTIN_COLUMNS.map((col) => [
    col.key,
    {
      label: col.label,
      typeLabel: col.typeLabel,
      icon: col.icon,
      required: col.required,
    },
  ])
);

export type TResolvedCustomerBuiltinEntry = {
  key: TCustomerRequirementBuiltinKey;
  sort_order: number;
  column: TCustomerBuiltinColumnDef;
};

export const resolveCustomerBuiltinLayout = (
  configs?: TRequirementBuiltinFieldConfig[] | null
): TResolvedCustomerBuiltinEntry[] => {
  const byKey = new Map<string, TRequirementBuiltinFieldConfig>();
  for (const config of configs ?? []) {
    if (!byKey.has(config.key)) byKey.set(config.key, config);
  }
  const divisor = CUSTOMER_ORDERABLE_BUILTIN_COLUMNS.length + 1;
  const resolved = CUSTOMER_ORDERABLE_BUILTIN_COLUMNS.map((column, index) => {
    const config = byKey.get(column.key);
    return {
      key: column.key,
      sort_order:
        typeof config?.sort_order === "number" ? config.sort_order : ((index + 1) * SORT_ORDER_STEP) / divisor,
      column,
    };
  });
  resolved.sort((a, b) => a.sort_order - b.sort_order);
  return resolved;
};

export type TCustomerRequirementColumnDescriptor =
  | { kind: "builtin"; entry: TResolvedCustomerBuiltinEntry }
  | { kind: "field"; field: TRequirementField };

/**
 * 统一列流：客户需求可排序内置列与自定义根字段按 sort_order 双指针稳定归并（相等时内置在前）。
 */
export const mergeCustomerBuiltinAndFields = (
  configs: TRequirementBuiltinFieldConfig[] | null | undefined,
  fields: TRequirementField[]
): TCustomerRequirementColumnDescriptor[] => {
  const builtins = resolveCustomerBuiltinLayout(configs);
  const descriptors: TCustomerRequirementColumnDescriptor[] = [];
  let builtinIndex = 0;
  for (const field of fields) {
    const fieldSortOrder = field.sort_order ?? 0;
    while (builtinIndex < builtins.length && builtins[builtinIndex].sort_order <= fieldSortOrder) {
      descriptors.push({ kind: "builtin", entry: builtins[builtinIndex] });
      builtinIndex += 1;
    }
    descriptors.push({ kind: "field", field });
  }
  for (; builtinIndex < builtins.length; builtinIndex += 1) {
    descriptors.push({ kind: "builtin", entry: builtins[builtinIndex] });
  }
  return descriptors;
};
