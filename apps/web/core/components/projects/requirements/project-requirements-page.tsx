/**
 * 项目需求页（/:ws/projects/:pid/requirements）。
 *
 * 展示的是**产品需求被本项目引用的那一份**：「全部」视图内容只读，项目能改的是关联关系
 * 与需求级交付状态。页签栏右侧切到某个需求类型（?req_type=）后，表格换成该类型的字段视图，
 * 对所属产品有编辑权限的行可以直接在格子里改（写入走产品端点）。详情抽屉同样打到产品端点上 ——
 * 当前用户对该产品有 can_edit 时可以在抽屉里改标题、字段和子表单，否则只读。
 *
 * 这与同一路径下曾经的「按工作项类别过滤的列表」不是一回事 ——
 * 那个页面（研发需求 /dev-requirements）已下线。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { observer } from "mobx-react";
import { useParams, useSearchParams } from "react-router";
import {
  PERMISSION_KEYS,
  PROJECT_PRODUCT_LINK_MANAGE_PERMISSION_KEY,
  PROJECT_REQUIREMENT_LINK_MANAGE_PERMISSION_KEY,
  PROJECT_REQUIREMENT_LINK_VIEW_PERMISSION_KEY,
} from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  IProjectView,
  TProjectRequirement,
  TProjectRequirementCreatePayload,
  TRequirementItemStatus,
} from "@plane/types";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { ProductChip } from "@/components/products/product-chip";
import { PageHead } from "@/components/core/page-title";
import { RequirementClarifyModal } from "@/components/requirement-clarifications";
import { isRequirementClosed } from "@/components/requirements";
import {
  notifyRequirementPlanningError,
  notifyRequirementPlanningSkipped,
  type TRequirementContentPatch,
  type TRequirementPlanningPatch,
} from "@/components/requirements/requirement-planning-inline-cells";
import { ProjectRequirementModuleSidebar } from "@/components/requirements/module-tree";
import { RequirementPeekOverview } from "@/components/requirements/requirement-detail";
import { getCurrentPageOffset } from "@/components/requirements/requirement-grid-shared";
import { FiltersRow } from "@/components/rich-filters/filters-row";
import { FiltersToggle } from "@/components/rich-filters/filters-toggle";
import { ViewTabsRoot, getFilterPropertyLabels, getFilterSummaryRow } from "@/components/views/in-page";
import type { TViewKindsParams, TViewSnapshot, TViewSummaryRow } from "@/components/views/in-page";
import { useProductSets } from "@/hooks/store/use-product-sets";
import { useProducts } from "@/hooks/store/use-products";
import { useProject } from "@/hooks/store/use-project";
import { useProjectProducts } from "@/hooks/store/use-project-products";
import { useProductRequirementCanEdit } from "@/hooks/store/use-product-requirement-can-edit";
import { useProjectRequirements } from "@/hooks/store/use-project-requirements";
import { useRequirementModules } from "@/hooks/store/use-requirement-modules";
import { useUserPermissions } from "@/hooks/store/user";
import { RequirementService } from "@/services/requirement.service";
import {
  PROJECT_REQUIREMENT_CUSTOM_FIELD_PREFIX,
  applyListQueryToSearchParams,
  listQueryToExpression,
  parseListQueryFromSearchParams,
  projectRequirementExpressionToCustomFilters,
  projectRequirementExpressionToQuery,
  projectRequirementFiltersAdapter,
  serializeListQuery,
  useProjectRequirementFilter,
  useProjectRequirementFiltersConfig,
  type TProjectRequirementFilterExpression,
} from "./filters";
import { LinkRequirementsModal, type TLinkModalProduct } from "./link-modal/link-requirements-modal";
import { ProjectRequirementCreateModal } from "./project-requirement-create-modal";
import { ProjectRequirementScopeBar } from "./project-requirement-scope-bar";
import { ProjectRequirementTypeTabs } from "./project-requirement-type-tabs";
import {
  PRODUCT_PARAM,
  getProductFromParam,
  moduleBelongsToProduct,
} from "./project-requirement-product-tabs";
import { TOGGLEABLE_COLUMNS, type TProjectRequirementColumnKey } from "./project-requirements-columns";
import { ProjectRequirementsGrid } from "./project-requirements-grid";
import { UnlinkRequirementConfirmModal } from "./unlink-confirm-modal";
import { useProjectRequirementColumns } from "./use-project-requirement-columns";

/** 需求视图把列显隐塞在 display_properties 里，和工作项视图共用一张表 */
type TRequirementViewDisplayProperties = { hidden_columns?: TProjectRequirementColumnKey[] };

const requirementService = new RequirementService();

