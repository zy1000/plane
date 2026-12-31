/**
 * 项目需求页「客户需求」全生命周期列表与变更单主页面。
 *
 * 布局层次：
 * 1. 顶部 ViewTabsRoot（研发需求 | 客户需求 | 需求澄清）+ 右侧「需求列表 | 变更单」分段切换与待我审批入口
 * 2. 下方主体左右分栏：
 *    - 左栏：保留模块树（可在「显示」中切换为按需求分类侧栏）
 *    - 右栏（语义浅灰画布，12px 14px 14px 内边距，12px 纵向间距）：
 *      ① 5 张汇总快捷筛选卡
 *      ② 搜索 + 生命周期/审批/分类/待分析负责人筛选 + 重置 | 显示 + 导入 + 导出 + 新建客户需求
 *      ③ 客户需求数据表格卡片
 */
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { observer } from "mobx-react";
import { ChevronDown } from "lucide-react";
import { useParams, useSearchParams } from "react-router";
import { PERMISSION_KEYS } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { CloseIcon, SearchIcon } from "@plane/propel/icons";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  IProjectView,
  IUserLite,
  TRequirement,
  TRequirementStatusUpdatePayload,
} from "@plane/types";
import { Avatar, CustomMenu } from "@plane/ui";
import { getFileURL } from "@plane/utils";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { ApprovalInboxModal } from "@/components/products/requirements/approval/approval-inbox-modal";
import { useRequirementApprovalActions } from "@/components/products/requirements/approval/use-requirement-approval-actions";
import type { TModuleTreeNode } from "@/components/qa/module-tree";
import { RequirementClarifyModal } from "@/components/requirement-clarifications";
import { RequirementExcelImportModal, useRequirementExcelActions } from "@/components/requirements/excel";
import {
  findRequirementModuleName,
  MoveToModuleModal,
  RequirementModuleSidebar,
  toAssignableModuleId,
  type TModuleSidebarStore,
} from "@/components/requirements/module-tree";
import { useRequirementAssetUpload } from "@/components/requirements/use-requirement-asset-upload";
import { ViewTabsRoot } from "@/components/views/in-page";
import type { TViewKindsParams, TViewSnapshot, TViewSummaryRow } from "@/components/views/in-page";
import { getUserAvatarFallbackBackgroundColor } from "@/helpers/user-avatar.helper";
import { useMember } from "@/hooks/store/use-member";
import { useProjectCustomerRequirements } from "@/hooks/store/use-product-requirements";
import { useProject } from "@/hooks/store/use-project";
import { useRequirementApprovalInbox, useRequirementChangeRequests } from "@/hooks/store/use-requirement-changes";
import { useRequirementModules } from "@/hooks/store/use-requirement-modules";
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { CustomerRequirementService } from "@/services/customer-requirement.service";
import {
  CUSTOMER_REQUIREMENT_LIFECYCLE_STAGES,
  type TCustomerRequirementLeftGroupBy,
  type TCustomerRequirementQuickKpi,
} from "@/types/customer-requirement";
import { CustomerChangeOrdersView } from "./change-orders/customer-change-orders-view";
import { CustomerRequirementCloseModal } from "./close-modal";
import {
  CUSTOMER_REQUIREMENT_PEEK_PARAM,
  customerRequirementDetailPath,
  cx,
} from "./constants";
import { DetailSelect, type TDetailSelectOption } from "./detail/detail-select";
import { CustomerCategorySidebar } from "./list/customer-category-sidebar";
import { CustomerDisplayDropdown } from "./list/customer-display-dropdown";
import { CustomerRequirementsTable } from "./list/customer-requirements-table";
import { CustomerSummaryCards } from "./list/customer-summary-cards";
import { CustomerRequirementCreateModal } from "./modals/customer-requirement-create-modal";
import { CustomerSubmitReviewModal } from "./modals/customer-submit-review-modal";
import { useCustomerRequirementPermissions } from "./permissions";

const customerRequirementService = new CustomerRequirementService();

const SUB_TABS = ["data", "changes"] as const;
type TCustomerSubTab = (typeof SUB_TABS)[number];

type TDisplayPrefs = {
  version?: number;
  leftGroupBy: TCustomerRequirementLeftGroupBy;
  showSummaryCards: boolean;
  hiddenColumns: string[];
};

