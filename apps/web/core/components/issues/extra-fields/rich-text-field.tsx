/**
 * 富文本类型（field_type = "rich_text"）的自定义字段在工作项上的两种形态：编辑框（新建弹窗 / 详情编辑态）
 * 与只读渲染。用的就是系统富文本编辑器，和内置「描述」是同一个。
 *
 * 值是 HTML 字符串；空内容（""、"<p></p>"）一律向上抛 null，必填校验、完成度、「隐藏未填」
 * 都按 null 判空，不用各处再认识 HTML。
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { observer } from "mobx-react";
import { useParams } from "react-router";
import type { EditorRefApi } from "@plane/editor";
import { EFileAssetType } from "@plane/types";
import { cn, isEmptyHtmlString } from "@plane/utils";
import { RichTextEditor } from "@/components/editor/rich-text";
import { useEditorAsset } from "@/hooks/store/use-editor-asset";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { WorkspaceService } from "@/services/workspace.service";

const workspaceService = new WorkspaceService();
const EMPTY_HTML = "<p></p>";
/** 没有文字也算有内容的节点：图片、表格、分割线、代码块、提及 */
const NON_TEXT_TAGS = ["img", "image-component", "table", "hr", "pre", "mention-component"];

/** 富文本值是否为空：null / "" / 只有空段落 */
export const isRichTextValueEmpty = (value: unknown): boolean =>
  typeof value !== "string" || value.trim() === "" || isEmptyHtmlString(value, NON_TEXT_TAGS);

/** 存 / 比较用的归一形态：空内容是 null */
export const normalizeRichTextValue = (value: unknown): string | null =>
  isRichTextValueEmpty(value) ? null : (value as string);

const rejectUpload = async (): Promise<string> => {
  throw new Error("此处不支持插入图片");
};

/** 当前挂着的富文本字段编辑器 */
const mountedEditors = new Set<React.MutableRefObject<EditorRefApi | null>>();

/**
 * 富文本字段里的图片是否都传完了。新建弹窗提交、详情页保存前要先问一句：
 * 图片没传完就存，落库的是一个还没有资源地址的图片节点。
 */
export const areExtraFieldRichTextUploadsDone = (): boolean =>
  [...mountedEditors].every((ref) => !ref.current || ref.current.isEditorReadyToDiscard());

type TEditorProps = {
  fieldId: string;
  value: unknown;
  onChange: (next: string | null) => void;
  /** 工作项所在项目：图片挂在项目下，提及也只搜这个项目 */
  projectId: string | null | undefined;
  /** 已存在的工作项：图片直接挂到它名下 */
  issueId?: string;
  /**
   * 新建弹窗：工作项还没建，上传的图片先登记，建成后由弹窗和描述里的图片一起关联到工作项。
   * 既没有 issueId 也没有它时不让插图，免得留下无主的资源。
   */
  onAssetUpload?: (assetId: string) => void;
  /** 草稿工作项的图片用草稿的资源类型 */
  isDraft?: boolean;
  placeholder?: string;
  hasError?: boolean;
  /** md = 详情页编辑态（14px 输入框一族）；sm = 新建弹窗 */
  size?: "sm" | "md";
};

