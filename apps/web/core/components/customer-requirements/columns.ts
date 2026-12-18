import { useCallback } from "react";
import {
  REQUIREMENT_GRID_COLUMN_WIDTH,
  REQUIREMENT_GRID_DESCRIPTION_COLUMN_WIDTH,
} from "@/components/requirements/requirement-grid-shared";
import { useRequirementColumnPreferences } from "@/components/requirements/use-requirement-column-preferences";

/**
 * 列表里可以显隐的列 ID：
 * - 内置列 key（含 code / module / title / description_html / acceptance_criteria_html / status / review / ...）
 * - 自定义根字段 UUID，或子表单子字段 UUID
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

const getLegacyStorageKey = (projectId: string) => `customer-requirements-columns-v2__${projectId}`;

/** 列显隐与左侧固定偏好：按工作区用户属性持久记忆，切视图时整份替换 */
export const useCustomerRequirementColumns = (
  workspaceSlug: string | undefined,
  projectId: string | undefined
) => {
  const { hiddenIds, pinnedIds, setHiddenIds, setPinnedIds } = useRequirementColumnPreferences({
    workspaceSlug,
    scopeKey: "customer:default",
    defaultHiddenIds: DEFAULT_HIDDEN_COLUMNS,
    legacyHiddenStorageKey: projectId ? getLegacyStorageKey(projectId) : null,
  });

  const toggleColumn = useCallback(
    (key: TCustomerRequirementColumnKey) =>
      setHiddenIds((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key])),
    [setHiddenIds]
  );

  return { hiddenColumns: hiddenIds, setHiddenColumns: setHiddenIds, toggleColumn, pinnedIds, setPinnedIds };
};
