"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import type { DragEvent, ReactNode } from "react";
import { Dropdown } from "antd";
import type { MenuProps } from "antd";
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Folder,
  FolderInput,
  FolderPlus,
  GripVertical,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Tooltip } from "@plane/ui";
import { cn } from "@plane/utils";
import {
  FILESTORE_TREE_WIDTH_STORAGE_KEY,
  ModuleTreeResizeHandle,
  useModuleTreeResize,
} from "@/components/qa/module-tree/module-tree-resizer";
import type { TAssetFolder, TFolderTreeNode } from "@/services/asset-explorer.service";
import type { TAssetExplorerPermissions, TDragTransferPayload } from "../types";
import {
  FILESTORE_DRAG_MIME,
  folderNodeMatchesQuery,
  getAncestorFolderIds,
  getFolderDisplayName,
} from "../utils/tree";
import { confirmDeleteFolder } from "./confirm-delete";

const INDENT = 16;
const BASE_PADDING = 6;
const GRIP_WIDTH = 12;

type TFolderTreeSidebarProps = {
  open: boolean;
  tree: TFolderTreeNode | null;
  loading?: boolean;
  currentFolderId: number | null;
  permissions: TAssetExplorerPermissions;
  onClose: () => void;
  onSelectFolder: (folderId: number) => void;
  onCreateFolder: (parentFolderId: number) => void;
  onRenameFolder: (folder: TAssetFolder) => void;
  onMoveFolder: (folder: TAssetFolder) => void;
  onCopyFolder: (folder: TAssetFolder) => void;
  onDeleteFolder: (folderId: number) => void | Promise<void>;
  onDragStartTransfer: (payload: TDragTransferPayload) => void;
  onDragEndTransfer: () => void;
  canDropToFolder: (targetFolderId: number) => boolean;
  onDropMoveToFolder: (targetFolderId: number) => void;
};

const TreeHeaderIconButton = ({
  tip,
  onClick,
  children,
}: {
  tip: string;
  onClick: () => void;
  children: ReactNode;
}) => (
  <Tooltip tooltipContent={tip} position="bottom">
    <button
      type="button"
      aria-label={tip}
      onClick={onClick}
      className="flex size-[26px] shrink-0 items-center justify-center rounded-md text-tertiary outline-none hover:bg-layer-transparent-hover hover:text-primary focus-visible:bg-layer-transparent-hover"
    >
      {children}
    </button>
  </Tooltip>
);

const renderHighlighted = (label: string, query: string): ReactNode => {
  const q = query.trim();
  if (!q) return label;
  const idx = label.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return label;
  return (
    <>
      {label.slice(0, idx)}
      <span className="font-semibold text-accent-primary">{label.slice(idx, idx + q.length)}</span>
      {label.slice(idx + q.length)}
    </>
  );
};

