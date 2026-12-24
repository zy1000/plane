import { useCallback, useEffect, useState } from "react";
import { ChevronsRight, FileText, Folder, Search, X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { EPageAccess } from "@plane/types";
import type { TPage } from "@plane/types";
import { AlertModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import { ColumnResizeHandle, useColumnWidths } from "@/components/common/resizable-table-head";
import { ProjectPageService } from "@/services/page";
import { formatDocDateShort } from "./document-ui.helper";

const pageService = new ProjectPageService();
const PER_PAGE = 20;
const DEFAULT_ARCHIVED_DOC_WIDTHS: Record<string, number> = {
  name: 260,
  parent: 200,
  access: 112,
  creator: 128,
  archived_at: 144,
  actions: 160,
};

type Props = {
  workspaceSlug: string;
  projectId: string;
  refreshKey?: number;
  isTreeCollapsed?: boolean;
  onExpandTree?: () => void;
  canEdit: boolean;
  canDelete: boolean;
  onRestore: (pageId: string) => Promise<boolean>;
  onPermanentDelete: (pageId: string) => Promise<boolean>;
};

export function DocumentArchivedTable(props: Props) {
  const {
    workspaceSlug,
    projectId,
    refreshKey = 0,
    isTreeCollapsed,
    onExpandTree,
    canEdit,
    canDelete,
    onRestore,
    onPermanentDelete,
  } = props;
  const { t } = useTranslation();

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [rows, setRows] = useState<TPage[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [deleteTarget, setDeleteTarget] = useState<TPage | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const { hasWidth, widthOf, setWidth, lockPrecedingColumns } = useColumnWidths(
    DEFAULT_ARCHIVED_DOC_WIDTHS,
    `document-archived-widths:v1:${workspaceSlug}`
  );
  const bothFlexLocked = hasWidth("name") && hasWidth("parent");
  const archivedMinWidth =
    widthOf("name") +
    widthOf("parent") +
    widthOf("access") +
    widthOf("creator") +
    widthOf("archived_at") +
    widthOf("actions");

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  const loadArchived = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await pageService.fetchArchivedPaginated(workspaceSlug, projectId, {
        search: debouncedSearch || undefined,
        page,
        per_page: PER_PAGE,
      });
      const nextTotalPages = Math.max(1, res?.total_pages ?? 1);
      if (page > nextTotalPages) {
        setPage(nextTotalPages);
        return;
      }
      setRows(res?.results ?? []);
      setTotalCount(res?.count ?? 0);
      setTotalPages(nextTotalPages);
    } catch {
      setRows([]);
      setTotalCount(0);
      setTotalPages(1);
    } finally {
      setIsLoading(false);
    }
  }, [workspaceSlug, projectId, debouncedSearch, page]);

  useEffect(() => {
    void loadArchived();
  }, [loadArchived, refreshKey]);

  const handleRestore = async (pageId?: string) => {
    if (!pageId) return;
    const ok = await onRestore(pageId);
    if (ok) void loadArchived();
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget?.id) return;
    setIsDeleting(true);
    try {
      const ok = await onPermanentDelete(deleteTarget.id);
      if (ok) {
        setDeleteTarget(null);
        void loadArchived();
      }
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-surface-1">
      <header className="flex h-[52px] shrink-0 items-center justify-between gap-4 border-b border-subtle px-6">
        <div className="flex items-center gap-2.5">
          {isTreeCollapsed && onExpandTree && (
            <button
              type="button"
              onClick={onExpandTree}
              title="展开目录"
              className="grid size-7.5 place-items-center rounded-md text-secondary transition-colors hover:bg-layer-1 hover:text-primary"
            >
              <ChevronsRight className="size-4" />
            </button>
          )}
          <h1 className="text-[16px] font-semibold text-primary">回收站</h1>
          <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[12px] text-tertiary">{totalCount}</span>
        </div>

        <div className="relative flex w-60 items-center">
          <Search className="pointer-events-none absolute left-2.5 size-3.5 text-tertiary" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("project_page.placeholders.search_archived")}
            className="h-8 w-full rounded-md border border-transparent bg-surface-2 pr-7 pl-8 text-[13px] text-primary outline-none transition-all placeholder:text-placeholder focus:border-[#3370FF] focus:bg-surface-1 focus:ring-2 focus:ring-[#3370FF]/15"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="清空搜索"
              className="absolute right-1.5 grid size-4.5 place-items-center rounded text-tertiary hover:text-primary"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      </header>

      <div className="vertical-scrollbar scrollbar-sm flex-1 overflow-auto px-6 py-5">
        <div className="horizontal-scrollbar scrollbar-sm overflow-x-auto rounded-xl border border-subtle bg-surface-1">
          <table
            className="w-full table-fixed border-collapse text-left text-[13.5px]"
            style={bothFlexLocked ? { minWidth: archivedMinWidth } : undefined}
          >
            <colgroup>
              <col style={hasWidth("name") ? { width: widthOf("name") } : undefined} />
              <col style={hasWidth("parent") ? { width: widthOf("parent") } : undefined} />
              <col style={{ width: widthOf("access") }} />
              <col style={{ width: widthOf("creator") }} />
              <col style={{ width: widthOf("archived_at") }} />
              <col style={bothFlexLocked ? undefined : { width: widthOf("actions") }} />
            </colgroup>
            <thead>
              <tr className="border-b border-subtle bg-surface-2/80 text-[12px] font-medium text-tertiary">
                <th data-col-key="name" className="group/header relative h-10 px-4">
                  {t("project_page.labels.name")}
                  <ColumnResizeHandle minWidth={140} onResize={(w) => setWidth("name", w)} />
                </th>
                <th data-col-key="parent" className="group/header relative h-10 px-4">
                  原上级位置
                  <ColumnResizeHandle
                    minWidth={110}
                    onResizeStart={lockPrecedingColumns}
                    onResize={(w) => setWidth("parent", w)}
                  />
                </th>
                <th data-col-key="access" className="group/header relative h-10 px-4">
                  可见范围
                  <ColumnResizeHandle
                    minWidth={76}
                    onResizeStart={lockPrecedingColumns}
                    onResize={(w) => setWidth("access", w)}
                  />
                </th>
                <th data-col-key="creator" className="group/header relative h-10 px-4">
                  创建人
                  <ColumnResizeHandle
                    minWidth={88}
                    onResizeStart={lockPrecedingColumns}
                    onResize={(w) => setWidth("creator", w)}
                  />
                </th>
                <th data-col-key="archived_at" className="group/header relative h-10 px-4">
                  删除日期
                  <ColumnResizeHandle
                    minWidth={100}
                    onResizeStart={lockPrecedingColumns}
                    onResize={(w) => setWidth("archived_at", w)}
                  />
                </th>
                <th className="h-10 px-4">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-subtle/70">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="h-36 text-center text-[13px] text-tertiary">
                    正在加载回收站记录...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="h-40 text-center">
                    <div className="text-[14px] font-medium text-secondary">回收站为空</div>
                    <div className="mt-1 text-[12.5px] text-placeholder">
                      {t("project_page.states.trash_empty_hint")}
                    </div>
                  </td>
                </tr>
              ) : (
                rows.map((item) => {
                  const isPublic = (item.access ?? 0) === EPageAccess.PUBLIC;
                  const isFolder = Boolean(item.is_folder);
                  const displayTitle =
                    item.name?.trim() ||
                    (isFolder ? t("project_page.untitled_folder") : t("project_page.untitled"));
                  return (
                    <tr key={item.id} className="h-12 transition-colors hover:bg-layer-1/50">
                      <td className="px-4 font-medium text-primary">
                        <div className="flex items-center gap-2.5">
                          <span
                            className={cn(
                              "inline-flex shrink-0",
                              isFolder ? "text-[#F5A623]" : "text-[#3370FF] dark:text-[#5B8CFF]"
                            )}
                          >
                            {isFolder ? <Folder className="size-4 fill-current" /> : <FileText className="size-4" />}
                          </span>
                          <span className="truncate" title={displayTitle}>
                            {displayTitle}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 text-secondary">{item.parent_name || "根目录"}</td>
                      <td className="px-4">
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
                      <td className="px-4 text-secondary">{item.owned_by_detail?.display_name || "—"}</td>
                      <td className="px-4 text-[13px] text-tertiary">
                        {formatDocDateShort(item.archived_at)}
                      </td>
                      <td className="px-4">
                        <div className="flex items-center gap-3.5 whitespace-nowrap">
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => void handleRestore(item.id)}
                              className="text-[12.5px] font-medium text-[#3370FF] hover:underline dark:text-[#5B8CFF]"
                            >
                              恢复
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(item)}
                              className="text-[12.5px] font-medium text-danger-primary hover:underline"
                            >
                              彻底删除
                            </button>
                          )}
                          {!canEdit && !canDelete && <span className="text-placeholder">—</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <footer className="flex h-12 shrink-0 items-center justify-between border-t border-subtle px-6 text-[12.5px] text-secondary">
        <span>共 {totalCount} 项回收站记录</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="h-7 rounded-md border border-subtle bg-surface-1 px-2.5 text-[12px] transition-colors hover:bg-layer-1 disabled:cursor-not-allowed disabled:opacity-40"
          >
            上一页
          </button>
          <span className="px-2 font-medium text-primary">
            {page} / {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="h-7 rounded-md border border-subtle bg-surface-1 px-2.5 text-[12px] transition-colors hover:bg-layer-1 disabled:cursor-not-allowed disabled:opacity-40"
          >
            下一页
          </button>
        </div>
      </footer>

      <AlertModalCore
        isOpen={Boolean(deleteTarget)}
        handleClose={() => setDeleteTarget(null)}
        handleSubmit={handleConfirmDelete}
        isSubmitting={isDeleting}
        title={`彻底删除「${
          deleteTarget?.name?.trim() ||
          (deleteTarget?.is_folder ? t("project_page.untitled_folder") : t("project_page.untitled"))
        }」？`}
        content={t("project_page.states.permanent_delete_warning")}
        primaryButtonText={{ loading: "删除中", default: "彻底删除" }}
      />
    </div>
  );
}
