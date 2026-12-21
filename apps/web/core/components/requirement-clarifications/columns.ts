import { useCallback } from "react";
import { useRequirementColumnPreferences } from "@/components/requirements/use-requirement-column-preferences";

export type TClarificationColumnKey =
  | "question"
  | "original_requirement"
  | "answer"
  | "status"
  | "assignee"
  | "proposer"
  | "open_date"
  | "product_categories"
  | "ref_doc"
  | "linked_requirements"
  | "close_date"
  | "remark";

export const CLARIFICATION_COLUMNS: { key: TClarificationColumnKey; label: string; width: number }[] = [
  { key: "question", label: "问题", width: 240 },
  { key: "original_requirement", label: "原始需求", width: 210 },
  { key: "answer", label: "回复", width: 200 },
  { key: "status", label: "状态", width: 96 },
  { key: "assignee", label: "负责人", width: 112 },
  { key: "proposer", label: "提出人", width: 112 },
  { key: "open_date", label: "提出日期", width: 114 },
  { key: "product_categories", label: "产品类别", width: 176 },
  { key: "ref_doc", label: "参考文档", width: 176 },
  { key: "linked_requirements", label: "关联需求", width: 184 },
  { key: "close_date", label: "关闭日期", width: 114 },
  { key: "remark", label: "备注", width: 180 },
];

export const DEFAULT_HIDDEN_CLARIFICATION_COLUMNS: TClarificationColumnKey[] = ["remark"];

export const DEFAULT_CLARIFICATION_COLUMN_WIDTHS: Record<string, number> = {
  code: 116,
  ...Object.fromEntries(CLARIFICATION_COLUMNS.map((c) => [c.key, c.width])),
};

export const useClarificationColumns = (workspaceSlug: string | undefined) => {
  const { hiddenIds, pinnedIds, setHiddenIds, setPinnedIds } = useRequirementColumnPreferences({
    workspaceSlug,
    scopeKey: "clarification:default",
    defaultHiddenIds: DEFAULT_HIDDEN_CLARIFICATION_COLUMNS,
  });

  const toggleColumn = useCallback(
    (key: string) =>
      setHiddenIds((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key])),
    [setHiddenIds]
  );

  return { hiddenColumns: hiddenIds, setHiddenColumns: setHiddenIds, toggleColumn, pinnedIds, setPinnedIds };
};
