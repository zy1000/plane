import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  ChevronRight,
  ChevronsLeft,
  FileText,
  Folder,
  FolderPlus,
  GripVertical,
  LayoutGrid,
  Lock,
  MoreHorizontal,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { EPageAccess } from "@plane/types";
import type { TPage } from "@plane/types";
import { cn } from "@plane/utils";
import {
  DOCUMENT_TREE_WIDTH_STORAGE_KEY,
  ModuleTreeResizeHandle,
  useModuleTreeResize,
} from "@/components/qa/module-tree";
import type { TDocumentTreeNode } from "@/hooks/documents";
import { useDocumentContentSearch } from "@/hooks/documents";
import type { TTranslateFn } from "./page-errors";
import {
  DOCUMENT_DND_MIME,
  canDropDocumentNode,
  computeDocumentDropMove,
  getActiveDraggingDocId,
  setActiveDraggingDocId,
} from "./document-dnd.helper";
import type { TDocumentDropPosition } from "./document-dnd.helper";

type TContextMenuState = {
  x: number;
  y: number;
  node: TDocumentTreeNode;
} | null;

type Props = {
  workspaceSlug: string;
  projectId: string;
  collapsed: boolean;
  projectName?: string;
  allNodes: TPage[];
  publicTree: TDocumentTreeNode[];
  privateTree: TDocumentTreeNode[];
  publicDocCount: number;
  privateDocCount: number;
  archivedCount: number;
  selectedPageId: string | null;
  activeFolderId: string | null;
  isListHomeView: boolean;
  isArchivedView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  currentUserId?: string;
  canAdminManageAccess: boolean;
  onCollapseTree: () => void;
  onSelectHome: () => void;
  onSelectFolder: (folderId: string) => void;
  onSelectDocument: (pageId: string) => void;
  onSelectArchivedView: () => void;
  onCreateDocument: (parentId: string | null, access: EPageAccess) => void;
  onOpenCreateFolder: (defaultLocation?: string) => void;
  onOpenRenameNode: (node: TPage) => void;
  onOpenMoveNode: (node: TPage) => void;
  onOpenImportModal: () => void;
  onMoveNode: (pageId: string, targetParentId: string | null, sortOrder: number) => void;
  onDuplicateDocument: (pageId: string) => void;
  onToggleLock: (pageId: string, nextLocked: boolean) => void;
  onToggleFavorite: (node: TPage) => void;
  onRequestToggleAccess: (node: TPage) => void;
  onArchiveNode: (pageId: string) => void;
};

function matchesTreeSearch(
  node: TDocumentTreeNode,
  query: string,
  contentMatchIds: Record<string, unknown>,
  t: TTranslateFn
): boolean {
  if (!query) return true;
  if (node.id && contentMatchIds[node.id]) return true;
  const title = (
    node.name?.trim() || (node.is_folder ? t("project_page.untitled_folder") : t("project_page.untitled"))
  ).toLowerCase();
  if (title.includes(query)) return true;
  return node.children.some((child) => matchesTreeSearch(child, query, contentMatchIds, t));
}

