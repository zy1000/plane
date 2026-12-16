import { useCallback, useEffect, useMemo, useState } from "react";
import { cloneDeep, isEqual } from "lodash-es";
import type { TRequirementData, TRequirementField } from "@plane/types";
import type { TCustomerRequirementDetail, TCustomerRequirementWritePayload } from "@/types/customer-requirement";
import { isCustomerRequirementHtmlEmpty } from "../customer-requirement-rich-text";
import { getCustomerCustomFieldErrors, splitActiveCustomerCustomFields } from "./customer-requirement-custom-fields";

/** 详情里能改的字段。状态、评审不在这里：它们是动作，各有自己的按钮 */
export type TCustomerRequirementDraft = {
  title: string;
  descriptionHtml: string;
  acceptanceHtml: string;
  data: TRequirementData;
  moduleId: string | null;
  ownerId: string | null;
  sourceId: string | null;
  requirementTypeId: string | null;
  priorityId: string | null;
};

const draftFromDetail = (detail: TCustomerRequirementDetail): TCustomerRequirementDraft => ({
  title: detail.title,
  descriptionHtml: detail.description_html ?? "",
  acceptanceHtml: detail.acceptance_criteria_html ?? "",
  data: cloneDeep(detail.data ?? {}),
  moduleId: detail.module_id,
  ownerId: detail.owner_id,
  sourceId: detail.source_id,
  requirementTypeId: detail.requirement_type_id,
  priorityId: detail.priority_id,
});

const htmlOf = (value: string) => (isCustomerRequirementHtmlEmpty(value) ? "" : value);

/** 只发改过的字段 */
const toUpdatePayload = (
  before: TCustomerRequirementDraft,
  after: TCustomerRequirementDraft
): Partial<TCustomerRequirementWritePayload> => {
  const payload: Partial<TCustomerRequirementWritePayload> = {};
  if (after.title.trim() !== before.title) payload.title = after.title.trim();
  if (htmlOf(after.descriptionHtml) !== htmlOf(before.descriptionHtml)) payload.description_html = after.descriptionHtml;
  if (htmlOf(after.acceptanceHtml) !== htmlOf(before.acceptanceHtml)) {
    payload.acceptance_criteria_html = htmlOf(after.acceptanceHtml);
  }
  if (!isEqual(after.data, before.data)) payload.data = after.data;
  if (after.moduleId !== before.moduleId) payload.module_id = after.moduleId;
  if (after.ownerId !== before.ownerId) payload.owner_id = after.ownerId;
  if (after.sourceId !== before.sourceId) payload.source_id = after.sourceId;
  if (after.requirementTypeId !== before.requirementTypeId) payload.requirement_type_id = after.requirementTypeId;
  if (after.priorityId !== before.priorityId) payload.priority_id = after.priorityId;
  return payload;
};

export type TCustomerRequirementRequiredField = "title" | "descriptionHtml";

export type TCustomerRequirementEditSession = {
  isEditing: boolean;
  isSaving: boolean;
  /** 编辑中是草稿，查看时是详情本身换算出来的值 —— 正文和右栏只认这一份 */
  value: TCustomerRequirementDraft | null;
  patch: (next: Partial<TCustomerRequirementDraft>) => void;
  /** 点过保存后还空着的必填项，控件据此标红 */
  isMissing: (field: TCustomerRequirementRequiredField) => boolean;
  getCustomFieldError: (fieldId: string) => string | undefined;
  start: () => void;
  cancel: () => void;
  /** 有必填项没填返回 "invalid"（不发请求），其余返回 "done" */
  save: () => Promise<"done" | "invalid">;
};

/**
 * 详情的「编辑 → 保存 / 取消」会话，口径同风险 / 工作项详情：查看时全部只读，点「编辑」拿详情拷一份草稿，
 * 改动只落在草稿里；保存时只发改过的字段（一次 PATCH），成功退出编辑，失败留在编辑态；取消直接丢草稿。
 *
 * 附件、状态、评审不进会话，照旧即时生效。换了一条需求就退出编辑。
 */
export const useCustomerRequirementEditSession = (
  detail: TCustomerRequirementDetail | null,
  fields: TRequirementField[] | undefined,
  onSave: (payload: Partial<TCustomerRequirementWritePayload>) => Promise<TCustomerRequirementDetail | undefined>
): TCustomerRequirementEditSession => {
  const [draft, setDraft] = useState<TCustomerRequirementDraft | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [touched, setTouched] = useState(false);
  const { activeFields } = useMemo(() => splitActiveCustomerCustomFields(fields), [fields]);

  const detailId = detail?.id;
  useEffect(() => {
    setDraft(null);
    setTouched(false);
  }, [detailId]);

  const start = useCallback(() => {
    if (!detail) return;
    setDraft(draftFromDetail(detail));
    setTouched(false);
  }, [detail]);

  const cancel = useCallback(() => {
    setDraft(null);
    setTouched(false);
  }, []);

  const patch = useCallback((next: Partial<TCustomerRequirementDraft>) => {
    setDraft((current) => (current ? { ...current, ...next } : current));
  }, []);

  const isContentLocked = detail?.review_status === "in_review";
  const missing = draft
    ? {
        title: !isContentLocked && draft.title.trim().length === 0,
        descriptionHtml: !isContentLocked && isCustomerRequirementHtmlEmpty(draft.descriptionHtml),
      }
    : null;
  const customFieldErrors = useMemo(
    () => (draft && !isContentLocked ? getCustomerCustomFieldErrors(activeFields, draft.data) : {}),
    [activeFields, draft, isContentLocked]
  );

  const save = async () => {
    if (!detail || !draft || !missing) return "done" as const;
    const payload = toUpdatePayload(draftFromDetail(detail), draft);
    if (Object.keys(payload).length === 0) {
      cancel();
      return "done" as const;
    }
    setTouched(true);
    if (missing.title || missing.descriptionHtml || Object.keys(customFieldErrors).length > 0) {
      return "invalid" as const;
    }
    setIsSaving(true);
    try {
      // 失败时 onSave 已弹 toast 并返回 undefined：留在编辑态，草稿不丢
      const next = await onSave(payload);
      if (next) cancel();
    } finally {
      setIsSaving(false);
    }
    return "done" as const;
  };

  return {
    isEditing: draft !== null,
    isSaving,
    value: draft ?? (detail ? draftFromDetail(detail) : null),
    patch,
    isMissing: (field) => Boolean(touched && missing?.[field]),
    getCustomFieldError: (fieldId) => (touched ? customFieldErrors[fieldId] : undefined),
    start,
    cancel,
    save,
  };
};
