/**
 * 需求澄清三段富文本（原始需求、问题、回复）：编辑器与只读渲染。
 *
 * 内嵌图片通道按当前作用域自动切换：
 * - 项目侧（scope.kind === "project"）：挂项目下 PROJECT_DESCRIPTION；
 * - 产品侧（scope.kind === "product"）：挂产品下 REQUIREMENT_ATTACHMENT（与产品研发需求同一通道）。
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { observer } from "mobx-react";
import type { EditorRefApi } from "@plane/editor";
import type { TRequirementClarificationScope } from "@plane/types";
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

const mountedEditors = new Set<React.MutableRefObject<EditorRefApi | null>>();
/** 仅追踪本次新建/编辑会话内新上传或复制的资产，防止误删从研发/客户需求预填带入的共享原图 */
const sessionUploadedAssets = new Set<string>();
const pendingAssetDeletions = new Set<string>();

export const areClarificationUploadsDone = (): boolean =>
  [...mountedEditors].every((ref) => !ref.current || ref.current.isEditorReadyToDiscard());

export const isClarificationHtmlEmpty = isRichTextValueEmpty;

export const discardClarificationAssetDeletions = () => {
  pendingAssetDeletions.clear();
  sessionUploadedAssets.clear();
};

export const flushClarificationAssetDeletions = async (
  workspaceSlug: string,
  _scope: TRequirementClarificationScope,
  savedHtml: (string | null | undefined)[]
) => {
  const saved = savedHtml.filter(Boolean).join("\n");
  const targets = [...pendingAssetDeletions].filter(
    (assetId) => sessionUploadedAssets.has(assetId) && !saved.includes(assetId)
  );
  pendingAssetDeletions.clear();
  sessionUploadedAssets.clear();
  await Promise.all(
    targets.map((assetId) => {
      // 统一走工作区资产路径，避免跨作用域编辑时因项目不匹配删除失败
      const src = getEditorAssetSrc({
        assetId,
        workspaceSlug,
      });
      return src ? fileService.deleteNewAsset(src).catch(() => undefined) : undefined;
    })
  );
};

type TEditorProps = {
  editorId: string;
  workspaceSlug: string;
  scope: TRequirementClarificationScope;
  value: string;
  onChange: (html: string) => void;
  placeholder?: string | ((isFocused: boolean, value: string) => string);
  hasError?: boolean;
  minHeightClassName?: string;
};

export const ClarificationRichTextEditor = observer(function ClarificationRichTextEditor(props: TEditorProps) {
  const { editorId, workspaceSlug, scope, value, onChange, placeholder, hasError, minHeightClassName } = props;
  const { getWorkspaceBySlug } = useWorkspace();
  const { uploadEditorAsset, duplicateEditorAsset } = useEditorAsset();
  const workspaceId = getWorkspaceBySlug(workspaceSlug)?.id?.toString();
  const instanceId = useId();
  const [mount, setMount] = useState(() => ({ key: 0, initialValue: normalizeRichTextValue(value) ?? EMPTY_HTML }));
  const lastEmitted = useRef<string | null>(normalizeRichTextValue(value));
  const editorRef = useRef<EditorRefApi | null>(null);
  const projectId = scope.kind === "project" ? scope.projectId : undefined;
  const entityId = scope.kind === "project" ? scope.projectId : scope.productId;
  const assetEntityType =
    scope.kind === "project" ? EFileAssetType.PROJECT_DESCRIPTION : EFileAssetType.REQUIREMENT_ATTACHMENT;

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
        data: { entity_identifier: entityId, entity_type: assetEntityType },
        file,
        projectId,
        workspaceSlug,
      });
      sessionUploadedAssets.add(asset_id);
      return asset_id;
    },
    [assetEntityType, entityId, projectId, uploadEditorAsset, workspaceSlug]
  );

  const handleDuplicate = useCallback(
    async (assetId: string) => {
      const { asset_id } = await duplicateEditorAsset({
        assetId,
        entityId,
        entityType: assetEntityType,
        projectId,
        workspaceSlug,
      });
      sessionUploadedAssets.add(asset_id);
      return asset_id;
    },
    [assetEntityType, duplicateEditorAsset, entityId, projectId, workspaceSlug]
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
        id={`req-clarification-${editorId}-${instanceId}`}
        editable
        initialValue={mount.initialValue}
        value={null}
        workspaceSlug={workspaceSlug}
        workspaceId={workspaceId}
        // 不向编辑器传 projectId：澄清支持项目↔产品双向互通，富文本图片读取统一走工作区资产端点，防止跨侧 404
        projectId={undefined}
        onChange={(_json, html, options) => {
          if (options?.isMigrationUpdate) return;
          const next = normalizeRichTextValue(html);
          lastEmitted.current = next;
          onChange(next ?? "");
        }}
        placeholder={placeholder ?? (() => "")}
        searchMentionCallback={(payload) =>
          workspaceService.searchEntity(workspaceSlug, { ...payload, ...(projectId ? { project_id: projectId } : {}) })
        }
        uploadFile={handleUpload}
        duplicateFile={handleDuplicate}
        deferAssetDeletion
        onDeferredAssetDelete={async (assetId) => {
          if (sessionUploadedAssets.has(assetId)) {
            pendingAssetDeletions.add(assetId);
          }
        }}
        containerClassName={cn("pt-2 pr-3", minHeightClassName ?? "min-h-[112px]")}
      />
    </div>
  );
});

export const ClarificationRichTextValue = ({
  editorId,
  value,
  emptyLabel = "未填写",
}: {
  editorId: string;
  projectId?: string;
  value: string | null | undefined;
  emptyLabel?: string;
}) =>
  isRichTextValueEmpty(value) ? (
    <p className="py-[5px] text-14 leading-[22px] text-placeholder">{emptyLabel}</p>
  ) : (
    // 统一走工作区资产只读端点，确保产品创建/他项目创建的澄清图片在任意互通作用域正常加载
    <ExtraFieldRichTextValue fieldId={`req-clarification-${editorId}`} value={value} projectId={undefined} />
  );