export function DocumentTreeSidebar(props: Props) {
  const {
    workspaceSlug,
    projectId,
    collapsed,
    projectName,
    allNodes,
    publicTree,
    privateTree,
    publicDocCount,
    privateDocCount,
    archivedCount,
    selectedPageId,
    activeFolderId,
    isListHomeView,
    isArchivedView,
    canCreate,
    canEdit,
    currentUserId,
    canAdminManageAccess,
    onCollapseTree,
    onSelectHome,
    onSelectFolder,
    onSelectDocument,
    onSelectArchivedView,
    onCreateDocument,
    onOpenCreateFolder,
    onOpenRenameNode,
    onOpenMoveNode,
    onOpenImportModal,
    onMoveNode,
    onDuplicateDocument,
    onToggleLock,
    onToggleFavorite,
    onRequestToggleAccess,
    onArchiveNode,
  } = props;
  const { t } = useTranslation();
  const { width, isResizing, startResize } = useModuleTreeResize({
    defaultWidth: 260,
    minWidth: 200,
    maxWidth: 480,
    storageKey: DOCUMENT_TREE_WIDTH_STORAGE_KEY,
  });

  const [searchQuery, setSearchQuery] = useState("");
  const { matchMap: contentMatchMap } = useDocumentContentSearch(workspaceSlug, projectId, searchQuery);
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<{ targetId: string; pos: TDocumentDropPosition } | null>(null);
  const [contextMenu, setContextMenu] = useState<TContextMenuState>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // 自动展开当前选中文档或文件夹的所有祖先
  useEffect(() => {
    const targetId = selectedPageId || activeFolderId;
    if (!targetId) return;
    const byId = new Map<string, TPage>();
    allNodes.forEach((n) => {
      if (n.id) byId.set(n.id, n);
    });
    const toExpand: Record<string, boolean> = {};
    let curr = byId.get(targetId);
    const seen = new Set<string>();
    while (curr?.parent) {
      const pid = String(curr.parent);
      if (seen.has(pid)) break;
      seen.add(pid);
      toExpand[pid] = true;
      curr = byId.get(pid);
    }
    if (Object.keys(toExpand).length > 0) {
      setExpandedMap((prev) => ({ ...prev, ...toExpand }));
    }
  }, [selectedPageId, activeFolderId, allNodes]);

  useEffect(() => {
    if (!contextMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setContextMenu(null);
      }
    };
    window.addEventListener("mousedown", handleOutside);
    return () => window.removeEventListener("mousedown", handleOutside);
  }, [contextMenu]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const isExpanded = (node: TDocumentTreeNode) => {
    if (normalizedQuery) return true;
    if (node.id in expandedMap) return expandedMap[node.id];
    return Boolean(node.is_folder);
  };

  const toggleExpand = (nodeId: string, currentVal: boolean) => {
    setExpandedMap((prev) => ({ ...prev, [nodeId]: !currentVal }));
  };

  const resolveDraggingId = (e?: React.DragEvent): string | null => {
    const fromTransfer = e?.dataTransfer?.getData(DOCUMENT_DND_MIME);
    return draggingId || fromTransfer || getActiveDraggingDocId();
  };

  const handleDrop = (target: TDocumentTreeNode, pos: TDocumentDropPosition, e?: React.DragEvent) => {
    const dragId = resolveDraggingId(e);
    setDropHint(null);
    setDraggingId(null);
    setActiveDraggingDocId(null);
    if (!dragId || !canDropDocumentNode(allNodes, canEdit, dragId, target, pos)) return;

    const move = computeDocumentDropMove(allNodes, dragId, target, pos);
    if (!move) return;
    if (pos === "inside") {
      setExpandedMap((prev) => ({ ...prev, [target.id]: true }));
    }
    onMoveNode(dragId, move.targetParentId, move.sortOrder);
  };

  const hasNodeMenuActions = (node: TDocumentTreeNode): boolean =>
    Boolean(canCreate || canEdit || !node.is_folder);

  const openMenuAt = (e: React.MouseEvent, node: TDocumentTreeNode) => {
    if (!hasNodeMenuActions(node)) return;
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(e.clientX, window.innerWidth - 196);
    const y = Math.min(e.clientY, window.innerHeight - 280);
    setContextMenu({ x: Math.max(12, x), y: Math.max(12, y), node });
  };

  const renderTreeNodes = (treeList: TDocumentTreeNode[], depth = 0) => {
    const filtered = treeList.filter((n) => matchesTreeSearch(n, normalizedQuery, contentMatchMap, t));
    return filtered.map((node) => {
      const expanded = isExpanded(node);
      const hasChildren = node.children.length > 0;
      const showToggle = Boolean(node.is_folder) || hasChildren;
      const isSelected =
        !isArchivedView &&
        ((!node.is_folder && selectedPageId === node.id) || (isListHomeView && activeFolderId === node.id));
      const hintPos = dropHint?.targetId === node.id ? dropHint.pos : null;
      const displayTitle =
        node.name?.trim() || (node.is_folder ? t("project_page.untitled_folder") : t("project_page.untitled"));

      return (
        <div key={node.id}>
          <div
            draggable={canEdit && !node.is_locked}
            onDragStart={(e) => {
              setDraggingId(node.id);
              setActiveDraggingDocId(node.id);
              e.dataTransfer.setData(DOCUMENT_DND_MIME, node.id);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragEnd={() => {
              setDraggingId(null);
              setActiveDraggingDocId(null);
              setDropHint(null);
            }}
            onDragOver={(e) => {
              const activeDragId = resolveDraggingId();
              if (!activeDragId) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const relY = e.clientY - rect.top;
              let pos: TDocumentDropPosition = "inside";
              if (relY < rect.height * 0.26) pos = "top";
              else if (relY > rect.height * 0.74) pos = "bottom";
              if (!canDropDocumentNode(allNodes, canEdit, activeDragId, node, pos)) {
                setDropHint(null);
                return;
              }
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (dropHint?.targetId !== node.id || dropHint.pos !== pos) {
                setDropHint({ targetId: node.id, pos });
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node) && dropHint?.targetId === node.id) {
                setDropHint(null);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (hintPos) handleDrop(node, hintPos, e);
            }}
            onClick={() => {
              if (node.is_folder) {
                setExpandedMap((prev) => ({ ...prev, [node.id]: true }));
                onSelectFolder(node.id);
              } else {
                onSelectDocument(node.id);
              }
            }}
            onContextMenu={(e) => openMenuAt(e, node)}
            style={{ paddingLeft: `${8 + depth * 16}px` }}
            className={`text-[13.5px] ${cn(
              "group relative mb-0.5 flex h-[34px] cursor-pointer select-none items-center gap-1 rounded-md pr-1.5 transition-colors",
              isSelected
                ? "bg-[#3370FF]/10 font-medium text-[#3370FF] dark:bg-[#5B8CFF]/16 dark:text-[#7BA4FF]"
                : "text-primary hover:bg-layer-1/80",
              hintPos === "inside" && "bg-[#3370FF]/12 outline-1 outline-dashed outline-[#3370FF]"
            )}`}
          >
            {hintPos === "top" && (
              <span className="pointer-events-none absolute -top-px right-1.5 left-3 h-0.5 rounded bg-[#3370FF]" />
            )}
            {hintPos === "bottom" && (
              <span className="pointer-events-none absolute right-1.5 -bottom-px left-3 h-0.5 rounded bg-[#3370FF]" />
            )}

            {canEdit && (
              <span
                className="pointer-events-auto absolute left-0.5 grid h-5 w-2.5 cursor-grab place-items-center text-tertiary opacity-15 transition-opacity group-hover:opacity-70"
                title="拖动调整顺序或移入上级"
              >
                <GripVertical className="size-3" />
              </span>
            )}

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleExpand(node.id, expanded);
              }}
              className={cn(
                "grid size-4.5 shrink-0 place-items-center rounded text-tertiary transition-colors hover:bg-layer-3/70 hover:text-primary",
                !showToggle && "invisible"
              )}
              aria-label={expanded ? "收起" : "展开"}
            >
              <ChevronRight className={cn("size-3.5 transition-transform duration-150", expanded && "rotate-90")} />
            </button>

            <span
              className={cn(
                "mr-0.5 inline-flex size-4.5 shrink-0 items-center justify-center",
                node.is_folder
                  ? "text-[#F5A623]"
                  : isSelected
                    ? "text-[#3370FF] dark:text-[#7BA4FF]"
                    : "text-[#3370FF]/85 dark:text-[#5B8CFF]"
              )}
            >
              {node.is_folder ? <Folder className="size-4 fill-current" /> : <FileText className="size-3.5" />}
            </span>

            <span className="min-w-0 flex-1 truncate" title={displayTitle}>
              {displayTitle}
            </span>

            {!node.is_folder && node.is_locked && (
              <Lock className="mr-0.5 size-3 shrink-0 text-tertiary" aria-label="已锁定" />
            )}

            {(canCreate || hasNodeMenuActions(node)) && (
              <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                {canCreate && (
                  <button
                    type="button"
                    title={
                      node.is_folder ? t("project_page.actions.create_in_folder") : t("project_page.actions.create_sub")
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      setExpandedMap((prev) => ({ ...prev, [node.id]: true }));
                      onCreateDocument(node.id, (node.access ?? 0) as EPageAccess);
                    }}
                    className="grid size-5.5 place-items-center rounded text-secondary hover:bg-layer-3 hover:text-primary"
                  >
                    <Plus className="size-3.5" />
                  </button>
                )}
                {hasNodeMenuActions(node) && (
                  <button
                    type="button"
                    title="更多操作"
                    onClick={(e) => openMenuAt(e, node)}
                    className="grid size-5.5 place-items-center rounded text-secondary hover:bg-layer-3 hover:text-primary"
                  >
                    <MoreHorizontal className="size-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>

          {hasChildren && expanded && <div>{renderTreeNodes(node.children, depth + 1)}</div>}
        </div>
      );
    });
  };

  const canManageMenuNodeAccess = useMemo(() => {
    if (!contextMenu?.node) return false;
    if ((contextMenu.node.access ?? 0) === EPageAccess.PUBLIC) {
      return contextMenu.node.owned_by === currentUserId;
    }
    return canAdminManageAccess || contextMenu.node.owned_by === currentUserId;
  }, [contextMenu, canAdminManageAccess, currentUserId]);

  if (collapsed) return null;

  const totalDocs = publicDocCount + privateDocCount;
  const isHomeActive = isListHomeView && !activeFolderId && !isArchivedView;

  return (
    <aside
      className="relative flex h-full shrink-0 flex-col border-r border-subtle bg-surface-2/75 select-none"
      style={{ width }}
    >
      {/* 飞书知识库头：蓝渐变书本标 + 知识库名 + 收起目录箭头 */}
      <div className="flex h-[52px] shrink-0 items-center justify-between gap-2 px-3">
        <div className="flex min-w-0 items-center gap-2.5 pl-0.5">
          <div className="grid size-6.5 shrink-0 place-items-center rounded-[7px] bg-gradient-to-br from-[#3370FF] to-[#5691FF] text-white shadow-sm">
            <BookOpen className="size-3.5" />
          </div>
          <span
            className="truncate text-[14px] font-semibold text-primary"
            title={projectName || t("project_page.default_space")}
          >
            {projectName ? `${projectName}` : t("project_page.default_space")}
          </span>
        </div>
        <button
          type="button"
          onClick={onCollapseTree}
          title="收起目录"
          className="grid size-7 shrink-0 place-items-center rounded-md text-secondary transition-colors hover:bg-layer-1 hover:text-primary"
        >
          <ChevronsLeft className="size-4" />
        </button>
      </div>

      {/* 柔白圆角搜索框 */}
      <div className="px-3 pb-2.5">
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2.5 size-3.5 text-tertiary" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索标题或正文"
            className="h-8 w-full rounded-md border border-subtle bg-surface-1 pr-7 pl-8 text-[13px] text-primary outline-none transition-all placeholder:text-placeholder focus:border-[#3370FF] focus:ring-2 focus:ring-[#3370FF]/15"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-1.5 grid size-4.5 place-items-center rounded text-tertiary hover:text-primary"
              aria-label="清除搜索"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      </div>

      {/* 主页入口：全部文档展示列表 */}
      <div className="px-2 pb-1.5">
        <button
          type="button"
          onClick={onSelectHome}
          className={`text-[13.5px] ${cn(
            "flex h-[34px] w-full items-center justify-between rounded-md px-2.5 transition-colors",
            isHomeActive
              ? "bg-[#3370FF]/10 font-semibold text-[#3370FF] dark:bg-[#5B8CFF]/16 dark:text-[#7BA4FF]"
              : "font-medium text-primary hover:bg-layer-1/80"
          )}`}
        >
          <span className="inline-flex items-center gap-2">
            <LayoutGrid className="size-4" />
            <span>{t("project_page.sections.all")}</span>
          </span>
          <span
            className={`text-[11px] ${cn(
              "rounded-full px-1.5 py-0.5 font-medium",
              isHomeActive
                ? "bg-[#3370FF]/15 text-[#3370FF] dark:text-[#7BA4FF]"
                : "bg-layer-1 text-tertiary"
            )}`}
          >
            {totalDocs}
          </span>
        </button>
      </div>

      {/* 公开笔记树 & 私有笔记树 */}
      <div className="vertical-scrollbar scrollbar-sm flex-1 overflow-y-auto px-2 py-1">
        <div className="mb-3.5">
          <div className="mb-0.5 flex h-7 items-center justify-between px-2 text-[12px] font-medium text-tertiary">
            <span>{t("project_page.sections.public")}</span>
            {canCreate && (
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  title="新建文件夹"
                  onClick={() => onOpenCreateFolder("root:public")}
                  className="grid size-5.5 place-items-center rounded text-tertiary transition-colors hover:bg-layer-1 hover:text-primary"
                >
                  <FolderPlus className="size-3.5" />
                </button>
                <button
                  type="button"
                  title={t("project_page.actions.create_public")}
                  onClick={() => onCreateDocument(null, EPageAccess.PUBLIC)}
                  className="grid size-5.5 place-items-center rounded text-tertiary transition-colors hover:bg-layer-1 hover:text-primary"
                >
                  <Plus className="size-3.5" />
                </button>
              </div>
            )}
          </div>
          {publicTree.length === 0 ? (
            <div className="px-2.5 py-1.5 text-[12px] text-placeholder">{t("project_page.states.no_public")}</div>
          ) : (
            renderTreeNodes(publicTree)
          )}
        </div>

        <div className="mb-2">
          <div className="mb-0.5 flex h-7 items-center justify-between px-2 text-[12px] font-medium text-tertiary">
            <span>{t("project_page.sections.private")}</span>
            {canCreate && (
              <button
                type="button"
                title={t("project_page.actions.create_private")}
                onClick={() => onCreateDocument(null, EPageAccess.PRIVATE)}
                className="grid size-5.5 place-items-center rounded text-tertiary transition-colors hover:bg-layer-1 hover:text-primary"
              >
                <Plus className="size-3.5" />
              </button>
            )}
          </div>
          {privateTree.length === 0 ? (
            <div className="px-2.5 py-1.5 text-[12px] text-placeholder">{t("project_page.states.no_private")}</div>
          ) : (
            renderTreeNodes(privateTree)
          )}
        </div>
      </div>

      {/* 底部极轻快捷功能区：导入 Markdown + 已归档 */}
      <div className="flex shrink-0 flex-col gap-0.5 border-t border-subtle p-2">
        {canCreate && (
          <button
            type="button"
            onClick={onOpenImportModal}
            className="flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-[13px] text-secondary transition-colors hover:bg-layer-1 hover:text-primary"
          >
            <Upload className="size-3.5" />
            <span>导入</span>
          </button>
        )}
        <button
          type="button"
          onClick={onSelectArchivedView}
          className={`text-[13px] ${cn(
            "flex h-8 w-full items-center justify-between rounded-md px-2.5 transition-colors",
            isArchivedView
              ? "bg-[#3370FF]/10 font-medium text-[#3370FF] dark:bg-[#5B8CFF]/16 dark:text-[#7BA4FF]"
              : "text-secondary hover:bg-layer-1 hover:text-primary"
          )}`}
        >
          <span className="inline-flex items-center gap-2">
            <Trash2 className="size-3.5" />
            <span>回收站</span>
          </span>
          <span
            className={`text-[11px] ${cn(
              "rounded-full px-1.5 py-0.5 font-medium",
              isArchivedView
                ? "bg-[#3370FF]/15 text-[#3370FF] dark:text-[#7BA4FF]"
                : "bg-layer-1 text-tertiary"
            )}`}
          >
            {archivedCount}
          </span>
        </button>
      </div>

      {/* 浮动上下文菜单 */}
      {contextMenu && (
        <div
          ref={menuRef}
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          className="fixed z-50 min-w-44 rounded-lg border border-subtle bg-surface-1 p-1.5 shadow-raised-200"
        >
          {canCreate && (
            <button
              type="button"
              onClick={() => {
                const target = contextMenu.node;
                setContextMenu(null);
                setExpandedMap((prev) => ({ ...prev, [target.id]: true }));
                onCreateDocument(target.id, (target.access ?? 0) as EPageAccess);
              }}
              className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
            >
              {contextMenu.node.is_folder ? t("project_page.actions.create") : t("project_page.actions.create_sub")}
            </button>
          )}

          {canCreate && contextMenu.node.is_folder && (
            <button
              type="button"
              onClick={() => {
                const folderId = contextMenu.node.id;
                setContextMenu(null);
                onOpenCreateFolder(folderId);
              }}
              className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
            >
              新建子文件夹
            </button>
          )}

          {canEdit && !contextMenu.node.is_locked && (
            <button
              type="button"
              onClick={() => {
                const target = contextMenu.node;
                setContextMenu(null);
                onOpenRenameNode(target);
              }}
              className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
            >
              重命名
            </button>
          )}

          {canEdit && !contextMenu.node.is_locked && (
            <button
              type="button"
              onClick={() => {
                const target = contextMenu.node;
                setContextMenu(null);
                onOpenMoveNode(target);
              }}
              className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
            >
              移动到…
            </button>
          )}

          {canCreate && !contextMenu.node.is_folder && (
            <button
              type="button"
              onClick={() => {
                const id = contextMenu.node.id;
                setContextMenu(null);
                onDuplicateDocument(id);
              }}
              className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
            >
              创建副本
            </button>
          )}

          {!contextMenu.node.is_folder && (
            <button
              type="button"
              onClick={() => {
                const target = contextMenu.node;
                setContextMenu(null);
                onToggleFavorite(target);
              }}
              className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
            >
              {contextMenu.node.is_favorite ? "取消收藏" : "加入收藏"}
            </button>
          )}

          {canEdit && !contextMenu.node.is_folder && (
            <button
              type="button"
              onClick={() => {
                const target = contextMenu.node;
                setContextMenu(null);
                onToggleLock(target.id, !target.is_locked);
              }}
              className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
            >
              {contextMenu.node.is_locked ? t("project_page.actions.unlock") : t("project_page.actions.lock")}
            </button>
          )}

          {canEdit && canManageMenuNodeAccess && !contextMenu.node.is_locked && (
            <button
              type="button"
              onClick={() => {
                const target = contextMenu.node;
                setContextMenu(null);
                onRequestToggleAccess(target);
              }}
              className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
            >
              {(contextMenu.node.access ?? 0) === EPageAccess.PUBLIC
                ? contextMenu.node.is_folder
                  ? t("project_page.actions.move_to_private_section")
                  : t("project_page.actions.make_private")
                : contextMenu.node.is_folder
                  ? t("project_page.actions.move_to_public_section")
                  : t("project_page.actions.make_public")}
            </button>
          )}

          {canEdit && !contextMenu.node.is_locked && (
            <>
              <div className="my-1 h-px bg-subtle" />
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.node.id;
                  setContextMenu(null);
                  onArchiveNode(id);
                }}
                className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[13px] text-danger-primary hover:bg-danger-subtle"
              >
                删除
              </button>
            </>
          )}
        </div>
      )}
      <ModuleTreeResizeHandle onMouseDown={startResize} isResizing={isResizing} />
    </aside>
  );
}
