import { useCallback, useEffect, useState } from "react";

/** 列表里可以显隐的列；勾选、编号、标题固定在最前面，不参与显隐 */
export type TCustomerRequirementColumnKey =
  | "module"
  | "owner"
  | "source"
  | "requirement_type"
  | "priority"
  | "status"
  | "review"
  | "reviewers"
  | "reviewed_at"
  | "created_by"
  | "created_at";

export const CUSTOMER_REQUIREMENT_COLUMNS: { key: TCustomerRequirementColumnKey; label: string; width: number }[] = [
  // 默认显示的这七列加上编号、标题，在 1440 宽的窗口里不用横向滚动
  { key: "module", label: "模块", width: 150 },
  { key: "owner", label: "负责人", width: 110 },
  { key: "source", label: "来源", width: 96 },
  { key: "requirement_type", label: "需求类型", width: 100 },
  { key: "priority", label: "优先级", width: 76 },
  { key: "status", label: "状态", width: 96 },
  { key: "review", label: "评审", width: 88 },
  { key: "reviewers", label: "评审人", width: 160 },
  { key: "reviewed_at", label: "评审时间", width: 152 },
  { key: "created_by", label: "创建人", width: 124 },
  { key: "created_at", label: "创建时间", width: 152 },
];

/** 默认不显示的列，要看在「显示」里打开 */
const DEFAULT_HIDDEN_COLUMNS: TCustomerRequirementColumnKey[] = ["reviewers", "reviewed_at", "created_by", "created_at"];

const getStorageKey = (projectId: string) => `customer-requirements-columns__${projectId}`;

const readHiddenColumns = (projectId: string): TCustomerRequirementColumnKey[] => {
  if (typeof window === "undefined") return DEFAULT_HIDDEN_COLUMNS;
  try {
    const raw = window.localStorage.getItem(getStorageKey(projectId));
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? (parsed as TCustomerRequirementColumnKey[]) : DEFAULT_HIDDEN_COLUMNS;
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
