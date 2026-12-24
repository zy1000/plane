import { useEffect, useState } from "react";
import { Search, SquarePen, Trash2 } from "lucide-react";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Loader } from "@plane/ui";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { ColumnResizeHandle, useColumnWidths } from "@/components/common/resizable-table-head";
import { SettingsContentWrapper } from "@/components/settings/content-wrapper";
import { SettingsHeading } from "@/components/settings/heading";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { UserService } from "@/services/user.service";
import { ReleasenoteFormModal } from "../components/releasenote-form-modal";
import { releasenoteService } from "../services/releasenote.service";
import type { IReleasenoteItem, TReleasenoteUpdateType } from "../types";

type Props = {
  workspaceSlug: string;
};

const userService = new UserService();

const TYPE_LABEL: Record<TReleasenoteUpdateType, string> = {
  added: "新增",
  fixed: "修复",
  improved: "优化",
};

export const ReleasenoteAdminPage = ({ workspaceSlug }: Props) => {
  const { currentWorkspace } = useWorkspace();
  const [isLoading, setIsLoading] = useState(true);
  const [isAdminLoading, setIsAdminLoading] = useState(true);
  const [isInstanceAdmin, setIsInstanceAdmin] = useState(false);
  const [items, setItems] = useState<IReleasenoteItem[]>([]);
  const [count, setCount] = useState(0);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"" | TReleasenoteUpdateType>("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<IReleasenoteItem | null>(null);
  const pageSize = 10;
  const { hasWidth, widthOf, setWidth, lockPrecedingColumns } = useColumnWidths(
    { select: 44, version: 120, title: 360, type: 100, release_date: 180, actions: 96 },
    `releasenote-admin-widths:v1:${workspaceSlug}`
  );
  const titleLocked = hasWidth("title");
  const tableMinWidth =
    44 + widthOf("version") + widthOf("title") + widthOf("type") + widthOf("release_date") + widthOf("actions");

  const fetchInstanceAdminStatus = async () => {
    try {
      const response = await userService.currentUserInstanceAdminStatus();
      setIsInstanceAdmin(Boolean(response?.is_instance_admin));
    } finally {
      setIsAdminLoading(false);
    }
  };

  const fetchList = async () => {
    setIsLoading(true);
    try {
      const response = await releasenoteService.getReleasenoteList({
        page,
        page_size: pageSize,
        search: search || undefined,
        update_type: typeFilter || undefined,
        include_inactive: true,
      });
      setItems(response?.data ?? []);
      setCount(response?.count ?? 0);
    } catch {
      setToast({
        type: TOAST_TYPE.ERROR,
        title: "加载失败",
        message: "更新日志列表加载失败，请稍后重试",
      });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchInstanceAdminStatus();
  }, []);

  useEffect(() => {
    if (!isInstanceAdmin) return;
    fetchList();
  }, [isInstanceAdmin, page, typeFilter]);

  const handleSearch = async () => {
    setPage(1);
    await fetchList();
  };

  const handleCreateOrUpdate = async (payload: any) => {
    try {
      if (editingItem?.id) await releasenoteService.updateReleasenote(editingItem.id, payload);
      else await releasenoteService.createReleasenote(payload);

      setToast({
        type: TOAST_TYPE.SUCCESS,
        title: editingItem?.id ? "更新成功" : "创建成功",
        message: editingItem?.id ? "更新日志已更新" : "更新日志已创建",
      });
      setEditingItem(null);
      setIsModalOpen(false);
      await fetchList();
    } catch {
      setToast({
        type: TOAST_TYPE.ERROR,
        title: "保存失败",
        message: "请检查表单后重试",
      });
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm("确认删除该日志吗？")) return;
    await releasenoteService.deleteReleasenote(id);
    setToast({
      type: TOAST_TYPE.SUCCESS,
      title: "删除成功",
      message: "更新日志已删除",
    });
    await fetchList();
  };

  const handleBatchDelete = async () => {
    if (!selectedIds.length) return;
    if (!window.confirm(`确认删除选中的 ${selectedIds.length} 条日志吗？`)) return;
    await releasenoteService.batchDeleteReleasenote(selectedIds);
    setSelectedIds([]);
    setToast({
      type: TOAST_TYPE.SUCCESS,
      title: "批量删除成功",
      message: "已删除选中日志",
    });
    await fetchList();
  };

  const totalPages = Math.max(1, Math.ceil(count / pageSize));

  if (isAdminLoading) {
    return (
      <SettingsContentWrapper>
        <Loader>
          <Loader.Item height="120px" />
        </Loader>
      </SettingsContentWrapper>
    );
  }

  if (!isInstanceAdmin) return <NotAuthorizedView section="settings" className="h-auto" />;

  return (
    <SettingsContentWrapper>
      <ReleasenoteFormModal
        isOpen={isModalOpen}
        workspaceSlug={workspaceSlug}
        workspaceId={currentWorkspace?.id}
        initialValue={editingItem}
        onClose={() => {
          setIsModalOpen(false);
          setEditingItem(null);
        }}
        onSubmit={handleCreateOrUpdate}
      />
      <div className="w-full">
        <SettingsHeading
          title="更新日志管理"
          description="管理系统更新日志，支持筛选、编辑与删除"
          button={{
            label: "新增日志",
            onClick: () => {
              setEditingItem(null);
              setIsModalOpen(true);
            },
          }}
        />
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded border border-subtle px-2 py-1.5">
            <Search className="size-4 text-secondary" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索标题或内容"
              className="bg-transparent text-sm outline-none"
            />
          </div>
          <select
            className="h-9 rounded border border-subtle bg-surface-1 px-2 text-sm"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as "" | TReleasenoteUpdateType)}
          >
            <option value="">全部类型</option>
            <option value="added">新增</option>
            <option value="fixed">修复</option>
            <option value="improved">优化</option>
          </select>
          <button
            type="button"
            className="rounded border border-subtle px-3 py-1.5 text-sm"
            onClick={handleSearch}
          >
            查询
          </button>
          <button
            type="button"
            className="rounded border border-red-300 px-3 py-1.5 text-sm text-red-600 disabled:opacity-50"
            onClick={handleBatchDelete}
            disabled={!selectedIds.length}
          >
            批量删除
          </button>
        </div>
        {isLoading ? (
          <Loader>
            <Loader.Item height="200px" />
          </Loader>
        ) : (
          <div className="horizontal-scrollbar scrollbar-sm overflow-x-auto rounded border border-subtle">
            <table
              className="w-full table-fixed divide-y divide-subtle whitespace-nowrap"
              style={titleLocked ? { minWidth: tableMinWidth } : { minWidth: 760 }}
            >
              <colgroup>
                <col style={{ width: 44 }} />
                <col style={{ width: widthOf("version") }} />
                <col style={titleLocked ? { width: widthOf("title") } : undefined} />
                <col style={{ width: widthOf("type") }} />
                <col style={{ width: widthOf("release_date") }} />
                <col style={titleLocked ? undefined : { width: widthOf("actions") }} />
              </colgroup>
              <thead className="border-b border-subtle-1">
                <tr className="divide-x divide-subtle text-13 text-placeholder">
                  <th className="px-2.5 py-2 text-left font-medium" />
                  <th data-col-key="version" className="group/header relative px-2.5 py-2 text-left font-medium">
                    <span className="block truncate">版本</span>
                    <ColumnResizeHandle minWidth={76} onResize={(w) => setWidth("version", w)} />
                  </th>
                  <th data-col-key="title" className="group/header relative px-2.5 py-2 text-left font-medium">
                    <span className="block truncate">标题</span>
                    <ColumnResizeHandle
                      minWidth={160}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("title", w)}
                    />
                  </th>
                  <th data-col-key="type" className="group/header relative px-2.5 py-2 text-left font-medium">
                    <span className="block truncate">类型</span>
                    <ColumnResizeHandle
                      minWidth={68}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("type", w)}
                    />
                  </th>
                  <th data-col-key="release_date" className="group/header relative px-2.5 py-2 text-left font-medium">
                    <span className="block truncate">发布时间</span>
                    <ColumnResizeHandle
                      minWidth={120}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("release_date", w)}
                    />
                  </th>
                  <th className="px-2.5 py-2 text-left font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {items.map((row) => (
                  <tr key={row.id} className="h-[42px] divide-x divide-subtle text-13 text-primary">
                    <td className="px-2.5 py-2 text-center">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(row.id)}
                        onChange={(e) =>
                          setSelectedIds((prev) =>
                            e.target.checked ? [...prev, row.id] : prev.filter((id) => id !== row.id)
                          )
                        }
                      />
                    </td>
                    <td className="truncate px-2.5 py-2 text-xs" title={row.version}>
                      {row.version}
                    </td>
                    <td className="truncate px-2.5 py-2 text-sm" title={row.title}>
                      {row.title}
                    </td>
                    <td className="truncate px-2.5 py-2 text-xs">{TYPE_LABEL[row.update_type]}</td>
                    <td className="truncate px-2.5 py-2 text-xs">
                      {row.release_date ? new Date(row.release_date).toLocaleString() : "-"}
                    </td>
                    <td className="px-2.5 py-2">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          className="text-primary hover:text-primary"
                          onClick={() => {
                            setEditingItem(row);
                            setIsModalOpen(true);
                          }}
                        >
                          <SquarePen className="size-4" />
                        </button>
                        <button
                          type="button"
                          className="text-red-500 hover:text-red-600"
                          onClick={() => {
                            handleDelete(row.id);
                          }}
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-3 flex items-center justify-end gap-2">
          <button
            type="button"
            className="rounded border border-subtle px-3 py-1.5 text-sm disabled:opacity-50"
            disabled={page <= 1}
            onClick={() => setPage((prev) => prev - 1)}
          >
            上一页
          </button>
          <span className="text-sm text-secondary">
            {page} / {totalPages}
          </span>
          <button
            type="button"
            className="rounded border border-subtle px-3 py-1.5 text-sm disabled:opacity-50"
            disabled={page >= totalPages}
            onClick={() => setPage((prev) => prev + 1)}
          >
            下一页
          </button>
        </div>
      </div>
    </SettingsContentWrapper>
  );
};
