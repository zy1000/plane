"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  TRequirement,
  TRequirementBulkChanges,
  TRequirementBulkSkippedCounts,
  TRequirementBulkUpdatePayload,
  TRequirementBulkUpdateResponse,
  TRequirementField,
  TRequirementFormRow,
  TRequirementSubformRowTarget,
  TRequirementValue,
} from "@plane/types";
import type { TRequirementSelectionSummary } from "@/services/requirement.service";
import { firstValidationMessage } from "../requirement-error";

const I18N = "requirement_grid.bulk_edit";
const FLASH_DURATION_MS = 1600;

export type TRequirementFlashedCells = {
  ids: Set<string>;
  columns: Set<string>;
  /** 精确到单条子记录的子单元格高亮键：`${requirementId}:${formId}:${subRowId}:${childId}` 或 `${requirementId}:${formId}:*:${childId}` */
  subformCells: Set<string>;
} | null;

export type TSelectedSubformRows = {
  formId: string;
  /** 每个元素格式为 `${requirementId}:${subRowId}` */
  keys: string[];
};

export const buildSubRowSelectionKey = (requirementId: string, subRowId: string) => `${requirementId}:${subRowId}`;

type TUseRequirementBulkEditArgs = {
  requirements: TRequirement[];
  selectedIds: string[];
  onSelectIds: (ids: string[]) => void;
  onClearSelection: () => void;
  customFields?: TRequirementField[];
  onFetchAllIds?: () => Promise<TRequirementSelectionSummary[]>;
  onSelectAllLoaded?: (items: TRequirementSelectionSummary[]) => void;
  onBulkUpdate?: (payload: TRequirementBulkUpdatePayload) => Promise<TRequirementBulkUpdateResponse>;
};