/** 类型页签的 URL 参数。view / type 已分别被页内视图与筛选占用 */
const REQUIREMENT_TYPE_PARAM = "req_type";

type TProjectRequirementsPageProps = {
  /** 需求页的两类需求（研发 / 客户）：页签栏每类一个固定页签，见 project-requirements-root.tsx */
  viewKinds?: TViewKindsParams;
};

export const ProjectRequirementsPage = observer(function ProjectRequirementsPage({
  viewKinds,
}: TProjectRequirementsPageProps) {
  const { t } = useTranslation();
  const { workspaceSlug, projectId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const slug = workspaceSlug?.toString();
  const project = projectId?.toString();

  const { getProjectById } = useProject();
  const { allowProjectPermissionKeys, workspaceUserInfo } = useUserPermissions();

  const [isLinkModalOpen, setIsLinkModalOpen] = useState(false);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  /** 待确认解除的行；非空即弹确认框，单行与批量共用同一条链路 */
  const [idsToUnlink, setIdsToUnlink] = useState<string[]>([]);
  const [clarifyTargets, setClarifyTargets] = useState<TProjectRequirement[]>([]);
  const [dataToolbarHost, setDataToolbarHost] = useState<HTMLDivElement | null>(null);
  const [initialListQuery] = useState(() => parseListQueryFromSearchParams(searchParams));
  const [initialExpression] = useState(() => listQueryToExpression(initialListQuery));
  const syncedFilterRef = useRef(serializeListQuery(initialListQuery));
  // 带着筛选参数进来（深链 / 前进后退）就以 URL 为准，不用记住的视图盖掉它
  const [hasInitialUrlFilters] = useState(() => Object.values(initialListQuery).some(Boolean));
  const { hiddenColumns, setHiddenColumns, toggleColumn, pinnedIds, setPinnedIds } = useProjectRequirementColumns(
    slug,
    project
  );

  // ?product= / ?moduleId= 的初值要同时喂给 store：页面与 store 各自从 null 起步再追平，
  // 首屏列表会多打一次。按已关联产品校验 URL 值的那一步在下面，初值只认 URL 原值（同 selectedProductId）
  const urlModuleId = searchParams.get("moduleId");
  const [initialProductId] = useState(() => getProductFromParam(searchParams.get(PRODUCT_PARAM), null) ?? null);
  const urlRequirementTypeId = searchParams.get(REQUIREMENT_TYPE_PARAM);
  const [selectedRequirementTypeId, setSelectedRequirementTypeId] = useState<string | null>(urlRequirementTypeId);
  const syncedRequirementTypeRef = useRef(urlRequirementTypeId);
  const store = useProjectRequirements({
    workspaceSlug: slug,
    projectId: project,
    initialListQuery,
    initialModuleId: urlModuleId,
    initialProductId,
    initialRequirementTypeId: urlRequirementTypeId,
  });
  const {
    links: productLinks,
    isLoading: isProductLinksLoading,
    fetchProducts: refreshProductLinks,
  } = useProjectProducts({
    workspaceSlug: slug,
    projectId: project,
  });
  const linkedProductIds = useMemo(() => new Set(productLinks.map((link) => link.product)), [productLinks]);
  /** 提研发需求 / 关联研发需求都能选未关联本项目的产品，候选是当前用户看得见的全部产品 */
  const { products: visibleProducts, isLoading: isVisibleProductsLoading } = useProducts(slug);
  // 关联需求的来源也可以是产品集：分组名、图标要认得它们（产品列表接口不含产品集）
  const { productSets } = useProductSets(slug);
  const linkSources = useMemo<TLinkModalProduct[]>(
    () => [...visibleProducts, ...productSets.map((productSet) => ({ ...productSet, is_set: true }))],
    [productSets, visibleProducts]
  );

  const moduleStore = useRequirementModules(slug, project ? { kind: "project", projectId: project } : undefined);

  // ?product= / ?moduleId= 与左侧栏选中双向同步。独立 URL 参数，不进 rich-filters
  // 的表达式序列化（applyListQueryToSearchParams 不认识它们，所以不会被筛选写入冲掉），
  // 与筛选在服务端 AND 叠加
  const allowedProductIds = isProductLinksLoading ? null : productLinks.map((link) => link.product);
  const urlProductId = getProductFromParam(searchParams.get(PRODUCT_PARAM), allowedProductIds) ?? null;
  const [selectedProductId, setSelectedProductId] = useState<string | null>(initialProductId);
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(urlModuleId);
  const syncedProductRef = useRef(selectedProductId);
  const syncedModuleRef = useRef(urlModuleId);

  useEffect(() => {
    if (urlProductId === syncedProductRef.current) return;
    syncedProductRef.current = urlProductId;
    setSelectedProductId(urlProductId);
  }, [urlProductId]);

  useEffect(() => {
    if (urlModuleId === syncedModuleRef.current) return;
    syncedModuleRef.current = urlModuleId;
    setSelectedModuleId(urlModuleId);
  }, [urlModuleId]);

  // 产品和模块会在同一次点击里一起变（树节点：全部需求 / 产品 / 模块），必须一次写入 URL
  useEffect(() => {
    const urlProduct = searchParams.get(PRODUCT_PARAM);
    const productMatches = urlProduct === selectedProductId;
    const moduleMatches = urlModuleId === selectedModuleId;
    if (productMatches && moduleMatches) return;
    syncedProductRef.current = selectedProductId;
    syncedModuleRef.current = selectedModuleId;
    const next = new URLSearchParams(searchParams);
    if (selectedProductId) next.set(PRODUCT_PARAM, selectedProductId);
    else next.delete(PRODUCT_PARAM);
    if (selectedModuleId) next.set("moduleId", selectedModuleId);
    else next.delete("moduleId");
    setSearchParams(next, { replace: true });
  }, [selectedModuleId, selectedProductId, urlModuleId, searchParams, setSearchParams]);

  useEffect(() => {
    if (!selectedProductId || !selectedModuleId || moduleStore.isLoading) return;
    if (!moduleBelongsToProduct(moduleStore.groups, selectedProductId, selectedModuleId)) {
      setSelectedModuleId(null);
    }
  }, [moduleStore.groups, moduleStore.isLoading, selectedModuleId, selectedProductId]);

  // ── 类型页签：?req_type= 双向同步，同 ?product= 的写法 ─────────────────────
  useEffect(() => {
    if (urlRequirementTypeId === syncedRequirementTypeRef.current) return;
    syncedRequirementTypeRef.current = urlRequirementTypeId;
    setSelectedRequirementTypeId(urlRequirementTypeId);
  }, [urlRequirementTypeId]);

  useEffect(() => {
    if (urlRequirementTypeId === selectedRequirementTypeId) return;
    syncedRequirementTypeRef.current = selectedRequirementTypeId;
    const next = new URLSearchParams(searchParams);
    if (selectedRequirementTypeId) next.set(REQUIREMENT_TYPE_PARAM, selectedRequirementTypeId);
    else next.delete(REQUIREMENT_TYPE_PARAM);
    setSearchParams(next, { replace: true });
  }, [selectedRequirementTypeId, urlRequirementTypeId, searchParams, setSearchParams]);

  // 解除关联后某个类型可能在本项目里一条都不剩了，配置里没了它就退回「全部」
  const activeRequirementType = selectedRequirementTypeId
    ? (store.requirementTypes.find((type) => type.id === selectedRequirementTypeId) ?? null)
    : null;
  // 页签点下去立即高亮；表格跟着「已取回的数据」走，新类型的数据到了再整表换
  const displayedRequirementType = store.loadedRequirementTypeId
    ? (store.requirementTypes.find((type) => type.id === store.loadedRequirementTypeId) ?? null)
    : null;
  useEffect(() => {
    if (!selectedRequirementTypeId || !store.configuration) return;
    if (!store.requirementTypes.some((type) => type.id === selectedRequirementTypeId)) {
      setSelectedRequirementTypeId(null);
    }
  }, [selectedRequirementTypeId, store.configuration, store.requirementTypes]);

  const { setModuleId, setProductId, setRequirementTypeId } = store;
  useEffect(() => {
    setProductId(selectedProductId);
  }, [selectedProductId, setProductId]);
  useEffect(() => {
    setRequirementTypeId(selectedRequirementTypeId);
  }, [selectedRequirementTypeId, setRequirementTypeId]);
  useEffect(() => {
    setModuleId(selectedModuleId);
  }, [selectedModuleId, setModuleId]);

  const canView = allowProjectPermissionKeys([PROJECT_REQUIREMENT_LINK_VIEW_PERMISSION_KEY], slug ?? "", project ?? "");
  const canCreate = allowProjectPermissionKeys([PERMISSION_KEYS.PROJECT_REQUIREMENT_CREATE], slug ?? "", project ?? "");
  const canManage = allowProjectPermissionKeys(
    [PROJECT_REQUIREMENT_LINK_MANAGE_PERMISSION_KEY],
    slug ?? "",
    project ?? ""
  );
  const canManageProducts = allowProjectPermissionKeys(
    [PROJECT_PRODUCT_LINK_MANAGE_PERMISSION_KEY],
    slug ?? "",
    project ?? ""
  );
  // 未持「研发产品管理」权时，提研发需求仅允许选已关联本项目的产品（与后端 create_requirement 口径一致）
  const creatableProducts = useMemo(
    () => (canManageProducts ? visibleProducts : visibleProducts.filter((item) => linkedProductIds.has(item.id))),
    [canManageProducts, linkedProductIds, visibleProducts]
  );

  /**
   * 分面计数随列表一起回来（后端塞在 extra_stats 里），不另发请求。
   * 口径见 utils/requirement_project.requirement_facets：by_product 恒为全集，
   * by_status / by_requirement_type 只跟随当前产品。
   */
  const facets = store.requirementsPage.extra_stats ?? null;

  const { areAllConfigsInitialized, configs } = useProjectRequirementFiltersConfig({
    workspaceSlug: slug ?? "",
    projectId: project ?? "",
    requirementTypes: store.requirementTypes,
    activeTypeFields: activeRequirementType?.fields,
  });

  const syncedCustomFiltersRef = useRef<string>("[]");
  const handleExpressionChange = useCallback(
    (expression: TProjectRequirementFilterExpression) => {
      const query = projectRequirementExpressionToQuery(expression);
      const customFilters = projectRequirementExpressionToCustomFilters(expression);
      const customSig = JSON.stringify(customFilters);
      if (customSig !== syncedCustomFiltersRef.current) {
        syncedCustomFiltersRef.current = customSig;
        store.setFilters(customFilters);
      }
      const snapshot = serializeListQuery(query);
      if (snapshot === syncedFilterRef.current) return;
      syncedFilterRef.current = snapshot;
      store.setListFilters(query);
      setSearchParams(
        (previous) => {
          const params = new URLSearchParams(previous);
          applyListQueryToSearchParams(params, query);
          return params;
        },
        { replace: true }
      );
    },
    [setSearchParams, store.setFilters, store.setListFilters]
  );

  const filter = useProjectRequirementFilter({
    instanceKey: project ?? "project-requirements",
    initialExpression,
    areAllConfigsInitialized,
    configs,
    onExpressionChange: handleExpressionChange,
  });

  // 切换需求类型页签（含切回「全部」）后，清除已不在当前类型配置中的自定义/子表筛选条件，
  // 避免筛选条残留失效芯片，或继续向后端传旧类型 ?filters= 把新页签列表筛空
  useEffect(() => {
    if (!store.configuration) return;
    const validCustomIds = new Set(
      configs.map((config) => config.id).filter((id) => id.startsWith(PROJECT_REQUIREMENT_CUSTOM_FIELD_PREFIX))
    );
    const staleConditions = filter.allConditions.filter(
      (condition) =>
        condition.property.startsWith(PROJECT_REQUIREMENT_CUSTOM_FIELD_PREFIX) &&
        !validCustomIds.has(condition.property)
    );
    for (const condition of staleConditions) {
      filter.removeCondition(condition.id);
    }
    const nextCustomFilters = store.filters.filter((item) =>
      validCustomIds.has(`${PROJECT_REQUIREMENT_CUSTOM_FIELD_PREFIX}${item.field_id}`)
    );
    if (nextCustomFilters.length !== store.filters.length) {
      syncedCustomFiltersRef.current = JSON.stringify(nextCustomFilters);
      store.setFilters(nextCustomFilters);
    }
  }, [configs, filter, selectedRequirementTypeId, store.configuration, store.filters, store.setFilters]);

  // 前进后退改了筛选参数时，把表达式和列表 query 一起灌回去
  useEffect(() => {
    const next = parseListQueryFromSearchParams(searchParams);
    const snapshot = serializeListQuery(next);
    if (snapshot === syncedFilterRef.current) return;
    syncedFilterRef.current = snapshot;
    store.setListFilters(next);
    filter.resetExpression(listQueryToExpression(next));
  }, [filter, searchParams, store.setListFilters]);

  // ── 视图页签：记住筛选表达式 + 列显隐 ────────────────────────────────────
  // filter.expression 是 observable，本组件是 observer，每次渲染现算即可
  const currentViewSnapshot: TViewSnapshot = {
    rich_filters: projectRequirementFiltersAdapter.toExternal(filter.expression) as unknown as IProjectView["rich_filters"],
    display_properties: { hidden_columns: hiddenColumns } as unknown as IProjectView["display_properties"],
  };

  const applyViewSnapshot = useCallback(
    (snapshot: TViewSnapshot | null) => {
      filter.resetExpression((snapshot?.rich_filters ?? {}) as unknown as TProjectRequirementFilterExpression);
      // 筛选条显隐跟着视图走：带条件就展开（不然看不出视图生效），没条件就收起
      filter.toggleVisibility(filter.hasActiveFilters);
      const columns = (snapshot?.display_properties as unknown as TRequirementViewDisplayProperties | undefined)
        ?.hidden_columns;
      if (Array.isArray(columns)) setHiddenColumns(columns);
      store.setSort(null);
    },
    [filter, setHiddenColumns, store.setSort]
  );

  const getViewSummary = useCallback(
    (snapshot: TViewSnapshot): TViewSummaryRow[] => {
      const hidden = (snapshot.display_properties as unknown as TRequirementViewDisplayProperties | undefined)
        ?.hidden_columns;
      const visibleCount = TOGGLEABLE_COLUMNS.length - (hidden?.length ?? 0);
      const rows: TViewSummaryRow[] = [
        getFilterSummaryRow(snapshot.rich_filters, getFilterPropertyLabels(filter)),
        { kind: "properties", label: "显示列", text: `${visibleCount} 列` },
      ];
      // 视图记住它看的是哪一类需求
      return viewKinds ? [{ kind: "scope", label: "需求分类", text: "研发需求" }, ...rows] : rows;
    },
    [filter, viewKinds]
  );

  const urlPeekRequirementId = searchParams.get("peek");
  const [peekRequirementId, setPeekRequirement] = useState<string | null>(urlPeekRequirementId);
  /** 最后一次由本地态写出去的 peek，用来把「自己写的」和「外面改的」分开 */
  const syncedPeekRef = useRef(urlPeekRequirementId);

  /**
   * 前进后退、直接改地址栏：这个方向上 URL 是源。自己写出去的那一次要跳过，
   * 否则「点开后立刻关掉」时先前那次导航晚一步提交回来，会把抽屉重新弹开。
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

  const rows = store.requirementsPage.results;

  /**
   * 深链（带着 ?peek= 直接打开，或刷新页面）指向的那一行多半不在当前页里 ——
   * 列表是游标分页的，第 3 页的需求 id 在第 1 页的结果里找不到。只按当前页找会让抽屉
   * 打不开，然后在用户翻到那一页时毫无预兆地弹出来。
   *
   * 找不到就按 id 单独取一次（列表端点支持 ?ids=），取到的行只用来喂抽屉，不并进列表。
   */
  const [fetchedPeekRow, setFetchedPeekRow] = useState<TProjectRequirement | null>(null);
  const [heldPeekRow, setHeldPeekRow] = useState<TProjectRequirement | null>(null);
  const directPeekRow = useMemo(
    () =>
      rows.find((row) => row.id === peekRequirementId) ??
      (fetchedPeekRow?.id === peekRequirementId ? fetchedPeekRow : null),
    [fetchedPeekRow, peekRequirementId, rows]
  );
  // 跨页切换（如从第 1 页第 20 条切第 2 页第 21 条）期间保留当前抽屉挂载，避免翻页一瞬间卸载打断切换
  useEffect(() => {
    if (!peekRequirementId) setHeldPeekRow(null);
    else if (directPeekRow) setHeldPeekRow(directPeekRow);
  }, [directPeekRow, peekRequirementId]);
  const peekRow = directPeekRow ?? (peekRequirementId ? heldPeekRow : null);
  const canEditPeek = useProductRequirementCanEdit({
    workspaceSlug: slug,
    productId: peekRow?.product_id ?? undefined,
  });

  useEffect(() => {
    if (!slug || !project || !peekRequirementId) return;
    if (rows.some((row) => row.id === peekRequirementId)) return;
    if (fetchedPeekRow?.id === peekRequirementId) return;

    let cancelled = false;
    void requirementService
      .listProjectRequirements(slug, project, { ids: [peekRequirementId], perPage: 1 })
      .then((response) => {
        if (cancelled) return;
        setFetchedPeekRow(response?.results?.[0] ?? null);
      })
      .catch(() => {
        // 取不到（已解除关联 / 无权限）就把 peek 收起来，不要留一个空抽屉
        if (!cancelled) setPeekRequirement(null);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchedPeekRow?.id, peekRequirementId, project, rows, slug]);

  const projectDetail = project ? getProjectById(project) : undefined;
  const pageTitle = projectDetail?.name
    ? `${projectDetail.name} - ${t("project_requirements.title")}`
    : t("project_requirements.title");

  const notifyFailure = (error: unknown) => {
    const payload = error as { error?: string } | null;
    setToast({
      type: TOAST_TYPE.ERROR,
      title: t("error"),
      message: payload?.error ?? t("project_requirements.toast.failed"),
    });
  };

  const handleLink = async (requirementIds: string[]) => {
    const response = await store.linkRequirements(requirementIds);
    // 关联进来的需求可能带来新模块 / 改变计数，左栏跟着刷
    void moduleStore.refresh().catch(() => undefined);
    const linkedProductCount = response?.linked_products?.length ?? 0;
    // 顺带关联进来的产品要出现在左栏产品列表里
    if (linkedProductCount > 0) void refreshProductLinks().catch(() => undefined);
    setToast({
      type: TOAST_TYPE.SUCCESS,
      title:
        linkedProductCount > 0
          ? t("project_requirements.toast.linked_with_products", {
              count: requirementIds.length,
              products: linkedProductCount,
            })
          : t("project_requirements.toast.linked", { count: requirementIds.length }),
    });
  };

  /** 提研发需求：失败由弹窗自己在页脚报错，这里只管成功后的刷新与提示 */
  const handleCreate = async (payload: TProjectRequirementCreatePayload) => {
    const response = await store.createRequirement(payload);
    void moduleStore.refresh().catch(() => undefined);
    if (response?.linked_product) void refreshProductLinks().catch(() => undefined);
    const product = visibleProducts.find((item) => item.id === payload.product_id);
    setToast({
      type: TOAST_TYPE.SUCCESS,
      title: response?.linked_product
        ? t("project_requirements.toast.created_with_product", {
            product: product ? product.name || product.identifier : "",
          })
        : t("project_requirements.toast.created"),
    });
    // 弹窗还要拿新需求的 id 挂上已选的客户需求
    return response;
  };

  const handleUnlink = async () => {
    if (!idsToUnlink.length) return;
    try {
      await store.unlinkRequirements(idsToUnlink);
      void moduleStore.refresh().catch(() => undefined);
      setToast({ type: TOAST_TYPE.SUCCESS, title: t("project_requirements.toast.unlinked") });
      // 解掉的那条可能正开着抽屉，它已经不在本项目里了
      if (peekRequirementId && idsToUnlink.includes(peekRequirementId)) setPeekRequirement(null);
      setIdsToUnlink([]);
    } catch (error) {
      notifyFailure(error);
    }
  };

  /**
   * 关联/解除工作项后只刷新这一行：工作项数与完成率是服务端注解，不重拉的话网格行
   * 和抽屉 seed 会停在旧值上。列表构成没变，不整页重拉。
   */
  const refreshRequirementRow = async (requirementId: string) => {
    if (!slug || !project) return;
    try {
      const response = await requirementService.listProjectRequirements(slug, project, {
        ids: [requirementId],
        perPage: 1,
      });
      const row = response?.results?.[0];
      if (!row) return;
      store.syncRequirements([row]);
      // 深链打开的行不在当前页里，喂抽屉的是 fetchedPeekRow，也要跟着换新
      setFetchedPeekRow((current) => (current?.id === row.id ? row : current));
    } catch {
      // 行刷新失败不打断主操作 —— 下一次列表拉取会补上
    }
  };

  const handleStatusChange = async (requirementId: string, status: TRequirementItemStatus) => {
    try {
      await store.updateStatus(requirementId, status);
      setToast({
        type: TOAST_TYPE.SUCCESS,
        title: t("project_requirements.toast.status_updated", {
          status: t(`requirement_fields.statuses.${status}`),
        }),
      });
    } catch (error) {
      notifyFailure(error);
    }
  };

  const handleUpdatePlanning = async (requirement: TProjectRequirement, patch: TRequirementPlanningPatch) => {
    try {
      const response = await store.updateRequirementPlanning(requirement, patch);
      notifyRequirementPlanningSkipped(response);
      const updated = response.updated_rows?.[0];
      if (updated) {
        setFetchedPeekRow((current) => (current?.id === updated.id ? { ...current, ...updated } : current));
      }
    } catch (error) {
      notifyRequirementPlanningError(error, t("project_requirements.toast.failed"));
    }
  };

  const handleUpdateContent = async (requirement: TProjectRequirement, patch: TRequirementContentPatch) => {
    try {
      const updated = await store.updateRequirementContent(requirement, patch);
      setFetchedPeekRow((current) => (current?.id === updated.id ? { ...current, ...updated } : current));
    } catch (error) {
      notifyRequirementPlanningError(error, t("project_requirements.toast.failed"));
    }
  };

  const handleModuleChange = async (
    requirement: TProjectRequirement,
    moduleId: string | null,
    moduleName: string | null
  ) => {
    try {
      await store.updateRequirementModule(requirement, moduleId, moduleName);
      setFetchedPeekRow((current) =>
        current?.id === requirement.id ? { ...current, module_id: moduleId, module_name: moduleName } : current
      );
      void moduleStore.refresh().catch(() => undefined);
      if (selectedModuleId) {
        void store.fetchRequirements().catch(() => undefined);
      }
    } catch (error) {
      notifyRequirementPlanningError(error, t("project_requirements.toast.failed"));
    }
  };

  if (!slug || !project) return null;

  // workspaceUserInfo 还没回来时不要抢先渲染 403：权限是异步取的，先渲染会闪一下
  if (workspaceUserInfo && !canView) {
    return <NotAuthorizedView section="general" isProjectView className="h-auto" />;
  }

  return (
    <>
      <PageHead title={pageTitle} />
      <ContentWrapper className="flex min-h-0 flex-col overflow-hidden bg-surface-1">
        <ViewTabsRoot
          workspaceSlug={slug}
          projectId={project}
          scope="requirements"
          allLabel="全部需求"
          current={currentViewSnapshot}
          apply={applyViewSnapshot}
          compareKeys={["rich_filters", "display_properties"]}
          applyOnMount={!hasInitialUrlFilters}
          getSummary={getViewSummary}
          kinds={viewKinds}
          trailing={
            <div className="flex items-center gap-3">
              <ProjectRequirementTypeTabs
                requirementTypes={store.requirementTypes}
                activeTypeId={activeRequirementType?.id ?? null}
                onChange={setSelectedRequirementTypeId}
              />
              {/* 网格工具栏的挂点：搜索 / 筛选 / 显示 / 创建 / 关联由网格 portal 进来 */}
              <div ref={setDataToolbarHost} className="flex items-center gap-2" />
            </div>
          }
        />
        <FiltersRow filter={filter} />

        {/* 左模块树 + 右网格。保持 min-h-0 / overflow-hidden 链路完整，
            否则网格的 sticky 表头与分页会被撑破（本页 layout 不包 ContentWrapper 滚动） */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <ProjectRequirementModuleSidebar
            store={moduleStore}
            selectedModuleId={selectedModuleId}
            onSelect={setSelectedModuleId}
            productLinks={productLinks}
            isProductsLoading={isProductLinksLoading}
            selectedProductId={selectedProductId}
            onSelectProduct={setSelectedProductId}
          />
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <ProjectRequirementScopeBar
              groups={moduleStore.groups}
              productLinks={productLinks}
              selectedProductId={selectedProductId}
              selectedModuleId={selectedModuleId}
              totalCount={store.requirementsPage.total_count ?? 0}
              isLoading={store.isRequirementsLoading}
              onSelectModule={setSelectedModuleId}
            />
            <ProjectRequirementsGrid
              requirementTypes={store.requirementTypes}
              requirements={rows}
              totalCount={store.requirementsPage.total_count ?? 0}
              perPage={store.perPage}
              nextCursor={store.requirementsPage.next_cursor}
              prevCursor={store.requirementsPage.prev_cursor}
              nextPageResults={store.requirementsPage.next_page_results}
              prevPageResults={store.requirementsPage.prev_page_results}
              isLoading={store.isRequirementsLoading || store.isConfigurationLoading}
              isMutating={store.isMutating}
              /*
               * 配置接口挂掉时也要说话：requirementTypes 会静默变空，类型列全是 —、
               * 类型筛选整个消失，但用户看不到任何解释
               */
              error={store.requirementsError ?? store.configurationError}
              onRetry={() => {
                void store.fetchConfiguration().catch(() => undefined);
                void store.fetchRequirements().catch(() => undefined);
              }}
              workspaceSlug={slug}
              projectId={project}
              canManage={canManage}
              hasAnyLinked={(facets?.total ?? 0) > 0}
              activeFilterCount={filter.allConditionsForDisplay.length + (store.search.trim() ? 1 : 0)}
              onClearFilters={() => {
                void filter.clearFilters();
                store.setSearch("");
              }}
              search={store.search}
              sort={store.sort}
              onSearchChange={store.setSearch}
              onCursorChange={store.setCursor}
              onPerPageChange={store.setPerPage}
              onSortChange={store.setSort}
              onOpenDetail={setPeekRequirement}
              onLink={() => setIsLinkModalOpen(true)}
              onCreate={canCreate ? () => setIsCreateOpen(true) : undefined}
              onUnlink={setIdsToUnlink}
              onClarify={canCreate ? setClarifyTargets : undefined}
              onStatusChange={(requirementId, status) => void handleStatusChange(requirementId, status)}
              onUpdatePlanning={handleUpdatePlanning}
              onUpdateContent={handleUpdateContent}
              onModuleChange={handleModuleChange}
              toolbarPortalEl={dataToolbarHost}
              toolbarAfterSearch={<FiltersToggle filter={filter} />}
              hiddenColumns={hiddenColumns}
              onToggleColumn={toggleColumn}
              pinnedIds={pinnedIds}
              onPinnedIdsChange={setPinnedIds}
              activeRequirementType={displayedRequirementType}
              customFilters={store.filters}
              // 左栏选了具体产品（或其下模块）时整页只有一个产品，「所属产品」列是冗余的
              showProductColumn={!selectedProductId}
              editableProductIds={store.editableProductIds}
              onSaveRow={store.saveRequirementRow}
            />
          </div>
        </div>
      </ContentWrapper>

      {/*
        详情抽屉打到**产品**的端点上：需求内容、版本、变更轨迹的权威都在产品。
        canEdit 看的是该产品的 policy.can_edit，不是项目权限 —— 项目成员不一定
        是产品成员，没权就继续只读，有权就能在抽屉里改字段和子表单。
        peekRow 作为 seed 传进去，抽屉就不必再为已经在页面上的行发一次请求。
      */}
      {peekRow && (
        <RequirementPeekOverview
          workspaceSlug={slug}
          productId={peekRow.product_id ?? ""}
          requirementId={peekRequirementId}
          requirementTypes={store.requirementTypes}
          rows={rows}
          canEdit={canEditPeek}
          onClose={() => setPeekRequirement(null)}
          onOpenRequirement={setPeekRequirement}
          onRequirementUpdated={(requirement) => {
            // 有产品编辑权限的人可以在抽屉里改挂靠，左侧只读模块树的计数要跟上
            const previous = rows.find((row) => row.id === requirement.id) ?? fetchedPeekRow;
            if (previous?.id === requirement.id && previous.module_id !== requirement.module_id) {
              void moduleStore.refresh().catch(() => undefined);
            }
            void refreshRequirementRow(requirement.id);
          }}
          /*
           * 复制链接仍指回本页 ?peek=。放大跳到产品需求整页 —— 项目里没有独立整页路由。
           * 没有所属产品时不渲染按钮，避免跳到空地址。
           */
          shareHref={(requirementId) => `${slug}/projects/${project}/requirements?peek=${requirementId}`}
          showDetailAction={Boolean(peekRow.product_id)}
          productChip={
            <ProductChip hideIdentifier identifier={peekRow.product_identifier} name={peekRow.product_name} />
          }
          /*
           * 项目侧的关联区与产品侧同一套（快捷操作条 + 有内容才出的折叠块），只是拆分 /
           * 关联直接落到本项目、用例候选池收窄到本项目。关联权限看项目，与内容可编辑是两道门。
           * 已关闭的需求不再拆分或新增关联（closed 行的解除靠服务端 409 兜底）。
           */
          relations={{
            projectId: project,
            canManage: canManage && !isRequirementClosed(peekRow),
            onChanged: () => void refreshRequirementRow(peekRow.id),
            linkedCycleIds: peekRow.linked_cycle_ids,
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
      )}

      <LinkRequirementsModal
        isOpen={isLinkModalOpen}
        workspaceSlug={slug}
        projectId={project}
        products={linkSources}
        linkedProductIds={linkedProductIds}
        handleClose={() => setIsLinkModalOpen(false)}
        onSubmit={handleLink}
        onCreate={canCreate ? () => setIsCreateOpen(true) : undefined}
      />

      {canCreate && isCreateOpen && (
        <ProjectRequirementCreateModal
          workspaceSlug={slug}
          projectId={project}
          projectName={projectDetail?.name}
          products={creatableProducts}
          isProductsLoading={isVisibleProductsLoading}
          linkedProductIds={linkedProductIds}
          /* 左栏选中了哪个产品就预选它；本项目只关联了一个产品时预选那一个，否则让用户自己选 */
          defaultProductId={selectedProductId ?? (productLinks.length === 1 ? productLinks[0].product : null)}
          onClose={() => setIsCreateOpen(false)}
          onSubmit={handleCreate}
        />
      )}

      <UnlinkRequirementConfirmModal
        isOpen={idsToUnlink.length > 0}
        isSubmitting={store.isMutating}
        count={idsToUnlink.length}
        handleClose={() => setIdsToUnlink([])}
        handleSubmit={() => void handleUnlink()}
      />

      {canCreate && project && (
        <RequirementClarifyModal
          isOpen={clarifyTargets.length > 0}
          workspaceSlug={slug}
          scope={{ kind: "project", projectId: project }}
          targetKind="dev"
          requirements={clarifyTargets}
          onClose={() => setClarifyTargets([])}
          onCreated={() => void store.fetchRequirements().catch(() => undefined)}
        />
      )}
    </>
  );
});
