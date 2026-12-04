/**
 * 客户需求的两段富文本（描述、验收标准）：编辑框与只读渲染。用的就是系统富文本编辑器。
 *
 * 值是 HTML 字符串。插入的图片挂在项目下（PROJECT_DESCRIPTION），不单独为客户需求开资源类型；
 * 「附件」字段走的是另一条路（CUSTOMER_REQUIREMENT_FILE）。
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { observer } from "mobx-react";
import type { EditorRefApi } from "@plane/editor";
import { EFileAssetType } from "@plane/types";
import { cn, getEditorAssetSrc } from "@plane/utils";
import { RichTextEditor } from "@/components/editor/rich-text";
import {
  ExtraFieldRichTextValue,
  isRichTextValueEmpty,
  normalizeRichTextValue,
} from "@/components/issues/extra-fields/rich-text-field";
import { useEditorAsset } from "@/hooks/store/use-editor-asset";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { FileService } from "@/services/file.service";
import { WorkspaceService } from "@/services/workspace.service";

const workspaceService = new WorkspaceService();
const fileService = new FileService();
const EMPTY_HTML = "<p></p>";

/** 当前挂着的编辑器：提交前要确认图片都传完了 */
const mountedEditors = new Set<React.MutableRefObject<EditorRefApi | null>>();

/** 富文本里的图片是否都传完了。没传完就存，落库的是一个还没有资源地址的图片节点 */
export const areCustomerRequirementUploadsDone = (): boolean =>
  [...mountedEditors].every((ref) => !ref.current || ref.current.isEditorReadyToDiscard());

export const isCustomerRequirementHtmlEmpty = isRichTextValueEmpty;

/**
 * 编辑期间在编辑器里删掉的图片（资源 id）。编辑器默认是删图当场删资源，但这里的改动要点「保存」才算数：
 * 当场删了又取消编辑，库里的描述还引用着一张已经没了的图。所以先记着，保存成功后再真删。
 */
const pendingAssetDeletions = new Set<string>();

/** 开始一次新的编辑 / 取消编辑 / 打开新建弹窗时调用：之前记着的删除都不算数了 */
export const discardCustomerRequirementAssetDeletions = () => pendingAssetDeletions.clear();

/**
 * 保存成功后调用：把编辑期间删掉、且存下来的内容里确实不再引用的图片删掉
 * （删了又撤销回来的图还在内容里，不能删）。删不掉不影响保存结果。
 */
export const flushCustomerRequirementAssetDeletions = async (
  workspaceSlug: string,
  projectId: string,
  savedHtml: (string | null | undefined)[]
) => {
  const saved = savedHtml.filter(Boolean).join("\n");
  const targets = [...pendingAssetDeletions].filter((assetId) => !saved.includes(assetId));
  pendingAssetDeletions.clear();
  await Promise.all(
    targets.map((assetId) => {
      const src = getEditorAssetSrc({ assetId, projectId, workspaceSlug });
      return src ? fileService.deleteNewAsset(src).catch(() => undefined) : undefined;
    })
  );
};

type TEditorProps = {
  /** 同屏唯一 */
  editorId: string;
  workspaceSlug: string;
  projectId: string;
  value: string;
  /** 空内容抛 ""，调用方不用认识 `<p></p>` */
  onChange: (html: string) => void;
  /** 不要占位字时传 `() => ""`：传空串会落回编辑器自带的英文提示 */
  placeholder?: string | ((isFocused: boolean, value: string) => string);
  hasError?: boolean;
  /** 描述给高一点的起始高度，验收标准用默认的 */
  tall?: boolean;
  /** 自定起始高度（覆盖 tall），如新建弹窗里描述要占满左栏：`min-h-[220px]` */
  minHeightClassName?: string;
};

export const CustomerRequirementRichTextEditor = observer(function CustomerRequirementRichTextEditor(
  props: TEditorProps
) {
  const {
    editorId,
    workspaceSlug,
    projectId,
    value,
    onChange,
    placeholder,
    hasError,
    tall = false,
    minHeightClassName,
  } = props;
  const { getWorkspaceBySlug } = useWorkspace();
  const { uploadEditorAsset, duplicateEditorAsset } = useEditorAsset();
  const workspaceId = getWorkspaceBySlug(workspaceSlug)?.id?.toString();
  const instanceId = useId();
  // 编辑器只认首帧的 initialValue；外面把值换掉（取消编辑回滚）时换 key 重挂
  const [mount, setMount] = useState(() => ({ key: 0, initialValue: normalizeRichTextValue(value) ?? EMPTY_HTML }));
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

  const handleUpload = useCallback(
    async (blockId: string, file: File) => {
      const { asset_id } = await uploadEditorAsset({
        blockId,
        data: { entity_identifier: projectId, entity_type: EFileAssetType.PROJECT_DESCRIPTION },
        file,
        projectId,
        workspaceSlug,
      });
      return asset_id;
    },
    [projectId, uploadEditorAsset, workspaceSlug]
  );

  const handleDuplicate = useCallback(
    async (assetId: string) => {
      const { asset_id } = await duplicateEditorAsset({
        assetId,
        entityId: projectId,
        entityType: EFileAssetType.PROJECT_DESCRIPTION,
        projectId,
        workspaceSlug,
      });
      return asset_id;
    },
    [duplicateEditorAsset, projectId, workspaceSlug]
  );

  if (!workspaceId) return null;

  return (
    <div
      className={cn(
        "w-full min-w-0 rounded-md border border-subtle-1 bg-layer-2 hover:border-strong focus-within:border-accent-strong",
        hasError && "border-danger-strong"
      )}
    >
      <RichTextEditor
        key={mount.key}
        ref={editorRef}
        id={`customer-requirement-${editorId}-${instanceId}`}
        editable
        initialValue={mount.initialValue}
        value={null}
        workspaceSlug={workspaceSlug}
        workspaceId={workspaceId}
        projectId={projectId}
        onChange={(_json, html, options) => {
          // 挂载时补节点 id 的伪变更不上抛
          if (options?.isMigrationUpdate) return;
          const next = normalizeRichTextValue(html);
          lastEmitted.current = next;
          onChange(next ?? "");
        }}
        placeholder={placeholder ?? "按 '/' 使用命令"}
        searchMentionCallback={(payload) =>
          workspaceService.searchEntity(workspaceSlug, { ...payload, project_id: projectId })
        }
        uploadFile={handleUpload}
        duplicateFile={handleDuplicate}
        // 删图先记着，保存成功后再真删（见 flushCustomerRequirementAssetDeletions）
        deferAssetDeletion
        onDeferredAssetDelete={async (assetId) => {
          pendingAssetDeletions.add(assetId);
        }}
        containerClassName={cn("pt-2 pr-3", minHeightClassName ?? (tall ? "min-h-[160px]" : "min-h-[88px]"))}
      />
    </div>
  );
});

/** 只读渲染：出真实排版（标题、列表、表格、图片）；空着是灰字「未填写」 */
export const CustomerRequirementRichTextValue = ({
  editorId,
  projectId,
  value,
}: {
  editorId: string;
  projectId: string;
  value: string | null | undefined;
}) =>
  isRichTextValueEmpty(value) ? (
    <p className="py-[5px] text-14 leading-[22px] text-placeholder">未填写</p>
  ) : (
    <ExtraFieldRichTextValue fieldId={`customer-requirement-${editorId}`} value={value} projectId={projectId} />
  );
