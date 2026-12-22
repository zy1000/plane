"use client";

import { useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { useOutsideClickDetector } from "@plane/hooks";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import type {
  TRequirement,
  TRequirementBuiltinFieldConfig,
  TRequirementBulkChanges,
  TRequirementCloseReasonDetail,
  TRequirementData,
  TRequirementField,
  TRequirementFormRow,
  TRequirementItemStatus,
  TRequirementPriority,
  TRequirementValue,
} from "@plane/types";
import { REQUIREMENT_PRIORITIES, REQUIREMENT_STATUSES } from "@plane/types";
import { CustomSelect } from "@plane/ui";
import { cn, getDate, renderFormattedPayloadDate } from "@plane/utils";
import { BulkEditFieldRow, BulkEditFieldShell } from "@/components/common/bulk-edit-field";
import { DateDropdown } from "@/components/dropdowns/date";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { resolveBuiltinColumns } from "../requirement-builtin-layout";
import { RequirementListPriority } from "../requirement-list-cells";
import { getRequirementSelectMode, getRequirementSelectOptions } from "../requirement-select";
import {
  CUSTOMER_REQUIREMENT_STATUSES,
  getRequirementStatusStyle,
  isRequirementClosed,
} from "../requirement-status-cell";

const I18N = "requirement_grid.bulk_edit";
const LABEL_CLASS = "w-[88px] truncate";

export const BULK_EDITABLE_CUSTOM_FIELD_TYPES = new Set(["text", "member", "select", "boolean"]);

export const getBulkEditableCustomFields = (fields?: TRequirementField[]): TRequirementField[] =>
  (fields ?? []).filter((field) => field.is_active && BULK_EDITABLE_CUSTOM_FIELD_TYPES.has(field.field_type));

export type TEditableSubformGroup = {
  formField: TRequirementField;
  children: TRequirementField[];
};

export const getBulkEditableSubformGroups = (fields?: TRequirementField[]): TEditableSubformGroup[] =>
  (fields ?? [])
    .filter((field) => field.is_active && field.field_type === "form")
    .map((formField) => ({
      formField,
      children: getBulkEditableCustomFields(formField.children),
    }))
    .filter((group) => group.children.length > 0);

type TNullableString = string | null | undefined;
type TCustomDraftMap = Record<string, TRequirementValue | undefined>;
type TSubformDraftMap = Record<string, TCustomDraftMap>;

const ClearButton = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button
    type="button"
    className="mr-2 shrink-0 rounded px-1.5 py-0.5 text-11 text-tertiary hover:bg-layer-transparent-hover hover:text-secondary"
    onClick={onClick}
  >
    {label}
  </button>
);

const ClearedValue = ({ children }: { children: ReactNode }) => (
  <span className="flex-1 truncate px-3 text-13 text-primary">{children}</span>
);

