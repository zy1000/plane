import { Fragment, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Folder, Loader2 } from "lucide-react";
import { cn } from "@plane/utils";
import { AppModal as Modal } from "@/components/common/app-modal";
import { AssetExplorerService, type TFolderTreeNode } from "@/services/asset-explorer.service";
import type { TTransferSelection } from "../types";
import { collectDisabledMoveTargets, getFolderDisplayName } from "../utils/tree";

type TFolderPickerModalProps = {
  open: boolean;
  mode: "copy" | "move";
  selection: TTransferSelection | null;
  workspaceSlug: string;
  projectId: string;
  service: AssetExplorerService;
  onCancel: () => void;
  onConfirm: (targetFolderId: number) => void | Promise<void>;
};

const collectAllIds = (node: TFolderTreeNode | null, out = new Set<number>()): Set<number> => {
  if (!node) return out;
  out.add(node.id);
  for (const child of node.children ?? []) {
    collectAllIds(child, out);
  }
  return out;
};

export const FolderPickerModal = ({
  open,
  mode,
  selection,
  workspaceSlug,
  projectId,
  service,
  onCancel,
  onConfirm,
}: TFolderPickerModalProps) => {
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [selectedFolderId, setSelectedFolderId] = useState<number | null>(null);
  const [tree, setTree] = useState<TFolderTreeNode | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(() => new Set());

  useEffect(() => {
    if (!open) return;
    let active = true;
    (async () => {
      setLoading(true);
      try {
        const result = await service.getFolderTree(workspaceSlug, projectId);
        if (!active) return;
        const root = result?.tree ?? null;
        setTree(root);
        setExpandedIds(collectAllIds(root));
        setSelectedFolderId(root?.id ?? null);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [open, projectId, service, workspaceSlug]);

  const disabledIds = useMemo(() => {
    if (mode !== "move" || !selection?.folderIds?.length) return new Set<number>();
    return collectDisabledMoveTargets(tree, selection.folderIds);
  }, [mode, selection?.folderIds, tree]);

  const currentParentId = selection?.currentParentId ?? null;

  useEffect(() => {
    if (selectedFolderId !== null && disabledIds.has(selectedFolderId)) {
      setSelectedFolderId(tree?.id ?? null);
    }
  }, [disabledIds, selectedFolderId, tree?.id]);

  const summaryText = useMemo(() => {
    if (!selection) return "";
    if (selection.label) return `「${selection.label}」`;
    const parts: string[] = [];
    if (selection.folderIds.length > 0) parts.push(`${selection.folderIds.length} 个文件夹`);
    if (selection.assetIds.length > 0) parts.push(`${selection.assetIds.length} 个文件`);
    return parts.join("、");
  }, [selection]);

  const toggleExpand = (folderId: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  };

  const isNoopMove = mode === "move" && currentParentId !== null && selectedFolderId === currentParentId;
  const confirmDisabled =
    !selectedFolderId || disabledIds.has(selectedFolderId) || isNoopMove || loading || submitting;

  const handleConfirm = async () => {
    if (!selectedFolderId || confirmDisabled) return;
    setSubmitting(true);
    try {
      await onConfirm(selectedFolderId);
    } finally {
      setSubmitting(false);
    }
  };

  const renderNode = (node: TFolderTreeNode, depth: number) => {
    const children = node.children ?? [];
    const hasChildren = children.length > 0;
    const expanded = hasChildren && expandedIds.has(node.id);
    const disabled = disabledIds.has(node.id);
    const selected = !disabled && selectedFolderId === node.id;
    const isCurrent = currentParentId === node.id;
    const label = getFolderDisplayName(node);

    return (
      <Fragment key={node.id}>
        <div
          role="treeitem"
          aria-selected={selected}
          aria-disabled={disabled}
          onClick={() => {
            if (!disabled) setSelectedFolderId(node.id);
          }}
          className={cn(
            "flex h-[30px] items-center gap-1.5 rounded-md pr-2.5 text-13 select-none transition-colors",
            disabled
              ? "cursor-not-allowed text-tertiary opacity-45"
              : selected
                ? "cursor-pointer bg-accent-subtle font-medium text-accent-primary"
                : "cursor-pointer text-secondary hover:bg-layer-transparent-hover hover:text-primary"
          )}
          style={{ paddingLeft: 8 + depth * 18 }}
        >
          {hasChildren ? (
            <button
              type="button"
              tabIndex={-1}
              aria-label={expanded ? "收起" : "展开"}
              onClick={(e) => {
                e.stopPropagation();
                toggleExpand(node.id);
              }}
              className="grid size-3.5 shrink-0 place-items-center rounded-sm text-tertiary hover:text-primary"
            >
              {expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
            </button>
          ) : (
            <span className="size-3.5 shrink-0" />
          )}

          <Folder
            className={cn("size-3.5 shrink-0", selected ? "text-accent-primary" : "text-tertiary")}
            strokeWidth={1.75}
          />
          <span className="min-w-0 flex-1 truncate" title={label}>
            {label}
          </span>
          {disabled && (
            <span className="shrink-0 rounded bg-layer-3 px-1.5 py-0.5 text-[11px] font-normal text-tertiary">
              不可选
            </span>
          )}
          {!disabled && isCurrent && (
            <span className="shrink-0 rounded bg-layer-3 px-1.5 py-0.5 text-[11px] font-normal text-tertiary">
              当前位置
            </span>
          )}
        </div>
        {expanded && children.map((child) => renderNode(child, depth + 1))}
      </Fragment>
    );
  };

  return (
    <Modal
      open={open}
      title={mode === "copy" ? "复制到" : "移动到"}
      onCancel={onCancel}
      onOk={() => void handleConfirm()}
      okText={mode === "copy" ? "复制至此" : "移动至此"}
      cancelText="取消"
      confirmLoading={submitting}
      okButtonProps={{ disabled: confirmDisabled }}
      width={480}
    >
      <div className="flex flex-col gap-3.5 pt-1 pb-1">
        {summaryText && (
          <div className="flex items-center rounded-lg bg-layer-1 px-3 py-2 text-[12.5px] text-secondary">
            <span className="truncate" title={summaryText}>
              已选：<strong className="font-medium text-primary">{summaryText}</strong>
            </span>
          </div>
        )}

        <div
          role="tree"
          className="vertical-scrollbar scrollbar-sm flex max-h-[340px] flex-col gap-px overflow-y-auto rounded-lg border border-subtle bg-surface-1 p-1.5"
        >
          {loading ? (
            <div className="flex items-center justify-center py-10 text-tertiary">
              <Loader2 className="size-4 animate-spin" />
            </div>
          ) : tree ? (
            renderNode(tree, 0)
          ) : (
            <div className="py-8 text-center text-13 text-tertiary">暂无可选目录</div>
          )}
        </div>
      </div>
    </Modal>
  );
};
