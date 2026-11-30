/**
 * 工作项类型的「描述模板」：新建弹窗选到这个类型时，描述自动填入这里维护的内容。
 * 模板中心的类型详情与项目设置里的自定义类型共用；调用方按类型 id 给 key 重挂。
 */
import { useEffect, useState } from "react";
import { observer } from "mobx-react";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import {
  RichTextEditor,
  TemplateRichTextEditor,
  isTemplateRichTextEmpty,
  normalizeTemplateRichText,
} from "@/components/editor/rich-text";
import { useWorkspace } from "@/hooks/store/use-workspace";
import type { TIssueType } from "@/services/project/project-issue-type.service";

type TProps = {
  workspaceSlug: string;
  issueType: TIssueType;
  canEdit: boolean;
  onSave: (issueTypeId: string, data: Partial<TIssueType>) => Promise<TIssueType | undefined>;
  /** 有未保存的修改时通知外层（项目设置页切走前要确认） */
  onDirtyChange?: (dirty: boolean) => void;
};

const getErrorMessage = (error: unknown) => {
  if (error && typeof error === "object") {
    const payload = error as { error?: unknown; detail?: unknown; description_template?: unknown };
    const message = payload.error ?? payload.detail ?? payload.description_template;
    if (typeof message === "string") return message;
    if (Array.isArray(message) && typeof message[0] === "string") return message[0];
  }
  return "无法保存描述模板，请稍后重试。";
};

export const IssueTypeDescriptionTemplate = observer(function IssueTypeDescriptionTemplate(props: TProps) {
  const { workspaceSlug, issueType, canEdit, onSave, onDirtyChange } = props;
  const { getWorkspaceBySlug } = useWorkspace();
  const workspaceId = getWorkspaceBySlug(workspaceSlug)?.id?.toString();
  // baseline = 最近一次保存的内容；保存成功后直接拿当前草稿当新基线，不重挂编辑器（免得光标跳走）
  const [baseline, setBaseline] = useState(() => issueType.description_template ?? "");
  const [draft, setDraft] = useState(baseline);
  const [editorVersion, setEditorVersion] = useState(0);
  const [isSaving, setIsSaving] = useState(false);

  const isDirty = normalizeTemplateRichText(draft) !== normalizeTemplateRichText(baseline);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);
  // 卸载时把外层的「有未保存修改」标记清掉
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const handleCancel = () => {
    setDraft(baseline);
    setEditorVersion((version) => version + 1);
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await onSave(issueType.id, { description_template: normalizeTemplateRichText(draft) ?? "" });
      setBaseline(draft);
    } catch (error) {
      setToast({ type: TOAST_TYPE.ERROR, title: "保存失败", message: getErrorMessage(error) });
    } finally {
      setIsSaving(false);
    }
  };

  if (!canEdit) {
    if (isTemplateRichTextEmpty(baseline)) {
      return <p className="py-6 text-13 text-tertiary">未设置描述模板</p>;
    }
    if (!workspaceId) return null;
    return (
      <div className="max-w-[920px] rounded-lg border-[0.5px] border-subtle-1 bg-layer-2">
        <RichTextEditor
          id={`issue-type-description-template-${issueType.id}`}
          editable={false}
          initialValue={baseline}
          value={null}
          workspaceSlug={workspaceSlug}
          workspaceId={workspaceId}
          containerClassName="px-3 py-2"
        />
      </div>
    );
  }

  return (
    <div className="max-w-[920px] rounded-lg border-[0.5px] border-subtle-1 bg-layer-2">
      <TemplateRichTextEditor
        key={editorVersion}
        workspaceSlug={workspaceSlug}
        editorId={`issue-type-description-template-${issueType.id}`}
        value={draft}
        onChange={setDraft}
        className="rounded-none border-0 bg-transparent"
        containerClassName="min-h-[320px]"
      />
      <div className="flex items-center justify-end gap-2 border-t border-subtle px-3 py-2.5">
        <Button variant="secondary" size="xl" className="px-3" onClick={handleCancel} disabled={!isDirty || isSaving}>
          取消
        </Button>
        <Button
          variant="primary"
          size="xl"
          className="px-3"
          onClick={() => void handleSave()}
          disabled={!isDirty}
          loading={isSaving}
        >
          保存
        </Button>
      </div>
    </div>
  );
});
