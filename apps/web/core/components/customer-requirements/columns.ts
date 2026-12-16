import { useCallback, useEffect, useState } from "react";
import {
  REQUIREMENT_GRID_COLUMN_WIDTH,
  REQUIREMENT_GRID_DESCRIPTION_COLUMN_WIDTH,
} from "@/components/requirements/requirement-grid-shared";

/**
 * 列表里可以显隐的列 ID：
 * - 内置列 key（如 module / description_html / acceptance_criteria_html / status / review / ...）
 * - 自定义根字段 UUID，或子表单子字段 UUID
 * 勾选、编号、标题固定在最前面，不参与显隐。
 */
export type TCustomerRequirementColumnKey = string;

/** 尾部只读元数据列（不进构建器排序，排在混排列右侧） */
export const CUSTOMER_REQUIREMENT_EXTRA_COLUMNS: { key: string; label: string; width: number }[] = [
  { key: "reviewers", label: "评审人", width: 160 },
  { key: "reviewed_at", label: "评审时间", width: 156 },
  { key: "created_by", label: "创建人", width: REQUIREMENT_GRID_COLUMN_WIDTH },
  { key: "created_at", label: "创建时间", width: 156 },
];

export const CUSTOMER_REQUIREMENT_COLUMNS: { key: string; label: string; width: number }[] = [
  { key: "module", label: "模块", width: REQUIREMENT_GRID_COLUMN_WIDTH },
  { key: "description_html", label: "描述", width: REQUIREMENT_GRID_DESCRIPTION_COLUMN_WIDTH },
  { key: "acceptance_criteria_html", label: "验收标准", width: REQUIREMENT_GRID_DESCRIPTION_COLUMN_WIDTH },
  { key: "owner", label: "负责人", width: REQUIREMENT_GRID_COLUMN_WIDTH },
  { key: "source", label: "来源", width: REQUIREMENT_GRID_COLUMN_WIDTH },
  { key: "requirement_type", label: "需求类型", width: REQUIREMENT_GRID_COLUMN_WIDTH },
  { key: "priority", label: "优先级", width: REQUIREMENT_GRID_COLUMN_WIDTH },
  { key: "status", label: "状态", width: REQUIREMENT_GRID_COLUMN_WIDTH },
  { key: "review", label: "评审", width: REQUIREMENT_GRID_COLUMN_WIDTH },
  ...CUSTOMER_REQUIREMENT_EXTRA_COLUMNS,
];

/** 默认不显示的列（两段长富文本与 4 个尾部元数据列），要看在「显示」里打开 */
export const DEFAULT_HIDDEN_COLUMNS: TCustomerRequirementColumnKey[] = [
  "description_html",
  "acceptance_criteria_html",
  "reviewers",
  "reviewed_at",
  "created_by",
  "created_at",
];

const getStorageKey = (projectId: string) => `customer-requirements-columns-v2__${projectId}`;

const readHiddenColumns = (projectId: string): TCustomerRequirementColumnKey[] => {
  if (typeof window === "undefined") return DEFAULT_HIDDEN_COLUMNS;
  try {
    const raw = window.localStorage.getItem(getStorageKey(projectId));
    const parsed = raw ? JSON.parse(raw) : null;
    if (!Array.isArray(parsed)) return DEFAULT_HIDDEN_COLUMNS;
    return parsed as TCustomerRequirementColumnKey[];
  } catch {
    return DEFAULT_HIDDEN_COLUMNS;
  }
};

/** 列显隐：按项目存 localStorage（存的是隐藏集合）；切视图时整份替换 */
export const useCustomerRequirementColumns = (projectId: string | undefined) => {
  const [hiddenColumns, setHiddenColumns] = useState<TCustomerRequirementColumnKey[]>(() =>
    projectId ? readHiddenColumns(projectId) : DEFAULT_HIDDEN_COLUMNS
  );

  // 切项目时要换成那个项目的偏好
  useEffect(() => {
    if (projectId) setHiddenColumns(readHiddenColumns(projectId));
  }, [projectId]);

  useEffect(() => {
    if (!projectId || typeof window === "undefined") return;
    window.localStorage.setItem(getStorageKey(projectId), JSON.stringify(hiddenColumns));
  }, [hiddenColumns, projectId]);

  const toggleColumn = useCallback(
    (key: TCustomerRequirementColumnKey) =>
      setHiddenColumns((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key])),
    []
  );

  return { hiddenColumns, setHiddenColumns, toggleColumn };
};
