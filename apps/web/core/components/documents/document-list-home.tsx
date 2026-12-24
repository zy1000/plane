import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronsRight,
  FileText,
  Folder,
  GripVertical,
  LayoutGrid,
  List,
  Lock,
  MoreHorizontal,
  Search,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Tooltip } from "@plane/propel/tooltip";
import { EPageAccess } from "@plane/types";
import type { TPage } from "@plane/types";
import { cn } from "@plane/utils";
import { ColumnResizeHandle, useColumnWidths } from "@/components/common/resizable-table-head";
import { buildAncestorChain, collectDescendantIds, useDocumentContentSearch } from "@/hooks/documents";
import { DocumentAddressBar } from "./document-address-bar";
import type { TAddressTabKey } from "./document-address-bar";
import {
  DOCUMENT_DND_MIME,
  canDropDocumentIntoParent,
  canDropDocumentNode,
  computeAppendToParentSortOrder,
  computeDocumentDropMove,
  getActiveDraggingDocId,
  setActiveDraggingDocId,
} from "./document-dnd.helper";
import type { TDocumentDropPosition } from "./document-dnd.helper";
import { formatDocRelativeTime, getDocAvatarChar, getDocAvatarColor } from "./document-ui.helper";
import type { TTranslateFn } from "./page-errors";

type TListTab = TAddressTabKey;
type TListSort = "updated" | "created" | "name" | "manual";
type TListLayout = "table" | "grid";

type TRowMenuState = {
  x: number;
  y: number;
  node: TPage;
} | null;

type Props = {
  workspaceSlug: string;
  projectId: string;
  nodes: TPage[];
  isLoading: boolean;
  isTreeCollapsed: boolean;
  activeFolderId: string | null;
  canCreate: boolean;
  canEdit: boolean;
  currentUserId?: string;
  canAdminManageAccess: boolean;
  onExpandTree: () => void;
  onSelectFolder: (folderId: string | null) => void;
  onSelectDocument: (pageId: string) => void;
  onCreateDocument: (parentId: string | null, access: EPageAccess) => void;
  onOpenCreateFolder: (defaultLocation?: string) => void;
  onOpenImportModal: () => void;
  onMoveNode: (pageId: string, targetParentId: string | null, sortOrder: number) => void;
  onOpenRenameNode: (node: TPage) => void;
  onOpenMoveNode: (node: TPage) => void;
  onDuplicateDocument: (pageId: string) => void;
  onToggleFavorite: (node: TPage) => void;
  onToggleLock: (pageId: string, nextLocked: boolean) => void;
  onRequestToggleAccess: (node: TPage) => void;
  onArchiveNode: (pageId: string) => void;
};

const SORT_LABELS: Record<TListSort, string> = {
  updated: "按更新时间",
  created: "按创建时间",
  name: "按名称",
  manual: "按目录顺序",
};

const DEFAULT_DOC_LIST_WIDTHS: Record<string, number> = {
  name: 340,
  access: 128,
  creator: 176,
  updated: 160,
  actions: 112,
};

function getNodeTitle(node: TPage, t: TTranslateFn): string {
  return node.name?.trim() || (node.is_folder ? t("project_page.untitled_folder") : t("project_page.untitled"));
}

function renderHighlightedSnippet(snippet: string, query: string) {
  const q = query.trim();
  if (!q) return snippet;
  const idx = snippet.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return snippet;
  return (
    <>
      {snippet.slice(0, idx)}
      <mark className="rounded bg-[#3370FF]/15 px-0.5 font-medium text-primary dark:bg-[#5B8CFF]/25">
        {snippet.slice(idx, idx + q.length)}
      </mark>
      {snippet.slice(idx + q.length)}
    </>
  );
}

