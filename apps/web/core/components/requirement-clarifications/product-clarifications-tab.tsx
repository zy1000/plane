/**
 * 产品需求页下的第 4 个子页签「需求澄清」（?tab=clarifications）。
 *
 * 顶栏左侧提供「全部 / 产品创建 / 项目关联」分段切换，右侧与项目侧共用搜索、筛选、显示列、导出、导入、新建工具栏。
 * 与项目侧双向互通：项目创建的澄清只要关联了本产品研发需求，也会出现在「项目关联」里且可直接编辑。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { observer } from "mobx-react";
import { useSearchParams } from "react-router";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  IUserLite,
  TRequirementClarification,
  TRequirementClarificationExportFormat,
  TRequirementClarificationScope,
  TRequirementClarificationStatus,
} from "@plane/types";
import { AlertModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import { FiltersRow } from "@/components/rich-filters/filters-row";
import { useRequirementClarificationExcelExport } from "@/hooks/store/use-requirement-clarification-excel";
import { getClarificationError, useRequirementClarifications } from "@/hooks/store/use-requirement-clarifications";
import { usePagedRecordNavigation } from "@/hooks/use-detail-record-navigation";
import { useUser } from "@/hooks/store/user";
import { ClarificationFormModal } from "./clarification-form-modal";
import { ClarificationsTable } from "./clarifications-table";
import { ClarificationsToolbar, clarificationMatchesKeyword } from "./clarifications-toolbar";
import { useClarificationColumns } from "./columns";
import { CLARIFICATION_PEEK_PARAM, CLARIFICATION_STATUS_LABEL } from "./constants";
import { ClarificationDrawer } from "./detail/clarification-drawer";
import { ClarificationExcelImportModal } from "./excel-import-modal";
import {
  clarificationFiltersAdapter,
  clarificationMatchesConditions,
  useClarificationFilter,
  useClarificationFiltersConfig,
} from "./filters";

type TSourceSegment = "all" | "product" | "project";

type TDeleteTarget =
  | { mode: "single"; item: TRequirementClarification }
  | { mode: "bulk"; ids: string[] }
  | null;

export const ProductRequirementClarificationsTab = observer(function ProductRequirementClarificationsTab({
  workspaceSlug,
  productId,
  canCreate,
  canEdit,
  canDelete,
  canExport,
}: {
  workspaceSlug: string;
  productId: string;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canExport: boolean;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: currentUser } = useUser();

  const scope = useMemo<TRequirementClarificationScope>(
    () => ({ kind: "product", productId }),
    [productId]
  );

  const store = useRequirementClarifications(workspaceSlug, scope);
  const excelExport = useRequirementClarificationExcelExport(workspaceSlug, scope);

  const [sourceSegment, setSourceSegment] = useState<TSourceSegment>("all");
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pageIndex, setPageIndex] = useState(0);
  const [perPage, setPerPage] = useState(20);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<TDeleteTarget>(null);
  const [peekInitialEdit, setPeekInitialEdit] = useState(false);

  const { hiddenColumns, toggleColumn } = useClarificationColumns(workspaceSlug);

  // ── 筛选 ─────────────────────────────────────────────────────────────────
  const filterConfigs = useClarificationFiltersConfig({
    workspaceSlug,
    currentUser: currentUser as IUserLite | undefined,
    productCategoryDictionary: store.options.product_category,
  });
  const filter = useClarificationFilter({ configs: filterConfigs, scopeKey: `product:${productId}` });
  const conditions = filter.allConditionsForDisplay;

  const counts = useMemo(() => {
    let productCount = 0;
    let projectCount = 0;
    for (const row of store.clarifications) {
      if (row.scope_type === "product") productCount += 1;
      else projectCount += 1;
    }
    return { all: store.clarifications.length, product: productCount, project: projectCount };
  }, [store.clarifications]);

  const visible = useMemo(
    () =>
      store.clarifications.filter((row) => {
        if (sourceSegment === "product" && row.scope_type !== "product") return false;
        if (sourceSegment === "project" && row.scope_type !== "project") return false;
        if (!clarificationMatchesKeyword(row, search)) return false;
        return clarificationMatchesConditions(row, conditions, currentUser?.id);
      }),
    [store.clarifications, sourceSegment, search, conditions, currentUser?.id]
  );

  const filterKey = `${sourceSegment}|${search.trim()}|${JSON.stringify(
    clarificationFiltersAdapter.toExternal(filter.expression)
  )}|${perPage}`;
  useEffect(() => setPageIndex(0), [filterKey]);

  const lastPageIndex = Math.max(0, Math.ceil(visible.length / perPage) - 1);
  const currentPageIndex = Math.min(pageIndex, lastPageIndex);

  useEffect(() => {
    const visibleIds = new Set(visible.map((row) => row.id));
    setSelectedIds((current) => {
      const next = current.filter((id) => visibleIds.has(id));
      return next.length === current.length ? current : next;
    });
  }, [visible]);

  // ── 抽屉 ?rq= 双向同步 ────────────────────────────────────────────────────
  const urlPeekId = searchParams.get(CLARIFICATION_PEEK_PARAM);
  const [peekId, setPeekId] = useState<string | null>(urlPeekId);
  const syncedPeekRef = useRef(urlPeekId);

  useEffect(() => {
    if (urlPeekId === syncedPeekRef.current) return;
    syncedPeekRef.current = urlPeekId;
    setPeekId(urlPeekId);
    if (!urlPeekId) setPeekInitialEdit(false);
  }, [urlPeekId]);

  useEffect(() => {
    if (urlPeekId === peekId) return;
    syncedPeekRef.current = peekId;
    const next = new URLSearchParams(searchParams);
    if (peekId) next.set(CLARIFICATION_PEEK_PARAM, peekId);
    else next.delete(CLARIFICATION_PEEK_PARAM);
    setSearchParams(next, { replace: true });
  }, [peekId, urlPeekId, searchParams, setSearchParams]);

  const handleOpenDetail = (id: string, editMode = false) => {
    setPeekInitialEdit(editMode);
    setPeekId(id);
  };

  const handleCloseDrawer = () => {
    setPeekInitialEdit(false);
    setPeekId(null);
  };

  // ── 导出 / 批量动作 / 删除 ───────────────────────────────────────────────
  const handleExport = async (format: TRequirementClarificationExportFormat) => {
    try {
      await excelExport.exportExcel(format);
    } catch (error) {
      setToast({ type: TOAST_TYPE.ERROR, title: "导出失败", message: getClarificationError(error) });
    }
  };

  const handleBulkStatus = async (status: TRequirementClarificationStatus) => {
    if (!selectedIds.length) return;
    try {
      const res = await store.bulkStatus(selectedIds, status);
      const updated = res.updated_ids.length;
      const skipped = res.skipped.length;
      if (updated === 0 && skipped > 0) {
        setToast({
          type: TOAST_TYPE.INFO,
          title: `所选记录均已是「${CLARIFICATION_STATUS_LABEL[status]}」，无需修改`,
        });
      } else if (skipped > 0) {
        setToast({
          type: TOAST_TYPE.WARNING,
          title: `已将 ${updated} 条改为「${CLARIFICATION_STATUS_LABEL[status]}」，跳过 ${skipped} 条`,
        });
      } else {
        setToast({
          type: TOAST_TYPE.SUCCESS,
          title: `已将 ${updated} 条改为「${CLARIFICATION_STATUS_LABEL[status]}」`,
        });
      }
      setSelectedIds([]);
    } catch (error) {
      setToast({ type: TOAST_TYPE.ERROR, title: "批量修改状态失败", message: getClarificationError(error) });
    }
  };

  const handleBulkAssignee = async (assigneeId: string) => {
    if (!selectedIds.length) return;
    try {
      const res = await store.bulkAssignee(selectedIds, assigneeId);
      const updated = res.updated_ids.length;
      const skipped = res.skipped.length;
      if (updated === 0 && skipped > 0) {
        setToast({ type: TOAST_TYPE.INFO, title: "所选记录负责人均未变化，无需修改" });
      } else if (skipped > 0) {
        setToast({ type: TOAST_TYPE.WARNING, title: `已更新 ${updated} 条的负责人，跳过 ${skipped} 条` });
      } else {
        setToast({ type: TOAST_TYPE.SUCCESS, title: `已更新 ${updated} 条的负责人` });
      }
      setSelectedIds([]);
    } catch (error) {
      setToast({ type: TOAST_TYPE.ERROR, title: "批量修改负责人失败", message: getClarificationError(error) });
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      if (deleteTarget.mode === "single") {
        await store.deleteItem(deleteTarget.item.id);
        setToast({ type: TOAST_TYPE.SUCCESS, title: `已删除 ${deleteTarget.item.code}` });
        if (peekId === deleteTarget.item.id) handleCloseDrawer();
      } else {
        const res = await store.bulkDelete(deleteTarget.ids);
        setToast({ type: TOAST_TYPE.SUCCESS, title: `已删除 ${res.deleted_ids.length} 条需求澄清` });
        setSelectedIds([]);
        if (peekId && res.deleted_ids.includes(peekId)) handleCloseDrawer();
      }
      setDeleteTarget(null);
    } catch (error) {
      setToast({ type: TOAST_TYPE.ERROR, title: "删除失败", message: getClarificationError(error) });
    }
  };

  const hasFilterOrSearch = sourceSegment !== "all" || conditions.length > 0 || search.trim().length > 0;

  const navItems = useMemo(
    () =>
      visible.map((item) => ({
        id: item.id,
        identifier: item.code,
        title: (item.question_stripped ?? "").trim().slice(0, 120),
      })),
    [visible]
  );

  const drawerNav = usePagedRecordNavigation({
    items: navItems,
    activeId: peekId,
    onSelect: (item) => {
      setPeekInitialEdit(false);
      setPeekId(item.id);
      const targetIndex = visible.findIndex((row) => row.id === item.id);
      if (targetIndex >= 0) setPageIndex(Math.floor(targetIndex / perPage));
    },
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface-1">
      {/* 工具栏行：左分段开关 + 右搜索/筛选/显示/导出/导入/新建 */}
      <div className="relative z-20 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-subtle px-4 md:px-6">
        <div
          role="tablist"
          aria-label="来源筛选"
          className="inline-flex items-center rounded-md bg-layer-3 p-0.5"
        >
          {(
            [
              { key: "all", label: `全部 (${counts.all})` },
              { key: "product", label: `产品创建 (${counts.product})` },
              { key: "project", label: `项目关联 (${counts.project})` },
            ] as const
          ).map((seg) => {
            const active = sourceSegment === seg.key;
            return (
              <button
                key={seg.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSourceSegment(seg.key)}
                className={cn(
                  "rounded px-2.5 py-1 text-12 transition-all",
                  active
                    ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                    : "font-medium text-tertiary hover:text-primary"
                )}
              >
                {seg.label}
              </button>
            );
          })}
        </div>

        <ClarificationsToolbar
          search={search}
          onSearchChange={setSearch}
          filter={filter}
          hiddenColumns={hiddenColumns}
          onToggleColumn={toggleColumn}
          canCreate={canCreate}
          canImport={canCreate || canEdit}
          canExport={canExport}
          isExporting={excelExport.isExporting}
          isMutating={store.isMutating}
          onExport={(format) => void handleExport(format)}
          onImport={() => setIsImportOpen(true)}
          onCreate={() => setIsCreateOpen(true)}
        />
      </div>

      <FiltersRow filter={filter} />

      {store.error && !store.isLoading ? (
        <div className="grid flex-1 place-items-center p-6 text-center">
          <div>
            <p className="text-14 font-medium text-primary">加载需求澄清失败</p>
            <p className="mt-1 text-13 text-secondary">{store.error}</p>
            <Button variant="secondary" size="lg" className="mt-3" onClick={() => void store.fetchAll()}>
              重试
            </Button>
          </div>
        </div>
      ) : (
        <ClarificationsTable
          items={visible}
          isLoading={store.isLoading}
          storageKey={`clarification:col-widths:product:${productId}`}
          productCategoryDictionary={store.options.product_category}
          hiddenColumns={hiddenColumns}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          pageIndex={currentPageIndex}
          perPage={perPage}
          onPageChange={setPageIndex}
          onPerPageChange={setPerPage}
          canEdit={canEdit}
          canDelete={canDelete}
          onOpenDetail={handleOpenDetail}
          onDeleteOne={(item) => setDeleteTarget({ mode: "single", item })}
          onBulkStatus={(status) => void handleBulkStatus(status)}
          onBulkAssignee={(assigneeId) => void handleBulkAssignee(assigneeId)}
          onBulkDelete={() => setDeleteTarget({ mode: "bulk", ids: selectedIds })}
          emptyTitle={hasFilterOrSearch ? "没有符合条件的需求澄清" : "暂无需求澄清"}
          emptyDescription={
            hasFilterOrSearch
              ? "请尝试切换来源分段、搜索词或筛选条件。"
              : "当前产品下尚未创建或关联需求澄清记录。"
          }
        />
      )}

      <ClarificationDrawer
        workspaceSlug={workspaceSlug}
        scope={scope}
        clarificationId={peekId ?? undefined}
        productCategoryDictionary={store.options.product_category}
        canEdit={canEdit}
        canDelete={canDelete}
        initialEditing={peekInitialEdit}
        onClose={handleCloseDrawer}
        onUpdated={(detail) => store.applyItem(detail)}
        onDeleted={(id) => {
          store.removeItems([id]);
          handleCloseDrawer();
        }}
        recordNavigation={drawerNav}
      />

      <ClarificationFormModal
        isOpen={isCreateOpen}
        workspaceSlug={workspaceSlug}
        scope={scope}
        productCategoryDictionary={store.options.product_category}
        onClose={() => setIsCreateOpen(false)}
        onCreate={store.createItem}
      />

      <ClarificationExcelImportModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        workspaceSlug={workspaceSlug}
        scope={scope}
        onImported={() => store.fetchAll()}
      />

      <AlertModalCore
        isOpen={Boolean(deleteTarget)}
        handleClose={() => setDeleteTarget(null)}
        handleSubmit={() => void confirmDelete()}
        isSubmitting={store.isMutating}
        title="删除需求澄清"
        content={
          deleteTarget?.mode === "single"
            ? `确定要删除需求澄清「${deleteTarget.item.code}」吗？关联关系将同步解除，此操作不可撤销。`
            : `确定要删除选中的 ${deleteTarget?.ids.length ?? 0} 条需求澄清吗？删除后不可恢复，编号不会复用。`
        }
        primaryButtonText={{ default: "删除", loading: "删除中..." }}
        secondaryButtonText="取消"
      />
    </div>
  );
});