export function useRequirementBulkEdit(args: TUseRequirementBulkEditArgs) {
  const {
    requirements,
    selectedIds,
    onSelectIds,
    onClearSelection,
    customFields,
    onFetchAllIds,
    onSelectAllLoaded,
    onBulkUpdate,
  } = args;
  const { t } = useTranslation();

  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [isSelectingAll, setIsSelectingAll] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingBeyondPageChanges, setPendingBeyondPageChanges] = useState<TRequirementBulkChanges | null>(null);
  const [selectedSubRows, setSelectedSubRows] = useState<TSelectedSubformRows | null>(null);
  const [isConfirmingSubRowDelete, setIsConfirmingSubRowDelete] = useState(false);
  const [flashedCells, setFlashedCells] = useState<TRequirementFlashedCells>(null);

  const seenRowsRef = useRef<Map<string, TRequirement>>(new Map());
  const lastClickedSubKeyRef = useRef<{ formId: string; key: string } | null>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  for (const row of requirements) {
    seenRowsRef.current.set(row.id, row);
  }

  // 勾选整条需求时自动退出子记录选区，避免两套选区混杂
  useEffect(() => {
    if (selectedIds.length > 0 && selectedSubRows !== null) {
      setSelectedSubRows(null);
      setIsConfirmingSubRowDelete(false);
    }
  }, [selectedIds.length, selectedSubRows]);

  const totalSelectionCount = selectedSubRows ? selectedSubRows.keys.length : selectedIds.length;
  useEffect(() => {
    if (totalSelectionCount === 0) {
      setIsPanelOpen(false);
      setPendingBeyondPageChanges(null);
      setIsConfirmingSubRowDelete(false);
    }
  }, [totalSelectionCount]);

  useEffect(
    () => () => {
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    },
    []
  );

  const clearSubRowSelection = useCallback(() => {
    setSelectedSubRows(null);
    lastClickedSubKeyRef.current = null;
    setIsConfirmingSubRowDelete(false);
  }, []);

  const isSubRowSelected = useCallback(
    (formId: string, requirementId: string, subRowId: string) =>
      Boolean(
        selectedSubRows &&
          selectedSubRows.formId === formId &&
          selectedSubRows.keys.includes(buildSubRowSelectionKey(requirementId, subRowId))
      ),
    [selectedSubRows]
  );

  const toggleSubRow = useCallback(
    (
      formId: string,
      requirementId: string,
      subRowId: string,
      orderedPageKeys: string[],
      shiftKey: boolean
    ) => {
      if (selectedIds.length > 0) onClearSelection();
      const targetKey = buildSubRowSelectionKey(requirementId, subRowId);

      setSelectedSubRows((prev) => {
        const baseKeys = prev && prev.formId === formId ? prev.keys : [];
        let nextKeys: string[];

        if (
          shiftKey &&
          lastClickedSubKeyRef.current?.formId === formId &&
          orderedPageKeys.includes(lastClickedSubKeyRef.current.key) &&
          orderedPageKeys.includes(targetKey)
        ) {
          const i1 = orderedPageKeys.indexOf(lastClickedSubKeyRef.current.key);
          const i2 = orderedPageKeys.indexOf(targetKey);
          const [start, end] = i1 < i2 ? [i1, i2] : [i2, i1];
          const range = orderedPageKeys.slice(start, end + 1);
          nextKeys = Array.from(new Set([...baseKeys, ...range]));
        } else if (baseKeys.includes(targetKey)) {
          nextKeys = baseKeys.filter((item) => item !== targetKey);
        } else {
          nextKeys = [...baseKeys, targetKey];
        }

        lastClickedSubKeyRef.current = { formId, key: targetKey };
        return nextKeys.length > 0 ? { formId, keys: nextKeys } : null;
      });
    },
    [onClearSelection, selectedIds.length]
  );

  const toggleAllSubRowsInForm = useCallback(
    (formId: string, pageSelectableKeys: string[]) => {
      if (!pageSelectableKeys.length) return;
      if (selectedIds.length > 0) onClearSelection();
      setSelectedSubRows((prev) => {
        const baseKeys = prev && prev.formId === formId ? prev.keys : [];
        const pageSet = new Set(pageSelectableKeys);
        const allPageSelected = pageSelectableKeys.every((key) => baseKeys.includes(key));
        const nextKeys = allPageSelected
          ? baseKeys.filter((key) => !pageSet.has(key))
          : Array.from(new Set([...baseKeys, ...pageSelectableKeys]));
        return nextKeys.length > 0 ? { formId, keys: nextKeys } : null;
      });
    },
    [onClearSelection, selectedIds.length]
  );

  const activeSubformInfo = useMemo(() => {
    if (!selectedSubRows || !selectedSubRows.keys.length) return null;
    const formField = (customFields ?? []).find(
      (field) => field.id === selectedSubRows.formId && field.field_type === "form"
    );
    if (!formField) return null;

    const byReq = new Map<string, string[]>();
    const resolvedSubRows: TRequirementFormRow[] = [];
    for (const key of selectedSubRows.keys) {
      const [reqId, subRowId] = key.split(":");
      if (!reqId || !subRowId) continue;
      const list = byReq.get(reqId) ?? [];
      list.push(subRowId);
      byReq.set(reqId, list);

      const reqRow = seenRowsRef.current.get(reqId);
      const formRows = reqRow?.data?.[formField.id];
      if (Array.isArray(formRows)) {
        const foundSub = (formRows as TRequirementFormRow[]).find((sr) => sr.id === subRowId);
        if (foundSub) resolvedSubRows.push(foundSub);
      }
    }

    const targets: TRequirementSubformRowTarget[] = Array.from(byReq.entries()).map(
      ([requirement_id, row_ids]) => ({ requirement_id, row_ids })
    );

    return {
      formField,
      selectedCount: selectedSubRows.keys.length,
      touchedRequirementCount: targets.length,
      targets,
      resolvedSubRows,
      rawKeys: selectedSubRows.keys,
    };
  }, [customFields, requirements, selectedSubRows]);

  const knownRows = useMemo(() => {
    if (!selectedIds.length) return [];
    const list: TRequirement[] = [];
    for (const id of selectedIds) {
      const found = seenRowsRef.current.get(id);
      if (!found) return null;
      list.push(found);
    }
    return list;
  }, [requirements, selectedIds]);

  const fieldLabelLookup = useMemo(() => {
    const rootMap = new Map<string, string>();
    const childMap = new Map<string, string>();
    for (const field of customFields ?? []) {
      rootMap.set(field.id, field.name);
      if (field.field_type === "form") {
        for (const child of field.children) {
          childMap.set(`${field.id}:${child.id}`, `${field.name} / ${child.name}`);
          childMap.set(child.id, child.name);
        }
      }
    }
    return { rootMap, childMap };
  }, [customFields]);

  const describeChangedFields = useCallback(
    (changes: TRequirementBulkChanges) => {
      const names: string[] = [];
      if (changes.status !== undefined) names.push(t("requirement_fields.builtin.status"));
      if (changes.priority !== undefined) names.push(t("requirement_fields.builtin.priority"));
      if (changes.assignee_id !== undefined) names.push(t("requirement_fields.builtin.assignee"));
      if (changes.start_date !== undefined) names.push(t("requirement_fields.builtin.start_date"));
      if (changes.target_date !== undefined) names.push(t("requirement_fields.builtin.target_date"));
      if (changes.custom_fields) {
        for (const fieldId of Object.keys(changes.custom_fields)) {
          names.push(fieldLabelLookup.rootMap.get(fieldId) ?? fieldId);
        }
      }
      if (changes.subform_fields) {
        for (const [formId, childChanges] of Object.entries(changes.subform_fields)) {
          for (const childId of Object.keys(childChanges)) {
            names.push(fieldLabelLookup.childMap.get(`${formId}:${childId}`) ?? childId);
          }
        }
      }
      return names.join("、");
    },
    [fieldLabelLookup, t]
  );

  const formatSkippedText = useCallback(
    (skipped: TRequirementBulkSkippedCounts) => {
      const parts: string[] = [];
      if (skipped.in_review > 0) parts.push(t(`${I18N}.skip_in_review`, { count: skipped.in_review }));
      if (skipped.closed > 0) parts.push(t(`${I18N}.skip_closed`, { count: skipped.closed }));
      if (skipped.reference > 0) parts.push(t(`${I18N}.skip_reference`, { count: skipped.reference }));
      if (skipped.date_conflict > 0) parts.push(t(`${I18N}.skip_date_conflict`, { count: skipped.date_conflict }));
      if ((skipped.empty_subform ?? 0) > 0) {
        parts.push(t(`${I18N}.skip_empty_subform`, { count: skipped.empty_subform }));
      }
      return parts.length > 0 ? `（已跳过 ${parts.join("、")}）` : "";
    },
    [t]
  );

  const startFlash = useCallback((nextFlash: NonNullable<TRequirementFlashedCells>) => {
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    setFlashedCells(nextFlash);
    flashTimerRef.current = setTimeout(() => setFlashedCells(null), FLASH_DURATION_MS);
  }, []);

  const handleSelectAll = useCallback(async () => {
    if (!onFetchAllIds || isSelectingAll) return;
    setIsSelectingAll(true);
    try {
      const allItems = await onFetchAllIds();
      if (allItems.length > 0) {
        clearSubRowSelection();
        onSelectAllLoaded?.(allItems);
        onSelectIds(allItems.map((item) => item.id));
      }
    } catch (error) {
      const payload = error as { error?: string; detail?: string } | null;
      setToast({
        type: TOAST_TYPE.ERROR,
        title: t("error"),
        message: payload?.error ?? payload?.detail ?? t("requirement_grid.toast.failed"),
      });
    } finally {
      setIsSelectingAll(false);
    }
  }, [clearSubRowSelection, isSelectingAll, onFetchAllIds, onSelectAllLoaded, onSelectIds, t]);

  const executeApply = useCallback(
    async (changes: TRequirementBulkChanges) => {
      if (!onBulkUpdate || !selectedIds.length) return;
      setIsSubmitting(true);
      try {
        const visibleIds = requirements.map((item) => item.id);
        const response = await onBulkUpdate({
          requirement_ids: selectedIds,
          visible_ids: visibleIds,
          ...changes,
        });

        const fieldsLabel = describeChangedFields(changes);
        const skippedSuffix = formatSkippedText(response.skipped);

        if (response.updated_count > 0) {
          setToast({
            type: TOAST_TYPE.SUCCESS,
            title: t(`${I18N}.toast_updated_title`),
            message: t(`${I18N}.toast_updated_message`, {
              count: response.updated_count,
              fields: fieldsLabel,
              skipped: skippedSuffix,
            }),
          });
        } else {
          setToast({
            type: TOAST_TYPE.WARNING,
            title: t(`${I18N}.toast_updated_title`),
            message: t(`${I18N}.toast_all_skipped`, { skipped: skippedSuffix }),
          });
        }

        setPendingBeyondPageChanges(null);
        setIsPanelOpen(false);
        onClearSelection();

        if (response.updated_ids.length > 0) {
          const cols = new Set<string>();
          const subCells = new Set<string>();
          if (changes.status !== undefined) cols.add("status");
          if (changes.priority !== undefined) cols.add("priority");
          if (changes.assignee_id !== undefined) cols.add("assignee_id");
          if (changes.start_date !== undefined) cols.add("start_date");
          if (changes.target_date !== undefined) cols.add("target_date");
          if (changes.custom_fields) {
            for (const fid of Object.keys(changes.custom_fields)) cols.add(fid);
          }
          if (changes.subform_fields) {
            for (const reqId of response.updated_ids) {
              for (const [formId, childMap] of Object.entries(changes.subform_fields)) {
                for (const childId of Object.keys(childMap)) {
                  subCells.add(`${reqId}:${formId}:*:${childId}`);
                }
              }
            }
          }
          if (
            (changes.custom_fields || changes.subform_fields) &&
            response.updated_rows.some((row) => row.approval_state === "modified")
          ) {
            cols.add("approval");
          }
          startFlash({ ids: new Set(response.updated_ids), columns: cols, subformCells: subCells });
        }
      } catch (error) {
        const payload = error as { error?: string; detail?: string } | null;
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message:
            payload?.error ??
            payload?.detail ??
            firstValidationMessage(error) ??
            t("requirement_grid.toast.failed"),
        });
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      describeChangedFields,
      formatSkippedText,
      onBulkUpdate,
      onClearSelection,
      requirements,
      selectedIds,
      startFlash,
      t,
    ]
  );

  const applySubformRowsUpdate = useCallback(
    async (values: Record<string, TRequirementValue>) => {
      if (!onBulkUpdate || !activeSubformInfo) return;
      setIsSubmitting(true);
      try {
        const visibleIds = requirements.map((item) => item.id);
        const response = await onBulkUpdate({
          visible_ids: visibleIds,
          subform_operation: {
            action: "update",
            form_id: activeSubformInfo.formField.id,
            targets: activeSubformInfo.targets,
            values,
          },
        });

        const childLabels = Object.keys(values)
          .map((cid) => fieldLabelLookup.childMap.get(cid) ?? cid)
          .join("、");
        const skippedSuffix = formatSkippedText(response.skipped);

        setToast({
          type: TOAST_TYPE.SUCCESS,
          title: t(`${I18N}.toast_updated_title`),
          message: t(`${I18N}.toast_subrow_updated`, {
            count: response.updated_subrow_count ?? activeSubformInfo.selectedCount,
            name: activeSubformInfo.formField.name,
            fields: childLabels,
            reqCount: response.updated_count,
            skipped: skippedSuffix,
          }),
        });

        const updatedSet = new Set(response.updated_ids);
        const subCells = new Set<string>();
        for (const rawKey of activeSubformInfo.rawKeys) {
          const [reqId, subRowId] = rawKey.split(":");
          if (!updatedSet.has(reqId)) continue;
          for (const childId of Object.keys(values)) {
            subCells.add(`${reqId}:${activeSubformInfo.formField.id}:${subRowId}:${childId}`);
          }
        }
        const cols = new Set<string>();
        if (response.updated_rows.some((row) => row.approval_state === "modified")) {
          cols.add("approval");
        }

        setIsPanelOpen(false);
        clearSubRowSelection();
        if (updatedSet.size > 0) {
          startFlash({ ids: updatedSet, columns: cols, subformCells: subCells });
        }
      } catch (error) {
        const payload = error as { error?: string; detail?: string } | null;
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message:
            payload?.error ??
            payload?.detail ??
            firstValidationMessage(error) ??
            t("requirement_grid.toast.failed"),
        });
      } finally {
        setIsSubmitting(false);
      }
    },
    [activeSubformInfo, clearSubRowSelection, fieldLabelLookup, formatSkippedText, onBulkUpdate, requirements, startFlash, t]
  );

  const confirmDeleteSelectedSubRows = useCallback(async () => {
    if (!onBulkUpdate || !activeSubformInfo) return;
    setIsSubmitting(true);
    try {
      const visibleIds = requirements.map((item) => item.id);
      const response = await onBulkUpdate({
        visible_ids: visibleIds,
        subform_operation: {
          action: "delete",
          form_id: activeSubformInfo.formField.id,
          targets: activeSubformInfo.targets,
        },
      });

      setToast({
        type: TOAST_TYPE.SUCCESS,
        title: t(`${I18N}.toast_subrow_deleted_title`),
        message: t(`${I18N}.toast_subrow_deleted`, {
          count: response.updated_subrow_count ?? activeSubformInfo.selectedCount,
          name: activeSubformInfo.formField.name,
        }),
      });

      setIsConfirmingSubRowDelete(false);
      setIsPanelOpen(false);
      clearSubRowSelection();

      const cols = new Set<string>();
      if (response.updated_rows.some((row) => row.approval_state === "modified")) {
        cols.add("approval");
      }
      if (response.updated_ids.length > 0 && cols.size > 0) {
        startFlash({ ids: new Set(response.updated_ids), columns: cols, subformCells: new Set() });
      }
    } catch (error) {
      const payload = error as { error?: string; detail?: string } | null;
      setToast({
        type: TOAST_TYPE.ERROR,
        title: t("error"),
        message:
          payload?.error ??
          payload?.detail ??
          firstValidationMessage(error) ??
          t("requirement_grid.toast.failed"),
      });
    } finally {
      setIsSubmitting(false);
    }
  }, [activeSubformInfo, clearSubRowSelection, onBulkUpdate, requirements, startFlash, t]);

  const requestApply = useCallback(
    (changes: TRequirementBulkChanges) => {
      const visibleIdSet = new Set(requirements.map((item) => item.id));
      const hasBeyondPage = selectedIds.some((id) => !visibleIdSet.has(id));
      if (hasBeyondPage) {
        setPendingBeyondPageChanges(changes);
        return;
      }
      void executeApply(changes);
    },
    [executeApply, requirements, selectedIds]
  );

  const confirmBeyondPageApply = useCallback(() => {
    if (!pendingBeyondPageChanges) return;
    void executeApply(pendingBeyondPageChanges);
  }, [executeApply, pendingBeyondPageChanges]);

  const pendingFieldsSummary = useMemo(
    () => (pendingBeyondPageChanges ? describeChangedFields(pendingBeyondPageChanges) : ""),
    [describeChangedFields, pendingBeyondPageChanges]
  );

  const isSubformCellFlashed = useCallback(
    (rowId: string, formId: string, subRowId: string, childId: string) => {
      if (!flashedCells) return false;
      return (
        flashedCells.subformCells.has(`${rowId}:${formId}:${subRowId}:${childId}`) ||
        flashedCells.subformCells.has(`${rowId}:${formId}:*:${childId}`)
      );
    },
    [flashedCells]
  );

  return {
    isPanelOpen,
    setIsPanelOpen,
    togglePanel: () => setIsPanelOpen((open) => !open),
    isSelectingAll,
    handleSelectAll,
    isSubmitting,
    knownRows,
    flashedCells,
    isCellFlashed: (rowId: string, columnKey: string) =>
      Boolean(flashedCells?.ids.has(rowId) && flashedCells.columns.has(columnKey)),
    isSubformCellFlashed,
    requestApply,
    pendingBeyondPageChanges,
    pendingFieldsSummary,
    cancelBeyondPageApply: () => setPendingBeyondPageChanges(null),
    confirmBeyondPageApply,
    // 子表单记录行单独勾选相关
    selectedSubRows,
    activeSubformInfo,
    isSubRowSelected,
    toggleSubRow,
    toggleAllSubRowsInForm,
    clearSubRowSelection,
    applySubformRowsUpdate,
    isConfirmingSubRowDelete,
    requestDeleteSelectedSubRows: () => setIsConfirmingSubRowDelete(true),
    cancelDeleteSelectedSubRows: () => setIsConfirmingSubRowDelete(false),
    confirmDeleteSelectedSubRows,
  };
}
