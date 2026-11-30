/**
 * 新建工作项弹窗里的「描述模板」：类型定下来后把该类型的描述模板填进描述。
 *
 * - 描述为空，或仍是上一次自动填入的模板：直接换成新类型的模板（新类型没有模板就清空）；
 * - 描述已被改过且新类型有模板：不动，交给调用方弹确认（pendingTypeName 非空）；
 * - 描述已被改过且新类型没有模板：不动也不问。
 *
 * 只在调用方声明 enabled 时生效（新建、非复制、外部没预置描述）；form.tsx 与 bug-form.tsx 共用。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import type { EditorRefApi } from "@plane/editor";
import { isTemplateRichTextEmpty, normalizeTemplateRichText } from "@/components/editor/rich-text";
import { useProjectIssueTypes } from "@/hooks/store/use-project-issue-types";

const EMPTY_HTML = "<p></p>";

const NON_TEXT_NODE_RE = /<\s*(img|image-component|mention-component|table|hr)\b([^>]*)>/gi;
const readAttr = (attrs: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, "i").exec(attrs)?.[1] ?? "";

/**
 * 比较用的形态：文字 + 非文字节点（图片、提及、表格、分割线）。
 * 不逐字比 HTML —— 编辑器回吐的 HTML 会带上 class 等属性，和存库的模板对不上；
 * 但图片、提及这些节点没有文字，必须单独记下来，否则在模板里只加了一张图会被当成没改过。
 */
const toComparable = (html: string) =>
  html
    .replace(NON_TEXT_NODE_RE, (_match, tag: string, attrs: string) => {
      const identity = readAttr(attrs, "src") || readAttr(attrs, "entity_identifier") || readAttr(attrs, "id");
      return `\u0000${tag.toLowerCase()}:${identity}\u0000`;
    })
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, "");

type TArgs = {
  enabled: boolean;
  workspaceSlug: string | undefined;
  projectId: string | null | undefined;
  typeId: string | null | undefined;
  editorRef: MutableRefObject<EditorRefApi | null>;
  getDescription: () => string | null | undefined;
  setDescription: (html: string) => void;
};

export const useIssueDescriptionTemplate = (args: TArgs) => {
  const { enabled, workspaceSlug, projectId, typeId, editorRef, getDescription, setDescription } = args;
  // 与类型下拉同一份缓存；不生效时不传作用域，免得编辑弹窗多拉一次类型
  const { issueTypes } = useProjectIssueTypes(
    enabled ? workspaceSlug : undefined,
    enabled ? (projectId ?? undefined) : undefined
  );
  /**
   * 自动填入的内容，作为描述编辑器的外部值传下去 —— 编辑器可能还没挂好（描述先出骨架屏），
   * 走外部值能在它挂好后补上；没填过时为 undefined，调用方回退到原来的值。
   */
  const [templateHtml, setTemplateHtml] = useState<string | undefined>(undefined);
  const [pending, setPending] = useState<{ typeName: string; html: string } | null>(null);
  const appliedRef = useRef<string | null>(null);
  const handledTypeRef = useRef<string | null>(null);

  const currentType = typeId ? issueTypes?.find((type) => type.id === typeId) : undefined;
  const currentTypeId = currentType?.id;
  const currentTypeName = currentType?.name ?? "";
  const currentTemplate = currentType ? (normalizeTemplateRichText(currentType.description_template) ?? "") : undefined;

  const write = useCallback(
    (html: string) => {
      const next = html || EMPTY_HTML;
      appliedRef.current = html || null;
      setTemplateHtml(next);
      setDescription(next);
      // 外部值没变（同一份模板再填一次）时编辑器不会自己同步，直接写一遍
      editorRef.current?.setEditorValue(next);
    },
    [editorRef, setDescription]
  );

  const isUntouched = useCallback(() => {
    const current = getDescription();
    if (isTemplateRichTextEmpty(current)) return true;
    const applied = appliedRef.current;
    return !!applied && (current === applied || toComparable(current ?? "") === toComparable(applied));
  }, [getDescription]);

  useEffect(() => {
    if (!enabled || !currentTypeId || currentTemplate === undefined) return;
    if (handledTypeRef.current === currentTypeId) return;
    handledTypeRef.current = currentTypeId;
    if (isUntouched()) {
      setPending(null);
      // 本来就是空的、新类型也没有模板：没有可写的
      if (currentTemplate || appliedRef.current) write(currentTemplate);
    } else if (currentTemplate) {
      setPending({ typeName: currentTypeName, html: currentTemplate });
    } else {
      setPending(null);
    }
  }, [enabled, currentTypeId, currentTypeName, currentTemplate, isUntouched, write]);

  const confirmReplace = useCallback(() => {
    if (pending) write(pending.html);
    setPending(null);
  }, [pending, write]);

  const dismissReplace = useCallback(() => setPending(null), []);

  /** 表单被整体重置后（继续创建）重新套当前类型的模板 */
  const reapply = useCallback(() => {
    if (!enabled || currentTemplate === undefined) return;
    setPending(null);
    if (currentTemplate) write(currentTemplate);
    else appliedRef.current = null;
  }, [enabled, currentTemplate, write]);

  return {
    templateHtml,
    /** 描述为空或仍是自动填入的模板：调用方判断「有没有值得存草稿的内容」时用 */
    isDescriptionUntouched: isUntouched,
    pendingTypeName: pending?.typeName,
    confirmReplace,
    dismissReplace,
    reapply,
  };
};