export function DocumentListHome(props: Props) {
  const {
    workspaceSlug,
    projectId,
    nodes,
    isLoading,
    isTreeCollapsed,
    activeFolderId,
    canCreate,
    canEdit,
    currentUserId,
    canAdminManageAccess,
    onExpandTree,
    onSelectFolder,
    onSelectDocument,
    onCreateDocument,
    onOpenCreateFolder,
    onOpenImportModal,
    onMoveNode,
    onOpenRenameNode,
    onOpenMoveNode,
    onDuplicateDocument,
    onToggleFavorite,
    onToggleLock,
    onRequestToggleAccess,
    onArchiveNode,
  } = props;
  const { t } = useTranslation();

  const [activeTab, setActiveTab] = useState<TListTab>("all");
  const [sortBy, setSortBy] = useState<TListSort>("updated");
  const [layout, setLayout] = useState<TListLayout>("table");
  const [searchQuery, setSearchQuery] = useState("");
  const { matchMap: contentMatchMap } = useDocumentContentSearch(workspaceSlug, projectId, searchQuery);
  const [isSortOpen, setIsSortOpen] = useState(false);
  const [rowMenu, setRowMenu] = useState<TRowMenuState>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<{ targetId: string; pos: TDocumentDropPosition } | null>(null);
  const [addressDropKey, setAddressDropKey] = useState<string | null>(null);
  const { hasWidth, widthOf, setWidth, lockPrecedingColumns } = useColumnWidths(
    DEFAULT_DOC_LIST_WIDTHS,
    `document-list-widths:v1:${workspaceSlug}`
  );
  const docNameLocked = hasWidth("name");
  const docTableMinWidth =
    widthOf("name") + widthOf("access") + widthOf("creator") + widthOf("updated") + widthOf("actions");

  const sortMenuRef = useRef<HTMLDivElement>(null);
  const rowMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isSortOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setIsSortOpen(false);
      }
    };
    window.addEventListener("mousedown", handleOutside);
    return () => window.removeEventListener("mousedown", handleOutside);
  }, [isSortOpen]);

  useEffect(() => {
    if (!rowMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (rowMenuRef.current && !rowMenuRef.current.contains(e.target as Node)) {
        setRowMenu(null);
      }
    };
    window.addEventListener("mousedown", handleOutside);
    return () => window.removeEventListener("mousedown", handleOutside);
  }, [rowMenu]);

  const nodeById = useMemo(() => {
    const map = new Map<string, TPage>();
    nodes.forEach((n) => {
      if (n.id) map.set(n.id, n);
    });
    return map;
  }, [nodes]);

  // 当前浏览的目录容器（可以是文件夹，也可以是含子文档的父文档）
  const activeContainer = activeFolderId ? nodeById.get(activeFolderId) ?? null : null;

  // 当前目录的完整祖先路径链（含自身）
  const containerPathChain = useMemo(() => {
    if (!activeContainer) return [];
    return [...buildAncestorChain(nodes, activeContainer), activeContainer];
  }, [activeContainer, nodes]);

  const rootNodes = useMemo(
    () => nodes.filter((n) => !n.parent || !nodeById.has(String(n.parent))),
    [nodes, nodeById]
  );

  const counts = useMemo(() => {
    const docsOnly = nodes.filter((n) => !n.is_folder);
    const inCurrentDir = activeContainer?.id
      ? nodes.filter((n) => String(n.parent ?? "") === activeContainer.id)
      : rootNodes;
    return {
      all: inCurrentDir.length,
      publicDocs: docsOnly.filter((n) => (n.access ?? 0) === EPageAccess.PUBLIC).length,
      privateDocs: docsOnly.filter((n) => (n.access ?? 0) === EPageAccess.PRIVATE).length,
      starredDocs: docsOnly.filter((n) => Boolean(n.is_favorite)).length,
    };
  }, [nodes, rootNodes, activeContainer]);

  const directChildCountMap = useMemo(() => {
    const map = new Map<string, number>();
    nodes.forEach((n) => {
      if (n.parent) {
        const pid = String(n.parent);
        map.set(pid, (map.get(pid) ?? 0) + 1);
      }
    });
    return map;
  }, [nodes]);

  // 为每个节点预计算所在目录路径（如 公开文档 / 123 / 这是一级文档）
  const itemPathInfoMap = useMemo(() => {
    const publicLabel = t("project_page.sections.public");
    const privateLabel = t("project_page.sections.private");
    const map = new Map<string, { displayPath: string; parentId: string | null }>();
    nodes.forEach((n) => {
      if (!n.id) return;
      const section = (n.access ?? 0) === EPageAccess.PRIVATE ? privateLabel : publicLabel;
      const ancestors = buildAncestorChain(nodes, n);
      const segments = [section, ...ancestors.map((a) => getNodeTitle(a, t))];
      map.set(n.id, {
        displayPath: segments.join(" / "),
        parentId: n.parent ? String(n.parent) : null,
      });
    });
    return map;
  }, [nodes, t]);

  // 是否处于资源管理器单层目录浏览态（非搜索且在「全部」页签或已进入某级目录）
  const isExplorerDirMode = !searchQuery.trim() && (Boolean(activeContainer) || activeTab === "all");

  const sortItems = (list: TPage[]) =>
    [...list].sort((a, b) => {
      if (sortBy === "manual") {
        return (a.sort_order ?? 65535) - (b.sort_order ?? 65535);
      }
      if ((activeTab === "all" || activeContainer) && Boolean(a.is_folder) !== Boolean(b.is_folder)) {
        return a.is_folder ? -1 : 1;
      }
      if (sortBy === "name") {
        return getNodeTitle(a, t).localeCompare(getNodeTitle(b, t), "zh-CN");
      }
      if (sortBy === "created") {
        return (new Date(b.created_at || 0).getTime() || 0) - (new Date(a.created_at || 0).getTime() || 0);
      }
      return (new Date(b.updated_at || 0).getTime() || 0) - (new Date(a.updated_at || 0).getTime() || 0);
    });

  // 资源管理器单层展示列表：始终只展示当前目录直接子项（搜索或跨目录筛选时平铺匹配结果并展示文件路径）
  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list: TPage[];

    if (activeContainer?.id) {
      if (q) {
        const descendantSet = new Set(collectDescendantIds(nodes, activeContainer.id));
        list = nodes.filter((n) => Boolean(n.id && descendantSet.has(n.id)));
      } else {
        list = nodes.filter((n) => String(n.parent ?? "") === activeContainer.id);
      }
    } else if (activeTab === "all") {
      list = q ? [...nodes] : [...rootNodes];
    } else if (activeTab === "recent") {
      list = nodes.filter((n) => !n.is_folder);
    } else if (activeTab === "public") {
      list = nodes.filter((n) => !n.is_folder && (n.access ?? 0) === EPageAccess.PUBLIC);
    } else if (activeTab === "private") {
      list = nodes.filter((n) => !n.is_folder && (n.access ?? 0) === EPageAccess.PRIVATE);
    } else {
      list = nodes.filter((n) => !n.is_folder && Boolean(n.is_favorite));
    }

    if (q) {
      list = list.filter((item) => {
        if (item.id && contentMatchMap[item.id]) return true;
        const title = getNodeTitle(item, t).toLowerCase();
        const author = (item.owned_by_detail?.display_name || "").toLowerCase();
        const pathText = (item.id ? itemPathInfoMap.get(item.id)?.displayPath : "")?.toLowerCase() || "";
        return title.includes(q) || author.includes(q) || pathText.includes(q);
      });
    }

    return sortItems(list);
  }, [nodes, rootNodes, activeContainer, activeTab, searchQuery, sortBy, itemPathInfoMap, contentMatchMap]);

  const currentSummaryText = useMemo(() => {
    const folderCnt = filteredItems.filter((i) => i.is_folder).length;
    const docCnt = filteredItems.length - folderCnt;
    const parts: string[] = [];
    if (folderCnt > 0) parts.push(`${folderCnt} 个文件夹`);
    if (docCnt > 0) parts.push(t("project_page.labels.count", { count: docCnt }));
    return parts.join(" · ") || "0 项";
  }, [filteredItems, t]);

  const handleOpenItem = (item: TPage) => {
    if (!item.id) return;
    if (item.is_folder) {
      onSelectFolder(item.id);
    } else {
      onSelectDocument(item.id);
    }
  };

  const handleGoParent = () => {
    if (!activeContainer) {
      if (activeTab !== "all") setActiveTab("all");
      return;
    }
    const parentId = activeContainer.parent ? String(activeContainer.parent) : null;
    onSelectFolder(parentId && nodeById.has(parentId) ? parentId : null);
  };

  const resolveDraggingId = (e?: React.DragEvent): string | null => {
    const fromTransfer = e?.dataTransfer?.getData(DOCUMENT_DND_MIME);
    return draggingId || fromTransfer || getActiveDraggingDocId();
  };

  const handleStartDrag = (e: React.DragEvent, nodeId?: string) => {
    if (!canEdit || !nodeId) return;
    setDraggingId(nodeId);
    setActiveDraggingDocId(nodeId);
    e.dataTransfer.setData(DOCUMENT_DND_MIME, nodeId);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleEndDrag = () => {
    setDraggingId(null);
    setActiveDraggingDocId(null);
    setDropHint(null);
    setAddressDropKey(null);
  };

  const handleRowDragOver = (e: React.DragEvent, target: TPage) => {
    const activeDragId = resolveDraggingId();
    if (!activeDragId || !target.id) return;

    let pos: TDocumentDropPosition = "inside";
    if (isExplorerDirMode) {
      const rect = e.currentTarget.getBoundingClientRect();
      const relY = e.clientY - rect.top;
      if (relY < rect.height * 0.24) pos = "top";
      else if (relY > rect.height * 0.76) pos = "bottom";

      if (pos === "inside" && !canDropDocumentNode(nodes, canEdit, activeDragId, target, "inside")) {
        pos = relY < rect.height / 2 ? "top" : "bottom";
      }
    }

    if (!canDropDocumentNode(nodes, canEdit, activeDragId, target, pos)) {
      if (dropHint?.targetId === target.id) setDropHint(null);
      return;
    }

    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dropHint?.targetId !== target.id || dropHint.pos !== pos) {
      setDropHint({ targetId: target.id, pos });
    }
  };

  const handleRowDrop = (e: React.DragEvent, target: TPage) => {
    e.preventDefault();
    const activeDragId = resolveDraggingId(e);
    const pos = dropHint?.targetId === target.id ? dropHint.pos : "inside";
    setDropHint(null);
    setDraggingId(null);
    setActiveDraggingDocId(null);

    if (!activeDragId || !target.id || !canDropDocumentNode(nodes, canEdit, activeDragId, target, pos)) return;
    const move = computeDocumentDropMove(nodes, activeDragId, target, pos);
    if (!move) return;

    if (pos !== "inside" && sortBy !== "manual") {
      setSortBy("manual");
    }
    onMoveNode(activeDragId, move.targetParentId, move.sortOrder);
  };

  const handleAddressDragOver = (e: React.DragEvent, targetParentId: string | null, key: string) => {
    const activeDragId = resolveDraggingId();
    if (!canDropDocumentIntoParent(nodes, canEdit, activeDragId, targetParentId)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (addressDropKey !== key) setAddressDropKey(key);
  };

  const handleAddressDrop = (e: React.DragEvent, targetParentId: string | null) => {
    e.preventDefault();
    const activeDragId = resolveDraggingId(e);
    setAddressDropKey(null);
    setDraggingId(null);
    setActiveDraggingDocId(null);
    if (!activeDragId || !canDropDocumentIntoParent(nodes, canEdit, activeDragId, targetParentId)) return;
    const nextOrder = computeAppendToParentSortOrder(nodes, activeDragId, targetParentId);
    onMoveNode(activeDragId, targetParentId, nextOrder);
  };

  const hasRowMenuActions = (node: TPage): boolean =>
    Boolean((canCreate && node.id) || (canEdit && (!node.is_locked || (!node.is_folder && node.id))));

  const openRowMenu = (e: React.MouseEvent, node: TPage) => {
    e.stopPropagation();
    if (!hasRowMenuActions(node)) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const menuWidth = 184;
    const menuHeight = 250;
    const x = Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 12);
    const y = rect.bottom + menuHeight > window.innerHeight ? Math.max(12, rect.top - menuHeight - 6) : rect.bottom + 6;
    setRowMenu({ x: Math.max(12, x), y, node });
  };

  const canManageMenuAccess = useMemo(() => {
    if (!rowMenu?.node) return false;
    if ((rowMenu.node.access ?? 0) === EPageAccess.PUBLIC) {
      return rowMenu.node.owned_by === currentUserId;
    }
    return canAdminManageAccess || rowMenu.node.owned_by === currentUserId;
  }, [rowMenu, canAdminManageAccess, currentUserId]);

  // 新建文件夹目标：若当前下钻在普通父文档下，向上回溯到最近文件夹或对应分区根目录（后端禁止文件夹挂入文档）
  const createFolderLocation = useMemo(() => {
    if (activeContainer) {
      if (activeContainer.is_folder && activeContainer.id) return activeContainer.id;
      const nearestFolder = [...containerPathChain].reverse().find((n) => n.is_folder && n.id);
      if (nearestFolder?.id) return nearestFolder.id;
      return (activeContainer.access ?? 0) === EPageAccess.PRIVATE ? "root:private" : "root:public";
    }
    return activeTab === "private" ? "root:private" : "root:public";
  }, [activeContainer, containerPathChain, activeTab]);

  const createDocParent = activeContainer?.id ?? null;
  const createDocAccess: EPageAccess = activeContainer
    ? ((activeContainer.access ?? 0) as EPageAccess)
    : activeTab === "private"
      ? EPageAccess.PRIVATE
      : EPageAccess.PUBLIC;

  const canGoUp = Boolean(activeContainer || activeTab !== "all");
  const headerTitle = activeContainer ? getNodeTitle(activeContainer, t) : t("project_page.sections.all");

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-surface-1">
      {/* 顶部标题与主操作按钮 */}
      <header className="flex shrink-0 items-center justify-between gap-4 px-7 pt-5 pb-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {isTreeCollapsed && (
            <button
              type="button"
              onClick={onExpandTree}
              title="展开目录"
              className="grid size-7.5 shrink-0 place-items-center rounded-md text-secondary transition-colors hover:bg-layer-1 hover:text-primary"
            >
              <ChevronsRight className="size-4" />
            </button>
          )}

          <h1 className="truncate text-[20px] font-semibold tracking-[-0.01em] text-primary">{headerTitle}</h1>

          <span className="shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-[12px] text-tertiary">
            {filteredItems.length} 项
          </span>

          {activeContainer && !activeContainer.is_folder && activeContainer.id && (
            <button
              type="button"
              onClick={() => onSelectDocument(activeContainer.id!)}
              className="ml-1 h-7 shrink-0 rounded-md border border-[#DCE0E8] bg-surface-1 px-2.5 text-[12px] font-medium text-[#3370FF] transition-colors hover:border-[#3370FF] hover:bg-[#3370FF]/6 dark:border-strong dark:text-[#7BA4FF]"
            >
              打开正文
            </button>
          )}
        </div>

        {canCreate && (
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onOpenImportModal}
              className="h-8 rounded-lg border border-[#DCE0E8] bg-surface-1 px-3 text-[13px] font-medium text-primary shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all hover:border-[#BFC6D4] hover:bg-layer-1/70 whitespace-nowrap dark:border-strong"
            >
              导入
            </button>
            <button
              type="button"
              onClick={() => onOpenCreateFolder(createFolderLocation)}
              className="h-8 rounded-lg border border-[#DCE0E8] bg-surface-1 px-3 text-[13px] font-medium text-primary shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all hover:border-[#BFC6D4] hover:bg-layer-1/70 whitespace-nowrap dark:border-strong"
            >
              新建文件夹
            </button>
            <button
              type="button"
              onClick={() => onCreateDocument(createDocParent, createDocAccess)}
              className="h-8 rounded-lg bg-[#3370FF] px-3.5 text-[13px] font-medium text-white shadow-[0_1px_2px_rgba(51,112,255,0.28)] transition-all hover:bg-[#245BDB] whitespace-nowrap"
            >
              {activeContainer && !activeContainer.is_folder
                ? t("project_page.actions.create_sub")
                : t("project_page.actions.create")}
            </button>
          </div>
        )}
      </header>

      {/* Windows 资源管理器风格可编辑文件路径地址栏 */}
      <DocumentAddressBar
        nodes={nodes}
        activeContainer={activeContainer}
        containerPathChain={containerPathChain}
        activeTab={activeTab}
        searchQuery={searchQuery}
        currentSummaryText={currentSummaryText}
        directChildCountMap={directChildCountMap}
        canGoUp={canGoUp}
        addressDropKey={addressDropKey}
        onGoUp={handleGoParent}
        onSelectFolder={onSelectFolder}
        onSelectDocument={onSelectDocument}
        onSelectTab={setActiveTab}
        onAddressDragOver={handleAddressDragOver}
        onAddressDragLeave={(key) => {
          if (addressDropKey === key) setAddressDropKey(null);
        }}
        onAddressDrop={handleAddressDrop}
      />

      {/* 下划线筛选页签 + 搜索 + 排序 + 视图切换 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-subtle px-7">
        <div className="flex items-center gap-5" role="tablist" aria-label={t("project_page.labels.filter_aria")}>
          {[
            { key: "all" as const, label: "全部", count: counts.all },
            { key: "recent" as const, label: t("project_page.sections.recent") },
            { key: "public" as const, label: t("project_page.sections.public"), count: counts.publicDocs },
            { key: "private" as const, label: t("project_page.sections.private"), count: counts.privateDocs },
            { key: "starred" as const, label: t("project_page.sections.starred"), count: counts.starredDocs },
          ].map((tab) => {
            const active = activeTab === tab.key && !activeContainer;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  if (activeContainer) onSelectFolder(null);
                  setActiveTab(tab.key);
                }}
                className={`text-[13.5px] ${cn(
                  "relative flex items-center gap-1.5 py-2.5 transition-colors whitespace-nowrap",
                  active
                    ? "font-medium text-[#3370FF] dark:text-[#7BA4FF]"
                    : "text-secondary hover:text-primary"
                )}`}
              >
                <span>{tab.label}</span>
                {typeof tab.count === "number" && (
                  <span
                    className={`text-[11.5px] ${cn(
                      active ? "text-[#3370FF]/80 dark:text-[#7BA4FF]" : "text-tertiary"
                    )}`}
                  >
                    {tab.count}
                  </span>
                )}
                {active && (
                  <span className="absolute right-0 bottom-0 left-0 h-[2px] rounded-full bg-[#3370FF] dark:bg-[#5B8CFF]" />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 py-1.5">
          {/* 搜索框 */}
          <div className="relative flex w-56 items-center">
            <Search className="pointer-events-none absolute left-2.5 size-3.5 text-tertiary" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索标题、正文、路径或创建人"
              className="h-7.5 w-full rounded-md border border-transparent bg-surface-2 pr-7 pl-8 text-[12.5px] text-primary outline-none transition-all placeholder:text-placeholder focus:border-[#3370FF] focus:bg-surface-1 focus:ring-2 focus:ring-[#3370FF]/15"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="清空搜索"
                className="absolute right-1.5 grid size-4.5 place-items-center rounded text-tertiary hover:text-primary"
              >
                <X className="size-3" />
              </button>
            )}
          </div>

          {/* 排序下拉 */}
          <div ref={sortMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setIsSortOpen((o) => !o)}
              className="inline-flex h-7.5 items-center gap-1 rounded-md px-2.5 text-[12.5px] text-secondary transition-colors hover:bg-layer-1 hover:text-primary whitespace-nowrap"
            >
              <span>{SORT_LABELS[sortBy]}</span>
              <ChevronDown className="size-3.5" />
            </button>
            {isSortOpen && (
              <div className="absolute top-8.5 right-0 z-30 min-w-34 rounded-lg border border-subtle bg-surface-1 p-1.5 shadow-raised-200">
                {(Object.keys(SORT_LABELS) as TListSort[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setSortBy(key);
                      setIsSortOpen(false);
                    }}
                    className={`text-left text-[13px] ${cn(
                      "flex h-8 w-full items-center rounded-md px-2.5 transition-colors",
                      sortBy === key
                        ? "bg-[#3370FF]/10 font-medium text-[#3370FF] dark:text-[#5B8CFF]"
                        : "text-primary hover:bg-layer-1"
                    )}`}
                  >
                    {SORT_LABELS[key]}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 列表 / 网格视图切换 */}
          <div className="inline-flex items-center gap-0.5 rounded-md bg-surface-2 p-0.5">
            <button
              type="button"
              title="列表视图"
              onClick={() => setLayout("table")}
              className={cn(
                "grid size-6.5 place-items-center rounded-[5px] transition-all",
                layout === "table"
                  ? "bg-surface-1 text-[#3370FF] shadow-raised-100 dark:text-[#5B8CFF]"
                  : "text-tertiary hover:text-primary"
              )}
            >
              <List className="size-3.5" />
            </button>
            <button
              type="button"
              title="网格视图"
              onClick={() => setLayout("grid")}
              className={cn(
                "grid size-6.5 place-items-center rounded-[5px] transition-all",
                layout === "grid"
                  ? "bg-surface-1 text-[#3370FF] shadow-raised-100 dark:text-[#5B8CFF]"
                  : "text-tertiary hover:text-primary"
              )}
            >
              <LayoutGrid className="size-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* 资源管理器单层列表 / 网格滚动区 */}
      <div className="vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-y-auto px-7 pt-2.5 pb-10">
        {isLoading && nodes.length === 0 ? (
          <div className="py-20 text-center text-[13.5px] text-tertiary">{t("project_page.states.loading_list")}</div>
        ) : filteredItems.length === 0 ? (
          <div
            onDragOver={(e) => {
              if (!searchQuery && activeTab !== "starred") {
                handleAddressDragOver(e, activeContainer?.id ?? null, "empty-area");
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node) && addressDropKey === "empty-area") {
                setAddressDropKey(null);
              }
            }}
            onDrop={(e) => {
              if (!searchQuery && activeTab !== "starred") {
                handleAddressDrop(e, activeContainer?.id ?? null);
              }
            }}
            className={cn(
              "rounded-xl py-20 text-center transition-colors",
              addressDropKey === "empty-area" &&
                "bg-[#3370FF]/[0.06] outline-1 outline-dashed -outline-offset-1 outline-[#3370FF] dark:bg-[#5B8CFF]/12"
            )}
          >
            <div className="text-[14.5px] font-medium text-secondary">
              {searchQuery
                ? t("project_page.states.no_match")
                : activeContainer
                  ? activeContainer.is_folder
                    ? "该文件夹暂无内容"
                    : t("project_page.states.no_sub_notes")
                  : activeTab === "starred"
                    ? t("project_page.states.no_starred")
                    : activeTab === "private"
                      ? t("project_page.states.no_private")
                      : t("project_page.states.no_notes")}
            </div>
            <p className="mt-1.5 text-[12.5px] text-tertiary">
              {searchQuery ? "可尝试更换关键词或切换其他筛选分类" : t("project_page.states.empty_list_hint")}
            </p>
          </div>
        ) : layout === "table" ? (
          <div className="horizontal-scrollbar scrollbar-sm overflow-x-auto">
          <table
            className="w-full table-fixed border-collapse"
            style={docNameLocked ? { minWidth: docTableMinWidth } : undefined}
          >
            <colgroup>
              <col style={docNameLocked ? { width: widthOf("name") } : undefined} />
              <col style={{ width: widthOf("access") }} />
              <col style={{ width: widthOf("creator") }} />
              <col style={{ width: widthOf("updated") }} />
              <col style={docNameLocked ? undefined : { width: widthOf("actions") }} />
            </colgroup>
            <thead>
              <tr className="border-b border-subtle text-left text-[12px] font-medium text-tertiary">
                <th data-col-key="name" className="group/header relative h-9.5 px-3">
                  名称
                  <ColumnResizeHandle minWidth={180} onResize={(w) => setWidth("name", w)} />
                </th>
                <th data-col-key="access" className="group/header relative h-9.5 px-3 whitespace-nowrap">
                  可见范围
                  <ColumnResizeHandle
                    minWidth={80}
                    onResizeStart={lockPrecedingColumns}
                    onResize={(w) => setWidth("access", w)}
                  />
                </th>
                <th data-col-key="creator" className="group/header relative h-9.5 px-3 whitespace-nowrap">
                  创建人
                  <ColumnResizeHandle
                    minWidth={96}
                    onResizeStart={lockPrecedingColumns}
                    onResize={(w) => setWidth("creator", w)}
                  />
                </th>
                <th data-col-key="updated" className="group/header relative h-9.5 px-3 whitespace-nowrap">
                  最近更新
                  <ColumnResizeHandle
                    minWidth={100}
                    onResizeStart={lockPrecedingColumns}
                    onResize={(w) => setWidth("updated", w)}
                  />
                </th>
                <th className="h-9.5 px-3 whitespace-nowrap">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-subtle/70">
              {filteredItems.map((item) => {
                const isFolder = Boolean(item.is_folder);
                const isPublic = (item.access ?? 0) === EPageAccess.PUBLIC;
                const displayTitle = getNodeTitle(item, t);
                const childCount = item.id ? (directChildCountMap.get(item.id) ?? 0) : 0;
                const authorName = item.owned_by_detail?.display_name || "项目成员";
                const avatarColor = getDocAvatarColor(item.owned_by || authorName);
                const isMenuActive = Boolean(rowMenu?.node.id && rowMenu.node.id === item.id);
                const isDragging = Boolean(item.id && draggingId === item.id);
                const rowDropPos = item.id && dropHint?.targetId === item.id ? dropHint.pos : null;
                const searchSnippet = searchQuery.trim() && item.id ? contentMatchMap[item.id]?.snippet : "";

                return (
                  <tr
                    key={item.id}
                    draggable={canEdit && !item.is_locked}
                    onDragStart={(e) => handleStartDrag(e, item.id)}
                    onDragEnd={handleEndDrag}
                    onDragOver={(e) => handleRowDragOver(e, item)}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node) && dropHint?.targetId === item.id) {
                        setDropHint(null);
                      }
                    }}
                    onDrop={(e) => handleRowDrop(e, item)}
                    onClick={() => handleOpenItem(item)}
                    className={cn(
                      "group h-[52px] cursor-pointer transition-colors hover:bg-layer-1/60",
                      isDragging && "opacity-45",
                      rowDropPos === "inside" &&
                        "bg-[#3370FF]/[0.08] outline-1 outline-dashed -outline-offset-1 outline-[#3370FF] dark:bg-[#5B8CFF]/15",
                      rowDropPos === "top" && "shadow-[inset_0_2px_0_0_#3370FF]",
                      rowDropPos === "bottom" && "shadow-[inset_0_-2px_0_0_#3370FF]"
                    )}
                  >
                    <td className="px-3">
                      <div className="flex min-w-0 items-center gap-2">
                        {canEdit && (
                          <span
                            title="拖动调整顺序或移入文件夹"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex size-4 shrink-0 cursor-grab items-center justify-center text-[#C2C7D0] transition-colors group-hover:text-secondary active:cursor-grabbing dark:text-tertiary/60"
                          >
                            <GripVertical className="size-3.5" />
                          </span>
                        )}

                        <span
                          className={cn(
                            "grid size-7 shrink-0 place-items-center rounded-md",
                            isFolder
                              ? "bg-[#FFF7E8] text-[#F5A623] dark:bg-[#F5A623]/15"
                              : "bg-[#3370FF]/10 text-[#3370FF] dark:bg-[#5B8CFF]/15 dark:text-[#5B8CFF]"
                          )}
                        >
                          {isFolder ? <Folder className="size-4 fill-current" /> : <FileText className="size-4" />}
                        </span>

                        <span className="truncate text-[14px] font-medium text-primary" title={displayTitle}>
                          {displayTitle}
                        </span>

                        {!isFolder && (
                          <Tooltip
                            tooltipContent={item.is_favorite ? "取消收藏" : "收藏"}
                            position="top"
                            openDelay={120}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleFavorite(item);
                              }}
                              aria-label={item.is_favorite ? "取消收藏" : "收藏"}
                              className={cn(
                                "grid size-6 shrink-0 place-items-center rounded-md transition-all duration-150",
                                item.is_favorite
                                  ? "text-[#F5A623] hover:bg-[#FFF7E6] dark:hover:bg-[#F5A623]/15"
                                  : "text-[#C2C7D0] group-hover:text-tertiary hover:bg-[#FFF7E6] hover:!text-[#F5A623] dark:text-tertiary/60 dark:hover:bg-[#F5A623]/15"
                              )}
                            >
                              <Star className={cn("size-3.5", item.is_favorite && "fill-current")} />
                            </button>
                          </Tooltip>
                        )}

                        {!isFolder && item.is_locked && (
                          <Lock className="size-3.5 shrink-0 text-tertiary" aria-label="已锁定" />
                        )}

                        {isFolder && childCount > 0 && (
                          <span className="shrink-0 rounded bg-surface-2 px-1.5 py-0.5 text-[11.5px] text-tertiary">
                            {childCount} 项
                          </span>
                        )}

                        {!isFolder && childCount > 0 && item.id && (
                          <Tooltip tooltipContent={t("project_page.actions.view_sub")} position="top" openDelay={120}>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectFolder(item.id!);
                              }}
                              className="shrink-0 rounded bg-[#3370FF]/8 px-1.5 py-0.5 text-[11.5px] font-medium text-[#3370FF] transition-colors hover:bg-[#3370FF]/16 dark:bg-[#5B8CFF]/15 dark:text-[#7BA4FF]"
                            >
                              {t("project_page.labels.sub_count", { count: childCount })}
                            </button>
                          </Tooltip>
                        )}

                        {rowDropPos === "inside" && (
                          <span className="ml-1 shrink-0 rounded-full bg-[#3370FF] px-2 py-0.5 text-[11px] font-medium text-white">
                            {isFolder ? t("project_page.actions.move_to_folder") : t("project_page.actions.set_as_sub")}
                          </span>
                        )}
                      </div>
                      {searchSnippet && (
                        <div className="mt-1 truncate pl-9 text-[12px] text-tertiary">
                          {renderHighlightedSnippet(searchSnippet, searchQuery)}
                        </div>
                      )}
                    </td>

                    <td className="px-3 whitespace-nowrap">
                      <span
                        className={`text-[12px] ${cn(
                          "inline-flex h-5.5 items-center rounded px-2 font-medium",
                          isPublic
                            ? "bg-[#3370FF]/10 text-[#3370FF] dark:bg-[#5B8CFF]/15 dark:text-[#7BA4FF]"
                            : "bg-surface-2 text-secondary"
                        )}`}
                      >
                        {isPublic ? "公开" : "私有"}
                      </span>
                    </td>

                    <td className="px-3">
                      <span className="flex min-w-0 items-center gap-2 text-[13px] text-secondary">
                        <span
                          style={{ backgroundColor: avatarColor }}
                          className="grid size-5.5 shrink-0 place-items-center rounded-full text-[10.5px] font-semibold text-white"
                        >
                          {getDocAvatarChar(authorName)}
                        </span>
                        <span className="truncate">{authorName}</span>
                      </span>
                    </td>

                    <td className="px-3 text-[13px] text-tertiary whitespace-nowrap">
                      {formatDocRelativeTime(item.updated_at)}
                    </td>

                    <td className="px-3" onClick={(e) => e.stopPropagation()}>
                      {(() => {
                        const showDelete = Boolean(canEdit && !item.is_locked && item.id);
                        const showMore = hasRowMenuActions(item);
                        if (!showDelete && !showMore) {
                          return <span className="text-[12.5px] text-placeholder">—</span>;
                        }
                        return (
                          <div className="-ml-1.5 flex items-center justify-start gap-1 whitespace-nowrap">
                            {showDelete ? (
                              <Tooltip tooltipContent="删除" position="top" openDelay={120}>
                                <button
                                  type="button"
                                  onClick={() => onArchiveNode(item.id!)}
                                  aria-label="删除"
                                  className="grid size-7.5 place-items-center rounded-lg text-[#8F959E] transition-all duration-150 group-hover:text-secondary hover:bg-danger-subtle hover:!text-danger-primary dark:text-tertiary"
                                >
                                  <Trash2 className="size-[15px]" />
                                </button>
                              </Tooltip>
                            ) : (
                              <span aria-hidden="true" className="inline-block size-7.5 shrink-0" />
                            )}

                            {showMore && (
                              <Tooltip tooltipContent="更多操作" position="top" openDelay={120}>
                                <button
                                  type="button"
                                  onClick={(e) => openRowMenu(e, item)}
                                  aria-label="更多操作"
                                  className={cn(
                                    "grid size-7.5 place-items-center rounded-lg transition-all duration-150",
                                    isMenuActive
                                      ? "bg-layer-2 text-primary"
                                      : "text-[#8F959E] group-hover:text-secondary hover:bg-layer-2 hover:!text-primary dark:text-tertiary"
                                  )}
                                >
                                  <MoreHorizontal className="size-[15px]" />
                                </button>
                              </Tooltip>
                            )}
                          </div>
                        );
                      })()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 pt-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filteredItems.map((item) => {
              const isFolder = Boolean(item.is_folder);
              const isPublic = (item.access ?? 0) === EPageAccess.PUBLIC;
              const displayTitle = getNodeTitle(item);
              const authorName = item.owned_by_detail?.display_name || "项目成员";
              const childCount = item.id ? (directChildCountMap.get(item.id) ?? 0) : 0;
              const pathInfo = item.id ? itemPathInfoMap.get(item.id) : undefined;
              const isCardDragging = Boolean(item.id && draggingId === item.id);
              const isCardDropTarget = Boolean(item.id && dropHint?.targetId === item.id && dropHint.pos === "inside");

              return (
                <div
                  key={item.id}
                  role="button"
                  tabIndex={0}
                  draggable={canEdit && !item.is_locked}
                  onDragStart={(e) => handleStartDrag(e, item.id)}
                  onDragEnd={handleEndDrag}
                  onDragOver={(e) => {
                    const activeDragId = resolveDraggingId();
                    if (!activeDragId || !item.id) return;
                    if (!canDropDocumentNode(nodes, canEdit, activeDragId, item, "inside")) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (dropHint?.targetId !== item.id || dropHint.pos !== "inside") {
                      setDropHint({ targetId: item.id, pos: "inside" });
                    }
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node) && dropHint?.targetId === item.id) {
                      setDropHint(null);
                    }
                  }}
                  onDrop={(e) => handleRowDrop(e, item)}
                  onClick={() => handleOpenItem(item)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      handleOpenItem(item);
                    }
                  }}
                  className={cn(
                    "group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-surface-1 transition-all hover:-translate-y-0.5 hover:border-[#3370FF]/70 hover:shadow-raised-100",
                    isCardDragging && "opacity-45",
                    isCardDropTarget ? "border-[#3370FF] ring-2 ring-[#3370FF]/25" : "border-subtle"
                  )}
                >
                  {isCardDropTarget && (
                    <span className="pointer-events-none absolute top-2.5 right-2.5 z-10 rounded-full bg-[#3370FF] px-2 py-0.5 text-[11px] font-medium text-white shadow-xs">
                      {isFolder ? t("project_page.actions.move_to_folder") : t("project_page.actions.set_as_sub")}
                    </span>
                  )}
                  <div className="flex h-28 flex-col justify-between border-b border-subtle/80 bg-surface-2/70 p-4">
                    {isFolder ? (
                      <div className="grid flex-1 place-items-center text-[#F5A623]">
                        <Folder className="size-10 fill-current opacity-90" />
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2 opacity-70">
                        <span className="h-2 w-3/5 rounded bg-layer-3" />
                        <span className="h-1.5 w-11/12 rounded bg-layer-1" />
                        <span className="h-1.5 w-4/5 rounded bg-layer-1" />
                        <span className="h-1.5 w-1/2 rounded bg-layer-1" />
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`text-[11.5px] ${cn(
                            "inline-flex h-5 items-center rounded px-1.5 font-medium",
                            isPublic
                              ? "bg-[#3370FF]/10 text-[#3370FF] dark:bg-[#5B8CFF]/15 dark:text-[#7BA4FF]"
                              : "bg-surface-1 text-secondary"
                          )}`}
                        >
                          {isPublic ? "公开" : "私有"}
                        </span>
                        {childCount > 0 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (item.id) onSelectFolder(item.id);
                            }}
                            className="inline-flex h-5 items-center rounded bg-surface-1 px-1.5 text-[11px] text-tertiary transition-colors hover:text-[#3370FF]"
                          >
                            {isFolder ? `${childCount} 项` : t("project_page.labels.sub_count", { count: childCount })}
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                        {!isFolder && (
                          <Tooltip
                            tooltipContent={item.is_favorite ? "取消收藏" : "收藏"}
                            position="top"
                            openDelay={120}
                          >
                            <button
                              type="button"
                              onClick={() => onToggleFavorite(item)}
                              aria-label={item.is_favorite ? "取消收藏" : "收藏"}
                              className={cn(
                                "grid size-6.5 place-items-center rounded-md transition-colors",
                                item.is_favorite
                                  ? "text-[#F5A623] hover:bg-[#FFF7E6] dark:hover:bg-[#F5A623]/15"
                                  : "text-[#8F959E] hover:bg-[#FFF7E6] hover:text-[#F5A623] dark:text-tertiary"
                              )}
                            >
                              <Star className={cn("size-3.5", item.is_favorite && "fill-current")} />
                            </button>
                          </Tooltip>
                        )}
                        {hasRowMenuActions(item) && (
                          <Tooltip tooltipContent="更多操作" position="top" openDelay={120}>
                            <button
                              type="button"
                              onClick={(e) => openRowMenu(e, item)}
                              aria-label="更多操作"
                              className="grid size-6.5 place-items-center rounded-md text-[#8F959E] transition-colors hover:bg-surface-1 hover:text-primary dark:text-tertiary"
                            >
                              <MoreHorizontal className="size-3.5" />
                            </button>
                          </Tooltip>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-col gap-1.5 p-3.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={cn(
                          "inline-flex shrink-0",
                          isFolder ? "text-[#F5A623]" : "text-[#3370FF] dark:text-[#5B8CFF]"
                        )}
                      >
                        {isFolder ? <Folder className="size-4 fill-current" /> : <FileText className="size-4" />}
                      </span>
                      <span className="truncate text-[13.5px] font-medium text-primary" title={displayTitle}>
                        {displayTitle}
                      </span>
                    </div>
                    {pathInfo && (
                      <div className="truncate text-[11.5px] text-tertiary" title={pathInfo.displayPath}>
                        {pathInfo.displayPath}
                      </div>
                    )}
                    <div className="flex items-center justify-between pt-0.5 text-[12px] text-tertiary">
                      <span className="truncate">{authorName}</span>
                      <span className="shrink-0">{formatDocRelativeTime(item.updated_at)}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 行操作「更多」浮层菜单 */}
      {rowMenu && (
        <div
          ref={rowMenuRef}
          style={{ left: `${rowMenu.x}px`, top: `${rowMenu.y}px` }}
          className="fixed z-50 min-w-44 rounded-xl border border-subtle bg-surface-1 p-1.5 shadow-[0_10px_28px_rgba(15,23,42,0.12),0_2px_8px_rgba(15,23,42,0.06)]"
        >
          {canCreate && rowMenu.node.id && (
            <button
              type="button"
              onClick={() => {
                const target = rowMenu.node;
                setRowMenu(null);
                if (target.id) onCreateDocument(target.id, (target.access ?? 0) as EPageAccess);
              }}
              className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
            >
              {rowMenu.node.is_folder ? t("project_page.actions.create") : t("project_page.actions.create_sub")}
            </button>
          )}
          {canCreate && rowMenu.node.is_folder && rowMenu.node.id && (
            <button
              type="button"
              onClick={() => {
                const fid = rowMenu.node.id;
                setRowMenu(null);
                if (fid) onOpenCreateFolder(fid);
              }}
              className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
            >
              新建子文件夹
            </button>
          )}
          {canEdit && !rowMenu.node.is_locked && (
            <>
              <button
                type="button"
                onClick={() => {
                  const target = rowMenu.node;
                  setRowMenu(null);
                  onOpenRenameNode(target);
                }}
                className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
              >
                重命名
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = rowMenu.node;
                  setRowMenu(null);
                  onOpenMoveNode(target);
                }}
                className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
              >
                移动到…
              </button>
            </>
          )}
          {canCreate && !rowMenu.node.is_folder && rowMenu.node.id && (
            <button
              type="button"
              onClick={() => {
                const id = rowMenu.node.id;
                setRowMenu(null);
                if (id) onDuplicateDocument(id);
              }}
              className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
            >
              创建副本
            </button>
          )}
          {canEdit && !rowMenu.node.is_folder && rowMenu.node.id && (
            <button
              type="button"
              onClick={() => {
                const target = rowMenu.node;
                setRowMenu(null);
                if (target.id) onToggleLock(target.id, !target.is_locked);
              }}
              className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
            >
              {rowMenu.node.is_locked ? t("project_page.actions.unlock") : t("project_page.actions.lock")}
            </button>
          )}
          {canEdit && canManageMenuAccess && !rowMenu.node.is_locked && (
            <button
              type="button"
              onClick={() => {
                const target = rowMenu.node;
                setRowMenu(null);
                onRequestToggleAccess(target);
              }}
              className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[13px] text-primary hover:bg-layer-1"
            >
              {(rowMenu.node.access ?? 0) === EPageAccess.PUBLIC
                ? rowMenu.node.is_folder
                  ? t("project_page.actions.move_to_private_section")
                  : t("project_page.actions.make_private")
                : rowMenu.node.is_folder
                  ? t("project_page.actions.move_to_public_section")
                  : t("project_page.actions.make_public")}
            </button>
          )}
          {canEdit && !rowMenu.node.is_locked && rowMenu.node.id && (
            <>
              <div className="my-1 h-px bg-subtle" />
              <button
                type="button"
                onClick={() => {
                  const id = rowMenu.node.id;
                  setRowMenu(null);
                  if (id) onArchiveNode(id);
                }}
                className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[13px] text-danger-primary hover:bg-danger-subtle"
              >
                删除
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
