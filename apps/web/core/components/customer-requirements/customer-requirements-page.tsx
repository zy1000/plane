/**
 * 项目需求页里「客户需求」这一类的内容（外壳见 projects/requirements/project-requirements-root.tsx）。
 *
 * 复用统一需求引擎（Requirement(project=当前项目)）：支持多类型客户需求模板、子表单与自定义字段、
 * 研发模式受控模块树、Excel 批量导入/导出、批量修改、关闭原因弹窗、变更单审批与版本回滚。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { observer } from "mobx-react";
import { useParams, useSearchParams } from "react-router";
import { PERMISSION_KEYS } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { EmptyStateDetailed } from "@plane/propel/empty-state";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  IProjectView,
  IUserLite,
  TRequirement,
  TRequirementBatchSavePayload,
  TRequirementItemStatus,
  TRequirementStatusUpdatePayload,
} from "@plane/types";
import { cn } from "@plane/utils";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { ApprovalInboxModal } from "@/components/products/requirements/approval/approval-inbox-modal";
import { SubmitReviewModal } from "@/components/products/requirements/approval/submit-review-modal";
import { useRequirementApprovalActions } from "@/components/products/requirements/approval/use-requirement-approval-actions";
import { RequirementChangesTab } from "@/components/products/requirements/change/requirement-changes-tab";
import { RequirementCreateActions } from "@/components/products/requirements/requirement-create-actions";
import {
  DEFAULT_VIEW_KEY,
  getViewKey,
  RequirementDataViewSwitcher,
  resolveRequirementDataView,
  type TRequirementDataView,
} from "@/components/products/requirements/requirement-data-views";
import {
  RequirementDefaultViewGrid,
  type TRequirementExtraColumn,
} from "@/components/products/requirements/requirement-default-view-grid";
import {
  RequirementClarificationCountCell,
  RequirementClarifyModal,
} from "@/components/requirement-clarifications";
import type { TModuleTreeNode } from "@/components/qa/module-tree";
import {
  findRequirementModuleName,
  MoveToModuleModal,
  RequirementModuleSidebar,
  toAssignableModuleId,
  type TModuleSidebarStore,
} from "@/components/requirements/module-tree";
import { pickBuiltinValues } from "@/components/requirements/requirement-builtin-fields";
import { RequirementCreateModal } from "@/components/requirements/requirement-create-modal";
import { REQUIREMENT_TOOLBAR_BUTTON_CLASS } from "@/components/requirements/requirement-data-toolbar";
import { RequirementPeekOverview } from "@/components/requirements/requirement-detail";
import { getCurrentPageOffset } from "@/components/requirements/requirement-grid-shared";
import { RequirementGrid, type TRequirementGridHandle } from "@/components/requirements/requirement-grid";
import {
  notifyRequirementPlanningError,
  type TRequirementContentPatch,
} from "@/components/requirements/requirement-planning-inline-cells";
import { useRequirementAssetUpload } from "@/components/requirements/use-requirement-asset-upload";
import { ViewTabsRoot } from "@/components/views/in-page";
import type { TViewKindsParams, TViewSnapshot, TViewSummaryRow } from "@/components/views/in-page";
import { useMember } from "@/hooks/store/use-member";
import { useProjectCustomerRequirements } from "@/hooks/store/use-product-requirements";
import { useProject } from "@/hooks/store/use-project";
import { useRequirementApprovalInbox, useRequirementChangeRequests } from "@/hooks/store/use-requirement-changes";
import { useRequirementModules } from "@/hooks/store/use-requirement-modules";
import { useUserPermissions } from "@/hooks/store/user";
import { CustomerRequirementCloseModal } from "./close-modal";
import { CUSTOMER_REQUIREMENT_PEEK_PARAM } from "./constants";
import { CustomerRequirementRelations } from "./detail/customer-requirement-relations";
import { useCustomerRequirementPermissions } from "./permissions";

const SUB_TABS = ["data", "changes"] as const;
type TCustomerSubTab = (typeof SUB_TABS)[number];

type TCustomerViewDisplayProps = {
  kind?: string;
  active_view?: string;
};

const countDescendants = (node: TModuleTreeNode): number =>
  (node.children ?? []).reduce((sum, child) => sum + 1 + countDescendants(child), 0);

const getModuleDeleteContent = (node: TModuleTreeNode) => {
  const childCount = countDescendants(node);
  const requirementCount = node.count ?? 0;
  const parts = [`确定删除模块「${node.label}」吗？`];
  if (childCount > 0) parts.push(`其下 ${childCount} 个子模块将一并删除。`);
  if (requirementCount > 0) parts.push(`所含 ${requirementCount} 条客户需求移至「未归类」，需求本身不受影响。`);
  return parts.join("");
};

export const CustomerRequirementsPage = observer(function CustomerRequirementsPage({
  viewKinds,
}: {
  viewKinds: TViewKindsParams;
}) {
  const { t } = useTranslation();
  const { workspaceSlug, projectId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const slug = workspaceSlug?.toString() ?? "";
  const project = projectId?.toString() ?? "";

  const { getProjectById } = useProject();
  const { workspaceUserInfo, allowProjectPermissionKeys } = useUserPermissions();
  const permissions = useCustomerRequirementPermissions(slug, project);
  const {
    getUserDetails,
    project: { getProjectMemberIds, fetchProjectMembers },
  } = useMember();

  // 项目成员作为审批人候选池
  const projectMemberIds = getProjectMemberIds(project, false) ?? [];
  useEffect(() => {
    if (slug && project && projectMemberIds.length === 0) {
      void fetchProjectMembers(slug, project).catch(() => undefined);
    }
  }, [fetchProjectMembers, project, projectMemberIds.length, slug]);

  const projectMembers = useMemo(
    () =>
      projectMemberIds
        .map((memberId) => getUserDetails(memberId))
        .filter((member): member is IUserLite => Boolean(member)),
    [getUserDetails, projectMemberIds]
  );

  const ownerScope = useMemo(
    () => (project ? ({ kind: "project_customer", id: project } as const) : undefined),
    [project]
  );

  const urlModuleId = searchParams.get("moduleId");
  const store = useProjectCustomerRequirements({
    workspaceSlug: slug || undefined,
    projectId: project || undefined,
    initialModuleId: urlModuleId,
  });
  const moduleStore = useRequirementModules(
    slug || undefined,
    project ? { kind: "project_customer", projectId: project } : undefined
  );
  const changesStore = useRequirementChangeRequests({
    workspaceSlug: slug || undefined,
    ownerScope,
  });
  const approvalInbox = useRequirementApprovalInbox({
    workspaceSlug: slug || undefined,
    projectId: project || undefined,
  });

  const [dataToolbarHost, setDataToolbarHost] = useState<HTMLDivElement | null>(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isInboxOpen, setIsInboxOpen] = useState(false);
  const [moveIds, setMoveIds] = useState<string[]>([]);
  const [clarifyTargets, setClarifyTargets] = useState<TRequirement[]>([]);
  const [pendingCloseRow, setPendingCloseRow] = useState<TRequirement | null>(null);
  const pendingCloseConfirmRef = useRef<((payload: TRequirementStatusUpdatePayload) => Promise<boolean>) | null>(null);
  const [isClosing, setIsClosing] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [peekRefreshToken, setPeekRefreshToken] = useState(0);
  const gridRef = useRef<TRequirementGridHandle | null>(null);

  // 进页时地址里已带明确视图/页签/详情深链，避免 applyOnMount 覆盖 URL 意图
  const hasInitialUrlIntent = useRef(
    Boolean(
      searchParams.get("view") ||
        searchParams.get("tab") ||
        searchParams.get("cr") ||
        searchParams.get(CUSTOMER_REQUIREMENT_PEEK_PARAM) ||
        searchParams.get("peek")
    )
  ).current;

  const requestedTab = searchParams.get("tab") as TCustomerSubTab | null;
  const activeTab: TCustomerSubTab = requestedTab && SUB_TABS.includes(requestedTab) ? requestedTab : "data";
  const openedChangeRequestId = searchParams.get("cr");

  // 详情抽屉：兼容 ?ur= 与 ?peek=
  const urlPeekId = searchParams.get(CUSTOMER_REQUIREMENT_PEEK_PARAM) ?? searchParams.get("peek");
  const [peekRequirementId, setPeekRequirementId] = useState<string | null>(urlPeekId);
  const syncedPeekRef = useRef(urlPeekId);
  useEffect(() => {
    if (urlPeekId === syncedPeekRef.current) return;
    syncedPeekRef.current = urlPeekId;
    setPeekRequirementId(urlPeekId);
  }, [urlPeekId]);
  useEffect(() => {
    if (urlPeekId === peekRequirementId) return;
    syncedPeekRef.current = peekRequirementId;
    const next = new URLSearchParams(searchParams);
    next.delete("peek");
    if (peekRequirementId) next.set(CUSTOMER_REQUIREMENT_PEEK_PARAM, peekRequirementId);
    else next.delete(CUSTOMER_REQUIREMENT_PEEK_PARAM);
    setSearchParams(next, { replace: true });
  }, [peekRequirementId, searchParams, setSearchParams, urlPeekId]);

  const requirementTypes = store.requirementTypes;
  const activeView = useMemo(
    () => resolveRequirementDataView(requirementTypes, searchParams.get("view")),
    [requirementTypes, searchParams]
  );
  const activeType =
    activeView.kind === "requirementType"
      ? requirementTypes.find((item) => item.id === activeView.requirementTypeId)
      : undefined;

  const { requirementTypeFilter, setRequirementTypeFilter } = store;
  useEffect(() => {
    const nextFilter = activeView.kind === "requirementType" ? activeView.requirementTypeId : undefined;
    if (requirementTypeFilter !== nextFilter) setRequirementTypeFilter(nextFilter);
  }, [activeView, requirementTypeFilter, setRequirementTypeFilter]);

  // 模块树选中同步 ?moduleId=
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(urlModuleId);
  const selectedModuleName = useMemo(
    () => findRequirementModuleName(moduleStore.modules, selectedModuleId),
    [moduleStore.modules, selectedModuleId]
  );
  const assignableModuleId = useMemo(() => toAssignableModuleId(selectedModuleId), [selectedModuleId]);
  const syncedModuleRef = useRef(urlModuleId);
  useEffect(() => {
    if (urlModuleId === syncedModuleRef.current) return;
    syncedModuleRef.current = urlModuleId;
    setSelectedModuleId(urlModuleId);
  }, [urlModuleId]);
  useEffect(() => {
    if (urlModuleId === selectedModuleId) return;
    syncedModuleRef.current = selectedModuleId;
    const next = new URLSearchParams(searchParams);
    if (selectedModuleId) next.set("moduleId", selectedModuleId);
    else next.delete("moduleId");
    setSearchParams(next, { replace: true });
  }, [searchParams, selectedModuleId, setSearchParams, urlModuleId]);

  const { setModuleId } = store;
  useEffect(() => {
    setModuleId(selectedModuleId);
  }, [selectedModuleId, setModuleId]);

  const uploadAsset = useRequirementAssetUpload({
    workspaceSlug: slug,
    entityId: project,
  });

  const canEdit = store.configuration ? store.canEdit : permissions.canEdit;
  const canCreate = store.configuration ? store.canCreate : permissions.canCreate;
  const canDelete = store.configuration ? store.canDelete : permissions.canDelete;
  const canExport = store.configuration ? store.canExport : permissions.canExport;
  const canManageModules = store.configuration ? store.canManageModules : permissions.canManageModules;
  const canSubmitReview = store.configuration ? store.canSubmitReview : permissions.canSubmit;
  const canCreateClarification = allowProjectPermissionKeys([PERMISSION_KEYS.PROJECT_REQUIREMENT_CREATE], slug, project);
  const pendingCount = store.pendingChangeRequestCount;

  const clarificationCountColumn: TRequirementExtraColumn = {
    key: "clarifications",
    label: t("workspace_products.requirements.tabs.clarifications"),
    width: 104,
    position: "after-title",
    render: (requirement) => <RequirementClarificationCountCell count={requirement.clarification_count} />,
  };
  const customerDefaultExtraColumns: TRequirementExtraColumn[] = [
    clarificationCountColumn,
    ...(canCreateClarification
      ? [
          {
            key: "clarify_action",
            label: "操作",
            width: 104,
            position: "end" as const,
            render: (requirement: TRequirement) =>
              requirement.status !== "closed" ? (
                <button
                  type="button"
                  data-row-click-ignore="true"
                  onClick={(event) => {
                    event.stopPropagation();
                    setClarifyTargets([requirement]);
                  }}
                  className="text-13 whitespace-nowrap text-accent-primary transition-opacity hover:opacity-80"
                >
                  发起澄清
                </button>
              ) : (
                <span className="text-placeholder">—</span>
              ),
          },
        ]
      : []),
  ];
  const customerTypeExtraColumns: TRequirementExtraColumn[] = [clarificationCountColumn];

  const { saveRequirementBatch, deleteRequirements } = store;
  const { refresh: refreshModules } = moduleStore;

  const refreshLayer = useCallback(() => {
    void store.fetchConfiguration().catch(() => undefined);
    void store.fetchRequirements().catch(() => undefined);
    void changesStore.fetchChangeRequests().catch(() => undefined);
    void approvalInbox.fetchInbox({ silent: true }).catch(() => undefined);
  }, [approvalInbox, changesStore, store]);

  const handleBulkSave = useCallback(
    async (payload: TRequirementBatchSavePayload) => {
      const response = await saveRequirementBatch(payload);
      if (payload.creates.length || payload.deletes.length) {
        void refreshModules().catch(() => undefined);
      }
      return response;
    },
    [refreshModules, saveRequirementBatch]
  );

  const handleDeleteRequirements = useCallback(
    async (requirementIds: string[]) => {
      await deleteRequirements(requirementIds);
      void refreshModules().catch(() => undefined);
    },
    [deleteRequirements, refreshModules]
  );

  const setTab = (tab: TCustomerSubTab) => {
    const next = new URLSearchParams(searchParams);
    if (tab === "data") next.delete("tab");
    else next.set("tab", tab);
    next.delete("cr");
    next.delete(CUSTOMER_REQUIREMENT_PEEK_PARAM);
    next.delete("peek");
    setPeekRequirementId(null);
    setSearchParams(next, { replace: true });
  };

  const changeView = useCallback(
    (view: TRequirementDataView) => {
      const next = new URLSearchParams(searchParams);
      if (getViewKey(view) === DEFAULT_VIEW_KEY) next.delete("view");
      else next.set("view", getViewKey(view));
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const openChangeRequest = useCallback(
    (changeRequestId: string | null) => {
      const next = new URLSearchParams(searchParams);
      next.set("tab", "changes");
      if (changeRequestId) next.set("cr", changeRequestId);
      else next.delete("cr");
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const approvalActions = useRequirementApprovalActions({
    changesStore,
    onSettled: refreshLayer,
    onSubmitted: () => {
      setTab("changes");
      setPeekRefreshToken((token) => token + 1);
    },
  });

  // 关闭客户需求：先拦截弹关闭原因弹窗，禁止关闭评审中的需求
  const openCloseModalForRow = useCallback(
    (row: TRequirement, onConfirm?: (payload: TRequirementStatusUpdatePayload) => Promise<boolean>) => {
      if (row.is_locked) {
        setToast({
          type: TOAST_TYPE.WARNING,
          title: "无法关闭",
          message: "评审中的客户需求不允许关闭，请等待评审结束或先撤回变更单。",
        });
        return;
      }
      pendingCloseConfirmRef.current = onConfirm ?? null;
      setCloseError(null);
      setPendingCloseRow(row);
    },
    []
  );

  const handleStatusChange = useCallback(
    (requirementId: string, status: TRequirementItemStatus) => {
      if (status === "closed") {
        const row = store.requirementsPage.results.find((item) => item.id === requirementId);
        if (row) {
          openCloseModalForRow(row);
          return;
        }
      }
      void store.updateStatus(requirementId, status).then((updated) => {
        if (updated && peekRequirementId === requirementId) {
          setPeekRefreshToken((token) => token + 1);
        }
      });
    },
    [openCloseModalForRow, peekRequirementId, store]
  );

  const handleConfirmClose = async (payload: TRequirementStatusUpdatePayload) => {
    if (!pendingCloseRow) return;
    setIsClosing(true);
    setCloseError(null);
    try {
      const customConfirm = pendingCloseConfirmRef.current;
      if (customConfirm) {
        await customConfirm(payload);
        pendingCloseConfirmRef.current = null;
        setPendingCloseRow(null);
        return;
      }
      const updated = await store.updateStatus(pendingCloseRow.id, payload);
      if (updated) {
        if (peekRequirementId === pendingCloseRow.id) {
          setPeekRefreshToken((token) => token + 1);
        }
        setPendingCloseRow(null);
      }
    } catch (error) {
      const err = error as { error?: string; detail?: string } | null;
      setCloseError(err?.error ?? err?.detail ?? "关闭失败，请稍后重试。");
    } finally {
      setIsClosing(false);
    }
  };

  // Excel 导入/导出配置
  const excelProps = useMemo(
    () => ({
      workspaceSlug: slug,
      scope: "project_customer" as const,
      entityId: project,
      search: store.search,
      filters: store.filters,
      requirementTypeIds: activeView.kind === "requirementType" ? [activeView.requirementTypeId] : undefined,
      onImported: () => {
        refreshLayer();
        void refreshModules().catch(() => undefined);
      },
    }),
    [activeView, project, refreshLayer, refreshModules, slug, store.filters, store.search]
  );

  // 视图页签快照：记住分类与当前类型视图，对旧版已保存客户需求视图安全降级不报错
  const currentViewSnapshot = useMemo<TViewSnapshot>(
    () => ({
      rich_filters: {} as IProjectView["rich_filters"],
      display_properties: {
        kind: "customer",
        active_view: getViewKey(activeView),
      } as unknown as IProjectView["display_properties"],
    }),
    [activeView]
  );

  const applyViewSnapshot = useCallback(
    (snapshot: TViewSnapshot | null) => {
      store.setSort(null);
      const props = snapshot?.display_properties as unknown as TCustomerViewDisplayProps | undefined;
      if (props?.active_view) {
        const resolved = resolveRequirementDataView(requirementTypes, props.active_view);
        changeView(resolved);
      } else {
        changeView({ kind: "default" });
      }
    },
    [changeView, requirementTypes, store.setSort]
  );

  const getViewSummary = useCallback(
    (snapshot: TViewSnapshot): TViewSummaryRow[] => {
      const props = snapshot.display_properties as unknown as TCustomerViewDisplayProps | undefined;
      const typeName = props?.active_view
        ? requirementTypes.find((item) => item.id === props.active_view)?.name
        : undefined;
      return [
        { kind: "scope", label: "需求分类", text: "客户需求" },
        ...(typeName ? [{ kind: "properties" as const, label: "类型视图", text: typeName }] : []),
      ];
    },
    [requirementTypes]
  );

  const sidebarStore: TModuleSidebarStore = useMemo(
    () => ({
      ...moduleStore,
      deleteModule: async (moduleId: string) => {
        await moduleStore.deleteModule(moduleId);
        void store.fetchRequirements().catch(() => undefined);
      },
      bulkDeleteModules: async (moduleIds: string[]) => {
        const result = await moduleStore.bulkDeleteModules(moduleIds);
        void store.fetchRequirements().catch(() => undefined);
        return result;
      },
    }),
    [moduleStore, store]
  );

  if (!slug || !project) return null;

  // 权限加载中不闪 403
  if ((workspaceUserInfo && !permissions.canView) || store.configuration?.can_view === false) {
    return <NotAuthorizedView section="general" isProjectView className="h-auto" />;
  }

  const projectName = getProjectById(project)?.name;
  const isLoading = store.isConfigurationLoading || !store.configuration;
  const lockedByDevModeName = moduleStore.lockedByDevModeName ?? store.lockedByDevModeName;

  const headerTrailing = (
    <div className="flex items-center gap-2">
      <div className="inline-flex items-center gap-0.5 rounded-lg bg-layer-3 p-0.5" role="tablist" aria-label="客户需求子视图">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "data"}
          onClick={() => setTab("data")}
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-13 whitespace-nowrap transition",
            activeTab === "data"
              ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
              : "text-secondary hover:text-primary"
          )}
        >
          需求列表
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "changes"}
          onClick={() => setTab("changes")}
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-13 whitespace-nowrap transition",
            activeTab === "changes"
              ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
              : "text-secondary hover:text-primary"
          )}
        >
          变更单
          {pendingCount > 0 && (
            <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-warning-primary px-[5px] text-11 font-semibold text-on-color tabular-nums">
              {pendingCount}
            </span>
          )}
        </button>
      </div>
      {(approvalInbox.inbox.pending_count > 0 || isInboxOpen) && (
        <Button
          variant="secondary"
          size="xl"
          className={REQUIREMENT_TOOLBAR_BUTTON_CLASS}
          onClick={() => setIsInboxOpen(true)}
        >
          {t("workspace_products.requirements.inbox.entry")}
          {approvalInbox.inbox.pending_count > 0 && (
            <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-warning-primary px-[5px] text-11 font-semibold text-on-color tabular-nums">
              {approvalInbox.inbox.pending_count}
            </span>
          )}
        </Button>
      )}
    </div>
  );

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
          compareKeys={["display_properties"]}
          applyOnMount={!hasInitialUrlIntent}
          ready={!isLoading}
          getSummary={getViewSummary}
          kinds={viewKinds}
          disableShareToMode
          trailing={headerTrailing}
        />

        {activeTab === "data" && requirementTypes.length > 0 && (
          <div className="relative z-20 flex h-14 shrink-0 items-center gap-3 border-b border-subtle px-4 md:px-6">
            <RequirementDataViewSwitcher
              requirementTypes={requirementTypes}
              activeKey={getViewKey(activeView)}
              onChange={changeView}
            />
            <div className="ml-auto flex min-w-0 items-center gap-2">
              <div ref={setDataToolbarHost} className="flex min-w-0 items-center" />
              {(canCreate || canExport) && <span aria-hidden className="mx-1 h-5 shrink-0 border-l border-subtle" />}
              {(canCreate || canExport) && (
                <RequirementCreateActions
                  canCreate={canCreate}
                  canExport={canExport}
                  canImportFromLibrary={false}
                  createButtonLabel="新建需求"
                  onManualEntry={() =>
                    activeView.kind === "requirementType" ? gridRef.current?.addRow() : setIsCreateOpen(true)
                  }
                  excel={excelProps}
                />
              )}
            </div>
          </div>
        )}

        {store.configurationError && !store.configuration ? (
          <div className="grid flex-1 place-items-center p-6 text-center">
            <div>
              <p className="text-13 font-medium text-primary">客户需求加载失败</p>
              <p className="mt-1 text-12 text-secondary">{store.configurationError}</p>
              <Button
                className={cn("mt-3", REQUIREMENT_TOOLBAR_BUTTON_CLASS)}
                variant="secondary"
                size="xl"
                onClick={() => void store.fetchConfiguration().catch(() => undefined)}
              >
                {t("retry")}
              </Button>
            </div>
          </div>
        ) : activeTab === "changes" ? (
          <RequirementChangesTab
            workspaceSlug={slug}
            ownerScope={ownerScope}
            fields={store.configuration?.fields ?? []}
            requirementTypes={requirementTypes}
            members={projectMembers}
            store={changesStore}
            openedChangeRequestId={openedChangeRequestId}
            onOpenChangeRequest={openChangeRequest}
            onSettled={refreshLayer}
          />
        ) : (
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <RequirementModuleSidebar
              store={sidebarStore}
              selectedModuleId={selectedModuleId}
              onSelect={setSelectedModuleId}
              readonly={!canManageModules}
              lockedRootCategoryName={lockedByDevModeName ?? undefined}
              lockedNote={
                lockedByDevModeName ? `由研发模式「${lockedByDevModeName}」统一维护` : undefined
              }
              lockedBadgeText={lockedByDevModeName ? "研发模式受控" : undefined}
              topLevelBlockedNote={lockedByDevModeName ? "一级由研发模式统一维护" : undefined}
              onModuleMoved={() => void store.fetchRequirements().catch(() => undefined)}
              allLabel="全部需求"
              getDeleteConfirmContent={getModuleDeleteContent}
            />
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              {!isLoading && requirementTypes.length === 0 ? (
                <EmptyStateDetailed
                  assetKey="work-item"
                  title="暂无客户需求"
                  description="按客户需求模板新建或通过 Excel 批量导入本项目的客户需求。"
                  customButton={
                    canCreate ? (
                      <RequirementCreateActions
                        canCreate={canCreate}
                        canExport={false}
                        canImportFromLibrary={false}
                        createButtonLabel="新建需求"
                        onManualEntry={() => setIsCreateOpen(true)}
                        excel={excelProps}
                      />
                    ) : undefined
                  }
                />
              ) : activeView.kind === "default" ? (
                <RequirementDefaultViewGrid
                  workspaceSlug={slug}
                  productId={project}
                  entityKind="project_customer"
                  closeReasons={store.closeReasons}
                  requirementTypes={requirementTypes}
                  requirements={store.requirementsPage.results}
                  totalCount={store.requirementsPage.total_count ?? 0}
                  perPage={store.perPage}
                  nextCursor={store.requirementsPage.next_cursor}
                  prevCursor={store.requirementsPage.prev_cursor}
                  nextPageResults={store.requirementsPage.next_page_results}
                  prevPageResults={store.requirementsPage.prev_page_results}
                  isLoading={isLoading || store.isRequirementsLoading}
                  isMutating={store.isMutating}
                  error={store.requirementsError}
                  readOnly={!canEdit}
                  canCreate={canCreate}
                  canDelete={canDelete}
                  search={store.search}
                  filters={store.filters}
                  sort={store.sort}
                  onSearchChange={store.setSearch}
                  onFiltersChange={store.setFilters}
                  onCursorChange={store.setCursor}
                  onPerPageChange={store.setPerPage}
                  onSortChange={store.setSort}
                  onDelete={handleDeleteRequirements}
                  onDuplicate={async ({ requirementTypeId, data, afterId }) => {
                    const response = await store.createRequirement(data, requirementTypeId, { after_id: afterId });
                    void refreshModules().catch(() => undefined);
                    return response;
                  }}
                  onOpenRequirementTypeView={(requirementTypeId) =>
                    changeView({ kind: "requirementType", requirementTypeId })
                  }
                  onOpenDetail={setPeekRequirementId}
                  onOpenChangeRequest={openChangeRequest}
                  onSubmitReview={canSubmitReview ? approvalActions.openSubmitModal : undefined}
                  onWithdrawReview={canSubmitReview ? approvalActions.withdraw : undefined}
                  onStatusChange={canEdit ? handleStatusChange : undefined}
                  toolbarPortalEl={dataToolbarHost}
                  onMoveToModule={canEdit ? setMoveIds : undefined}
                  filterModules={moduleStore.modules}
                  extraColumns={customerDefaultExtraColumns}
                  onClarify={canCreateClarification ? setClarifyTargets : undefined}
                  onFetchAllIds={canEdit ? store.fetchAllMatchingIds : undefined}
                  onBulkUpdateProperties={
                    canEdit
                      ? async (payload) => {
                          const res = await store.bulkUpdateProperties(payload);
                          if (peekRequirementId && res.updated_ids.includes(peekRequirementId)) {
                            setPeekRefreshToken((token) => token + 1);
                          }
                          return res;
                        }
                      : undefined
                  }
                  onUpdateContent={
                    canEdit
                      ? async (requirement, patch: TRequirementContentPatch) => {
                          try {
                            await store.updateRequirement(requirement.id, {
                              data: requirement.data,
                              builtin: { ...pickBuiltinValues(requirement), ...patch },
                              version: requirement.version,
                            });
                            if (peekRequirementId === requirement.id) {
                              setPeekRefreshToken((token) => token + 1);
                            }
                          } catch (error) {
                            notifyRequirementPlanningError(error, "保存失败，请稍后重试。");
                          }
                        }
                      : undefined
                  }
                  onModuleChange={
                    canEdit
                      ? async (requirement, moduleId, moduleName) => {
                          try {
                            await moduleStore.moveRequirements([requirement.id], moduleId);
                            store.syncRequirements([
                              { ...requirement, module_id: moduleId, module_name: moduleName },
                            ]);
                            if (selectedModuleId) {
                              void store.fetchRequirements().catch(() => undefined);
                            }
                            if (peekRequirementId === requirement.id) {
                              setPeekRefreshToken((token) => token + 1);
                            }
                          } catch (error) {
                            notifyRequirementPlanningError(error, "修改模块失败，请稍后重试。");
                          }
                        }
                      : undefined
                  }
                  selectionResetKey={selectedModuleId ?? ""}
                />
              ) : (
                <RequirementGrid
                  ref={gridRef}
                  hideToolbarAdd
                  labeledToolbar
                  key={activeView.requirementTypeId}
                  workspaceSlug={slug}
                  entityId={project}
                  entityKind="project_customer"
                  closeReasons={store.closeReasons}
                  showApprovalColumn
                  readOnly={!canEdit}
                  canCreate={canCreate}
                  canDelete={canDelete}
                  createRequirementTypeId={activeView.requirementTypeId}
                  createModalContext={{ entityName: projectName, typeName: activeType?.name }}
                  columnStorageId={activeView.requirementTypeId}
                  builtinLayout={activeType?.builtin_fields ?? null}
                  fields={activeType?.fields ?? []}
                  requirements={
                    store.requirementTypeFilter === activeView.requirementTypeId ? store.requirementsPage.results : []
                  }
                  totalCount={store.requirementsPage.total_count ?? 0}
                  totalPages={store.requirementsPage.total_pages ?? 0}
                  nextCursor={store.requirementsPage.next_cursor}
                  prevCursor={store.requirementsPage.prev_cursor}
                  nextPageResults={store.requirementsPage.next_page_results}
                  prevPageResults={store.requirementsPage.prev_page_results}
                  isLoading={isLoading || store.isRequirementsLoading}
                  isMutating={store.isMutating}
                  error={store.requirementsError}
                  search={store.search}
                  filters={store.filters}
                  perPage={store.perPage}
                  sort={store.sort}
                  onSearchChange={store.setSearch}
                  onFiltersChange={store.setFilters}
                  onPerPageChange={store.setPerPage}
                  onCursorChange={store.setCursor}
                  onSortChange={store.setSort}
                  onRefresh={store.fetchRequirements}
                  onBulkSave={handleBulkSave}
                  onOpenDetail={setPeekRequirementId}
                  onSubmitReview={canSubmitReview ? approvalActions.openSubmitModal : undefined}
                  onWithdrawReview={canSubmitReview ? approvalActions.withdraw : undefined}
                  onOpenChangeRequest={openChangeRequest}
                  onStatusChange={canEdit ? handleStatusChange : undefined}
                  toolbarPortalEl={dataToolbarHost}
                  createModuleId={assignableModuleId}
                  createModuleName={selectedModuleName}
                  onMoveToModule={canEdit ? setMoveIds : undefined}
                  filterModules={moduleStore.modules}
                  extraColumns={customerTypeExtraColumns}
                  onClarify={canCreateClarification ? setClarifyTargets : undefined}
                  onFetchAllIds={canEdit ? store.fetchAllMatchingIds : undefined}
                  onBulkUpdateProperties={
                    canEdit
                      ? async (payload) => {
                          const res = await store.bulkUpdateProperties(payload);
                          if (peekRequirementId && res.updated_ids.includes(peekRequirementId)) {
                            setPeekRefreshToken((token) => token + 1);
                          }
                          return res;
                        }
                      : undefined
                  }
                  selectionResetKey={selectedModuleId ?? ""}
                />
              )}
            </div>
          </div>
        )}
      </ContentWrapper>

      <MoveToModuleModal
        isOpen={moveIds.length > 0}
        handleClose={() => setMoveIds([])}
        store={moduleStore}
        requirementIds={moveIds}
        onMoved={() => {
          void store.fetchRequirements().catch(() => undefined);
        }}
      />

      <RequirementPeekOverview
        workspaceSlug={slug}
        projectCustomerId={project}
        requirementId={activeTab === "changes" ? null : peekRequirementId}
        requirementTypes={requirementTypes}
        rows={store.requirementsPage.results}
        canEdit={canEdit}
        onClose={() => setPeekRequirementId(null)}
        onOpenRequirement={setPeekRequirementId}
        onRequestCloseStatus={openCloseModalForRow}
        onSubmitReview={
          canSubmitReview ? (requirementId) => approvalActions.openSubmitModal([requirementId]) : undefined
        }
        onWithdrawReview={
          canSubmitReview
            ? (changeRequestId) =>
                void approvalActions.withdraw(changeRequestId).then(() => setPeekRefreshToken((token) => token + 1))
            : undefined
        }
        onOpenChangeRequest={(changeRequestId) => {
          setPeekRequirementId(null);
          openChangeRequest(changeRequestId);
        }}
        isApprovalMutating={changesStore.isMutating}
        refreshToken={peekRefreshToken}
        onRequirementUpdated={(requirement) => {
          const previous = store.requirementsPage.results.find((row) => row.id === requirement.id);
          if (previous && previous.module_id !== requirement.module_id) {
            void refreshModules().catch(() => undefined);
          }
          store.syncRequirements([requirement]);
        }}
        extraRelations={(req) => (
          <CustomerRequirementRelations
            workspaceSlug={slug}
            projectId={project}
            requirement={req}
            editable={canEdit && req.status !== "closed"}
            onChanged={() => void store.fetchRequirements().catch(() => undefined)}
          />
        )}
        pagination={{
          totalCount: store.requirementsPage.total_count ?? 0,
          pageOffset:
            getCurrentPageOffset(
              store.requirementsPage.prev_cursor,
              store.requirementsPage.next_cursor,
              store.requirementsPage.prev_page_results,
              store.requirementsPage.next_page_results
            ) * store.perPage,
          hasPrevPage: Boolean(store.requirementsPage.prev_page_results && store.requirementsPage.prev_cursor),
          hasNextPage: Boolean(store.requirementsPage.next_page_results && store.requirementsPage.next_cursor),
          onLoadPrevPage: store.requirementsPage.prev_cursor
            ? async () => (await store.loadPageByCursor(store.requirementsPage.prev_cursor)).results
            : undefined,
          onLoadNextPage: store.requirementsPage.next_cursor
            ? async () => (await store.loadPageByCursor(store.requirementsPage.next_cursor)).results
            : undefined,
        }}
      />

      {isCreateOpen && (
        <RequirementCreateModal
          isOpen
          workspaceSlug={slug}
          entityId={project}
          entityKind="project_customer"
          allowTypeSelection
          moduleId={assignableModuleId}
          moduleName={selectedModuleName}
          context={{ entityName: projectName }}
          onClose={() => setIsCreateOpen(false)}
          onSave={handleBulkSave}
          onUpload={uploadAsset}
        />
      )}

      <CustomerRequirementCloseModal
        isOpen={Boolean(pendingCloseRow)}
        requirements={pendingCloseRow ? [pendingCloseRow] : []}
        closeReasons={store.closeReasons}
        isSubmitting={isClosing}
        error={closeError}
        onClose={() => {
          pendingCloseConfirmRef.current = null;
          setPendingCloseRow(null);
        }}
        onSubmit={(payload) => void handleConfirmClose(payload)}
      />

      <SubmitReviewModal
        isOpen={approvalActions.isSubmitModalOpen}
        isSubmitting={changesStore.isMutating}
        workspaceSlug={slug}
        memberOptions={projectMembers}
        changeType={approvalActions.pendingChangeType}
        requirementIds={approvalActions.pendingSelection}
        requirements={store.requirementsPage.results}
        onClose={approvalActions.closeSubmitModal}
        onSubmit={(payload) => void approvalActions.submit(payload)}
      />

      <ApprovalInboxModal
        isOpen={isInboxOpen}
        inbox={approvalInbox}
        onClose={() => setIsInboxOpen(false)}
        onOpenChangeRequest={(item) => {
          setIsInboxOpen(false);
          openChangeRequest(item.id);
        }}
        onSettled={refreshLayer}
      />

      {canCreateClarification && project && (
        <RequirementClarifyModal
          isOpen={clarifyTargets.length > 0}
          workspaceSlug={slug}
          scope={{ kind: "project", projectId: project }}
          targetKind="customer"
          requirements={clarifyTargets}
          onClose={() => setClarifyTargets([])}
          onCreated={() => void store.fetchRequirements().catch(() => undefined)}
        />
      )}
    </>
  );
});