export const ExtraFieldRichTextEditor = observer(function ExtraFieldRichTextEditor(props: TEditorProps) {
  const { fieldId, value, onChange, projectId, issueId, onAssetUpload, isDraft, placeholder, hasError, size } = props;
  const { workspaceSlug: routeWorkspaceSlug } = useParams();
  const workspaceSlug = routeWorkspaceSlug?.toString();
  const { getWorkspaceBySlug } = useWorkspace();
  const { uploadEditorAsset, duplicateEditorAsset } = useEditorAsset();
  const workspaceId = workspaceSlug ? getWorkspaceBySlug(workspaceSlug)?.id?.toString() : undefined;
  const instanceId = useId();
  // initialValue 只在编辑器创建时生效：钉住初值，受控值回流时不去动编辑器，免得把光标顶掉
  const [mount, setMount] = useState(() => ({ key: 0, initialValue: normalizeRichTextValue(value) ?? EMPTY_HTML }));
  // 编辑器最近一次抛出的值。外面传进来的 value 和它不一样，说明是外部改的（默认值回填、「继续创建」
  // 清表单、取消编辑回滚），这时才用新值把编辑器重挂一次
  const lastEmitted = useRef<string | null>(normalizeRichTextValue(value));
  const editorRef = useRef<EditorRefApi | null>(null);

  useEffect(() => {
    mountedEditors.add(editorRef);
    return () => {
      mountedEditors.delete(editorRef);
    };
  }, []);

  useEffect(() => {
    const next = normalizeRichTextValue(value);
    if (next === lastEmitted.current) return;
    lastEmitted.current = next;
    setMount((current) => ({ key: current.key + 1, initialValue: next ?? EMPTY_HTML }));
  }, [value]);

  const entityType = isDraft ? EFileAssetType.DRAFT_ISSUE_DESCRIPTION : EFileAssetType.ISSUE_DESCRIPTION;
  const canUpload = Boolean(workspaceSlug && projectId && (issueId || onAssetUpload));

  const handleUpload = useCallback(
    async (blockId: string, file: File) => {
      if (!workspaceSlug || !projectId) throw new Error("Asset upload failed. Please try again later.");
      const { asset_id } = await uploadEditorAsset({
        blockId,
        data: { entity_identifier: issueId ?? "", entity_type: entityType },
        file,
        projectId,
        workspaceSlug,
      });
      onAssetUpload?.(asset_id);
      return asset_id;
    },
    [entityType, issueId, onAssetUpload, projectId, uploadEditorAsset, workspaceSlug]
  );

  const handleDuplicate = useCallback(
    async (assetId: string) => {
      if (!workspaceSlug || !projectId) throw new Error("Asset duplication failed. Please try again later.");
      const { asset_id } = await duplicateEditorAsset({
        assetId,
        entityId: issueId,
        entityType,
        projectId,
        workspaceSlug,
      });
      onAssetUpload?.(asset_id);
      return asset_id;
    },
    [duplicateEditorAsset, entityType, issueId, onAssetUpload, projectId, workspaceSlug]
  );

  if (!workspaceSlug || !workspaceId) return null;

  return (
    <div
      className={cn(
        "w-full min-w-0 rounded-md border-[0.5px] border-subtle-1 bg-layer-2 focus-within:border-accent-strong",
        size === "md" && "border hover:border-strong",
        hasError && "border-danger-strong"
      )}
    >
      <RichTextEditor
        key={mount.key}
        ref={editorRef}
        id={`extra-field-${fieldId}-${instanceId}`}
        editable
        initialValue={mount.initialValue}
        value={null}
        workspaceSlug={workspaceSlug}
        workspaceId={workspaceId}
        projectId={projectId ?? undefined}
        disabledExtensions={canUpload ? undefined : ["image"]}
        onChange={(_json, html, options) => {
          // 编辑器挂载后给节点补 id 也会触发一次更新，不是用户改的，不往上抛（否则没动过也被当成改了）
          if (options?.isMigrationUpdate) return;
          const next = normalizeRichTextValue(html);
          lastEmitted.current = next;
          onChange(next);
        }}
        placeholder={placeholder}
        searchMentionCallback={(payload) =>
          workspaceService.searchEntity(workspaceSlug, { ...payload, project_id: projectId ?? "" })
        }
        uploadFile={canUpload ? handleUpload : rejectUpload}
        duplicateFile={canUpload ? handleDuplicate : rejectUpload}
        containerClassName={cn("pt-2 pr-3", size === "md" ? "min-h-20" : "min-h-[88px]")}
      />
    </div>
  );
});

/** 只读渲染：出真实排版（标题、列表、表格、图片），详情页与抽屉的查看态用 */
export const ExtraFieldRichTextValue = observer(function ExtraFieldRichTextValue({
  fieldId,
  value,
  projectId,
  className,
}: {
  fieldId: string;
  value: unknown;
  projectId: string | null | undefined;
  className?: string;
}) {
  const { workspaceSlug: routeWorkspaceSlug } = useParams();
  const workspaceSlug = routeWorkspaceSlug?.toString();
  const { getWorkspaceBySlug } = useWorkspace();
  const workspaceId = workspaceSlug ? getWorkspaceBySlug(workspaceSlug)?.id?.toString() : undefined;
  const instanceId = useId();
  const html = normalizeRichTextValue(value) ?? EMPTY_HTML;

  if (!workspaceSlug || !workspaceId) return null;

  return (
    <RichTextEditor
      id={`extra-field-value-${fieldId}-${instanceId}`}
      editable={false}
      initialValue={html}
      // 只读态跟着保存后的新值走
      value={html}
      workspaceSlug={workspaceSlug}
      workspaceId={workspaceId}
      projectId={projectId ?? undefined}
      containerClassName={cn("!p-0", className)}
    />
  );
});