const MultiSelectFieldControl = ({
  field,
  value,
  knownDataItems,
  keepText,
  clearText,
  clearedText,
  resetLabel,
  formatCurrentCount,
  onChange,
}: {
  field: TRequirementField;
  /** undefined = 保持不变；null = 清空为空数组；string[] = 整组替换 */
  value: string[] | null | undefined;
  knownDataItems: TRequirementData[] | null;
  keepText: string;
  clearText: string;
  clearedText: string;
  resetLabel: string;
  formatCurrentCount: (count: number) => string;
  onChange: (next: string[] | null | undefined) => void;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  useOutsideClickDetector(containerRef, () => setIsOpen(false));

  const options = useMemo(() => getRequirementSelectOptions(field), [field]);
  const isSet = value !== undefined;
  const isCleared = value === null;
  const selectedIds = Array.isArray(value) ? value : [];

  const summary = useMemo(() => {
    if (!selectedIds.length) return "";
    const labelById = new Map(options.map((opt) => [opt.id, opt.label]));
    return selectedIds.map((id) => labelById.get(id) ?? id).join("、");
  }, [options, selectedIds]);

  const countOption = (optionId: string) => {
    if (!knownDataItems) return 0;
    return knownDataItems.filter((dataObj) => {
      const raw = dataObj?.[field.id];
      return Array.isArray(raw) && raw.includes(optionId);
    }).length;
  };

  const toggleOption = (optionId: string) => {
    const next = selectedIds.includes(optionId)
      ? selectedIds.filter((id) => id !== optionId)
      : [...selectedIds, optionId];
    onChange(next.length > 0 ? next : undefined);
  };

  return (
    <div ref={containerRef} className="relative min-w-0 flex-1">
      <BulkEditFieldShell
        isSet={isSet}
        onReset={() => {
          onChange(undefined);
          setIsOpen(false);
        }}
        resetLabel={resetLabel}
      >
        {isCleared ? (
          <ClearedValue>{clearedText}</ClearedValue>
        ) : (
          <button
            type="button"
            className="flex h-full min-w-0 flex-1 items-center gap-2 px-3 text-left text-13"
            onClick={() => setIsOpen((prev) => !prev)}
            aria-expanded={isOpen}
          >
            <span className={cn("truncate", summary ? "text-primary" : "text-placeholder")}>
              {summary || keepText}
            </span>
            {!isSet && (
              <ChevronDown
                className={cn("ml-auto size-3.5 shrink-0 text-placeholder transition-transform", isOpen && "rotate-180")}
              />
            )}
          </button>
        )}
        {!isSet && !field.is_required && <ClearButton label={clearText} onClick={() => onChange(null)} />}
      </BulkEditFieldShell>

      {isOpen && (
        <div className="absolute right-0 bottom-full left-0 z-[50] mb-1 max-h-52 overflow-y-auto rounded-md border border-subtle bg-surface-1 p-1 shadow-overlay-200">
          {options.map((option) => {
            const checked = selectedIds.includes(option.id);
            const current = countOption(option.id);
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => toggleOption(option.id)}
                className={cn(
                  "flex min-h-8 w-full items-center gap-2 rounded px-2 py-1 text-left text-13 text-primary hover:bg-layer-transparent-hover",
                  checked && "bg-accent-subtle text-accent-primary"
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "flex size-3.5 shrink-0 items-center justify-center rounded-sm border",
                    checked ? "border-accent-primary bg-accent-primary text-on-color" : "border-strong bg-surface-1"
                  )}
                >
                  {checked && <Check className="size-2.5" strokeWidth={3} />}
                </span>
                <span className="truncate">{option.label}</span>
                {current > 0 && (
                  <span className="ml-auto shrink-0 text-11 text-tertiary">{formatCurrentCount(current)}</span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export type TSubformRowBulkMode = {
  formField: TRequirementField;
  selectedSubRows: TRequirementFormRow[];
  touchedRequirementCount: number;
  onApplySubRows: (values: Record<string, TRequirementValue>) => void;
};

export type TRequirementBulkEditPanelProps = {
  entityKind: "product" | "project_customer" | "library";
  selectedCount: number;
  /** 选中项均在已加载缓存中时传入，用于展示当前值分布与只读行提示；跨页全选未加载全时传 null */
  knownRows: TRequirement[] | null;
  builtinLayout?: TRequirementBuiltinFieldConfig[] | null;
  typeName?: string;
  customFields?: TRequirementField[];
  /** 仅项目客户需求传入：批量修改状态为「已关闭」时必填关闭原因 */
  closeReasons?: TRequirementCloseReasonDetail[];
  /** 传入时切换为「按子表单记录行单独勾选」精准批量修改模式 */
  subformRowMode?: TSubformRowBulkMode;
  submitting: boolean;
  onCancel: () => void;
  onApply: (changes: TRequirementBulkChanges) => void;
};

export function RequirementBulkEditPanel(props: TRequirementBulkEditPanelProps) {
  const {
    entityKind,
    selectedCount,
    knownRows,
    builtinLayout = null,
    typeName,
    customFields,
    closeReasons = [],
    subformRowMode,
    submitting,
    onCancel,
    onApply,
  } = props;
  const { t } = useTranslation();
  const isCustomerScope = entityKind === "project_customer";

  const [status, setStatus] = useState<TRequirementItemStatus | undefined>(undefined);
  const [closeReasonId, setCloseReasonId] = useState<string>("");
  const [closeReasonNote, setCloseReasonNote] = useState<string>("");
  const [priority, setPriority] = useState<TRequirementPriority | undefined>(undefined);
  const [assigneeId, setAssigneeId] = useState<TNullableString>(undefined);
  const [startDate, setStartDate] = useState<TNullableString>(undefined);
  const [targetDate, setTargetDate] = useState<TNullableString>(undefined);
  const [customDraft, setCustomDraft] = useState<TCustomDraftMap>({});
  const [subformDraft, setSubformDraft] = useState<TSubformDraftMap>({});

  const keepText = t(`${I18N}.keep_unchanged`);
  const resetLabel = t(`${I18N}.reset`);
  const setNoneText = t(`${I18N}.set_none`);
  const clearText = t(`${I18N}.clear`);
  const clearedText = t(`${I18N}.cleared_value`);
  const availableStatuses = isCustomerScope ? CUSTOMER_REQUIREMENT_STATUSES : REQUIREMENT_STATUSES;
  const needsCloseReason = isCustomerScope && status === "closed";

  const visibleBuiltinKeys = useMemo(() => {
    if (entityKind === "product" || entityKind === "project_customer") {
      return new Set(["status", "priority", "assignee_id", "start_date", "target_date"]);
    }
    const resolved = resolveBuiltinColumns("library", builtinLayout);
    return new Set(resolved.map((entry) => entry.key));
  }, [builtinLayout, entityKind]);

  const editableCustomFields = useMemo(() => getBulkEditableCustomFields(customFields), [customFields]);
  const editableSubformGroups = useMemo(() => getBulkEditableSubformGroups(customFields), [customFields]);
  const subformRowChildren = useMemo(
    () => (subformRowMode ? getBulkEditableCustomFields(subformRowMode.formField.children) : []),
    [subformRowMode]
  );

  const setCustomField = (fieldId: string, nextValue: TRequirementValue | undefined) => {
    setCustomDraft((prev) => {
      const next = { ...prev };
      if (nextValue === undefined) delete next[fieldId];
      else next[fieldId] = nextValue;
      return next;
    });
  };

  const setSubformChildField = (formId: string, childId: string, nextValue: TRequirementValue | undefined) => {
    setSubformDraft((prev) => {
      const currentForm = { ...(prev[formId] ?? {}) };
      if (nextValue === undefined) delete currentForm[childId];
      else currentForm[childId] = nextValue;
      const next = { ...prev };
      if (Object.keys(currentForm).length === 0) delete next[formId];
      else next[formId] = currentForm;
      return next;
    });
  };

  const normalizeDraftLeafValue = (field: TRequirementField, draftVal: TRequirementValue): TRequirementValue => {
    if (field.field_type === "select" && getRequirementSelectMode(field) === "multiple" && draftVal === null) {
      return [];
    }
    return draftVal;
  };

  const activeBuiltinValues = [
    visibleBuiltinKeys.has("status") ? status : undefined,
    visibleBuiltinKeys.has("priority") ? priority : undefined,
    visibleBuiltinKeys.has("assignee_id") ? assigneeId : undefined,
    visibleBuiltinKeys.has("start_date") ? startDate : undefined,
    visibleBuiltinKeys.has("target_date") ? targetDate : undefined,
  ];
  const activeCustomFieldIds = editableCustomFields
    .map((field) => field.id)
    .filter((id) => customDraft[id] !== undefined);
  const activeSubformChildCount = editableSubformGroups.reduce((sum, group) => {
    const formMap = subformDraft[group.formField.id] ?? {};
    return sum + group.children.filter((child) => formMap[child.id] !== undefined).length;
  }, 0);

  const subformRowActiveChildren = subformRowMode
    ? subformRowChildren.filter((child) => (subformDraft[subformRowMode.formField.id] ?? {})[child.id] !== undefined)
    : [];

  const changedCount = subformRowMode
    ? subformRowActiveChildren.length
    : activeBuiltinValues.filter((val) => val !== undefined).length +
      activeCustomFieldIds.length +
      activeSubformChildCount;

  const readonlyHint = useMemo(() => {
    if (subformRowMode) {
      return t(`${I18N}.subrow_req_scope`, { count: subformRowMode.touchedRequirementCount });
    }
    if ((entityKind !== "product" && entityKind !== "project_customer") || !knownRows?.length) return null;
    const refCount = knownRows.filter((row) => row.is_reference).length;
    const reviewCount = knownRows.filter((row) => !row.is_reference && row.is_locked).length;
    const isReopening = status !== undefined && status !== "closed";
    const closedCount = isReopening
      ? 0
      : knownRows.filter((row) => !row.is_reference && !row.is_locked && isRequirementClosed(row)).length;
    const parts: string[] = [];
    if (reviewCount > 0) parts.push(t(`${I18N}.skip_in_review`, { count: reviewCount }));
    if (closedCount > 0) parts.push(t(`${I18N}.skip_closed`, { count: closedCount }));
    if (refCount > 0) parts.push(t(`${I18N}.skip_reference`, { count: refCount }));
    return parts.length > 0 ? t(`${I18N}.has_readonly_hint`, { items: parts.join("、") }) : null;
  }, [entityKind, knownRows, status, subformRowMode, t]);

  const handleApply = () => {
    if (changedCount === 0) return;

    if (subformRowMode) {
      const formMap = subformDraft[subformRowMode.formField.id] ?? {};
      const values: Record<string, TRequirementValue> = {};
      for (const child of subformRowChildren) {
        const draftVal = formMap[child.id];
        if (draftVal === undefined) continue;
        values[child.id] = normalizeDraftLeafValue(child, draftVal);
      }
      subformRowMode.onApplySubRows(values);
      return;
    }

    const changes: TRequirementBulkChanges = {};
    if (visibleBuiltinKeys.has("status") && status !== undefined) {
      changes.status = status;
      if (needsCloseReason) {
        if (!closeReasonId) return;
        changes.close_reason_id = closeReasonId;
        if (closeReasonNote.trim()) changes.close_reason_note = closeReasonNote.trim();
      }
    }
    if (visibleBuiltinKeys.has("priority") && priority !== undefined) changes.priority = priority;
    if (visibleBuiltinKeys.has("assignee_id") && assigneeId !== undefined) changes.assignee_id = assigneeId;
    if (visibleBuiltinKeys.has("start_date") && startDate !== undefined) changes.start_date = startDate;
    if (visibleBuiltinKeys.has("target_date") && targetDate !== undefined) changes.target_date = targetDate;

    if (activeCustomFieldIds.length > 0) {
      const customChanges: Record<string, TRequirementValue> = {};
      for (const field of editableCustomFields) {
        const draftVal = customDraft[field.id];
        if (draftVal === undefined) continue;
        customChanges[field.id] = normalizeDraftLeafValue(field, draftVal);
      }
      changes.custom_fields = customChanges;
    }

    if (activeSubformChildCount > 0) {
      const subformsPayload: Record<string, Record<string, TRequirementValue>> = {};
      for (const group of editableSubformGroups) {
        const formMap = subformDraft[group.formField.id] ?? {};
        const childChanges: Record<string, TRequirementValue> = {};
        for (const child of group.children) {
          const draftVal = formMap[child.id];
          if (draftVal === undefined) continue;
          childChanges[child.id] = normalizeDraftLeafValue(child, draftVal);
        }
        if (Object.keys(childChanges).length > 0) {
          subformsPayload[group.formField.id] = childChanges;
        }
      }
      if (Object.keys(subformsPayload).length > 0) {
        changes.subform_fields = subformsPayload;
      }
    }

    onApply(changes);
  };

  const countBuiltinValue = (key: "status" | "priority", val: string) =>
    knownRows ? knownRows.filter((row) => row[key] === val).length : 0;

  const renderMemberField = (
    label: string,
    value: TNullableString,
    isRequired: boolean,
    onChange: (next: TNullableString) => void
  ) => (
    <BulkEditFieldShell isSet={value !== undefined} onReset={() => onChange(undefined)} resetLabel={resetLabel}>
      {value === null ? (
        <ClearedValue>{t(`${I18N}.unassigned_member`, { label })}</ClearedValue>
      ) : (
        <MemberDropdown
          multiple={false}
          value={value ?? null}
          onChange={(next) => onChange(next ?? undefined)}
          placeholder={keepText}
          className="h-full min-w-0 flex-1"
          buttonContainerClassName="h-full w-full text-left"
          buttonVariant="transparent-with-text"
          buttonClassName={cn(
            "h-full w-full justify-start rounded-none px-3 text-13 hover:bg-transparent",
            value ? "text-primary" : "text-placeholder"
          )}
          dropdownArrow={false}
          showUserDetails
          placement="top-start"
          optionsClassName="z-[50]"
        />
      )}
      {value === undefined && !isRequired && <ClearButton label={setNoneText} onClick={() => onChange(null)} />}
    </BulkEditFieldShell>
  );

  const renderDateField = (
    value: TNullableString,
    onChange: (next: TNullableString) => void,
    bounds: { minDate?: TNullableString; maxDate?: TNullableString }
  ) => (
    <BulkEditFieldShell isSet={value !== undefined} onReset={() => onChange(undefined)} resetLabel={resetLabel}>
      {value === null ? (
        <ClearedValue>{t(`${I18N}.clear_date`)}</ClearedValue>
      ) : (
        <DateDropdown
          value={value ?? null}
          minDate={getDate(bounds.minDate ?? undefined)}
          maxDate={getDate(bounds.maxDate ?? undefined)}
          onChange={(next) => onChange(next ? renderFormattedPayloadDate(next) : undefined)}
          placeholder={keepText}
          className="h-full min-w-0 flex-1"
          buttonContainerClassName="h-full w-full text-left"
          buttonVariant="transparent-with-text"
          buttonClassName={cn(
            "h-full w-full justify-start rounded-none px-3 text-13 hover:bg-transparent",
            value ? "text-primary" : "text-placeholder"
          )}
          placement="top-start"
          optionsClassName="z-[50]"
          hideIcon
          isClearable={false}
        />
      )}
      {value === undefined && <ClearButton label={clearText} onClick={() => onChange(null)} />}
    </BulkEditFieldShell>
  );

  /** 根自定义字段与子表单子字段共用的单行控件渲染器 */
  const renderCustomLeafRow = (
    field: TRequirementField,
    rawVal: TRequirementValue | undefined,
    knownDataItems: TRequirementData[] | null,
    onChange: (next: TRequirementValue | undefined) => void
  ) => {
    const countScalar = (val: string | boolean) =>
      knownDataItems ? knownDataItems.filter((dataObj) => dataObj?.[field.id] === val).length : 0;

    if (field.field_type === "member") {
      return (
        <BulkEditFieldRow key={field.id} label={field.name} labelClassName={LABEL_CLASS}>
          {renderMemberField(field.name, rawVal as TNullableString, field.is_required, onChange)}
        </BulkEditFieldRow>
      );
    }

    if (field.field_type === "boolean") {
      const boolStr = rawVal === true ? "true" : rawVal === false ? "false" : undefined;
      const isSet = rawVal !== undefined;
      const isCleared = rawVal === null;
      return (
        <BulkEditFieldRow key={field.id} label={field.name} labelClassName={LABEL_CLASS}>
          <BulkEditFieldShell isSet={isSet} onReset={() => onChange(undefined)} resetLabel={resetLabel}>
            {isCleared ? (
              <ClearedValue>{clearedText}</ClearedValue>
            ) : (
              <CustomSelect
                value={boolStr}
                onChange={(next: "true" | "false") => onChange(next === "true")}
                className="h-full min-w-0 flex-1"
                customButtonClassName="h-full w-full !justify-start !rounded-none !bg-transparent px-3 text-13 focus:outline-none"
                optionsClassName="z-[50] min-w-56"
                placement="top-start"
                customButton={
                  <span className="flex w-full min-w-0 items-center gap-2">
                    {boolStr ? (
                      <span className="truncate text-primary">
                        {t(boolStr === "true" ? "requirement_grid.data.yes" : "requirement_grid.data.no")}
                      </span>
                    ) : (
                      <span className="truncate text-placeholder">{keepText}</span>
                    )}
                    {!isSet && <ChevronDown className="ml-auto size-3.5 shrink-0 text-placeholder" />}
                  </span>
                }
              >
                {([true, false] as const).map((boolOpt) => {
                  const current = countScalar(boolOpt);
                  return (
                    <CustomSelect.Option key={String(boolOpt)} value={String(boolOpt)} className="text-13">
                      <span className="flex w-full items-center gap-2">
                        <span>{t(boolOpt ? "requirement_grid.data.yes" : "requirement_grid.data.no")}</span>
                        {current > 0 && (
                          <span className="ml-auto text-11 text-tertiary">
                            {t(`${I18N}.current_count`, { count: current })}
                          </span>
                        )}
                      </span>
                    </CustomSelect.Option>
                  );
                })}
              </CustomSelect>
            )}
            {!isSet && !field.is_required && <ClearButton label={clearText} onClick={() => onChange(null)} />}
          </BulkEditFieldShell>
        </BulkEditFieldRow>
      );
    }

    if (field.field_type === "select") {
      if (getRequirementSelectMode(field) === "multiple") {
        return (
          <BulkEditFieldRow key={field.id} label={field.name} labelClassName={LABEL_CLASS}>
            <MultiSelectFieldControl
              field={field}
              value={rawVal as string[] | null | undefined}
              knownDataItems={knownDataItems}
              keepText={keepText}
              clearText={clearText}
              clearedText={clearedText}
              resetLabel={resetLabel}
              formatCurrentCount={(count) => t(`${I18N}.current_count`, { count })}
              onChange={onChange}
            />
          </BulkEditFieldRow>
        );
      }

      const options = getRequirementSelectOptions(field);
      const isSet = rawVal !== undefined;
      const isCleared = rawVal === null;
      const selectedOpt = options.find((opt) => opt.id === rawVal);

      return (
        <BulkEditFieldRow key={field.id} label={field.name} labelClassName={LABEL_CLASS}>
          <BulkEditFieldShell isSet={isSet} onReset={() => onChange(undefined)} resetLabel={resetLabel}>
            {isCleared ? (
              <ClearedValue>{clearedText}</ClearedValue>
            ) : (
              <CustomSelect
                value={typeof rawVal === "string" ? rawVal : undefined}
                onChange={(next: string) => onChange(next)}
                className="h-full min-w-0 flex-1"
                customButtonClassName="h-full w-full !justify-start !rounded-none !bg-transparent px-3 text-13 focus:outline-none"
                optionsClassName="z-[50] min-w-56"
                placement="top-start"
                customButton={
                  <span className="flex w-full min-w-0 items-center gap-2">
                    {selectedOpt ? (
                      <span className="truncate text-primary">{selectedOpt.label}</span>
                    ) : (
                      <span className="truncate text-placeholder">{keepText}</span>
                    )}
                    {!isSet && <ChevronDown className="ml-auto size-3.5 shrink-0 text-placeholder" />}
                  </span>
                }
              >
                {options.map((opt) => {
                  const current = countScalar(opt.id);
                  return (
                    <CustomSelect.Option key={opt.id} value={opt.id} className="text-13">
                      <span className="flex w-full items-center gap-2">
                        <span className="truncate">{opt.label}</span>
                        {current > 0 && (
                          <span className="ml-auto text-11 text-tertiary">
                            {t(`${I18N}.current_count`, { count: current })}
                          </span>
                        )}
                      </span>
                    </CustomSelect.Option>
                  );
                })}
              </CustomSelect>
            )}
            {!isSet && !field.is_required && <ClearButton label={clearText} onClick={() => onChange(null)} />}
          </BulkEditFieldShell>
        </BulkEditFieldRow>
      );
    }

    const isSet = rawVal !== undefined;
    const isCleared = rawVal === null;
    return (
      <BulkEditFieldRow key={field.id} label={field.name} labelClassName={LABEL_CLASS}>
        <BulkEditFieldShell isSet={isSet} onReset={() => onChange(undefined)} resetLabel={resetLabel}>
          {isCleared ? (
            <ClearedValue>{clearedText}</ClearedValue>
          ) : (
            <input
              type="text"
              value={typeof rawVal === "string" ? rawVal : ""}
              onChange={(event) => onChange(event.target.value === "" ? undefined : event.target.value)}
              placeholder={keepText}
              className="h-full min-w-0 flex-1 bg-transparent px-3 text-13 text-primary outline-none placeholder:text-placeholder"
            />
          )}
          {!isSet && !field.is_required && <ClearButton label={clearText} onClick={() => onChange(null)} />}
        </BulkEditFieldShell>
      </BulkEditFieldRow>
    );
  };

  const renderStatusPill = (itemStatus: TRequirementItemStatus) => {
    const style = getRequirementStatusStyle(itemStatus);
    return (
      <span className={cn("inline-flex h-5 items-center gap-[5px] rounded px-1.5 text-12 font-medium", style.pill)}>
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
        <span>{t(`requirement_fields.statuses.${itemStatus}`)}</span>
      </span>
    );
  };

  const knownRootDataItems = useMemo(() => (knownRows ? knownRows.map((row) => row.data ?? {}) : null), [knownRows]);

  if (subformRowMode) {
    const formId = subformRowMode.formField.id;
    const formMap = subformDraft[formId] ?? {};
    const subRowDataItems = subformRowMode.selectedSubRows.map((sr) => sr.values ?? {});
    return (
      <div
        className="w-[424px] max-w-[calc(100vw-2rem)] rounded-lg border border-subtle bg-surface-1 shadow-overlay-200"
        role="dialog"
        aria-label={t(`${I18N}.action`)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onCancel();
        }}
      >
        <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-2">
          <span className="truncate text-body-sm-medium text-primary">
            {t(`${I18N}.subrow_panel_title`, {
              count: selectedCount,
              name: subformRowMode.formField.name,
            })}
          </span>
          {readonlyHint && (
            <span className="shrink-0 rounded bg-layer-1 px-2 py-0.5 text-11 text-tertiary">{readonlyHint}</span>
          )}
        </div>

        <div className="flex max-h-[min(460px,calc(100vh-240px))] flex-col gap-2 overflow-y-auto px-4 py-1">
          {subformRowChildren.map((child) =>
            renderCustomLeafRow(child, formMap[child.id], subRowDataItems, (next) =>
              setSubformChildField(formId, child.id, next)
            )
          )}
        </div>

        <div className="mt-2 flex items-center gap-2 border-t border-subtle px-4 py-3">
          <span className="mr-auto text-11 text-tertiary">
            {changedCount > 0 ? t(`${I18N}.changed_count`, { count: changedCount }) : ""}
          </span>
          <Button variant="secondary" size="lg" onClick={onCancel} disabled={submitting}>
            {t("cancel")}
          </Button>
          <Button variant="primary" size="lg" onClick={handleApply} disabled={changedCount === 0} loading={submitting}>
            {t(`${I18N}.subrow_apply`, { count: selectedCount })}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="w-[432px] max-w-[calc(100vw-2rem)] rounded-lg border border-subtle bg-surface-1 shadow-overlay-200"
      role="dialog"
      aria-label={t(`${I18N}.action`)}
      onKeyDown={(event) => {
        if (event.key === "Escape") onCancel();
      }}
    >
      <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-2">
        <span className="text-body-sm-medium text-primary">{t(`${I18N}.panel_title`, { count: selectedCount })}</span>
        {readonlyHint && (
          <span className="shrink-0 rounded bg-layer-1 px-2 py-0.5 text-11 text-tertiary">{readonlyHint}</span>
        )}
      </div>

      <div className="flex max-h-[min(520px,calc(100vh-230px))] flex-col gap-2 overflow-y-auto px-4 py-1">
        {visibleBuiltinKeys.has("status") && (
          <BulkEditFieldRow label={t("requirement_fields.builtin.status")} labelClassName={LABEL_CLASS}>
            <BulkEditFieldShell
              isSet={status !== undefined}
              onReset={() => {
                setStatus(undefined);
                setCloseReasonId("");
                setCloseReasonNote("");
              }}
              resetLabel={resetLabel}
            >
              <CustomSelect
                value={status}
                onChange={(next: TRequirementItemStatus) => {
                  setStatus(next);
                  if (next !== "closed") {
                    setCloseReasonId("");
                    setCloseReasonNote("");
                  }
                }}
                className="h-full min-w-0 flex-1"
                customButtonClassName="h-full w-full !justify-start !rounded-none !bg-transparent px-3 text-13 focus:outline-none"
                optionsClassName="z-[50] min-w-56"
                placement="top-start"
                customButton={
                  <span className="flex w-full min-w-0 items-center gap-2">
                    {status ? renderStatusPill(status) : <span className="truncate text-placeholder">{keepText}</span>}
                    {status === undefined && <ChevronDown className="ml-auto size-3.5 shrink-0 text-placeholder" />}
                  </span>
                }
              >
                {availableStatuses.map((opt) => {
                  const current = countBuiltinValue("status", opt);
                  return (
                    <CustomSelect.Option key={opt} value={opt} className="text-13">
                      <span className="flex w-full items-center gap-2">
                        {renderStatusPill(opt)}
                        {current > 0 && (
                          <span className="ml-auto text-11 text-tertiary">
                            {t(`${I18N}.current_count`, { count: current })}
                          </span>
                        )}
                      </span>
                    </CustomSelect.Option>
                  );
                })}
              </CustomSelect>
            </BulkEditFieldShell>
          </BulkEditFieldRow>
        )}

        {needsCloseReason && (
          <>
            <BulkEditFieldRow
              label={
                <span>
                  关闭原因<span className="ml-0.5 text-danger-primary">*</span>
                </span>
              }
              labelClassName={LABEL_CLASS}
            >
              <BulkEditFieldShell
                isSet={Boolean(closeReasonId)}
                onReset={() => setCloseReasonId("")}
                resetLabel={resetLabel}
              >
                <CustomSelect
                  value={closeReasonId || undefined}
                  onChange={(next: string) => setCloseReasonId(next)}
                  className="h-full min-w-0 flex-1"
                  customButtonClassName="h-full w-full !justify-start !rounded-none !bg-transparent px-3 text-13 focus:outline-none"
                  optionsClassName="z-[50] min-w-56"
                  placement="top-start"
                  customButton={
                    <span className="flex w-full min-w-0 items-center gap-2">
                      {closeReasonId ? (
                        <span className="truncate text-primary">
                          {closeReasons.find((item) => item.id === closeReasonId)?.label ?? closeReasonId}
                        </span>
                      ) : (
                        <span className="truncate text-placeholder">请选择关闭原因</span>
                      )}
                      {!closeReasonId && <ChevronDown className="ml-auto size-3.5 shrink-0 text-placeholder" />}
                    </span>
                  }
                >
                  {closeReasons.map((reason) => (
                    <CustomSelect.Option key={reason.id} value={reason.id} className="text-13">
                      <span className="truncate">{reason.label}</span>
                    </CustomSelect.Option>
                  ))}
                </CustomSelect>
              </BulkEditFieldShell>
            </BulkEditFieldRow>
            <BulkEditFieldRow label="关闭说明" labelClassName={LABEL_CLASS}>
              <BulkEditFieldShell
                isSet={Boolean(closeReasonNote.trim())}
                onReset={() => setCloseReasonNote("")}
                resetLabel={resetLabel}
              >
                <input
                  type="text"
                  value={closeReasonNote}
                  onChange={(event) => setCloseReasonNote(event.target.value)}
                  placeholder="补充关闭说明"
                  className="h-full min-w-0 flex-1 bg-transparent px-3 text-13 text-primary outline-none placeholder:text-placeholder"
                />
              </BulkEditFieldShell>
            </BulkEditFieldRow>
          </>
        )}

        {visibleBuiltinKeys.has("priority") && (
          <BulkEditFieldRow label={t("requirement_fields.builtin.priority")} labelClassName={LABEL_CLASS}>
            <BulkEditFieldShell
              isSet={priority !== undefined}
              onReset={() => setPriority(undefined)}
              resetLabel={resetLabel}
            >
              <CustomSelect
                value={priority}
                onChange={(next: TRequirementPriority) => setPriority(next)}
                className="h-full min-w-0 flex-1"
                customButtonClassName="h-full w-full !justify-start !rounded-none !bg-transparent px-3 text-13 focus:outline-none"
                optionsClassName="z-[50] min-w-56"
                placement="top-start"
                customButton={
                  <span className="flex w-full min-w-0 items-center gap-2">
                    {priority ? (
                      <RequirementListPriority priority={priority} />
                    ) : (
                      <span className="truncate text-placeholder">{keepText}</span>
                    )}
                    {priority === undefined && <ChevronDown className="ml-auto size-3.5 shrink-0 text-placeholder" />}
                  </span>
                }
              >
                {REQUIREMENT_PRIORITIES.map((opt) => {
                  const current = countBuiltinValue("priority", opt);
                  return (
                    <CustomSelect.Option key={opt} value={opt} className="text-13">
                      <span className="flex w-full items-center gap-2">
                        <RequirementListPriority priority={opt} />
                        {current > 0 && (
                          <span className="ml-auto text-11 text-tertiary">
                            {t(`${I18N}.current_count`, { count: current })}
                          </span>
                        )}
                      </span>
                    </CustomSelect.Option>
                  );
                })}
              </CustomSelect>
            </BulkEditFieldShell>
          </BulkEditFieldRow>
        )}

        {visibleBuiltinKeys.has("assignee_id") && (
          <BulkEditFieldRow label={t("requirement_fields.builtin.assignee")} labelClassName={LABEL_CLASS}>
            {renderMemberField(t("requirement_fields.builtin.assignee"), assigneeId, false, setAssigneeId)}
          </BulkEditFieldRow>
        )}

        {visibleBuiltinKeys.has("start_date") && (
          <BulkEditFieldRow label={t("requirement_fields.builtin.start_date")} labelClassName={LABEL_CLASS}>
            {renderDateField(startDate, setStartDate, { maxDate: targetDate })}
          </BulkEditFieldRow>
        )}

        {visibleBuiltinKeys.has("target_date") && (
          <BulkEditFieldRow label={t("requirement_fields.builtin.target_date")} labelClassName={LABEL_CLASS}>
            {renderDateField(targetDate, setTargetDate, { minDate: startDate })}
          </BulkEditFieldRow>
        )}

        {editableCustomFields.length > 0 && (
          <>
            <div className="mt-1.5 mb-0.5 flex items-center gap-2">
              <span className="shrink-0 text-12 font-semibold text-tertiary">
                {typeName ? t(`${I18N}.type_fields_group`, { name: typeName }) : "类型字段"}
              </span>
              <span className="h-px flex-1 bg-layer-3" />
            </div>
            {editableCustomFields.map((field) =>
              renderCustomLeafRow(field, customDraft[field.id], knownRootDataItems, (next) =>
                setCustomField(field.id, next)
              )
            )}
          </>
        )}

        {editableSubformGroups.map((group) => {
          const formId = group.formField.id;
          const formMap = subformDraft[formId] ?? {};
          const subRowValuesList: TRequirementData[] | null = knownRows
            ? knownRows.flatMap((row) => {
                const subRows = row.data?.[formId];
                return Array.isArray(subRows)
                  ? (subRows as TRequirementFormRow[]).map((sr) => sr.values ?? {})
                  : [];
              })
            : null;
          const rowsWithSubRowsCount = knownRows
            ? knownRows.filter((row) => {
                const subRows = row.data?.[formId];
                return Array.isArray(subRows) && subRows.length > 0;
              }).length
            : 0;
          const totalSubRows = subRowValuesList?.length ?? 0;
          const scopeLabel = knownRows
            ? rowsWithSubRowsCount < selectedCount
              ? t(`${I18N}.subform_scope_partial`, {
                  withRows: rowsWithSubRowsCount,
                  selected: selectedCount,
                  total: totalSubRows,
                })
              : t(`${I18N}.subform_scope_all`, { total: totalSubRows })
            : t(`${I18N}.subform_scope_only_existing`);

          return (
            <div key={formId} className="flex flex-col gap-2">
              <div className="mt-1.5 mb-0.5 flex items-center gap-2">
                <span className="shrink-0 text-12 font-semibold text-tertiary">
                  {t(`${I18N}.subform_group`, { name: group.formField.name })}
                </span>
                <span className="h-px flex-1 bg-layer-3" />
                <span className="shrink-0 text-11 text-tertiary">{scopeLabel}</span>
              </div>
              {group.children.map((child) =>
                renderCustomLeafRow(child, formMap[child.id], subRowValuesList, (next) =>
                  setSubformChildField(formId, child.id, next)
                )
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-2 flex items-center gap-2 border-t border-subtle px-4 py-3">
        <span className="mr-auto text-11 text-tertiary">
          {changedCount > 0 ? t(`${I18N}.changed_count`, { count: changedCount }) : ""}
        </span>
        <Button variant="secondary" size="lg" onClick={onCancel} disabled={submitting}>
          {t("cancel")}
        </Button>
        <Button
          variant="primary"
          size="lg"
          onClick={handleApply}
          disabled={changedCount === 0 || (needsCloseReason && !closeReasonId)}
          loading={submitting}
        >
          {t(`${I18N}.apply`, { count: selectedCount })}
        </Button>
      </div>
    </div>
  );
}
