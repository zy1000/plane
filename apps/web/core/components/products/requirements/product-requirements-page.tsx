import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { observer } from "mobx-react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { Database, History, Layers, MessageCircleQuestion } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { EmptyStateDetailed } from "@plane/propel/empty-state";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  TProductSet,
  TRequirement,
  TRequirementBatchSavePayload,
  TRequirementItemStatus,
} from "@plane/types";
import { cn } from "@plane/utils";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import {
  findRequirementModuleName,
  MoveToModuleModal,
  RequirementModuleSidebar,
  toAssignableModuleId,
} from "@/components/requirements/module-tree";
import { pickBuiltinValues } from "@/components/requirements/requirement-builtin-fields";
import { RequirementCreateModal } from "@/components/requirements/requirement-create-modal";
import { RequirementGrid, type TRequirementGridHandle } from "@/components/requirements/requirement-grid";
import {
  notifyRequirementPlanningError,
  type TRequirementContentPatch,
} from "@/components/requirements/requirement-planning-inline-cells";
import { useRequirementAssetUpload } from "@/components/requirements/use-requirement-asset-upload";
import { useProductRequirements } from "@/hooks/store/use-product-requirements";
import { useProductTemplate } from "@/hooks/store/use-product-template";
import { useRequirementModules } from "@/hooks/store/use-requirement-modules";
import { useRequirementBaselines } from "@/hooks/store/use-requirement-baselines";
import { useRequirementApprovalInbox, useRequirementChangeRequests } from "@/hooks/store/use-requirement-changes";
import { useProductsContext } from "../context";
import { useProductMemberCandidates } from "../use-product-member-candidates";
import { RequirementBaselinesTab } from "./baseline/requirement-baselines-tab";
import { RequirementChangesTab } from "./change/requirement-changes-tab";
import { REQUIREMENT_TOOLBAR_BUTTON_CLASS } from "@/components/requirements/requirement-data-toolbar";
import { ApprovalInboxModal } from "./approval/approval-inbox-modal";
import { SubmitReviewModal } from "./approval/submit-review-modal";
import { useRequirementApprovalActions } from "./approval/use-requirement-approval-actions";
import { RequirementImportFromLibraryModal } from "./import-from-library-modal";
import { findModuleNamePath } from "./import-library-tree";
import { RequirementCreateActions } from "./requirement-create-actions";
import {
  DEFAULT_VIEW_KEY,
  getViewKey,
  RequirementDataViewSwitcher,
  resolveRequirementDataView,
  type TRequirementDataView,
} from "./requirement-data-views";
import {
  ProductRequirementClarificationsTab,
  RequirementClarificationCountCell,
  RequirementClarifyModal,
} from "@/components/requirement-clarifications";
import { RequirementPeekOverview } from "@/components/requirements/requirement-detail";
import { getCurrentPageOffset } from "@/components/requirements/requirement-grid-shared";
import { RequirementDefaultViewGrid, type TRequirementExtraColumn } from "./requirement-default-view-grid";
import { BulkScopeModal } from "./product-set/bulk-scope-modal";
import { ConvertToOwnModal } from "./product-set/convert-to-own-modal";
import { RequirementScopeModal } from "./product-set/requirement-scope-modal";
import {
  RequirementScopeCell,
  RequirementSourceCell,
  RequirementSourceSwitcher,
} from "./product-set/requirement-set-cells";

const TABS = ["data", "changes", "baselines", "clarifications"] as const;

type TProductRequirementsTab = (typeof TABS)[number];

/**
 * 产品需求页。
 *
 * 评审人与通过规则随每次提交在弹窗里选，产品级不再持有；这里只做数据 / 变更 / 基线。
 * 状态与版本长在每一行上。
 */
