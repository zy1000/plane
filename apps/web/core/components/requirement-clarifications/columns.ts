import { useCallback } from "react";
import { useRequirementColumnPreferences } from "@/components/requirements/use-requirement-column-preferences";
import { CLARIFICATION_FIELD_LABELS } from "./constants";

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
  | "page_section"
  | "linked_requirements"
  | "close_date"
  | "remark";

export const CLARIFICATION_COLUMNS: { key: TClarificationColumnKey; label: string; width: number }[] = [
  { key: "question", label: CLARIFICATION_FIELD_LABELS.question, width: 260 },
  { key: "original_requirement", label: CLARIFICATION_FIELD_LABELS.original_requirement, width: 250 },
  { key: "answer", label: CLARIFICATION_FIELD_LABELS.answer, width: 220 },
  { key: "status", label: CLARIFICATION_FIELD_LABELS.status, width: 118 },
  { key: "assignee", label: CLARIFICATION_FIELD_LABELS.assignee, width: 162 },
  { key: "proposer", label: CLARIFICATION_FIELD_LABELS.proposer, width: 168 },
  { key: "open_date", label: CLARIFICATION_FIELD_LABELS.open_date, width: 166 },
  { key: "product_categories", label: CLARIFICATION_FIELD_LABELS.product_categories, width: 184 },
  { key: "ref_doc", label: CLARIFICATION_FIELD_LABELS.ref_doc, width: 184 },
  { key: "page_section", label: CLARIFICATION_FIELD_LABELS.page_section, width: 152 },
  { key: "linked_requirements", label: CLARIFICATION_FIELD_LABELS.linked_requirements, width: 184 },
  { key: "close_date", label: CLARIFICATION_FIELD_LABELS.close_date, width: 166 },
  { key: "remark", label: CLARIFICATION_FIELD_LABELS.remark, width: 196 },
];

export const DEFAULT_HIDDEN_CLARIFICATION_COLUMNS: TClarificationColumnKey[] = ["remark"];

export const DEFAULT_CLARIFICATION_COLUMN_WIDTHS: Record<string, number> = {
  code: 120,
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
