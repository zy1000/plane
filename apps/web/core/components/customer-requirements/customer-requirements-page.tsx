/**
 * 项目需求页里「客户需求」这一类的内容（外壳见 projects/requirements/project-requirements-root.tsx）。
 *
 * 布局与研发需求那一类同构：视图页签栏（工具栏挂在右侧）→ 筛选行 → 左模块树 + 右表格。
 * 列表一次全量拉回来，模块 / 搜索 / 筛选 / 分页都在前端做。
 *
 * 视图记住三样：这是客户需求（display_properties.kind）、筛选条件、显示列。
 * 左栏选的模块和搜索词不进视图（同研发需求）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { observer } from "mobx-react";
import { useParams, useSearchParams } from "react-router";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { IProjectView, IUserLite } from "@plane/types";
import { AlertModalCore } from "@plane/ui";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import type { TModuleTreeNode } from "@/components/qa/module-tree";
import { UNASSIGNED_MODULE_KEY } from "@/components/qa/module-tree";
import { RequirementModuleSidebar, type TModuleSidebarStore } from "@/components/requirements/module-tree";
import { FiltersRow } from "@/components/rich-filters/filters-row";
import { FiltersToggle } from "@/components/rich-filters/filters-toggle";
import { ViewTabsRoot, getFilterPropertyLabels, getFilterSummaryRow } from "@/components/views/in-page";
import type { TViewKindsParams, TViewSnapshot, TViewSummaryRow } from "@/components/views/in-page";
import {
  buildCustomerRequirementModulePathMap,
  buildCustomerRequirementModuleSubtreeMap,
  useCustomerRequirementModules,
} from "@/hooks/store/use-customer-requirement-modules";
import { getCustomerRequirementError, useCustomerRequirements } from "@/hooks/store/use-customer-requirements";
import { useProject } from "@/hooks/store/use-project";
import { useUser, useUserPermissions } from "@/hooks/store/user";
import type {
  TCustomerRequirementBulkResult,
  TCustomerRequirementDetail,
  TCustomerRequirementStatus,
} from "@/types/customer-requirement";
import { CustomerRequirementCloseModal } from "./close-modal";
import type { TCustomerRequirementColumnKey } from "./columns";
import { CUSTOMER_REQUIREMENT_COLUMNS, useCustomerRequirementColumns } from "./columns";
import { CUSTOMER_REQUIREMENT_PEEK_PARAM, CUSTOMER_REQUIREMENT_STATUS_LABEL } from "./constants";
import { CustomerRequirementFormModal } from "./customer-requirement-form-modal";
import { CustomerRequirementsTable } from "./customer-requirements-table";
import { CustomerRequirementDrawer } from "./detail/customer-requirement-drawer";
import {
  customerRequirementFiltersAdapter,
  customerRequirementMatchesConditions,
  useCustomerRequirementFilter,
  useCustomerRequirementFiltersConfig,
  type TCustomerRequirementFilterExpression,
} from "./filters";
import { useCustomerRequirementPermissions } from "./permissions";
import { CustomerRequirementSetModuleModal } from "./set-module-modal";
import { CustomerRequirementSubmitReviewModal } from "./submit-review-modal";

/** 客户需求视图把分类和列显隐塞在 display_properties 里（和研发需求视图共用一张表） */
type TViewDisplayProperties = { kind?: string; hidden_columns?: TCustomerRequirementColumnKey[] };

const countDescendants = (node: TModuleTreeNode): number =>
  (node.children ?? []).reduce((sum, child) => sum + 1 + countDescendants(child), 0);

/** 删除模块的确认文案：子模块一并删除，需求移到「未归类」 */
const getModuleDeleteContent = (node: TModuleTreeNode) => {
  const childCount = countDescendants(node);
  const requirementCount = node.count ?? 0;
  const parts = [`确定删除模块「${node.label}」吗？`];
  if (childCount > 0) parts.push(`其下 ${childCount} 个子模块将一并删除。`);
  if (requirementCount > 0) parts.push(`所含 ${requirementCount} 条客户需求移至「未归类」，需求本身不受影响。`);
  return parts.join("");
};

/** 需要先弹窗再执行的批量动作；ids 在弹窗打开那一刻定下来 */
type TPendingAction =
  | { type: "set_module"; ids: string[] }
  | { type: "close"; ids: string[] }
  | { type: "submit_review"; ids: string[] }
  | { type: "delete"; ids: string[] }
  | null;