type TCustomerViewDisplayProps = {
  kind?: string;
  left_group_by?: TCustomerRequirementLeftGroupBy;
  show_summary_cards?: boolean;
  hidden_columns?: string[];
};

const DISPLAY_PREFS_VERSION = 2;
const V2_DEFAULT_HIDDEN_COLUMNS = ["category", "source"] as const;

const DEFAULT_DISPLAY_PREFS: TDisplayPrefs = {
  version: DISPLAY_PREFS_VERSION,
  leftGroupBy: "module",
  showSummaryCards: true,
  hiddenColumns: ["module", "category", "source", "priority", "target_date", "clarifications"],
};

const readStoredPrefs = (projectId: string): TDisplayPrefs => {
  if (typeof window === "undefined" || !projectId) return DEFAULT_DISPLAY_PREFS;
  try {
    const raw = window.localStorage.getItem(`plane:cr-display:${projectId}`);
    if (!raw) return DEFAULT_DISPLAY_PREFS;
    const parsed = JSON.parse(raw) as Partial<TDisplayPrefs>;
    const rawHidden = Array.isArray(parsed.hiddenColumns)
      ? parsed.hiddenColumns
      : DEFAULT_DISPLAY_PREFS.hiddenColumns;
    // 兼容旧版缓存：首次升级到 v2 时将新增可选列（需求分类 / 来源）默认置为隐藏，避免列表突然变宽
    const hiddenColumns =
      (parsed.version ?? 1) < DISPLAY_PREFS_VERSION
        ? Array.from(new Set([...rawHidden, ...V2_DEFAULT_HIDDEN_COLUMNS]))
        : rawHidden;
    return {
      version: DISPLAY_PREFS_VERSION,
      leftGroupBy: parsed.leftGroupBy === "category" ? "category" : "module",
      showSummaryCards: typeof parsed.showSummaryCards === "boolean" ? parsed.showSummaryCards : true,
      hiddenColumns,
    };
  } catch {
    return DEFAULT_DISPLAY_PREFS;
  }
};

