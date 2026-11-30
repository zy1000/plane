/**
 * 模板 / 默认值用的富文本编辑框：就是系统内置的那个编辑器（选中出浮动格式栏、「/」出命令菜单），
 * 给「字段默认值」「工作项类型描述模板」这类配置场景用。
 *
 * 不让插图片：这里的内容会被原样抄进之后新建的工作项 / 需求，图片资源的归属不跟着走，
 * 抄过去就是死链。表格、列表、标题等其余格式都可用。
 */
import { useState } from "react";
import { observer } from "mobx-react";
import { useTranslation } from "@plane/i18n";
import { cn, isEmptyHtmlString } from "@plane/utils";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { WorkspaceService } from "@/services/workspace.service";
import { RichTextEditor } from "./editor";

const workspaceService = new WorkspaceService();
const EMPTY_HTML = "<p></p>";
/** 表格、分割线、提及等没有文字也算有内容 */
const NON_TEXT_TAGS = ["table", "hr", "img", "image-component", "mention-component"];

/** 编辑器吐出的空内容有 "" 和 "<p></p>" 两种写法，统一判空 */
export const isTemplateRichTextEmpty = (html: string | null | undefined) =>
  !html || isEmptyHtmlString(html, NON_TEXT_TAGS);

/** 存库前归一：空内容存 null，免得一个只点过没写字的编辑框被当成「有默认值」 */
export const normalizeTemplateRichText = (html: string | null | undefined): string | null =>
  isTemplateRichTextEmpty(html) ? null : (html as string);

const rejectUpload = async (): Promise<string> => {
  throw new Error("模板内容不支持插入图片");
};

type TProps = {
  workspaceSlug: string;
  /** 编辑器实例 id，同一屏内必须唯一 */
  editorId: string;
  /**
   * 只在挂载时读一次（编辑器的 initialValue）。换一个编辑对象时给组件换 key 重挂，
   * 不要指望改 value 能把内容换掉 —— 受控回流会把光标顶走。
   */
  value: string | null | undefined;
  onChange: (html: string) => void;
  placeholder?: string;
  /** 外框（边框、底色） */
  className?: string;
  /** 编辑区（内边距、最小高度） */
  containerClassName?: string;
};

export const TemplateRichTextEditor = observer(function TemplateRichTextEditor(props: TProps) {
  const { workspaceSlug, editorId, value, onChange, placeholder, className, containerClassName } = props;
  const { t } = useTranslation();
  const { getWorkspaceBySlug } = useWorkspace();
  const workspaceId = getWorkspaceBySlug(workspaceSlug)?.id?.toString();
  const [pinnedInitialValue] = useState(() => (value?.trim() ? value : EMPTY_HTML));

  if (!workspaceId) return null;

  return (
    <div className={cn("rounded-lg border-[0.5px] border-subtle-1 bg-layer-2", className)}>
      <RichTextEditor
        id={editorId}
        editable
        initialValue={pinnedInitialValue}
        value={null}
        workspaceSlug={workspaceSlug}
        workspaceId={workspaceId}
        disabledExtensions={["image"]}
        onChange={(_json, html) => onChange(html)}
        placeholder={placeholder ?? t("common.press_for_commands")}
        searchMentionCallback={(payload) => workspaceService.searchEntity(workspaceSlug, payload)}
        uploadFile={rejectUpload}
        duplicateFile={rejectUpload}
        containerClassName={cn("min-h-[120px] px-3 py-2", containerClassName)}
      />
    </div>
  );
});