export const CustomerRequirementsPage = observer(function CustomerRequirementsPage({
  viewKinds,
}: {
  /** 需求页的两类需求（研发 / 客户）：页签栏每类一个固定页签 */
  viewKinds: TViewKindsParams;
}) {
  const { workspaceSlug, projectId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const slug = workspaceSlug?.toString();
  const project = projectId?.toString();

  const { getProjectById } = useProject();
  const { data: currentUser } = useUser();
  const { workspaceUserInfo } = useUserPermissions();
  const permissions = useCustomerRequirementPermissions(slug, project);

  const store = useCustomerRequirements(slug, project);
  const moduleStore = useCustomerRequirementModules(slug, project);
  const { requirements, options } = store;

  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pageIndex, setPageIndex] = useState(0);
  const [perPage, setPerPage] = useState(20);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<TPendingAction>(null);
  const { hiddenColumns, setHiddenColumns, toggleColumn, pinnedIds, setPinnedIds } = useCustomerRequirementColumns(
    slug,
    project
  );

  // ── 筛选 ─────────────────────────────────────────────────────────────────
  const filterConfigs = useCustomerRequirementFiltersConfig({
    workspaceSlug: slug ?? "",
    projectId: project ?? "",
    currentUser: currentUser as IUserLite | undefined,
    options,
  });
  const filter = useCustomerRequirementFilter({ configs: filterConfigs, projectId: project ?? "" });
  const conditions = filter.allConditionsForDisplay;

  const modulePathMap = useMemo(() => buildCustomerRequirementModulePathMap(moduleStore.modules), [moduleStore.modules]);
  const moduleSubtreeMap = useMemo(
    () => buildCustomerRequirementModuleSubtreeMap(moduleStore.modules),
    [moduleStore.modules]
  );

  const keyword = search.trim().toLowerCase();
  const visible = useMemo(() => {
    // 选中父模块要能看到子模块下的需求；「未归类」= 没挂模块的
    const moduleIds =
      selectedModuleId && selectedModuleId !== UNASSIGNED_MODULE_KEY
        ? (moduleSubtreeMap.get(selectedModuleId) ?? new Set([selectedModuleId]))
        : null;
    const rowMatchesKeyword = (row: (typeof requirements)[number]) => {
      if (!keyword) return true;
      if (row.code.toLowerCase().includes(keyword) || row.title.toLowerCase().includes(keyword)) return true;
      for (const val of Object.values(row.data ?? {})) {
        if (typeof val === "string" && val.toLowerCase().includes(keyword)) return true;
      }
      return false;
    };
    return requirements.filter((row) => {
      if (selectedModuleId === UNASSIGNED_MODULE_KEY && row.module_id) return false;
      if (moduleIds && !(row.module_id && moduleIds.has(row.module_id))) return false;
      if (!rowMatchesKeyword(row)) return false;
      return customerRequirementMatchesConditions(row, conditions, currentUser?.id);
    });
  }, [requirements, selectedModuleId, moduleSubtreeMap, keyword, conditions, currentUser?.id]);

  // 条件变了回到第一页；停在越界页（删了几条）时也拉回来
  const filterKey = `${selectedModuleId ?? ""}|${keyword}|${JSON.stringify(
    customerRequirementFiltersAdapter.toExternal(filter.expression)
  )}|${perPage}`;
  useEffect(() => setPageIndex(0), [filterKey]);
  const lastPageIndex = Math.max(0, Math.ceil(visible.length / perPage) - 1);
  const currentPageIndex = Math.min(pageIndex, lastPageIndex);
  const pageRows = useMemo(
    () => visible.slice(currentPageIndex * perPage, (currentPageIndex + 1) * perPage),
    [visible, currentPageIndex, perPage]
  );

  // 勾选只保留还在列表里的（被删、被筛掉的不该留在「已选择 N 条」里）
  useEffect(() => {
    const visibleIds = new Set(visible.map((row) => row.id));
    setSelectedIds((current) => {
      const next = current.filter((id) => visibleIds.has(id));
      return next.length === current.length ? current : next;
    });
  }, [visible]);

  // ── 视图页签：记住分类 + 筛选表达式 + 列显隐 ─────────────────────────────────
  // filter.expression 是 observable，本组件是 observer，每次渲染现算即可
  const currentViewSnapshot: TViewSnapshot = {
    rich_filters: customerRequirementFiltersAdapter.toExternal(
      filter.expression
    ) as unknown as IProjectView["rich_filters"],
    display_properties: {
      kind: "customer",
      hidden_columns: hiddenColumns,
    } as unknown as IProjectView["display_properties"],
  };

  const applyViewSnapshot = useCallback(
    (snapshot: TViewSnapshot | null) => {
      filter.resetExpression((snapshot?.rich_filters ?? {}) as unknown as TCustomerRequirementFilterExpression);
      // 筛选条显隐跟着视图走：带条件就展开（不然看不出视图生效），没条件就收起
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
      const activeCustomIds = (options.fields ?? [])
        .filter((f) => f.is_active)
        .flatMap((f) =>
          f.field_type === "form" ? f.children.filter((c) => c.is_active).map((c) => c.id) : [f.id]
        );
      const allToggleableKeys = [...CUSTOMER_REQUIREMENT_COLUMNS.map((c) => c.key), ...activeCustomIds];
      const visibleCount = allToggleableKeys.filter((k) => !hidden.has(k)).length;
      return [
        { kind: "scope", label: "需求分类", text: "客户需求" },
        getFilterSummaryRow(snapshot.rich_filters, getFilterPropertyLabels(filter)),
        { kind: "properties", label: "显示列", text: `${visibleCount} 列` },
      ];
    },
    [filter, options.fields]
  );

  // ── 抽屉：?ur= 与本地态双向同步（写法同研发需求的 ?peek=）─────────────────────
  const urlPeekId = searchParams.get(CUSTOMER_REQUIREMENT_PEEK_PARAM);
  const [peekId, setPeekId] = useState<string | null>(urlPeekId);
  /** 最后一次由本地态写出去的值，用来把「自己写的」和「外面改的」分开 */
  const syncedPeekRef = useRef(urlPeekId);
  useEffect(() => {
    if (urlPeekId === syncedPeekRef.current) return;
    syncedPeekRef.current = urlPeekId;
    setPeekId(urlPeekId);
  }, [urlPeekId]);
  useEffect(() => {
    if (urlPeekId === peekId) return;
    syncedPeekRef.current = peekId;
    const next = new URLSearchParams(searchParams);
    if (peekId) next.set(CUSTOMER_REQUIREMENT_PEEK_PARAM, peekId);
    else next.delete(CUSTOMER_REQUIREMENT_PEEK_PARAM);
    setSearchParams(next, { replace: true });
  }, [peekId, urlPeekId, searchParams, setSearchParams]);

  // ── 动作 ─────────────────────────────────────────────────────────────────
  const refreshModules = () => void moduleStore.refresh().catch(() => undefined);

  const notifyFailure = (error: unknown) =>
    setToast({ type: TOAST_TYPE.ERROR, title: "操作失败", message: getCustomerRequirementError(error) });

  /** 批量动作的结果提示：做成了几条；有跳过的把原因列出来 */
  const notifyBulk = (result: TCustomerRequirementBulkResult, doneText: string) => {
    const done = result.results.length;
    if (result.skipped.length === 0) {
      setToast({ type: TOAST_TYPE.SUCCESS, title: `${doneText} ${done} 条` });
      return;
    }
    const reasons = result.skipped
      .slice(0, 5)
      .map((item) => `${item.code}（${item.message}）`)
      .join("、");
    setToast({
      type: done > 0 ? TOAST_TYPE.WARNING : TOAST_TYPE.ERROR,
      title: `${doneText} ${done} 条，跳过 ${result.skipped.length} 条`,
      message: result.skipped.length > 5 ? `${reasons} 等` : reasons,
    });
  };

  /** 跑一个批量动作：成功提示并收起弹窗，失败弹 toast、弹窗留着 */
  const runBulk = async (action: () => Promise<TCustomerRequirementBulkResult>, doneText: string) => {
    try {
      const result = await action();
      notifyBulk(result, doneText);
      setPendingAction(null);
      if (result.results.length > 0) setSelectedIds([]);
      return result;
    } catch (error) {
      notifyFailure(error);
      return undefined;
    }
  };

  const handleBulkStatus = (status: TCustomerRequirementStatus) => {
    // 关闭要先填原因，统一填一次
    if (status === "closed") {
      setPendingAction({ type: "close", ids: selectedIds });
      return;
    }
    void runBulk(() => store.setStatus(selectedIds, { status }), `已改为「${CUSTOMER_REQUIREMENT_STATUS_LABEL[status]}」`);
  };

  const handleRowStatus = (requirementId: string, status: TCustomerRequirementStatus) => {
    if (status === "closed") {
      setPendingAction({ type: "close", ids: [requirementId] });
      return;
    }
    void store
      .setStatus([requirementId], { status })
      .then((result) => notifyBulk(result, `已改为「${CUSTOMER_REQUIREMENT_STATUS_LABEL[status]}」`))
      .catch(notifyFailure);
  };

  const handleDelete = async (ids: string[]) => {
    try {
      const deleted = await store.deleteRequirements(ids);
      setToast({ type: TOAST_TYPE.SUCCESS, title: `已删除 ${deleted.length} 条` });
      setPendingAction(null);
      setSelectedIds([]);
      if (peekId && deleted.includes(peekId)) setPeekId(null);
      refreshModules();
    } catch (error) {
      notifyFailure(error);
    }
  };

  /** 抽屉里的动作成功后回灌那一行；换了模块的话左栏计数要跟上 */
  const handleDetailUpdated = (detail: TCustomerRequirementDetail) => {
    const previous = requirements.find((row) => row.id === detail.id);
    store.applyRequirement(detail);
    if (!previous || previous.module_id !== detail.module_id) refreshModules();
  };

  // 删模块后其下的需求回到「未归类」：行上的 module_id 是本地的，要重拉一次才对得上
  const sidebarStore: TModuleSidebarStore = {
    ...moduleStore,
    deleteModule: async (moduleId: string) => {
      await moduleStore.deleteModule(moduleId);
      void store.refresh();
    },
  };

  const pendingRequirements = useMemo(() => {
    const ids = new Set(pendingAction?.ids ?? []);
    return requirements.filter((row) => ids.has(row.id));
  }, [pendingAction, requirements]);

  if (!slug || !project) return null;

  // workspaceUserInfo 还没回来时不要抢先渲染 403：权限是异步取的，先渲染会闪一下
  if (workspaceUserInfo && !permissions.canView) {
    return <NotAuthorizedView section="general" isProjectView className="h-auto" />;
  }

  const projectName = getProjectById(project)?.name;
  const scopeTitle =
    selectedModuleId === UNASSIGNED_MODULE_KEY
      ? "未归类"
      : selectedModuleId
        ? (modulePathMap.get(selectedModuleId) ?? "全部需求")
        : "全部需求";
  const hasActiveFilter = conditions.length > 0 || keyword.length > 0;

  return (
    <>
      <PageHead title={projectName ? `${projectName} - 客户需求` : "客户需求"} />
      <ContentWrapper className="flex min-h-0 flex-col overflow-hidden bg-surface-1">
        <ViewTabsRoot
          workspaceSlug={slug}
          projectId={project}
          scope="requirements"
          allLabel="客户需求"
          current={currentViewSnapshot}
          apply={applyViewSnapshot}
          compareKeys={["rich_filters", "display_properties"]}
          applyOnMount
          getSummary={getViewSummary}
          kinds={viewKinds}
          // 筛选里的人、字典值都是本工作区的，但模块树是本项目的；统一不让存到研发模式
          disableShareToMode
          trailing={<div ref={setToolbarHost} className="flex items-center gap-2" />}
        />
        <FiltersRow filter={filter} />

        {/* 左模块树 + 右表格。保持 min-h-0 / overflow-hidden 链路完整，否则 sticky 表头与分页会被撑破 */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <RequirementModuleSidebar
            store={sidebarStore}
            selectedModuleId={selectedModuleId}
            onSelect={setSelectedModuleId}
            readonly={!permissions.canManageModules}
            lockedRootCategoryName={moduleStore.lockedByDevModeName ?? undefined}
            lockedNote={
              moduleStore.lockedByDevModeName
                ? `由研发模式「${moduleStore.lockedByDevModeName}」统一维护`
                : undefined
            }
            topLevelBlockedNote={moduleStore.lockedByDevModeName ? "一级由研发模式统一维护" : undefined}
            allLabel="全部需求"
            getDeleteConfirmContent={getModuleDeleteContent}
          />
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex h-11 shrink-0 items-center gap-2.5 border-b border-subtle px-page-x">
              <h2 className="truncate text-14 font-semibold text-primary">{scopeTitle}</h2>
              {!store.isLoading && <span className="shrink-0 text-13 text-tertiary">共 {visible.length} 条</span>}
            </div>
            <CustomerRequirementsTable
              workspaceSlug={slug}
              projectId={project}
              rows={pageRows}
              totalCount={visible.length}
              isProjectEmpty={requirements.length === 0}
              pageIndex={currentPageIndex}
              perPage={perPage}
              onPageChange={setPageIndex}
              onPerPageChange={setPerPage}
              isLoading={store.isLoading}
              isMutating={store.isMutating}
              error={store.error}
              onRetry={() => void store.refresh()}
              modules={moduleStore.modules}
              modulePathMap={modulePathMap}
              options={options}
              hiddenColumns={hiddenColumns}
              onToggleColumn={toggleColumn}
              pinnedIds={pinnedIds}
              onPinnedIdsChange={setPinnedIds}
              search={search}
              onSearchChange={setSearch}
              hasActiveFilter={hasActiveFilter}
              onClearFilters={() => {
                void filter.clearFilters();
                setSearch("");
              }}
              toolbarPortalEl={toolbarHost}
              toolbarAfterSearch={<FiltersToggle filter={filter} />}
              permissions={permissions}
              selectedIds={selectedIds}
              onSelectedIdsChange={setSelectedIds}
              onOpenDetail={setPeekId}
              onCreate={() => setIsCreateOpen(true)}
              onUpdateRow={store.updateRequirementRow}
              onRowStatusChange={handleRowStatus}
              onModuleChanged={refreshModules}
              onBulkSetModule={() => setPendingAction({ type: "set_module", ids: selectedIds })}
              onBulkSetStatus={handleBulkStatus}
              onBulkSubmitReview={() => setPendingAction({ type: "submit_review", ids: selectedIds })}
              onBulkDelete={() => setPendingAction({ type: "delete", ids: selectedIds })}
            />
          </div>
        </div>
      </ContentWrapper>

      <CustomerRequirementDrawer
        workspaceSlug={slug}
        projectId={project}
        requirementId={peekId}
        modules={moduleStore.modules}
        modulePathMap={modulePathMap}
        options={options}
        onClose={() => setPeekId(null)}
        onUpdated={handleDetailUpdated}
        onDeleted={(requirementId) => {
          store.removeRequirements([requirementId]);
          setPeekId(null);
          refreshModules();
        }}
      />

      <CustomerRequirementFormModal
        isOpen={isCreateOpen}
        workspaceSlug={slug}
        projectId={project}
        modules={moduleStore.modules}
        options={options}
        defaultModuleId={selectedModuleId && selectedModuleId !== UNASSIGNED_MODULE_KEY ? selectedModuleId : null}
        onClose={() => setIsCreateOpen(false)}
        onCreate={async (payload) => {
          const created = await store.createRequirement(payload);
          setToast({ type: TOAST_TYPE.SUCCESS, title: `已创建 ${created.code}` });
          refreshModules();
          return created;
        }}
      />

      <CustomerRequirementSetModuleModal
        isOpen={pendingAction?.type === "set_module"}
        count={pendingAction?.ids.length ?? 0}
        modules={moduleStore.modules}
        isSubmitting={store.isMutating}
        onClose={() => setPendingAction(null)}
        onSubmit={(moduleId) => {
          if (pendingAction?.type !== "set_module") return;
          const ids = pendingAction.ids;
          void runBulk(() => store.setModule(ids, moduleId), "已设置模块").then((result) => {
            if (result?.results.length) refreshModules();
          });
        }}
      />
      <CustomerRequirementCloseModal
        isOpen={pendingAction?.type === "close"}
        requirements={pendingAction?.type === "close" ? pendingRequirements : []}
        closeReasons={options.close_reason}
        isSubmitting={store.isMutating}
        onClose={() => setPendingAction(null)}
        onSubmit={(payload) => {
          if (pendingAction?.type !== "close") return;
          const ids = pendingAction.ids;
          void runBulk(() => store.setStatus(ids, payload), "已关闭");
        }}
      />
      <CustomerRequirementSubmitReviewModal
        isOpen={pendingAction?.type === "submit_review"}
        projectId={project}
        requirements={pendingAction?.type === "submit_review" ? pendingRequirements : []}
        isSubmitting={store.isMutating}
        onClose={() => setPendingAction(null)}
        onSubmit={(payload) => {
          if (pendingAction?.type !== "submit_review") return;
          const ids = pendingAction.ids;
          void runBulk(() => store.submitReview(ids, payload), "已提交评审");
        }}
      />
      <AlertModalCore
        isOpen={pendingAction?.type === "delete"}
        handleClose={() => setPendingAction(null)}
        handleSubmit={() => {
          if (pendingAction?.type === "delete") void handleDelete(pendingAction.ids);
        }}
        isSubmitting={store.isMutating}
        title="删除客户需求"
        content={`确定删除选中的 ${pendingAction?.ids.length ?? 0} 条客户需求吗？删除后不能恢复，编号也不会再用。`}
        primaryButtonText={{ loading: "删除中", default: "删除" }}
        secondaryButtonText="取消"
      />
    </>
  );
});