export const ProductRequirementsPage = observer(function ProductRequirementsPage() {
  const { t } = useTranslation();
  const { workspaceSlug, productId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  // 负责人 / 审批人候选：工作区活跃成员（产品没有成员表了，资格由后端校验）
  const { members: memberOptions } = useProductMemberCandidates(workspaceSlug, productId ? { id: productId } : null);
  const [dataToolbarHost, setDataToolbarHost] = useState<HTMLDivElement | null>(null);
  const [isImportOpen, setIsImportOpen] = useState(false);
  /** 鼠标移到「导入」上就开始预热条目，点开时基本无等待 */
  const [shouldPrefetchImport, setShouldPrefetchImport] = useState(false);
  /** 总览视图的建行弹窗。类型在弹窗里选，不再有「先选类型」那一步；类型视图不走这条路 */
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const gridRef = useRef<TRequirementGridHandle | null>(null);
  const [isCreateBaselineOpen, setIsCreateBaselineOpen] = useState(false);
  const [isInboxOpen, setIsInboxOpen] = useState(false);

  // 模块过滤的初值要同时喂给 store：页面与 store 各自从 null 起步再追平，首屏列表会多打一次
  const urlModuleId = searchParams.get("moduleId");
  const store = useProductRequirements({ workspaceSlug, productId, initialModuleId: urlModuleId });
  const moduleStore = useRequirementModules(workspaceSlug, productId ? { kind: "product", productId } : undefined);
  /** 批量移动弹窗的目标行；空数组 = 关着 */
  const [moveIds, setMoveIds] = useState<string[]>([]);
  /*
   * 产品集相关（后端 utils/requirement_scope.py）：
   * - 当前是产品集：需求多一列「使用范围」，点开勾选集内哪些产品用这条需求；
   * - 当前产品属于某个产品集：列表并着从产品集引用的需求，多「来源」列（引用行带「转为自有」）和「全部 / 自有 / 引用」分段。
   */
  const { products, sets } = useProductsContext();
  const product = products.find((item) => item.id === productId);
  // 产品模板：需求模块树第一层由它统一维护（受控根带 locked）；
  // 模板还没有需求一级模块时第一层不锁，产品照常自己建（后端同口径）
  const { template: productTemplate } = useProductTemplate(workspaceSlug, product?.product_template_id);
  const isProductSet = Boolean(product?.is_set);
  const parentSet = isProductSet ? null : (product?.product_set_detail ?? null);
  const setMembers = useMemo<TProductSet["products"]>(
    () => (isProductSet ? (sets.productSets.find((item) => item.id === productId)?.products ?? []) : []),
    [isProductSet, productId, sets.productSets]
  );
  const [scopeTarget, setScopeTarget] = useState<TRequirement | null>(null);
  /** 要转为自有的引用需求：行内点的一条或批量勾选的多条；空数组 = 关着 */
  const [convertTargets, setConvertTargets] = useState<TRequirement[]>([]);
  const openConvert = useCallback((requirement: TRequirement) => setConvertTargets([requirement]), []);
  /** 批量设置使用范围的需求；空数组 = 关着 */
  const [bulkScopeIds, setBulkScopeIds] = useState<string[]>([]);

  const requestedTab = searchParams.get("tab") as TProductRequirementsTab | null;
  const activeTab: TProductRequirementsTab = requestedTab && TABS.includes(requestedTab) ? requestedTab : "data";
  const openedChangeRequestId = searchParams.get("cr");
  /** 打开的基线；两个都在时进对比视图 */
  const openedBaselineId = searchParams.get("bl");
  const compareBaselineId = searchParams.get("cmp");
  /**
   * 详情抽屉开在哪一条。
   *
   * URL 仍是入口与出口（深链、刷新、贴给别人都要还原得回来），但开合本身走本地态：
   * setSearchParams 是一次真正的路由导航，React Router 会把它裹进 startTransition，
   * 点开与关闭都得等一次低优先级渲染才生效 —— 工作项的 peek 是纯内存态，手感的差别
   * 就出在这一步。URL 留到副作用里补。
   */
  const urlPeekRequirementId = searchParams.get("peek");
  const [peekRequirementId, setPeekRequirement] = useState<string | null>(urlPeekRequirementId);
  const [clarifyTargets, setClarifyTargets] = useState<TRequirement[]>([]);
  /** 能不能录入/修改需求条目。行级的锁由每一行自己的 is_locked 决定 */
  const canEdit = store.canEdit;
  /** 产品集的需求勾选多行后批量设置使用范围 */
  const onSetScope = isProductSet && canEdit ? setBulkScopeIds : undefined;
  const { canCreate, canDelete, canExport, canManageModules, canSubmitReview, canManageBaselines } = store;
  const changesStore = useRequirementChangeRequests({ workspaceSlug, productId });
  const baselinesStore = useRequirementBaselines({ workspaceSlug, productId });
  /**
   * 待我审批。端点是工作区级的，这里默认收窄到当前产品 —— 站在这个产品的页面上，先关心
   * 这个产品的待办；跨产品的全量在弹窗里翻页看。
   */
  const approvalInbox = useRequirementApprovalInbox({ workspaceSlug, productId });
  const pendingCount = store.pendingChangeRequestCount;

  const requirementTypes = store.requirementTypes;
  const activeView = useMemo(
    () => resolveRequirementDataView(requirementTypes, searchParams.get("view")),
    [searchParams, requirementTypes]
  );
  const activeType =
    activeView.kind === "requirementType"
      ? requirementTypes.find((item) => item.id === activeView.requirementTypeId)
      : undefined;

  const uploadAsset = useRequirementAssetUpload({
    workspaceSlug: workspaceSlug ?? "",
    entityId: productId ?? "",
  });

  /**
   * 视图与条目过滤保持同步：单类型时也要把过滤设成那个类型，否则会拉到全部行。
   * 依赖只取用到的两个值 —— store 每次渲染都是新对象，整个放进依赖会死循环。
   */
  const { requirementTypeFilter, setRequirementTypeFilter } = store;
  useEffect(() => {
    const nextFilter = activeView.kind === "requirementType" ? activeView.requirementTypeId : undefined;
    if (requirementTypeFilter !== nextFilter) setRequirementTypeFilter(nextFilter);
  }, [activeView, setRequirementTypeFilter, requirementTypeFilter]);

  // ?moduleId= 与左侧模块树选中双向同步（写法同下面的 peek）。独立 URL 参数，
  // 与需求类型视图 / rich-filters 正交，切视图时过滤保持
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(urlModuleId);
  const selectedModuleName = useMemo(
    () => findRequirementModuleName(moduleStore.modules, selectedModuleId),
    [moduleStore.modules, selectedModuleId]
  );
  // 选中的是产品集的模块（左栏「产品集模块」组）时只用于浏览筛选：新建需求不能挂别人的模块
  const assignableModuleId = useMemo(
    () =>
      findRequirementModuleName(moduleStore.referenced?.modules ?? [], selectedModuleId)
        ? null
        : toAssignableModuleId(selectedModuleId),
    [moduleStore.referenced, selectedModuleId]
  );
  /** 导入弹窗底栏「导入到」：当前可挂的模块从根到自身的名称路径（空 = 未归类） */
  const assignableModulePath = useMemo(
    () => findModuleNamePath(moduleStore.modules, assignableModuleId),
    [moduleStore.modules, assignableModuleId]
  );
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
  }, [selectedModuleId, urlModuleId, searchParams, setSearchParams]);

  // 产品概览空态的「创建需求 / 从标准库导入」带 ?action= 过来：等配置（权限）到了再开弹窗，参数随即去掉
  const requestedAction = searchParams.get("action");
  const hasConfiguration = Boolean(store.configuration);
  useEffect(() => {
    if (!requestedAction || !hasConfiguration) return;
    if (canCreate && requestedAction === "create") setIsCreateOpen(true);
    if (canCreate && requestedAction === "import") {
      setShouldPrefetchImport(true);
      setIsImportOpen(true);
    }
    const next = new URLSearchParams(searchParams);
    next.delete("action");
    setSearchParams(next, { replace: true });
  }, [requestedAction, hasConfiguration, canCreate, searchParams, setSearchParams]);

  const { setModuleId } = store;
  useEffect(() => {
    setModuleId(selectedModuleId);
  }, [selectedModuleId, setModuleId]);

  /** 新增 / 删除会改变模块计数与「全部」总数，纯更新不会 */
  const { saveRequirementBatch, deleteRequirements } = store;
  const { refresh: refreshModules } = moduleStore;
  // 产品模板从无到有（产品集在本页的编辑弹窗里补选）：后端刚按模板建了受控的一级模块，左栏要重新取。
  // undefined = 产品还没加载出来，不算「原来没有」
  const previousTemplateIdRef = useRef<string | null | undefined>(product?.product_template_id);
  useEffect(() => {
    const next = product?.product_template_id;
    if (previousTemplateIdRef.current === null && next) void refreshModules().catch(() => undefined);
    previousTemplateIdRef.current = next;
  }, [product?.product_template_id, refreshModules]);
  const handleBulkSave = useCallback(
    async (payload: TRequirementBatchSavePayload) => {
      const response = await saveRequirementBatch(payload);
      if (payload.creates.length || payload.deletes.length) {
        void refreshModules().catch(() => undefined);
      }
      return response;
    },
    [saveRequirementBatch, refreshModules]
  );
  const handleDeleteRequirements = useCallback(
    async (requirementIds: string[]) => {
      await deleteRequirements(requirementIds);
      void refreshModules().catch(() => undefined);
    },
    [deleteRequirements, refreshModules]
  );

  const setTab = (tab: TProductRequirementsTab) => {
    const next = new URLSearchParams(searchParams);
    next.set("tab", tab);
    next.delete("cr");
    next.delete("bl");
    next.delete("cmp");
    next.delete("peek");
    next.delete("rq");
    setPeekRequirement(null);
    setSearchParams(next, { replace: true });
  };

  const changeView = (view: TRequirementDataView) => {
    const next = new URLSearchParams(searchParams);
    if (getViewKey(view) === DEFAULT_VIEW_KEY) next.delete("view");
    else next.set("view", getViewKey(view));
    setSearchParams(next, { replace: true });
  };

  /** 最后一次由本地态写出去的 peek。用来把「自己写的」和「外面改的」分开 */
  const syncedPeekRef = useRef(urlPeekRequirementId);

  /**
   * 前进后退、直接改地址栏：这个方向上 URL 是源。
   *
   * 自己写出去的那一次要跳过 —— 否则「点开后立刻关掉」时，先前那次导航晚一步提交回来，
   * 会把已经关掉的抽屉重新弹开。
   */
  useEffect(() => {
    if (urlPeekRequirementId === syncedPeekRef.current) return;
    syncedPeekRef.current = urlPeekRequirementId;
    setPeekRequirement(urlPeekRequirementId);
  }, [urlPeekRequirementId]);

  /** 反方向补 URL。放在副作用里 = 抽屉先画出来，导航晚一帧再发生，不挡开合 */
  useEffect(() => {
    if (urlPeekRequirementId === peekRequirementId) return;
    syncedPeekRef.current = peekRequirementId;
    const next = new URLSearchParams(searchParams);
    if (peekRequirementId) next.set("peek", peekRequirementId);
    else next.delete("peek");
    setSearchParams(next, { replace: true });
  }, [peekRequirementId, urlPeekRequirementId, searchParams, setSearchParams]);

  const openChangeRequest = (changeRequestId: string | null) => {
    const next = new URLSearchParams(searchParams);
    next.set("tab", "changes");
    if (changeRequestId) next.set("cr", changeRequestId);
    else next.delete("cr");
    setSearchParams(next, { replace: true });
  };

  const openBaseline = (baselineId: string | null, compareToId?: string | null) => {
    const next = new URLSearchParams(searchParams);
    next.set("tab", "baselines");
    if (baselineId) next.set("bl", baselineId);
    else next.delete("bl");
    if (compareToId) next.set("cmp", compareToId);
    else next.delete("cmp");
    if (!baselineId || compareToId) {
      next.delete("peek");
      setPeekRequirement(null);
    }
    setSearchParams(next, { replace: true });
  };

  const refreshLayer = () => {
    void store.fetchConfiguration().catch(() => undefined);
    void store.fetchRequirements().catch(() => undefined);
    void changesStore.fetchChangeRequests().catch(() => undefined);
    // 提交 / 通过 / 驳回 / 撤回都会改「待我审批」条数，角标不能等整页刷新
    void approvalInbox.fetchInbox({ silent: true }).catch(() => undefined);
  };

  /**
   * Excel 出入口的参数。导出跟随当前视图：类型视图导那一个类型的单 Sheet，默认视图按
   * 需求类型分 Sheet 导全部，搜索与筛选一并带上 —— 所见即所得。
   */
  const excelArgs = useMemo(
    () => ({
      workspaceSlug: workspaceSlug ?? "",
      productId: productId ?? "",
      search: store.search,
      filters: store.filters,
      requirementTypeIds: activeView.kind === "requirementType" ? [activeView.requirementTypeId] : undefined,
    }),
    [workspaceSlug, productId, store.search, store.filters, activeView]
  );
  // onImported 刻意不进 memo：refreshLayer 每次渲染都是新的，放进去要么让 memo 失效，
  // 要么捕获一个过期的闭包。导入可能引入本产品此前没引用过的需求类型，配置不重取的话
  // 视图切换器不会出现新 tab；模块列会按名称路径新建模块 / 改挂靠，左侧树也要跟上
  const excelProps = {
    ...excelArgs,
    onImported: () => {
      refreshLayer();
      void refreshModules().catch(() => undefined);
    },
  };

  /** 从其他产品复制整条需求：可能引入本产品尚无的需求类型与子模块，成功后重拉配置、列表与模块树 */
  const copyFromProductProps = canCreate
    ? {
        workspaceSlug: workspaceSlug ?? "",
        productId: productId ?? "",
        productTemplateId: product?.product_template_id ?? null,
        isTargetRootLocked: Boolean(productTemplate?.modules.length),
        targetModules: moduleStore.modules,
        defaultTargetModuleId: assignableModuleId,
        onCopied: (response: { created_count: number }) => {
          if (activeView.kind === "default") {
            refreshLayer();
          } else {
            void store.fetchConfiguration().catch(() => undefined);
            void changesStore.fetchChangeRequests().catch(() => undefined);
            void approvalInbox.fetchInbox({ silent: true }).catch(() => undefined);
            changeView({ kind: "default" });
          }
          void refreshModules().catch(() => undefined);
          setToast({
            type: TOAST_TYPE.SUCCESS,
            title: t("success"),
            message: t("workspace_products.requirements.data.toast.copied_from_product", {
              count: response.created_count,
            }),
          });
        },
      }
    : undefined;

  /** 抽屉之外的审批动作（提交 / 撤回）改了正在看的那一行时 +1，抽屉据此重拉并回灌 */
  const [peekRefreshToken, setPeekRefreshToken] = useState(0);
  const approvalActions = useRequirementApprovalActions({
    changesStore,
    onSettled: refreshLayer,
    onSubmitted: () => {
      setTab("changes");
      setPeekRefreshToken((token) => token + 1);
    },
  });

  const isLoading = store.isConfigurationLoading || !store.configuration;
  // 能看到产品但没有「需求 · 查看」（2026-11-04）：整页显示无权限，不再出通用报错卡片
  const isNotAuthorized = store.configuration?.can_view === false;

  /**
   * 网格状态格的写入口。只在有页面级写权限时给 —— 状态格刻意不跟行级 is_locked / closed
   * 走（closed 行要能重开），所以「能不能改」在这里一次性由 canEdit 决定。
   */
  const onStatusChange = canEdit
    ? (requirementId: string, status: TRequirementItemStatus) => void store.updateStatus(requirementId, status)
    : undefined;

  const clarificationCountColumn: TRequirementExtraColumn = {
    key: "clarifications",
    label: t("workspace_products.requirements.tabs.clarifications"),
    width: 104,
    position: "after-title",
    render: (requirement) => <RequirementClarificationCountCell count={requirement.clarification_count} />,
  };
  const clarifyActionColumn: TRequirementExtraColumn | null = canCreate
    ? {
        key: "clarify_action",
        label: "操作",
        width: 104,
        position: "end",
        render: (requirement) =>
          requirement.status !== "closed" && !requirement.is_reference ? (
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
      }
    : null;
  const baseExtraColumns: TRequirementExtraColumn[] = isProductSet
    ? [
        {
          key: "scope",
          label: t("workspace_product_sets.requirements.scope"),
          width: 280,
          position: "after-title",
          render: (requirement) => (
            <RequirementScopeCell
              requirement={requirement}
              members={setMembers}
              onEdit={canEdit ? setScopeTarget : undefined}
            />
          ),
        },
      ]
    : parentSet
      ? [
          {
            key: "source",
            label: t("workspace_product_sets.requirements.source"),
            width: 172,
            sortable: true,
            position: "after-title",
            render: (requirement) => (
              <RequirementSourceCell requirement={requirement} onConvert={canCreate ? openConvert : undefined} />
            ),
          },
        ]
      : [];
  const defaultViewExtraColumns: TRequirementExtraColumn[] = [
    ...baseExtraColumns,
    clarificationCountColumn,
    ...(clarifyActionColumn ? [clarifyActionColumn] : []),
  ];
  const typeViewExtraColumns: TRequirementExtraColumn[] = [...baseExtraColumns, clarificationCountColumn];
  const referencedTotal = moduleStore.referenced?.total ?? 0;

  if (isNotAuthorized) return <NotAuthorizedView section="general" className="h-full" />;

  return (
    <>
      <PageHead title={t("workspace_products.navigation.requirements")} />
      <ContentWrapper className="flex min-h-0 flex-col overflow-hidden bg-surface-1">
        <nav className="flex h-[46px] shrink-0 items-center gap-2 overflow-hidden border-b border-subtle px-4 md:px-6">
          <div className="min-w-0 flex-1 self-stretch overflow-x-auto">
            <div className="flex h-full min-w-max items-stretch gap-7">
              {[
                { key: "data" as const, icon: Database, label: t("workspace_products.requirements.tabs.data") },
                { key: "changes" as const, icon: History, label: t("workspace_products.requirements.tabs.changes") },
                {
                  key: "baselines" as const,
                  icon: Layers,
                  label: t("workspace_products.requirements.tabs.baselines"),
                },
                {
                  key: "clarifications" as const,
                  icon: MessageCircleQuestion,
                  label: t("workspace_products.requirements.tabs.clarifications"),
                },
              ].map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setTab(tab.key)}
                    className={cn(
                      "relative flex h-full items-center gap-[7px] px-0.5 text-14 transition-colors",
                      activeTab === tab.key
                        ? "font-semibold text-primary after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full after:bg-accent-primary"
                        : "font-medium text-tertiary hover:text-primary"
                    )}
                  >
                    <Icon className="size-[15px]" />
                    {tab.label}
                    {tab.key === "changes" && pendingCount > 0 && (
                      <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-warning-primary px-[5px] text-11 font-semibold text-on-color">
                        {pendingCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="ml-auto flex min-w-0 shrink-0 items-center gap-1.5 pl-2">
            {(approvalInbox.inbox.pending_count > 0 || isInboxOpen) && (
              <Button
                variant="secondary"
                size="xl"
                className={REQUIREMENT_TOOLBAR_BUTTON_CLASS}
                onClick={() => setIsInboxOpen(true)}
              >
                {t("workspace_products.requirements.inbox.entry")}
                {approvalInbox.inbox.pending_count > 0 && (
                  <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-warning-primary px-[5px] text-11 font-semibold text-on-color">
                    {approvalInbox.inbox.pending_count}
                  </span>
                )}
              </Button>
            )}
          </div>
        </nav>

        {/* 视图控制自成一行：左边选看哪一类，右边是导入/录入 + 网格工具栏（搜索等） */}
        {activeTab === "data" && requirementTypes.length > 0 && (
          <div className="relative z-20 flex h-14 shrink-0 items-center gap-3 border-b border-subtle px-4 md:px-6">
            <RequirementDataViewSwitcher
              requirementTypes={requirementTypes}
              activeKey={getViewKey(activeView)}
              onChange={changeView}
            />
            {parentSet && (
              <RequirementSourceSwitcher
                value={store.source}
                counts={{
                  all: moduleStore.total,
                  own: Math.max(0, moduleStore.total - referencedTotal),
                  referenced: referencedTotal,
                }}
                onChange={store.setSource}
              />
            )}
            <div className="ml-auto flex min-w-0 items-center gap-2">
              <div ref={setDataToolbarHost} className="flex min-w-0 items-center" />
              {(canCreate || canEdit || canExport) && (
                <span aria-hidden className="mx-1 h-5 shrink-0 border-l border-subtle" />
              )}
              {(canCreate || canEdit || canExport) && (
                <RequirementCreateActions
                  canCreate={canCreate}
                  canExport={canExport}
                  canImportFromLibrary={canCreate}
                  onImportPrefetch={() => {
                    if (!shouldPrefetchImport) {
                      startTransition(() => setShouldPrefetchImport(true));
                    }
                  }}
                  onImport={() => setIsImportOpen(true)}
                  copyFromProduct={copyFromProductProps}
                  fill={
                    canEdit
                      ? {
                          workspaceSlug: workspaceSlug ?? "",
                          productId: productId ?? "",
                          targetRequirementTypes: requirementTypes,
                          defaultTargetTypeId: activeType?.id,
                          onApplied: () => {
                            void store.fetchRequirements().catch(() => undefined);
                            setPeekRefreshToken((token) => token + 1);
                          },
                        }
                      : undefined
                  }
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
              <p className="text-13 font-medium text-primary">{t("workspace_products.requirements.error.title")}</p>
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
        ) : activeTab === "baselines" ? (
          <RequirementBaselinesTab
            workspaceSlug={workspaceSlug ?? ""}
            productId={productId ?? ""}
            fields={store.configuration?.fields ?? []}
            requirementTypes={requirementTypes}
            canManage={canManageBaselines}
            store={baselinesStore}
            isCreateOpen={isCreateBaselineOpen}
            onCreateOpenChange={setIsCreateBaselineOpen}
            openedBaselineId={openedBaselineId}
            compareToId={compareBaselineId}
            peekRequirementId={peekRequirementId}
            onOpenBaseline={openBaseline}
            onOpenPeek={setPeekRequirement}
          />
        ) : activeTab === "changes" ? (
          <RequirementChangesTab
            workspaceSlug={workspaceSlug ?? ""}
            productId={productId ?? ""}
            fields={store.configuration?.fields ?? []}
            requirementTypes={requirementTypes}
            members={memberOptions}
            store={changesStore}
            openedChangeRequestId={openedChangeRequestId}
            onOpenChangeRequest={openChangeRequest}
            onSettled={refreshLayer}
          />
        ) : activeTab === "clarifications" ? (
          <ProductRequirementClarificationsTab
            workspaceSlug={workspaceSlug ?? ""}
            productId={productId ?? ""}
            canCreate={canCreate}
            canEdit={canEdit}
            canDelete={canDelete}
            canExport={canExport}
          />
        ) : activeTab === "data" ? (
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <RequirementModuleSidebar
              store={moduleStore}
              selectedModuleId={selectedModuleId}
              onSelect={setSelectedModuleId}
              readonly={!canManageModules}
              lockedRootCategoryName={productTemplate?.modules.length ? productTemplate.name : undefined}
              onModuleMoved={() => void store.fetchRequirements().catch(() => undefined)}
              onModulesDeleted={(_ids, affectedCount, selectedReset) => {
                if (!selectedReset && affectedCount > 0) {
                  void store.fetchRequirements().catch(() => undefined);
                }
              }}
              referencedGroup={
                moduleStore.referenced
                  ? {
                      label: moduleStore.referenced.product_set.name,
                      count: moduleStore.referenced.total,
                      modules: moduleStore.referenced.modules,
                    }
                  : undefined
              }
            />
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              {requirementTypes.length === 0 ? (
                <EmptyStateDetailed
                  assetKey="work-item"
                  title={t("workspace_products.requirements.data.empty.title")}
                  description={t("workspace_products.requirements.data.empty.description")}
                  customButton={
                    canCreate ? (
                      <RequirementCreateActions
                        canImportFromLibrary={canCreate}
                        onImportPrefetch={() => setShouldPrefetchImport(true)}
                        onImport={() => setIsImportOpen(true)}
                        copyFromProduct={copyFromProductProps}
                        onManualEntry={() => setIsCreateOpen(true)}
                        excel={excelProps}
                      />
                    ) : undefined
                  }
                />
              ) : activeView.kind === "default" ? (
                <RequirementDefaultViewGrid
                  workspaceSlug={workspaceSlug ?? ""}
                  productId={productId ?? ""}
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
                  onOpenDetail={setPeekRequirement}
                  onOpenChangeRequest={openChangeRequest}
                  onSubmitReview={approvalActions.openSubmitModal}
                  onWithdrawReview={approvalActions.withdraw}
                  onStatusChange={onStatusChange}
                  toolbarPortalEl={dataToolbarHost}
                  onMoveToModule={canEdit ? setMoveIds : undefined}
                  filterModules={moduleStore.modules}
                  extraColumns={defaultViewExtraColumns}
                  onConvertReference={parentSet && canCreate ? openConvert : undefined}
                  onConvertReferences={parentSet && canCreate ? setConvertTargets : undefined}
                  onClarify={canCreate ? setClarifyTargets : undefined}
                  onSetScope={onSetScope}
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
                            notifyRequirementPlanningError(error, t("workspace_products.requirements.toast.failed"));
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
                            notifyRequirementPlanningError(error, t("workspace_products.requirements.toast.failed"));
                          }
                        }
                      : undefined
                  }
                  selectionResetKey={`${selectedModuleId ?? ""}:${store.source ?? ""}`}
                />
              ) : (
                <RequirementGrid
                  ref={gridRef}
                  hideToolbarAdd
                  labeledToolbar
                  // 按视图重挂：列显隐、勾选、筛选弹层都随之重置，避免跨视图串味
                  key={activeView.requirementTypeId}
                  workspaceSlug={workspaceSlug ?? ""}
                  entityId={productId ?? ""}
                  entityKind="product"
                  showApprovalColumn
                  readOnly={!canEdit}
                  canCreate={canCreate}
                  canDelete={canDelete}
                  createRequirementTypeId={activeView.requirementTypeId}
                  createModalContext={{ entityName: product?.name, typeName: activeType?.name }}
                  columnStorageId={activeView.requirementTypeId}
                  builtinLayout={activeType?.builtin_fields ?? null}
                  fields={activeType?.fields ?? []}
                  /*
                   * 列已经换成新类型了，行还得等 requirementTypeFilter 同步过去（那是个
                   * effect，比这次渲染晚一拍）。这一拍里先按空列表渲染，让网格照常走骨架屏 ——
                   * 否则会闪出「新类型的列配上一个视图的行」。
                   */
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
                  onOpenDetail={setPeekRequirement}
                  onSubmitReview={approvalActions.openSubmitModal}
                  onWithdrawReview={approvalActions.withdraw}
                  onOpenChangeRequest={openChangeRequest}
                  onStatusChange={onStatusChange}
                  toolbarPortalEl={dataToolbarHost}
                  createModuleId={assignableModuleId}
                  createModuleName={selectedModuleName}
                  onMoveToModule={canEdit ? setMoveIds : undefined}
                  filterModules={moduleStore.modules}
                  extraColumns={typeViewExtraColumns}
                  onConvertReference={parentSet && canCreate ? openConvert : undefined}
                  onConvertReferences={parentSet && canCreate ? setConvertTargets : undefined}
                  onClarify={canCreate ? setClarifyTargets : undefined}
                  onSetScope={onSetScope}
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
                  selectionResetKey={`${selectedModuleId ?? ""}:${store.source ?? ""}`}
                />
              )}
            </div>
          </div>
        ) : null}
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
        workspaceSlug={workspaceSlug ?? ""}
        productId={productId ?? ""}
        requirementId={activeTab === "baselines" || activeTab === "clarifications" ? null : peekRequirementId}
        requirementTypes={requirementTypes}
        rows={store.requirementsPage.results}
        canEdit={canEdit}
        onClose={() => setPeekRequirement(null)}
        onOpenRequirement={setPeekRequirement}
        // 横幅上的审批入口复用列表的提交弹窗与撤回逻辑；查看变更单要先关抽屉，变更记录页在它底下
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
          setPeekRequirement(null);
          openChangeRequest(changeRequestId);
        }}
        isApprovalMutating={changesStore.isMutating}
        refreshToken={peekRefreshToken}
        // 抽屉已经把改完的整行交回来了（内容 PATCH / 状态 / 模块改动都走这条），直接合并进
        // 当前页；重拉会让后面的网格整张闪一下。挂靠变了才顺带刷左侧树计数
        onRequirementUpdated={(requirement) => {
          const previous = store.requirementsPage.results.find((row) => row.id === requirement.id);
          if (previous && previous.module_id !== requirement.module_id) {
            void refreshModules().catch(() => undefined);
          }
          store.syncRequirements([requirement]);
        }}
        /*
         * 产品侧抽屉的关联区与整页同一套（操作条 + 折叠块）。拆分/挂工作项要先落到具体项目
         * （需求未进项目时按钮会提示）；用例关联仍是需求级，不需要项目。
         */
        relations={{
          canManage: canEdit,
          canCreate,
          onChanged: () => void store.fetchRequirements().catch(() => undefined),
        }}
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

      {/*
        常驻挂载（不加 isImportOpen && 门槛）：内部的 hook 会在挂载时把标准库列表拉好，
        换来「打开即有内容」。代价是进页面多一个很轻的列表请求，比打开后白屏 1 秒划算。
        条目那一层更重，所以留给 shouldPrefetch 在 hover 时再拉。
      */}
      <RequirementImportFromLibraryModal
        isOpen={isImportOpen}
        shouldPrefetch={shouldPrefetchImport}
        workspaceSlug={workspaceSlug ?? ""}
        productId={productId ?? ""}
        productTemplateId={product?.product_template_id ?? null}
        targetModules={moduleStore.modules}
        targetModuleId={assignableModuleId}
        targetModulePath={assignableModulePath}
        isMutating={store.isMutating}
        onClose={() => setIsImportOpen(false)}
        onImport={async (payloads) => {
          const responses = await store.importFromLibraries(payloads);
          // 导入的需求平铺挂到当前选中的模块，左栏的模块计数要跟上
          void refreshModules().catch(() => undefined);
          if (!responses.length) return responses;
          /*
           * 回默认视图。一次可以从多个标准库导入，而每个库绑一个需求类型 —— 切到其中
           * 任意一个类型视图都会把这一批里的其它类型藏起来，看着像是只导进去一部分。
           */
          changeView({ kind: "default" });
          setToast({
            type: TOAST_TYPE.SUCCESS,
            title: t("success"),
            message: t("workspace_products.requirements.data.toast.imported", {
              count: responses.reduce((total, item) => total + item.created.length, 0),
            }),
          });
          return responses;
        }}
      />
      {/* 总览视图专用：类型在弹窗里选，字段跟着切，一次落库，人不用离开总览 */}
      {isCreateOpen && (
        <RequirementCreateModal
          isOpen
          workspaceSlug={workspaceSlug ?? ""}
          entityId={productId ?? ""}
          entityKind="product"
          allowTypeSelection
          moduleId={assignableModuleId}
          moduleName={selectedModuleName}
          onClose={() => setIsCreateOpen(false)}
          onSave={handleBulkSave}
          onUpload={uploadAsset}
        />
      )}

      <SubmitReviewModal
        isOpen={approvalActions.isSubmitModalOpen}
        isSubmitting={changesStore.isMutating}
        workspaceSlug={workspaceSlug}
        productId={productId}
        changeType={approvalActions.pendingChangeType}
        requirementIds={approvalActions.pendingSelection}
        requirements={store.requirementsPage.results}
        onClose={approvalActions.closeSubmitModal}
        onSubmit={(payload) => void approvalActions.submit(payload)}
      />

      {isProductSet && (
        <BulkScopeModal
          workspaceSlug={workspaceSlug ?? ""}
          productSetId={productId ?? ""}
          requirementIds={bulkScopeIds}
          members={setMembers}
          handleClose={() => setBulkScopeIds([])}
          onSaved={store.applyScopeProductIds}
        />
      )}
      {isProductSet && (
        <RequirementScopeModal
          workspaceSlug={workspaceSlug ?? ""}
          productSetId={productId ?? ""}
          requirement={scopeTarget}
          handleClose={() => setScopeTarget(null)}
          onSaved={store.setScopeProductIds}
        />
      )}
      {parentSet && product && (
        <ConvertToOwnModal
          workspaceSlug={workspaceSlug ?? ""}
          productId={productId ?? ""}
          productIdentifier={product.identifier}
          productSetName={parentSet.name}
          requirements={convertTargets}
          handleClose={() => setConvertTargets([])}
          onConvert={async (requirementIds) => {
            const result = await store.convertReferences(requirementIds);
            // 引用少、自有多：左栏的计数与产品集分组跟着变
            void refreshModules().catch(() => undefined);
            return result;
          }}
        />
      )}

      <ApprovalInboxModal
        isOpen={isInboxOpen}
        inbox={approvalInbox}
        onClose={() => setIsInboxOpen(false)}
        onSettled={refreshLayer}
        onOpenChangeRequest={(item) => {
          setIsInboxOpen(false);
          // 收件箱是跨产品的：别的产品的单要整页跳过去，不能只改当前页的 query
          if (item.product_id === productId) openChangeRequest(item.id);
          else navigate(`/${workspaceSlug}/products/${item.product_id}/requirements?tab=changes&cr=${item.id}`);
        }}
      />

      {canCreate && productId && (
        <RequirementClarifyModal
          isOpen={clarifyTargets.length > 0}
          workspaceSlug={workspaceSlug ?? ""}
          scope={{ kind: "product", productId }}
          targetKind="dev"
          requirements={clarifyTargets}
          onClose={() => setClarifyTargets([])}
          onCreated={() => void store.fetchRequirements().catch(() => undefined)}
        />
      )}
    </>
  );
});
