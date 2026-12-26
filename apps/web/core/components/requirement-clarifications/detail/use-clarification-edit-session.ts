import { useCallback, useEffect, useState } from "react";
import type { TRequirementClarificationDetail, TRequirementClarificationWritePayload } from "@plane/types";
import { discardClarificationAssetDeletions } from "../clarification-rich-text";

export type TClarificationDraft = {
  original_requirement_html: string;
  question_html: string;
  answer_html: string;
  remark: string;
  ref_doc: string;
  page_section: string;
};

const toDraft = (detail: TRequirementClarificationDetail): TClarificationDraft => ({
  original_requirement_html: detail.original_requirement_html ?? "",
  question_html: detail.question_html ?? "",
  answer_html: detail.answer_html ?? "",
  remark: detail.remark ?? "",
  ref_doc: detail.ref_doc ?? "",
  page_section: detail.page_section ?? "",
});

/**
 * 需求澄清详情正文编辑会话（编辑 -> 保存 / 取消）。
 * 已关闭状态下同样允许直接进入编辑；右栏属性（状态 / 负责人 / 提出人 / 日期 / 产品类别）与附件即时保存。
 */
export const useClarificationEditSession = (detail: TRequirementClarificationDetail | null) => {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState<TClarificationDraft | null>(null);

  useEffect(() => {
    setIsEditing(false);
    setDraft(null);
  }, [detail?.id]);

  const start = useCallback(() => {
    if (!detail) return;
    discardClarificationAssetDeletions();
    setDraft(toDraft(detail));
    setIsEditing(true);
  }, [detail]);

  const cancel = useCallback(() => {
    discardClarificationAssetDeletions();
    setIsEditing(false);
    setDraft(null);
  }, []);

  const patchDraft = useCallback((patch: Partial<TClarificationDraft>) => {
    setDraft((current) => (current ? { ...current, ...patch } : current));
  }, []);

  const buildDiffPayload = useCallback((): TRequirementClarificationWritePayload | null => {
    if (!detail || !draft) return null;
    const payload: TRequirementClarificationWritePayload = {};
    if (draft.original_requirement_html !== (detail.original_requirement_html ?? "")) {
      payload.original_requirement_html = draft.original_requirement_html;
    }
    if (draft.question_html !== (detail.question_html ?? "")) {
      payload.question_html = draft.question_html;
    }
    if (draft.answer_html !== (detail.answer_html ?? "")) {
      payload.answer_html = draft.answer_html;
    }
    if (draft.remark !== (detail.remark ?? "")) {
      payload.remark = draft.remark;
    }
    if (draft.ref_doc.trim() !== (detail.ref_doc ?? "")) {
      payload.ref_doc = draft.ref_doc.trim();
    }
    if (draft.page_section.trim() !== (detail.page_section ?? "")) {
      payload.page_section = draft.page_section.trim();
    }
    return payload;
  }, [detail, draft]);

  const diffPayload = buildDiffPayload();
  const isDirty = Boolean(isEditing && diffPayload && Object.keys(diffPayload).length > 0);

  return {
    isEditing,
    isDirty,
    draft,
    start,
    cancel,
    patchDraft,
    buildDiffPayload,
  };
};
