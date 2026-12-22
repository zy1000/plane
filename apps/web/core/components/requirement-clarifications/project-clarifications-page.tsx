/**
 * 项目需求页里的「需求澄清」固定视图内容（外壳见 projects/requirements/project-requirements-root.tsx）。
 *
 * 与研发需求、客户需求共用同一条视图页签栏（scope="requirements"），视图保存分类（kind="clarification"）、
 * 筛选表达式与显示列。搜索词与抽屉 ?rq= 不进视图。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { observer } from "mobx-react";
import { useParams, useSearchParams } from "react-router";
import { PERMISSION_KEYS } from "@plane/constants";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  IProjectView,
  IUserLite,
  TRequirementClarification,
  TRequirementClarificationExportFormat,
  TRequirementClarificationScope,
  TRequirementClarificationStatus,
} from "@plane/types";
import { AlertModalCore } from "@plane/ui";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { FiltersRow } from "@/components/rich-filters/filters-row";
import { ViewTabsRoot, getFilterPropertyLabels, getFilterSummaryRow } from "@/components/views/in-page";
import type { TViewKindsParams, TViewSnapshot, TViewSummaryRow } from "@/components/views/in-page";
import { useProject } from "@/hooks/store/use-project";
import { useRequirementClarificationExcelExport } from "@/hooks/store/use-requirement-clarification-excel";
import { getClarificationError, useRequirementClarifications } from "@/hooks/store/use-requirement-clarifications";
import { usePagedRecordNavigation } from "@/hooks/use-detail-record-navigation";
import { useUser, useUserPermissions } from "@/hooks/store/user";
import { ClarificationFormModal } from "./clarification-form-modal";
import { ClarificationsTable } from "./clarifications-table";
import { ClarificationsToolbar, clarificationMatchesKeyword } from "./clarifications-toolbar";
import { CLARIFICATION_COLUMNS, useClarificationColumns } from "./columns";
import { CLARIFICATION_PEEK_PARAM, CLARIFICATION_STATUS_LABEL } from "./constants";
import { ClarificationDrawer } from "./detail/clarification-drawer";
import { ClarificationExcelImportModal } from "./excel-import-modal";
import {
  clarificationFiltersAdapter,
  clarificationMatchesConditions,
  useClarificationFilter,
  useClarificationFiltersConfig,
  type TClarificationFilterExpression,
} from "./filters";

type TViewDisplayProperties = { kind?: string; hidden_columns?: string[] };

type TDeleteTarget =
  | { mode: "single"; item: TRequirementClarification }
  | { mode: "bulk"; ids: string[] }
  | null;

export const ProjectRequirementClarificationsPage = observer(function ProjectRequirementClarificationsPage({
  viewKinds,
}: {
  viewKinds: TViewKindsParams;
}) {
  const { workspaceSlug, projectId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const slug = workspaceSlug?.toString() ?? "";
  const project = projectId?.toString() ?? "";

  const { getProjectById } = useProject();
  const { data: currentUser } = useUser();
  const { allowProjectPermissionKeys, workspaceUserInfo } = useUserPermissions();

  const canView = allowProjectPermissionKeys([PERMISSION_KEYS.PROJECT_REQUIREMENT_VIEW], slug, project);
  const canCreate = allowProjectPermissionKeys([PERMISSION_KEYS.PROJECT_REQUIREMENT_CREATE], slug, project);
  const canEdit = allowProjectPermissionKeys([PERMISSION_KEYS.PROJECT_REQUIREMENT_EDIT], slug, project);
  const canDelete = allowProjectPermissionKeys([PERMISSION_KEYS.PROJECT_REQUIREMENT_DELETE], slug, project);
  const canExport = allowProjectPermissionKeys([PERMISSION_KEYS.PROJECT_REQUIREMENT_EXPORT], slug, project);

  const scope = useMemo<TRequirementClarificationScope | undefined>(
    () => (project ? { kind: "project", projectId: project } : undefined),
    [project]
  );

  const store = useRequirementClarifications(slug || undefined, scope);
  const excelExport = useRequirementClarificationExcelExport(slug || undefined, scope);

  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pageIndex, setPageIndex] = useState(0);
  const [perPage, setPerPage] = useState(20);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<TDeleteTarget>(null);
  const [peekInitialEdit, setPeekInitialEdit] = useState(false);

  const { hiddenColumns, setHiddenColumns, toggleColumn } = useClarificationColumns(slug || undefined);

  // ── 筛选 ─────────────────────────────────────────────────────────────────
  const filterConfigs = useClarificationFiltersConfig({
    workspaceSlug: slug,
    projectId: project,
    currentUser: currentUser as IUserLite | undefined,
    productCategoryDictionary: store.options.product_category,
  });
  const filter = useClarificationFilter({ configs: filterConfigs, scopeKey: `project:${project}` });
  const conditions = filter.allConditionsForDisplay;

  const visible = useMemo(
    () =>
      store.clarifications.filter(
        (row) =>
          clarificationMatchesKeyword(row, search) &&
          clarificationMatchesConditions(row, conditions, currentUser?.id)
      ),
    [store.clarifications, search, conditions, currentUser?.id]
  );

  const filterKey = `${search.trim()}|${JSON.stringify(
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

  // ── 视图页签快照 ──────────────────────────────────────────────────────────
  const currentViewSnapshot: TViewSnapshot = {
    rich_filters: clarificationFiltersAdapter.toExternal(
      filter.expression
    ) as unknown as IProjectView["rich_filters"],
    display_properties: {
      kind: "clarification",
      hidden_columns: hiddenColumns,
    } as unknown as IProjectView["display_properties"],
  };

  const applyViewSnapshot = useCallback(
    (snapshot: TViewSnapshot | null) => {
      filter.resetExpression((snapshot?.rich_filters ?? {}) as unknown as TClarificationFilterExpression);
      filter.toggleVisibility(filter.hasActiveFilters);
      const columns = (snapshot?.display_properties as unknown as TViewDisplayProperties | undefined)?.hidden_columns;
      if (Array.isArray(columns)) setHiddenColumns(columns);
    },
    [filter, setHiddenColumns]
  );

  const getViewSummary = useCallback(
    (snapshot: TViewSnapshot): TViewSummaryRow[] => {
      const hidden = new Set(
        (snapshot.display_properties as unknown as TViewDisplayProperties | undefined)?.hidden_columns ?? []
      );
      const visibleCount = CLARIFICATION_COLUMNS.filter((c) => !hidden.has(c.key)).length + 1;
      return [
        { kind: "scope", label: "需求分类", text: "需求澄清" },
        getFilterSummaryRow(snapshot.rich_filters, getFilterPropertyLabels(filter)),
        { kind: "properties", label: "显示列", text: `${visibleCount} 列` },
      ];
    },
    [filter]
  );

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

  if (!slug || !project || !scope) return null;

  if (workspaceUserInfo && !canView) {
    return <NotAuthorizedView section="general" isProjectView className="h-auto" />;
  }

  const projectName = getProjectById(project)?.name;
  const hasFilterOrSearch = conditions.length > 0 || search.trim().length > 0;

  const toolbarNode = (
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
  );

  return (
    <>
      <PageHead title={projectName ? `${projectName} - 需求澄清` : "需求澄清"} />
      <ContentWrapper className="flex min-h-0 flex-col overflow-hidden bg-surface-1">
        <ViewTabsRoot
          workspaceSlug={slug}
          projectId={project}
          scope="requirements"
          allLabel="需求澄清"
          current={currentViewSnapshot}
          apply={applyViewSnapshot}
          compareKeys={["rich_filters", "display_properties"]}
          applyOnMount
          getSummary={getViewSummary}
          kinds={viewKinds}
          disableShareToMode
          trailing={<div ref={setToolbarHost} className="flex items-center gap-2" />}
        />
        {toolbarHost && createPortal(toolbarNode, toolbarHost)}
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
            storageKey={`clarification:col-widths:project:${project}`}
            projectId={project}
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
                ? "请尝试调整搜索词或筛选条件。"
                : "当前项目下尚未创建或关联需求澄清记录。"
            }
          />
        )}
      </ContentWrapper>

      <ClarificationDrawer
        workspaceSlug={slug}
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
        workspaceSlug={slug}
        scope={scope}
        productCategoryDictionary={store.options.product_category}
        onClose={() => setIsCreateOpen(false)}
        onCreate={store.createItem}
      />

      <ClarificationExcelImportModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        workspaceSlug={slug}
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
    </>
  );
});