export const FolderTreeSidebar = ({
  open,
  tree,
  loading = false,
  currentFolderId,
  permissions,
  onClose,
  onSelectFolder,
  onCreateFolder,
  onRenameFolder,
  onMoveFolder,
  onCopyFolder,
  onDeleteFolder,
  onDragStartTransfer,
  onDragEndTransfer,
  canDropToFolder,
  onDropMoveToFolder,
}: TFolderTreeSidebarProps) => {
  const { width, isResizing, startResize } = useModuleTreeResize({
    defaultWidth: 248,
    minWidth: 200,
    maxWidth: 420,
    storageKey: FILESTORE_TREE_WIDTH_STORAGE_KEY,
  });

  const [expandedIds, setExpandedIds] = useState<Set<number>>(() => new Set());
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [draggingFolderId, setDraggingFolderId] = useState<number | null>(null);
  const [dropTargetId, setDropTargetId] = useState<number | null>(null);
  const [menuOpenFolderId, setMenuOpenFolderId] = useState<number | null>(null);

  // 自动展开当前浏览目录的祖先路径，保持左侧树与右侧列表同步
  useEffect(() => {
    if (!tree || !currentFolderId) return;
    const ancestors = getAncestorFolderIds(tree, currentFolderId);
    if (!ancestors.length) return;
    setExpandedIds((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const id of ancestors) {
        if (!next.has(id)) {
          next.add(id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [currentFolderId, tree]);

  const toggleExpand = useCallback((folderId: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  }, []);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setQuery("");
  }, []);

  const queryLower = query.trim().toLowerCase();
  const searching = queryLower.length > 0;

  const hasAnyMatch = useMemo(() => {
    if (!searching || !tree) return true;
    return (tree.children ?? []).some((child) => folderNodeMatchesQuery(child, queryLower));
  }, [queryLower, searching, tree]);

  if (!open) return null;

  const buildNodeMenu = (node: TFolderTreeNode): MenuProps["items"] => {
    const items: NonNullable<MenuProps["items"]> = [];
    if (permissions.canCreateFolder) {
      items.push({
        key: "new-child",
        label: "新建子文件夹",
        icon: <FolderPlus className="size-3.5" />,
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          onCreateFolder(node.id);
        },
      });
      items.push({
        key: "rename",
        label: "重命名",
        icon: <Pencil className="size-3.5" />,
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          onRenameFolder(node);
        },
      });
    }
    if (permissions.canEdit) {
      if (items.length > 0) items.push({ type: "divider" });
      items.push({
        key: "move",
        label: "移动到",
        icon: <FolderInput className="size-3.5" />,
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          onMoveFolder(node);
        },
      });
      items.push({
        key: "copy",
        label: "复制到",
        icon: <Copy className="size-3.5" />,
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          onCopyFolder(node);
        },
      });
    }
    if (permissions.canDelete) {
      if (items.length > 0) items.push({ type: "divider" });
      items.push({
        key: "delete",
        danger: true,
        label: "删除",
        icon: <Trash2 className="size-3.5" />,
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          confirmDeleteFolder(node.name, () => {
            void onDeleteFolder(node.id);
          });
        },
      });
    }
    return items;
  };

  const handleDragOverRow = (event: DragEvent<HTMLDivElement>, targetFolderId: number) => {
    if (!canDropToFolder(targetFolderId)) {
      if (dropTargetId === targetFolderId) setDropTargetId(null);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    if (dropTargetId !== targetFolderId) setDropTargetId(targetFolderId);
  };

  const handleDropRow = (event: DragEvent<HTMLDivElement>, targetFolderId: number) => {
    if (!canDropToFolder(targetFolderId)) return;
    event.preventDefault();
    event.stopPropagation();
    setDropTargetId(null);
    setDraggingFolderId(null);
    onDropMoveToFolder(targetFolderId);
  };

  const renderRow = (node: TFolderTreeNode, depth: number, isRootNode: boolean) => {
    const children = node.children ?? [];
    const hasChildren = !isRootNode && children.length > 0;
    const expanded = hasChildren && (searching || expandedIds.has(node.id));
    const isSelected = currentFolderId === node.id;
    const label = getFolderDisplayName(node);
    const indent = BASE_PADDING + depth * INDENT;
    const canDrag = !isRootNode && permissions.canEdit;
    const menuItems = !isRootNode ? buildNodeMenu(node) : [];
    const hasMenu = Boolean(menuItems && menuItems.length > 0);
    const isMenuOpen = menuOpenFolderId === node.id;
    const isDropTarget = dropTargetId === node.id;
    const isDragging = draggingFolderId === node.id;

    return (
      <Fragment key={node.id}>
        <div
          role="treeitem"
          aria-selected={isSelected}
          aria-expanded={hasChildren ? expanded : undefined}
          tabIndex={0}
          title={label}
          draggable={canDrag}
          onClick={() => onSelectFolder(node.id)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onSelectFolder(node.id);
            } else if (hasChildren && e.key === "ArrowRight" && !expanded) {
              e.preventDefault();
              toggleExpand(node.id);
            } else if (hasChildren && e.key === "ArrowLeft" && expanded) {
              e.preventDefault();
              toggleExpand(node.id);
            }
          }}
          onDragStart={(e) => {
            if (!canDrag) return;
            e.stopPropagation();
            const payload: TDragTransferPayload = { folderIds: [node.id], assetIds: [] };
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData(FILESTORE_DRAG_MIME, JSON.stringify(payload));
            e.dataTransfer.setData("text/plain", node.name);
            setDraggingFolderId(node.id);
            onDragStartTransfer(payload);
          }}
          onDragEnd={() => {
            setDraggingFolderId(null);
            setDropTargetId(null);
            onDragEndTransfer();
          }}
          onDragOver={(e) => handleDragOverRow(e, node.id)}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null) && dropTargetId === node.id) {
              setDropTargetId(null);
            }
          }}
          onDrop={(e) => handleDropRow(e, node.id)}
          className={cn(
            "group/row relative flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md pr-1.5 outline-none select-none transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-accent-strong focus-visible:ring-inset",
            isSelected
              ? "bg-layer-transparent-active text-primary"
              : "text-secondary hover:bg-layer-transparent-hover hover:text-primary",
            isDropTarget && "bg-accent-subtle text-accent-primary ring-1 ring-accent-strong ring-inset",
            isDragging && "opacity-40"
          )}
          style={{ paddingLeft: indent }}
        >
          {canDrag && (
            <span
              title=""
              className="absolute top-1/2 hidden -translate-y-1/2 cursor-grab items-center justify-center text-placeholder group-hover/row:flex"
              style={{ left: Math.max(0, indent - GRIP_WIDTH), width: GRIP_WIDTH }}
            >
              <GripVertical className="size-3" />
            </span>
          )}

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

          <div className="flex h-full min-w-0 flex-1 items-center gap-[7px]">
            <span className={cn("grid size-3.5 shrink-0 place-items-center", isSelected ? "text-primary" : "text-tertiary")}>
              <Folder className="size-3.5" strokeWidth={1.75} />
            </span>
            <span className={cn("min-w-0 flex-1 truncate text-13", isSelected && "font-medium")}>
              {isRootNode ? label : renderHighlighted(label, query)}
            </span>
            {typeof node.file_count === "number" && (
              <span
                className={`min-w-[22px] shrink-0 text-right text-xs tabular-nums ${
                  isSelected ? "font-medium text-primary" : "text-tertiary"
                } ${hasMenu ? (isMenuOpen ? "hidden" : "group-hover/row:hidden") : ""}`}
              >
                {node.file_count}
              </span>
            )}
            {hasMenu && (
              <span
                className={cn(
                  "ml-0.5 shrink-0",
                  isMenuOpen ? "flex" : "hidden group-hover/row:flex"
                )}
                onClick={(e) => e.stopPropagation()}
              >
                <Dropdown
                  menu={{ items: menuItems }}
                  trigger={["click"]}
                  placement="bottomRight"
                  onOpenChange={(nextOpen) => setMenuOpenFolderId(nextOpen ? node.id : null)}
                >
                  <button
                    type="button"
                    aria-label="更多操作"
                    onClick={(e) => e.stopPropagation()}
                    className={cn(
                      "flex size-5 items-center justify-center rounded-md text-tertiary transition hover:bg-layer-transparent-active hover:text-primary",
                      isMenuOpen && "bg-layer-transparent-active text-primary"
                    )}
                  >
                    <MoreHorizontal className="size-3.5" />
                  </button>
                </Dropdown>
              </span>
            )}
          </div>
        </div>

        {expanded &&
          children
            .filter((child) => !searching || folderNodeMatchesQuery(child, queryLower))
            .map((child) => renderRow(child, depth + 1, false))}
      </Fragment>
    );
  };

  return (
    <aside
      className="relative flex h-full shrink-0 flex-col border-r border-subtle bg-surface-1 select-none"
      style={{ width }}
    >
      <div className="flex h-10 shrink-0 items-center gap-0.5 pt-1 pr-1.5 pl-3">
        {searchOpen ? (
          <>
            <Search className="size-[15px] shrink-0 text-tertiary" strokeWidth={2} />
            <input
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
              type="text"
              value={query}
              placeholder="搜索文件夹"
              aria-label="搜索文件夹"
              className="h-7 min-w-0 flex-1 bg-transparent px-1.5 text-13 text-primary outline-none placeholder:text-placeholder"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") closeSearch();
              }}
            />
            <TreeHeaderIconButton tip="关闭搜索" onClick={closeSearch}>
              <X className="size-[15px]" strokeWidth={2} />
            </TreeHeaderIconButton>
          </>
        ) : (
          <>
            <span className="min-w-0 flex-1 truncate text-12 font-medium text-tertiary">目录</span>
            <TreeHeaderIconButton tip="搜索文件夹" onClick={() => setSearchOpen(true)}>
              <Search className="size-[15px]" strokeWidth={2} />
            </TreeHeaderIconButton>
            {permissions.canCreateFolder && tree && (
              <TreeHeaderIconButton tip="新建一级文件夹" onClick={() => onCreateFolder(tree.id)}>
                <Plus className="size-[15px]" strokeWidth={2} />
              </TreeHeaderIconButton>
            )}
            <TreeHeaderIconButton tip="收起目录" onClick={onClose}>
              <PanelLeftClose className="size-[15px]" strokeWidth={2} />
            </TreeHeaderIconButton>
          </>
        )}
      </div>

      <div
        role="tree"
        className="vertical-scrollbar scrollbar-sm flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-1.5 pt-0.5 pb-3"
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTargetId(null);
        }}
      >
        {loading && !tree && <div className="px-2 py-3 text-13 text-tertiary">加载中…</div>}
        {tree && (
          <>
            {renderRow(tree, 0, true)}
            {(tree.children ?? [])
              .filter((child) => !searching || folderNodeMatchesQuery(child, queryLower))
              .map((child) => renderRow(child, 0, false))}
            {searching && !hasAnyMatch && (
              <div className="px-2 pt-6 text-center text-13 text-tertiary">没有匹配的文件夹</div>
            )}
          </>
        )}
      </div>

      <ModuleTreeResizeHandle onMouseDown={startResize} isResizing={isResizing} />
    </aside>
  );
};