const writeStoredPrefs = (projectId: string, prefs: TDisplayPrefs) => {
  if (typeof window === "undefined" || !projectId) return;
  try {
    window.localStorage.setItem(
      `plane:cr-display:${projectId}`,
      JSON.stringify({ ...prefs, version: DISPLAY_PREFS_VERSION })
    );
  } catch {
    // ignore storage errors
  }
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

const TOOLBAR_SEC_BTN_CLASS =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-subtle bg-surface-1 px-2.5 text-13 font-medium whitespace-nowrap text-secondary transition-colors hover:border-strong hover:bg-layer-1-hover hover:text-primary disabled:opacity-45";

const HEADER_SEC_BTN_CLASS =
  "inline-flex h-[30px] items-center justify-center gap-1.5 rounded-md border border-subtle bg-surface-1 px-2.5 text-12 font-medium whitespace-nowrap text-secondary transition-colors hover:border-strong hover:bg-layer-1-hover hover:text-primary disabled:opacity-45";

export const CustomerRequirementsPage = observer(function CustomerRequirementsPage({
  viewKinds,
}: {
  viewKinds: TViewKindsParams;
}) {
  const { t } = useTranslation();
  const router = useAppRouter();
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
  const urlCategoryId = searchParams.get("categoryId");

  const [displayPrefs, setDisplayPrefs] = useState<TDisplayPrefs>(() => readStoredPrefs(project));
  useEffect(() => {
    setDisplayPrefs(readStoredPrefs(project));
  }, [project]);

  const updateDisplayPrefs = useCallback(
    (updater: (prev: TDisplayPrefs) => TDisplayPrefs) => {
      setDisplayPrefs((prev) => {
        const next = updater(prev);
        writeStoredPrefs(project, next);
        return next;
      });
    },
    [project]
  );

  const store = useProjectCustomerRequirements({
    workspaceSlug: slug || undefined,
    projectId: project || undefined,
    initialModuleId: urlModuleId,
    initialCategoryId: urlCategoryId,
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

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isInboxOpen, setIsInboxOpen] = useState(false);
  const [isCsvExporting, setIsCsvExporting] = useState(false);
  const [moveIds, setMoveIds] = useState<string[]>([]);
  const [clarifyTargets, setClarifyTargets] = useState<TRequirement[]>([]);
  const [pendingCloseRows, setPendingCloseRows] = useState<TRequirement[]>([]);
  const [isClosing, setIsClosing] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState(store.search);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (document.activeElement !== searchInputRef.current) {
      setSearchInput(store.search);
    }
  }, [store.search]);

  useEffect(
    () => () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    },
    []
  );

  const scheduleSearch = (val: string) => {
    setSearchInput(val);
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    searchTimerRef.current = setTimeout(() => store.setSearch(val), 300);
  };

  const commitSearch = (val: string) => {
    setSearchInput(val);
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    store.setSearch(val);
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") commitSearch(searchInput.trim());
    if (event.key === "Escape") {
      if (searchInput) commitSearch("");
      else searchInputRef.current?.blur();
    }
  };

  const legacyPeekId = searchParams.get(CUSTOMER_REQUIREMENT_PEEK_PARAM) ?? searchParams.get("peek");
  useEffect(() => {
    if (legacyPeekId && slug && project) {
      router.replace(customerRequirementDetailPath(slug, project, legacyPeekId));
    }
  }, [legacyPeekId, project, router, slug]);

  const hasInitialUrlIntent = useRef(
    Boolean(
      searchParams.get("tab") ||
        searchParams.get("cr") ||
        searchParams.get("moduleId") ||
        searchParams.get("categoryId") ||
        legacyPeekId
    )
  ).current;

  const requestedTab = searchParams.get("tab") as TCustomerSubTab | null;
  const activeTab: TCustomerSubTab = requestedTab && SUB_TABS.includes(requestedTab) ? requestedTab : "data";
  const openedChangeRequestId = searchParams.get("cr");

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

  const handleChangeLeftGroupBy = useCallback(
    (nextGroupBy: TCustomerRequirementLeftGroupBy) => {
      updateDisplayPrefs((prev) => ({ ...prev, leftGroupBy: nextGroupBy }));
      if (nextGroupBy === "category" && selectedModuleId) {
        setSelectedModuleId(null);
      }
    },
    [selectedModuleId, updateDisplayPrefs]
  );

  const handleSelectCategory = useCallback(
    (categoryId: string) => {
      store.setCustomerCategoryId(categoryId);
      const next = new URLSearchParams(searchParams);
      if (categoryId && categoryId !== "all") next.set("categoryId", categoryId);
      else next.delete("categoryId");
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams, store]
  );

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
  const canCreateClarification = allowProjectPermissionKeys(
    [PERMISSION_KEYS.PROJECT_REQUIREMENT_CREATE],
    slug,
    project
  );
  const pendingCount = store.pendingChangeRequestCount;

  const { refresh: refreshModules } = moduleStore;

  const refreshLayer = useCallback(() => {
    void store.fetchConfiguration().catch(() => undefined);
    void store.fetchRequirements().catch(() => undefined);
    void changesStore.fetchChangeRequests().catch(() => undefined);
    void approvalInbox.fetchInbox({ silent: true }).catch(() => undefined);
    void refreshModules().catch(() => undefined);
  }, [approvalInbox, changesStore, refreshModules, store]);

  const setTab = useCallback(
    (tab: TCustomerSubTab) => {
      const next = new URLSearchParams(searchParams);
      if (tab === "data") next.delete("tab");
      else next.set("tab", tab);
      next.delete("cr");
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

  const openRequirementDetail = useCallback(
    (requirementId: string) => {
      router.push(customerRequirementDetailPath(slug, project, requirementId));
    },
    [project, router, slug]
  );

  const approvalActions = useRequirementApprovalActions({
    changesStore,
    onSettled: refreshLayer,
    onSubmitted: () => {
      setTab("changes");
    },
  });

  const handleRequestCloseRows = useCallback((rows: TRequirement[]) => {
    const valid = rows.filter((r) => !r.is_locked && r.status !== "closed");
    if (!valid.length) {
      setToast({
        type: TOAST_TYPE.WARNING,
        title: "无法关闭",
        message: "评审中或已关闭的客户需求不能执行关闭操作。",
      });
      return;
    }
    setCloseError(null);
    setPendingCloseRows(valid);
  }, []);

  const handleConfirmClose = async (payload: TRequirementStatusUpdatePayload) => {
    if (!pendingCloseRows.length) return;
    setIsClosing(true);
    setCloseError(null);
    try {
      for (const row of pendingCloseRows) {
        await store.updateStatus(row.id, payload, { rethrow: true });
      }
      setPendingCloseRows([]);
      void store.fetchConfiguration().catch(() => undefined);
    } catch (error) {
      const err = error as { error?: string; detail?: string } | null;
      setCloseError(err?.error ?? err?.detail ?? "关闭失败，请稍后重试。");
    } finally {
      setIsClosing(false);
    }
  };

  const handleDeleteRequirements = useCallback(
    async (requirementIds: string[]) => {
      await store.deleteRequirements(requirementIds);
      void store.fetchConfiguration().catch(() => undefined);
      void refreshModules().catch(() => undefined);
    },
    [refreshModules, store]
  );

  const excelActions = useRequirementExcelActions({
    workspaceSlug: slug,
    scope: "project_customer",
    entityId: project,
    search: store.search,
    filters: store.filters,
    onImported: () => {
      refreshLayer();
    },
  });

  const handleExportCsv = async () => {
    if (!slug || !project || isCsvExporting) return;
    setIsCsvExporting(true);
    try {
      const { blob, filename } = await customerRequirementService.exportCsv(slug, project, {
        search: store.search || undefined,
        moduleId: selectedModuleId,
        customerCategoryId: store.customerCategoryId !== "all" ? store.customerCategoryId : undefined,
        lifecycleStage: store.lifecycleStage !== "all" ? store.lifecycleStage : undefined,
        effectiveApprovalState:
          store.effectiveApprovalState !== "all" ? store.effectiveApprovalState : undefined,
        quickKpi: store.quickKpi !== "all" ? store.quickKpi : undefined,
        pendingAuthorId: store.pendingAuthorId !== "all" ? store.pendingAuthorId : undefined,
      });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename || `客户需求台账_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      setToast({ type: TOAST_TYPE.SUCCESS, title: "已导出 CSV 台账" });
    } catch {
      setToast({ type: TOAST_TYPE.ERROR, title: "导出 CSV 失败", message: "请稍后重试。" });
    } finally {
      setIsCsvExporting(false);
    }
  };

  const currentViewSnapshot = useMemo<TViewSnapshot>(
    () => ({
      rich_filters: {} as IProjectView["rich_filters"],
      display_properties: {
        kind: "customer",
        left_group_by: displayPrefs.leftGroupBy,
        show_summary_cards: displayPrefs.showSummaryCards,
        hidden_columns: displayPrefs.hiddenColumns,
      } as unknown as IProjectView["display_properties"],
    }),
    [displayPrefs.hiddenColumns, displayPrefs.leftGroupBy, displayPrefs.showSummaryCards]
  );

  const applyViewSnapshot = useCallback(
    (snapshot: TViewSnapshot | null) => {
      store.setSort(null);
      const props = snapshot?.display_properties as unknown as TCustomerViewDisplayProps | undefined;
      if (!props) return;
      updateDisplayPrefs((prev) => ({
        leftGroupBy: props.left_group_by === "category" ? "category" : (props.left_group_by ?? prev.leftGroupBy),
        showSummaryCards:
          typeof props.show_summary_cards === "boolean" ? props.show_summary_cards : prev.showSummaryCards,
        hiddenColumns: Array.isArray(props.hidden_columns) ? props.hidden_columns : prev.hiddenColumns,
      }));
    },
    [store, updateDisplayPrefs]
  );

  const getViewSummary = useCallback((snapshot: TViewSnapshot): TViewSummaryRow[] => {
    const props = snapshot.display_properties as unknown as TCustomerViewDisplayProps | undefined;
    const groupText = props?.left_group_by === "category" ? "按需求分类" : "按模块";
    return [
      { kind: "scope", label: "需求分类", text: "客户需求" },
      { kind: "properties", label: "左侧分组", text: groupText },
    ];
  }, []);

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

  const handleResetFilters = () => {
    setSearchInput("");
    store.resetCustomerFilters();
    const next = new URLSearchParams(searchParams);
    next.delete("categoryId");
    setSearchParams(next, { replace: true });
  };

  const lifecycleStageOptions = useMemo<TDetailSelectOption[]>(
    () => [
      { value: "all", label: "全部阶段" },
      ...CUSTOMER_REQUIREMENT_LIFECYCLE_STAGES.map((s) => ({
        value: s.key,
        label: `${s.num} ${s.name}`,
      })),
    ],
    []
  );

  const approvalStateOptions = useMemo<TDetailSelectOption[]>(
    () => [
      { value: "all", label: "全部审批" },
      { value: "draft", label: "草稿" },
      { value: "modified", label: "变更中" },
      { value: "in_review", label: "评审中" },
      { value: "approved", label: "已通过" },
      { value: "rejected", label: "已驳回" },
    ],
    []
  );

  const categoryFilterOptions = useMemo<TDetailSelectOption[]>(
    () => [
      { value: "all", label: "全部分类" },
      ...store.categories.map((cat) => ({
        value: cat.id,
        label: cat.label,
      })),
      { value: "__unassigned__", label: "未分类" },
    ],
    [store.categories]
  );

  const hasActiveFilters = Boolean(
    searchInput.trim() ||
      store.search.trim() ||
      store.lifecycleStage !== "all" ||
      store.effectiveApprovalState !== "all" ||
      store.customerCategoryId !== "all" ||
      store.pendingAuthorId !== "all" ||
      store.quickKpi !== "all"
  );

  const pendingAuthorOptions = useMemo<TDetailSelectOption[]>(() => {
    const byMember = store.pendingAnalysisByMember;
    const sortedMembers = [...projectMembers].sort((a, b) => {
      const ca = byMember[a.id] ?? 0;
      const cb = byMember[b.id] ?? 0;
      if (ca !== cb) return cb - ca;
      return (a.display_name || "").localeCompare(b.display_name || "", "zh-CN");
    });
    return [
      { value: "all", label: "待分析负责人" },
      ...sortedMembers.map((m) => {
        const cnt = byMember[m.id] ?? 0;
        return {
          value: m.id,
          label: `${m.display_name || m.email}（${cnt > 0 ? `${cnt} 条未填` : "已全填"}）`,
          dotColor: cnt > 0 ? "#f59e0b" : "#10b981",
        };
      }),
    ];
  }, [projectMembers, store.pendingAnalysisByMember]);

  const selectedPendingAuthor = useMemo(
    () =>
      store.pendingAuthorId !== "all"
        ? projectMembers.find((m) => m.id === store.pendingAuthorId) ??
          getUserDetails(store.pendingAuthorId) ??
          null
        : null,
    [getUserDetails, projectMembers, store.pendingAuthorId]
  );

  const selectedPendingTotal =
    store.pendingAuthorId !== "all"
      ? (store.pendingAnalysisByMember[store.pendingAuthorId] ?? 0)
      : 0;

  if (!slug || !project) return null;

  if ((workspaceUserInfo && !permissions.canView) || store.configuration?.can_view === false) {
    return <NotAuthorizedView section="general" isProjectView className="h-auto" />;
  }

  const projectName = getProjectById(project)?.name;
  const isLoading = store.isConfigurationLoading || !store.configuration;
  const lockedByDevModeName = moduleStore.lockedByDevModeName ?? store.lockedByDevModeName;

  const headerTrailing = (
    <div className="flex items-center gap-2">
      <div
        className="inline-flex items-center gap-0.5 rounded-lg bg-layer-3 p-0.5"
        role="tablist"
        aria-label="客户需求子视图"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "data"}
          onClick={() => setTab("data")}
          className={cx(
            "inline-flex h-[26px] items-center gap-1.5 rounded-md px-2.5 text-12 whitespace-nowrap transition-all",
            activeTab === "data"
              ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
              : "font-medium text-secondary hover:text-primary"
          )}
        >
          需求列表
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "changes"}
          onClick={() => setTab("changes")}
          className={cx(
            "inline-flex h-[26px] items-center gap-1.5 rounded-md px-2.5 text-12 whitespace-nowrap transition-all",
            activeTab === "changes"
              ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
              : "font-medium text-secondary hover:text-primary"
          )}
        >
          <span>变更单</span>
          {pendingCount > 0 && (
            <span className="inline-flex h-[17px] min-w-[17px] items-center justify-center rounded-full border border-warning-subtle bg-warning-subtle px-1 text-11 font-semibold text-warning-primary tabular-nums">
              {pendingCount}
            </span>
          )}
        </button>
      </div>

      {(approvalInbox.inbox.pending_count > 0 || isInboxOpen) && (
        <button
          type="button"
          onClick={() => setIsInboxOpen(true)}
          className={HEADER_SEC_BTN_CLASS}
        >
          <span>{t("workspace_products.requirements.inbox.entry")}</span>
          {approvalInbox.inbox.pending_count > 0 && (
            <span className="inline-flex h-[17px] min-w-[17px] items-center justify-center rounded-full border border-warning-subtle bg-warning-subtle px-1 text-11 font-semibold text-warning-primary tabular-nums">
              {approvalInbox.inbox.pending_count}
            </span>
          )}
        </button>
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

        {store.configurationError && !store.configuration ? (
          <div className="grid flex-1 place-items-center p-6 text-center">
            <div>
              <p className="text-13 font-medium text-primary">客户需求加载失败</p>
              <p className="mt-1 text-12 text-secondary">{store.configurationError}</p>
              <Button
                className="mt-3"
                variant="secondary"
                size="lg"
                onClick={() => void store.fetchConfiguration().catch(() => undefined)}
              >
                {t("retry")}
              </Button>
            </div>
          </div>
        ) : activeTab === "changes" ? (
          <CustomerChangeOrdersView
            workspaceSlug={slug}
            projectId={project}
            store={changesStore}
            members={projectMembers}
            categories={store.categories}
            sources={store.sources}
            stakeholders={store.stakeholders}
            openedChangeRequestId={openedChangeRequestId}
            onSelectChangeRequest={openChangeRequest}
            onOpenRequirementDetail={openRequirementDetail}
            onSettled={refreshLayer}
          />
        ) : (
          <div className="flex min-h-0 flex-1 overflow-hidden">
            {/* 左侧树（紧接 ViewTabsRoot 下方直通到底，保留模块树或切换为需求分类树） */}
            {displayPrefs.leftGroupBy === "module" ? (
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
                allLabel="全部客户需求"
                getDeleteConfirmContent={getModuleDeleteContent}
              />
            ) : (
              <CustomerCategorySidebar
                categories={store.categories}
                categoryCounts={store.categoryCounts}
                selectedCategoryId={store.customerCategoryId}
                onSelect={handleSelectCategory}
              />
            )}

            {/* 右侧列表主工作区：保留 5 张汇总卡，收紧外围边距并统一筛选工具栏与表格样式 */}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden bg-surface-2 px-3.5 pt-3 pb-3.5 dark:bg-layer-1">
              {displayPrefs.showSummaryCards && (
                <CustomerSummaryCards
                  counts={store.summaryCounts}
                  activeKpi={store.quickKpi as TCustomerRequirementQuickKpi}
                  onSelectKpi={(nextKpi) => store.setQuickKpi(nextKpi)}
                />
              )}

              {/* 工具栏与筛选（统一 32px / 13px 自定义控件，文字按钮无前置图标） */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="relative">
                    <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-placeholder" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={searchInput}
                      onChange={(e) => scheduleSearch(e.target.value)}
                      onKeyDown={handleSearchKeyDown}
                      placeholder="搜索编号、标题..."
                      className="h-8 w-[168px] rounded-md border border-subtle bg-surface-1 pr-6 pl-[29px] text-13 text-primary outline-none transition-colors placeholder:text-placeholder hover:border-strong focus:border-accent-strong focus:ring-2 focus:ring-accent-subtle 2xl:w-[210px]"
                    />
                    {searchInput && (
                      <button
                        type="button"
                        onClick={() => commitSearch("")}
                        aria-label="清除搜索"
                        className="absolute top-1/2 right-2 -translate-y-1/2 text-placeholder hover:text-primary"
                      >
                        <CloseIcon className="size-3" />
                      </button>
                    )}
                  </div>

                  <DetailSelect
                    inline
                    value={store.lifecycleStage}
                    options={lifecycleStageOptions}
                    onChange={(val) => store.setLifecycleStage(val)}
                    active={store.lifecycleStage !== "all"}
                    ariaLabel="全部阶段"
                    menuClassName="min-w-[152px]"
                  />

                  <DetailSelect
                    inline
                    value={store.effectiveApprovalState}
                    options={approvalStateOptions}
                    onChange={(val) => store.setEffectiveApprovalState(val)}
                    active={store.effectiveApprovalState !== "all"}
                    ariaLabel="全部审批"
                    menuClassName="min-w-[136px]"
                  />

                  <DetailSelect
                    inline
                    value={store.customerCategoryId}
                    options={categoryFilterOptions}
                    onChange={handleSelectCategory}
                    active={store.customerCategoryId !== "all"}
                    ariaLabel="全部分类"
                    className="max-w-[156px]"
                    menuClassName="min-w-[156px]"
                  />

                  <DetailSelect
                    inline
                    value={store.pendingAuthorId}
                    options={pendingAuthorOptions}
                    onChange={(val) => store.setPendingAuthorId(val)}
                    active={store.pendingAuthorId !== "all"}
                    ariaLabel="待分析负责人筛选"
                    className="max-w-[168px]"
                    menuClassName="min-w-[210px]"
                    renderValue={(sel) => (
                      <span className="truncate">
                        {sel ? sel.label.replace(/（.*）$/, "") : "待分析负责人"}
                      </span>
                    )}
                  />

                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className="inline-flex h-8 items-center justify-center rounded-md px-2.5 text-13 font-medium text-secondary transition-colors hover:bg-layer-1-hover hover:text-primary"
                    >
                      重置
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <CustomerDisplayDropdown
                    leftGroupBy={displayPrefs.leftGroupBy}
                    onChangeLeftGroupBy={handleChangeLeftGroupBy}
                    showSummaryCards={displayPrefs.showSummaryCards}
                    onToggleSummaryCards={() =>
                      updateDisplayPrefs((prev) => ({
                        ...prev,
                        showSummaryCards: !prev.showSummaryCards,
                      }))
                    }
                    hiddenColumns={displayPrefs.hiddenColumns}
                    onToggleColumn={(colId) =>
                      updateDisplayPrefs((prev) => ({
                        ...prev,
                        hiddenColumns: prev.hiddenColumns.includes(colId)
                          ? prev.hiddenColumns.filter((id) => id !== colId)
                          : [...prev.hiddenColumns, colId],
                      }))
                    }
                  />

                  {canCreate && (
                    <button
                      type="button"
                      onClick={excelActions.openImport}
                      className={TOOLBAR_SEC_BTN_CLASS}
                    >
                      导入
                    </button>
                  )}

                  {canExport && (
                    <CustomMenu
                      placement="bottom-end"
                      closeOnSelect
                      customButtonClassName={TOOLBAR_SEC_BTN_CLASS}
                      customButton={
                        <>
                          <span>导出</span>
                          <ChevronDown className="size-3.5 text-placeholder" />
                        </>
                      }
                      ariaLabel="导出客户需求"
                    >
                      <CustomMenu.MenuItem
                        disabled={excelActions.isExporting}
                        onClick={() => void excelActions.handleExport()}
                      >
                        导出 Excel (.xlsx)
                      </CustomMenu.MenuItem>
                      <CustomMenu.MenuItem disabled={isCsvExporting} onClick={() => void handleExportCsv()}>
                        导出 CSV 台账 (.csv)
                      </CustomMenu.MenuItem>
                    </CustomMenu>
                  )}

                  {canCreate && (
                    <button
                      type="button"
                      onClick={() => setIsCreateOpen(true)}
                      className="inline-flex h-8 items-center justify-center rounded-md border border-accent-primary bg-accent-primary px-3.5 text-13 font-medium whitespace-nowrap text-on-color transition-colors hover:border-accent-primary-hover hover:bg-accent-primary-hover"
                    >
                      新建客户需求
                    </button>
                  )}
                </div>
              </div>

              {store.pendingAuthorId !== "all" && (
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-lg border border-warning-subtle bg-warning-subtle px-4 py-2 text-13 text-warning-primary">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    {selectedPendingAuthor && (
                      <Avatar
                        name={selectedPendingAuthor.display_name}
                        src={getFileURL(selectedPendingAuthor.avatar_url ?? "")}
                        fallbackBackgroundColor={getUserAvatarFallbackBackgroundColor(
                          selectedPendingAuthor
                        )}
                        size={18}
                        showTooltip={false}
                      />
                    )}
                    <span>
                      待分析筛选 ·{" "}
                      <strong className="font-semibold">
                        {selectedPendingAuthor?.display_name ?? "已选负责人"}
                      </strong>
                      ：共 <strong className="font-semibold tabular-nums">{selectedPendingTotal}</strong>{" "}
                      条客户需求尚未填写需求分析
                      {(store.requirementsPage.total_count ?? 0) !== selectedPendingTotal
                        ? `（当前筛选命中 ${store.requirementsPage.total_count ?? 0} 条）`
                        : ""}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => store.setPendingAuthorId("all")}
                    className="inline-flex h-7 items-center justify-center rounded-md border border-subtle bg-surface-1 px-2.5 text-12 font-medium text-primary transition-colors hover:border-strong hover:bg-layer-1-hover"
                  >
                    清除筛选
                  </button>
                </div>
              )}

              <CustomerRequirementsTable
                requirements={store.requirementsPage.results}
                totalCount={store.requirementsPage.total_count ?? 0}
                perPage={store.perPage}
                nextCursor={store.requirementsPage.next_cursor}
                isLoading={isLoading || store.isRequirementsLoading}
                isMutating={store.isMutating}
                error={store.requirementsError}
                hiddenColumns={displayPrefs.hiddenColumns}
                canEdit={canEdit}
                canDelete={canDelete}
                canSubmitReview={canSubmitReview}
                canCreateClarification={canCreateClarification}
                selectionResetKey={`${selectedModuleId ?? ""}:${store.customerCategoryId}:${store.lifecycleStage}:${store.effectiveApprovalState}:${store.quickKpi}:${store.pendingAuthorId}`}
                onOpenDetail={openRequirementDetail}
                onCursorChange={store.setCursor}
                onPerPageChange={store.setPerPage}
                onSubmitReview={canSubmitReview ? (ids) => approvalActions.openSubmitModal(ids) : undefined}
                onMoveToModule={canEdit ? setMoveIds : undefined}
                onClarify={canCreateClarification ? setClarifyTargets : undefined}
                onCloseRequirements={canEdit ? handleRequestCloseRows : undefined}
                onDeleteRequirements={canDelete ? handleDeleteRequirements : undefined}
              />
            </div>
          </div>
        )}
      </ContentWrapper>

      <CustomerRequirementCreateModal
        isOpen={isCreateOpen}
        workspaceSlug={slug}
        projectId={project}
        categories={store.categories}
        sources={store.sources}
        stakeholders={store.stakeholders}
        members={projectMembers}
        defaultModuleId={assignableModuleId}
        defaultModuleName={selectedModuleName}
        defaultCategoryId={store.customerCategoryId}
        onUploadAsset={uploadAsset}
        onClose={() => setIsCreateOpen(false)}
        onCreate={async (payload) => {
          const created = await store.createCustomerRequirement(payload);
          void refreshModules().catch(() => undefined);
          return created;
        }}
        onCreatedAndOpen={(created) => openRequirementDetail(created.id)}
      />

      <MoveToModuleModal
        isOpen={moveIds.length > 0}
        handleClose={() => setMoveIds([])}
        store={moduleStore}
        requirementIds={moveIds}
        onMoved={() => {
          void store.fetchRequirements().catch(() => undefined);
        }}
      />

      <CustomerRequirementCloseModal
        isOpen={pendingCloseRows.length > 0}
        requirements={pendingCloseRows}
        closeReasons={store.closeReasons}
        isSubmitting={isClosing}
        error={closeError}
        onClose={() => setPendingCloseRows([])}
        onSubmit={(payload) => void handleConfirmClose(payload)}
      />

      <CustomerSubmitReviewModal
        isOpen={approvalActions.isSubmitModalOpen}
        isSubmitting={changesStore.isMutating}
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

      {canCreate && (
        <RequirementExcelImportModal
          isOpen={excelActions.isImportOpen}
          onClose={excelActions.closeImport}
          workspaceSlug={slug}
          scope="project_customer"
          entityId={project}
          onImported={() => refreshLayer()}
        />
      )}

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
