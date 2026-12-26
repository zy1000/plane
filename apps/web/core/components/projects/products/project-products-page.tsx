/**
 * 项目「产品」页（/:ws/projects/:pid/products）。
 *
 * 展示并管理本项目关联的产品（ProductProject）。这层关系只回答「本项目能引用哪些
 * 产品的需求」：需求页的候选池按它过滤，所以它是整条「需求进项目」链路的入口。
 * 每行带上本项目从该产品引了多少需求、交付到哪 —— 与产品侧「关联项目」表对称。
 *
 * 关联/解除都走 useProjectProducts；解除时若该产品下还有需求关联在本项目，后端 409。
 * 产品集与产品在同一个「关联产品」弹窗里勾选（后端是同一个关联接口），勾产品集不联动集内产品。
 * 这里只能创建产品集，不能创建产品：产品由简道云同步而来，在这里建的产品没有远端绑定，
 * 以后远端建了同开发编号的产品，同步会把本地这条改名让位、另建一条，造成重复。
 * 产品集建成后自动关联到本项目，关联失败只提示、不回滚。
 * 产品集行可直接「添加产品」：加入产品集的同时关联到本项目，见 project-set-add-products-modal.tsx。
 */
import { useMemo, useState } from "react";
import { observer } from "mobx-react";
import { ChevronDown, ChevronRight, FolderKanban, Link2, Package } from "lucide-react";
import { useNavigate, useParams } from "react-router";
import { TableExternalLink } from "@/components/common/table-external-link";
import { handleTableRowClick } from "@/helpers/table-interaction";
import useSWR from "swr";
import {
  PERMISSION_KEYS,
  PRODUCT_SET_SETTINGS_EDIT_PERMISSION_KEY,
  PROJECT_PRODUCT_LINK_MANAGE_PERMISSION_KEY,
  PROJECT_REQUIREMENT_LINK_VIEW_PERMISSION_KEY,
} from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Tooltip } from "@plane/propel/tooltip";
import type { TProductProject } from "@plane/types";
import { CustomMenu, Header, Loader } from "@plane/ui";
import { cn, renderFormattedDate } from "@plane/utils";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { ColumnResizeHandle, useColumnWidths } from "@/components/common/resizable-table-head";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { hasProductPermission } from "@/components/products/permissions";
import { ProductSetModalCore } from "@/components/products/sets/product-set-modal";
import { ProductKindIcon, ProductSetTreeGuide, buildProductSetTree } from "@/components/products/sets/product-set-tree";
import {
  getCompletionRate,
  ProductProjectStatusBar,
} from "@/components/products/projects/product-project-status-bar";
import { ProjectContextChip } from "@/components/projects/project-context-chip";
import {
  REQUIREMENT_GRID_ROW_CLASS,
  REQUIREMENT_LIST_BODY_CELL_CLASS,
  REQUIREMENT_LIST_BODY_CELL_FLUSH_CLASS,
  REQUIREMENT_LIST_HEADER_CELL_CLASS,
} from "@/components/requirements/requirement-grid-shared";
import { RequirementListHeaderLabel } from "@/components/requirements/requirement-list-cells";
import { PROJECT_ME_INFORMATION } from "@/constants/fetch-keys";
import { useProducts } from "@/hooks/store/use-products";
import { useProject } from "@/hooks/store/use-project";
import { useProductSetMemberActions } from "@/hooks/store/use-product-set-members";
import { useProductSets } from "@/hooks/store/use-product-sets";
import { useProjectProducts } from "@/hooks/store/use-project-products";
import { useUserPermissions } from "@/hooks/store/user";
import {
  ProjectProductUnlinkModal,
  type TPendingProjectProductUnlink,
} from "./project-product-unlink-modal";
import { ProjectProductsModal } from "./project-products-modal";
import { ProjectSetAddProductsModal } from "./project-set-add-products-modal";

export const ProjectProductsPage = observer(function ProjectProductsPage() {
  const { t } = useTranslation();
  const { workspaceSlug, projectId } = useParams();
  const navigate = useNavigate();
  const slug = workspaceSlug?.toString() ?? "";
  const project = projectId?.toString() ?? "";

  const { getProjectById } = useProject();
  const { allowProjectPermissionKeys, allowWorkspacePermissionKeys, projectUserInfo, fetchUserProjectInfo } =
    useUserPermissions();
  const { error: projectMeError } = useSWR(
    slug && project ? PROJECT_ME_INFORMATION(slug, project) : null,
    slug && project ? () => fetchUserProjectInfo(slug, project) : null
  );
  const isProjectPermissionsLoaded = Boolean(projectUserInfo?.[slug]?.[project] || projectMeError);

  // 与后端 ProjectProductViewSet 同一组 key：list 放行 view / manage 任一，create 只认 manage
  const canView = allowProjectPermissionKeys(
    [PROJECT_REQUIREMENT_LINK_VIEW_PERMISSION_KEY, PROJECT_PRODUCT_LINK_MANAGE_PERMISSION_KEY],
    slug,
    project
  );
  const canManage = allowProjectPermissionKeys([PROJECT_PRODUCT_LINK_MANAGE_PERMISSION_KEY], slug, project);
  // 建产品集走独立的工作区权限（workspace.product_set.create）；建完要挂到本项目，所以还得有关联权限
  const canCreateProductSet =
    canManage && allowWorkspacePermissionKeys([PERMISSION_KEYS.WORKSPACE_PRODUCT_SET_CREATE], slug);

  const {
    links,
    isLoading,
    isMutating,
    error,
    fetchProducts: refreshLinks,
    updateProducts,
  } = useProjectProducts({ workspaceSlug: slug || undefined, projectId: project || undefined });
  // 关联弹窗的候选项 = 当前用户可见的工作区产品 + 产品集。没有管理权限就不拉这两份列表。
  const {
    products,
    isLoading: isProductsLoading,
    fetchProducts: refreshProducts,
  } = useProducts(canManage ? slug : undefined);

  // 项目也可以关联产品集（后端是 is_set 的产品，走同一个关联接口）
  // 创建产品集也走这个 hook：建完它会重拉列表，关联弹窗里立刻可见
  const {
    productSets,
    isLoading: isProductSetsLoading,
    fetchProductSets: refreshProductSets,
    createProductSet,
  } = useProductSets(canManage ? slug : undefined);
  const { isMutating: isSetMemberMutating, removeMember } = useProductSetMemberActions(
    canManage && slug ? slug : undefined
  );
  const linkedProductIds = useMemo(() => new Set(links.map((link) => link.product)), [links]);
  /**
   * 产品集行的「添加产品」：要能管本项目的关联，还要能改这个产品集（加入产品集接口认产品级的编辑权限）。
   * 权限读产品集列表上的 my_permission_keys，列表里没有的产品集（还没拉回来 / 看不见）不给按钮
   */
  const canAddToSet = (productSetId: string) =>
    canManage &&
    hasProductPermission(
      productSets.find((productSet) => productSet.id === productSetId),
      PRODUCT_SET_SETTINGS_EDIT_PERMISSION_KEY
    );
  const [collapsedSetIds, setCollapsedSetIds] = useState<Set<string>>(() => new Set());
  const { hasWidth, widthOf, setWidth, lockPrecedingColumns } = useColumnWidths(
    {
      product: 300,
      short_name: 128,
      code: 168,
      requirement_count: 136,
      status_distribution: 188,
      completion: 92,
      linked_at: 132,
      actions: 56,
    },
    slug ? `project-products-widths:v1:${slug}` : undefined
  );
  const productLocked = hasWidth("product");
  const tableMinWidth =
    widthOf("product") +
    widthOf("short_name") +
    widthOf("code") +
    widthOf("requirement_count") +
    widthOf("status_distribution") +
    widthOf("completion") +
    widthOf("linked_at") +
    (canManage ? widthOf("actions") : 0);
  const toggleSet = (setId: string) =>
    setCollapsedSetIds((current) => {
      const next = new Set(current);
      if (next.has(setId)) next.delete(setId);
      else next.add(setId);
      return next;
    });
  const setLinks = links.filter((link) => link.product_is_set);
  const productLinks = links.filter((link) => !link.product_is_set);
  // 产品集末尾「添加产品」行依赖 productSets 的 my_permission_keys；首次加载未就绪前先保持骨架屏，避免表格画出后再跳出一行
  const isTableLoading =
    !isProjectPermissionsLoaded ||
    isLoading ||
    (!error && canManage && setLinks.length > 0 && isProductSetsLoading);
  /**
   * 父子结构：已关联的产品集在上，本项目也关联了的集内产品挂在它下面；
   * 所属产品集没被本项目关联的产品，和不属于产品集的产品一样单独列出
   */
  const linkTree = buildProductSetTree(links, {
    getId: (link) => link.product,
    isSet: (link) => link.product_is_set,
    getSetId: (link) => link.product_set_id,
  });
  const hasSetRows = linkTree.groups.length > 0;
  /**
   * 能改产品集的人，展开的产品集末尾多一行「添加产品」（kind "add"，link 仍是产品集那条），
   * 接在子行连线上：新加的产品就出现在这个位置。产品集下还没有子行时，它是唯一的子行
   */
  const linkRows = [
    ...linkTree.groups.flatMap(({ set, children }) => {
      const hasAddRow = canAddToSet(set.product);
      return [
        { link: set, kind: "set" as const, isLast: false, childCount: children.length, hasAddRow },
        ...(collapsedSetIds.has(set.product)
          ? []
          : [
              ...children.map((child, index) => ({
                link: child,
                kind: "child" as const,
                isLast: !hasAddRow && index === children.length - 1,
                childCount: 0,
                hasAddRow: false,
              })),
              ...(hasAddRow
                ? [{ link: set, kind: "add" as const, isLast: true, childCount: 0, hasAddRow: false }]
                : []),
            ]),
      ];
    }),
    ...linkTree.standalone.map((link) => ({
      link,
      kind: "product" as const,
      isLast: false,
      childCount: 0,
      hasAddRow: false,
    })),
  ];
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isCreateSetOpen, setIsCreateSetOpen] = useState(false);
  /** 行级解除关联 / 移出产品集并解除关联的二次确认对象 */
  const [pendingUnlink, setPendingUnlink] = useState<TPendingProjectProductUnlink | null>(null);
  /** 正在往哪个产品集里加产品（产品集那一行的关联记录） */
  const [addToSetLink, setAddToSetLink] = useState<TProductProject | null>(null);

  const projectDetail = project ? getProjectById(project) : undefined;
  /** 创建产品集时默认选中本项目代号；项目没填代号就留空让用户自己选 */
  const projectCode = projectDetail?.code?.trim() || undefined;
  const pageTitle = projectDetail?.name
    ? `${projectDetail.name} - ${t("project_products.title")}`
    : t("project_products.title");

  const notifyLinkError = (error: unknown) => {
    const payload = error as { error?: string; code?: string } | null;
    setToast({
      type: TOAST_TYPE.ERROR,
      title: t("error"),
      message:
        payload?.code === "PRODUCT_HAS_LINKED_REQUIREMENTS"
          ? t("project_products.has_linked_requirements")
          : (payload?.error ?? t("error")),
    });
  };

  const handleUnlinkConfirm = () => {
    if (!pendingUnlink) return;
    const { link: targetLink, mode } = pendingUnlink;
    void (async () => {
      // 第一步必须先解除项目关联：若该产品下仍有需求关联在本项目，后端直接 409 拦截，不会误把产品移出产品集
      try {
        await updateProducts({ removed_products: [targetLink.product] });
      } catch (error) {
        notifyLinkError(error);
        return;
      }

      if (mode === "remove-and-unlink" && targetLink.product_set_id) {
        try {
          await removeMember(targetLink.product_set_id, targetLink.product);
          setPendingUnlink(null);
          void refreshLinks().catch(() => undefined);
          void refreshProducts().catch(() => undefined);
          void refreshProductSets().catch(() => undefined);
          setToast({
            type: TOAST_TYPE.SUCCESS,
            title: t("project_products.sets.toast_removed_from_set_and_unlinked"),
          });
        } catch {
          setPendingUnlink(null);
          void refreshLinks().catch(() => undefined);
          setToast({
            type: TOAST_TYPE.WARNING,
            title: t("project_products.sets.unlinked_but_remove_set_failed_title"),
            message: t("project_products.sets.unlinked_but_remove_set_failed"),
          });
        }
        return;
      }

      setPendingUnlink(null);
      setToast({
        type: TOAST_TYPE.SUCCESS,
        title: t(
          mode === "unlink-child"
            ? "project_products.sets.toast_unlinked_kept_in_set"
            : "project_products.toast_unlinked"
        ),
      });
    })();
  };

  /** 弹窗自己会把 PRODUCT_HAS_LINKED_REQUIREMENTS 翻成文案，这里只负责成功提示 */
  const handleModalSubmit = async (payload: { products: string[]; removed_products: string[] }) => {
    await updateProducts(payload);
    setToast({ type: TOAST_TYPE.SUCCESS, title: t("project_products.toast_updated") });
  };

  /**
   * 新建的产品集挂到本项目。产品集此时已经落库，关联失败不能回滚、也不该让弹窗报「创建失败」，
   * 所以这里自己兜错并提示用户去「关联产品集」里手动补；成功提示由产品集弹窗统一给
   */
  const handleProductSetCreated = async (productSetId: string) => {
    try {
      await updateProducts({ products: [productSetId] });
    } catch {
      setToast({
        type: TOAST_TYPE.WARNING,
        title: t("project_products.sets.create_link_failed_title"),
        message: t("project_products.sets.create_link_failed"),
      });
    }
  };

  const createdNote = (
    <p className="flex items-center gap-1.5 truncate text-12 text-tertiary">
      <Link2 className="size-3.5 shrink-0" />
      <span className="truncate">{t("project_products.create_modal.footer_note")}</span>
    </p>
  );
  const projectChip = projectDetail?.name ? <ProjectContextChip name={projectDetail.name} /> : null;

  /**
   * 产品名进产品本身（默认落到产品需求页）；「本项目从它引了哪些需求」挪到需求数列，
   * 落到本项目需求页并按该产品筛选。能看到这张表的人一定看得到这些产品：产品可见范围
   * 本就包含「可见项目所关联的产品」，所以产品名不用再按权限降级成纯文本
   */
  const productHref = (productId: string) => `/${slug}/products/${productId}`;
  const productRequirementsHref = (productId: string) => `/${slug}/products/${productId}/requirements`;
  const requirementsHref = (productId: string) => `/${slug}/projects/${project}/requirements?product=${productId}`;

  if (!slug || !project) return null;

  // projectUserInfo 还没回来时不要抢先渲染 403：项目级权限是异步取的，先渲染会闪一下
  if (isProjectPermissionsLoaded && !canView) {
    return <NotAuthorizedView section="general" isProjectView className="h-auto" />;
  }

  return (
    <>
      <PageHead title={pageTitle} />
      {/* 子菜单名已在顶部标签栏高亮，不再重复面包屑：左边关联产品数，右边操作 */}
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              {!isTableLoading && !error && (
                <span className="text-13 text-tertiary">
                  {setLinks.length
                    ? t("project_products.sets.result_count", { sets: setLinks.length, products: productLinks.length })
                    : t("project_products.result_count", { count: links.length })}
                </span>
              )}
            </Header.LeftItem>
            {isProjectPermissionsLoaded && canManage && (
              <Header.RightItem>
                {/* 关联（产品 / 产品集同一个弹窗）是主操作；只能建产品集，产品来自简道云同步 */}
                <Button variant="primary" size="lg" onClick={() => setIsModalOpen(true)}>
                  {t("project_products.link")}
                </Button>
                {canCreateProductSet && (
                  <Button variant="secondary" size="lg" onClick={() => setIsCreateSetOpen(true)}>
                    {t("workspace_product_sets.create")}
                  </Button>
                )}
              </Header.RightItem>
            )}
          </Header>
        }
      />
      <ContentWrapper>
        <div className="h-full overflow-auto bg-surface-1">
          {isTableLoading ? (
            <div className="p-4">
              <Loader className="space-y-2">
                {Array.from({ length: 5 }, (_, index) => (
                  <Loader.Item key={index} height="44px" />
                ))}
              </Loader>
            </div>
          ) : error ? (
            <div className="grid h-full min-h-80 place-items-center px-6 py-16 text-center">
              <div className="max-w-md">
                <p className="text-13 font-medium text-primary">{t("project_products.error_title")}</p>
                <p className="mt-1 text-12 text-secondary">{error}</p>
                <Button
                  className="mt-3"
                  variant="secondary"
                  onClick={() => void refreshLinks().catch(() => undefined)}
                >
                  {t("retry")}
                </Button>
              </div>
            </div>
          ) : !links.length ? (
            <div className="flex h-full min-h-80 items-center justify-center bg-surface-1 px-6 py-10">
              <div className="flex max-w-md flex-col items-center text-center">
                <div className="relative mb-5 grid size-20 place-items-center rounded-2xl border border-subtle bg-layer-1 shadow-xs">
                  <div className="absolute inset-2 rounded-xl border border-subtle bg-surface-1" />
                  <Package className="relative size-7 text-tertiary" strokeWidth={1.5} />
                  <FolderKanban className="absolute -right-1.5 -bottom-1.5 size-6 rounded-md border border-subtle bg-surface-1 p-1.5 text-placeholder" />
                </div>
                <h1 className="text-16 font-semibold text-primary">{t("project_products.empty.title")}</h1>
                <p className="mt-2 text-13 leading-5 text-secondary">{t("project_products.empty.description")}</p>
              </div>
            </div>
          ) : (
            <table
              className="w-full table-fixed border-collapse text-left"
              style={{ minWidth: tableMinWidth }}
            >
              <colgroup>
                <col style={productLocked ? { width: widthOf("product") } : undefined} />
                <col style={{ width: widthOf("short_name") }} />
                <col style={{ width: widthOf("code") }} />
                <col style={{ width: widthOf("requirement_count") }} />
                <col style={{ width: widthOf("status_distribution") }} />
                <col style={{ width: widthOf("completion") }} />
                <col style={!canManage && productLocked ? undefined : { width: widthOf("linked_at") }} />
                {canManage && <col style={productLocked ? undefined : { width: widthOf("actions") }} />}
              </colgroup>
              {/* 与需求列表同一套只读表格样式：表头 40px / 13px 灰字，行 48px / 14px，只画横线 */}
              <thead className="sticky top-0 z-[1]">
                <tr>
                  <th data-col-key="product" className={cn("group/header relative", REQUIREMENT_LIST_HEADER_CELL_CLASS)}>
                    <RequirementListHeaderLabel label={t("project_products.columns.product")} />
                    <ColumnResizeHandle minWidth={180} onResize={(w) => setWidth("product", w)} />
                  </th>
                  <th
                    data-col-key="short_name"
                    className={cn("group/header relative", REQUIREMENT_LIST_HEADER_CELL_CLASS)}
                  >
                    <RequirementListHeaderLabel label={t("workspace_products.fields.short_name")} />
                    <ColumnResizeHandle
                      minWidth={96}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("short_name", w)}
                    />
                  </th>
                  <th data-col-key="code" className={cn("group/header relative", REQUIREMENT_LIST_HEADER_CELL_CLASS)}>
                    <RequirementListHeaderLabel label={t("project_products.columns.code")} />
                    <ColumnResizeHandle
                      minWidth={96}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("code", w)}
                    />
                  </th>
                  <th
                    data-col-key="requirement_count"
                    className={cn("group/header relative", REQUIREMENT_LIST_HEADER_CELL_CLASS)}
                  >
                    <RequirementListHeaderLabel label={t("project_products.columns.requirement_count")} />
                    <ColumnResizeHandle
                      minWidth={112}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("requirement_count", w)}
                    />
                  </th>
                  <th
                    data-col-key="status_distribution"
                    className={cn("group/header relative", REQUIREMENT_LIST_HEADER_CELL_CLASS)}
                  >
                    <RequirementListHeaderLabel label={t("project_products.columns.status_distribution")} />
                    <ColumnResizeHandle
                      minWidth={140}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("status_distribution", w)}
                    />
                  </th>
                  <th
                    data-col-key="completion"
                    className={cn("group/header relative", REQUIREMENT_LIST_HEADER_CELL_CLASS)}
                  >
                    <RequirementListHeaderLabel label={t("project_products.columns.completion")} />
                    <ColumnResizeHandle
                      minWidth={76}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("completion", w)}
                    />
                  </th>
                  <th
                    data-col-key="linked_at"
                    className={cn("group/header relative", REQUIREMENT_LIST_HEADER_CELL_CLASS)}
                  >
                    <RequirementListHeaderLabel label={t("project_products.columns.linked_at")} />
                    <ColumnResizeHandle
                      minWidth={100}
                      onResizeStart={lockPrecedingColumns}
                      onResize={(w) => setWidth("linked_at", w)}
                    />
                  </th>
                  {canManage && (
                    <th className={REQUIREMENT_LIST_HEADER_CELL_CLASS}>
                      <span className="sr-only">{t("project_products.unlink")}</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {linkRows.map(({ link, kind, isLast, childCount, hasAddRow }) => {
                  if (kind === "add") {
                    // 产品集末尾的「添加产品」：接在连线上、与子行图标对齐；它是组的最后一行，画分隔线收尾
                    return (
                      <tr key={`${link.id}:add`} className="bg-layer-1/40">
                        {/* 子行图标块从 80px 起、图形居中在 24px 块里，文字对齐图形左缘 */}
                        <td className={cn(REQUIREMENT_LIST_BODY_CELL_FLUSH_CLASS, "relative h-10 pr-page-x pl-[85px]")}>
                          <ProductSetTreeGuide left={64} isLast />
                          <button
                            type="button"
                            onClick={() => setAddToSetLink(link)}
                            className="text-13 font-medium whitespace-nowrap text-accent-primary hover:underline"
                          >
                            {t("project_products.sets.add_products")}
                          </button>
                        </td>
                        <td colSpan={7} className={cn(REQUIREMENT_LIST_BODY_CELL_FLUSH_CLASS, "h-10")} />
                      </tr>
                    );
                  }
                  const isSetRow = kind === "set";
                  const isCollapsed = isSetRow && collapsedSetIds.has(link.product);
                  const hasChildRows = childCount > 0 || hasAddRow;
                  // 展开的产品集与它的子行之间、子行之间不画分隔线，整组读作一块
                  const hideDivider = (isSetRow && hasChildRows && !isCollapsed) || (kind === "child" && !isLast);
                  const cellClass = cn(REQUIREMENT_LIST_BODY_CELL_CLASS, hideDivider && "border-b-0");
                  const rowHref = productHref(link.product);
                  return (
                    <tr
                      key={link.id}
                      onClick={(event) => handleTableRowClick(event, () => navigate(rowHref), { href: rowHref })}
                      className={cn(
                        "group cursor-pointer",
                        REQUIREMENT_GRID_ROW_CLASS,
                        kind === "child" && "bg-layer-1/40"
                      )}
                    >
                      {/* 子行从产品集图标的正下方引线，图标比独立产品明显靠右一档：独立产品与产品集图标对齐，不能看着像子行 */}
                      <td
                        className={cn(
                          REQUIREMENT_LIST_BODY_CELL_FLUSH_CLASS,
                          hideDivider && "border-b-0",
                          kind === "child" ? "relative pr-page-x pl-[80px]" : "px-page-x"
                        )}
                      >
                        {kind === "child" && <ProductSetTreeGuide left={64} isLast={isLast} />}
                        <div className="flex min-w-0 items-center gap-2">
                          {isSetRow ? (
                            <button
                              type="button"
                              data-row-click-ignore="true"
                              onClick={(event) => {
                                event.stopPropagation();
                                toggleSet(link.product);
                              }}
                              disabled={!hasChildRows}
                              aria-expanded={!isCollapsed}
                              aria-label={t(
                                isCollapsed ? "project_requirements.tree.expand" : "project_requirements.tree.collapse"
                              )}
                              className="grid size-[22px] shrink-0 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary disabled:invisible"
                            >
                              {isCollapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                            </button>
                          ) : kind === "product" && hasSetRows ? (
                            <span className="size-[22px] shrink-0" />
                          ) : null}
                          <ProductKindIcon isSet={isSetRow} />
                          <span title={link.product_name} className="truncate font-medium text-primary">
                            {link.product_name || link.product_identifier}
                          </span>
                          <span className="shrink-0 font-mono text-[12.5px] font-medium text-tertiary">
                            {link.product_identifier}
                          </span>
                          {/* 产品集计数：集内存在未关联本项目的产品时，显式展示「已关联 M / 共 N 个产品」消除与弹窗的数字歧义 */}
                          {isSetRow &&
                            (() => {
                              const totalSetMembers = Math.max(
                                childCount,
                                link.product_set_member_count ?? childCount
                              );
                              if (totalSetMembers <= childCount) {
                                return (
                                  <span className="shrink-0 text-[12.5px] whitespace-nowrap text-tertiary tabular-nums">
                                    · {t("project_products.sets.member_count", { count: childCount })}
                                  </span>
                                );
                              }
                              const unlinkedCount = totalSetMembers - childCount;
                              const unlinkedIdentifiers = products
                                .filter(
                                  (product) =>
                                    !product.is_set &&
                                    product.product_set === link.product &&
                                    !linkedProductIds.has(product.id)
                                )
                                .map((product) => product.identifier)
                                .join("、");
                              const partialHint =
                                canManage && unlinkedIdentifiers
                                  ? t("project_products.sets.member_count_partial_hint_with_ids", {
                                      total: totalSetMembers,
                                      unlinked: unlinkedCount,
                                      identifiers: unlinkedIdentifiers,
                                    })
                                  : t("project_products.sets.member_count_partial_hint", {
                                      total: totalSetMembers,
                                      unlinked: unlinkedCount,
                                    });
                              const badgeContent = (
                                <>
                                  <span>{t("project_products.sets.member_count_partial_prefix")}</span>
                                  <strong className="font-semibold">{childCount}</strong>
                                  <span>
                                    {t("project_products.sets.member_count_partial_total", {
                                      total: totalSetMembers,
                                    })}
                                  </span>
                                </>
                              );
                              return (
                                <Tooltip tooltipContent={partialHint}>
                                  {canManage ? (
                                    <button
                                      type="button"
                                      onClick={() => (hasAddRow ? setAddToSetLink(link) : setIsModalOpen(true))}
                                      className="inline-flex h-[22px] shrink-0 items-center gap-1 rounded-[5px] bg-accent-subtle px-2 text-12 font-medium whitespace-nowrap text-accent-strong tabular-nums transition-colors hover:bg-accent-primary/15"
                                    >
                                      {badgeContent}
                                    </button>
                                  ) : (
                                    <span className="inline-flex h-[22px] shrink-0 items-center gap-1 rounded-[5px] bg-accent-subtle px-2 text-12 font-medium whitespace-nowrap text-accent-strong tabular-nums">
                                      {badgeContent}
                                    </span>
                                  )}
                                </Tooltip>
                              );
                            })()}
                        </div>
                      </td>
                      <td className={cellClass}>
                        <span className="block truncate text-secondary" title={link.product_short_name ?? undefined}>
                          {link.product_short_name || "—"}
                        </span>
                      </td>
                      <td className={cellClass}>
                        <span className="block truncate text-secondary" title={link.product_code}>
                          {link.product_code || "—"}
                        </span>
                      </td>
                      <td className={cellClass}>
                        <Tooltip
                          tooltipContent={
                            link.product_requirement_count != null
                              ? t("project_products.requirement_count_hint", {
                                  linked: link.requirement_count,
                                  total: link.product_requirement_count,
                                })
                              : undefined
                          }
                          disabled={link.product_requirement_count == null}
                        >
                          <span className="inline-flex items-baseline gap-1 whitespace-nowrap tabular-nums">
                            {link.requirement_count > 0 ? (
                              <TableExternalLink href={requirementsHref(link.product)} className="font-medium tabular-nums">
                                {link.requirement_count}
                              </TableExternalLink>
                            ) : (
                              <span className="text-secondary">{link.requirement_count}</span>
                            )}
                            {link.product_requirement_count != null && (
                              <>
                                <span className="text-placeholder">/</span>
                                {link.product_requirement_count > 0 ? (
                                  <TableExternalLink
                                    href={productRequirementsHref(link.product)}
                                    className="text-tertiary tabular-nums hover:text-accent-primary"
                                  >
                                    {link.product_requirement_count}
                                  </TableExternalLink>
                                ) : (
                                  <span className="text-tertiary">{link.product_requirement_count}</span>
                                )}
                              </>
                            )}
                          </span>
                        </Tooltip>
                      </td>
                      <td className={cellClass}>
                        <ProductProjectStatusBar statusCounts={link.status_counts} total={link.requirement_count} />
                      </td>
                      <td className={cellClass}>
                        <Tooltip tooltipContent={t("project_products.completion_hint")}>
                          <span className="tabular-nums text-secondary">
                            {getCompletionRate(link.status_counts, link.requirement_count)}%
                          </span>
                        </Tooltip>
                      </td>
                      <td className={cellClass}>
                        <span className="tabular-nums whitespace-nowrap text-secondary">
                          {renderFormattedDate(link.created_at, "yyyy-MM-dd") ?? "-"}
                        </span>
                      </td>
                      {canManage && (
                        <td
                          data-row-click-ignore="true"
                          onClick={(event) => event.stopPropagation()}
                          className={cn(cellClass, "cursor-default")}
                        >
                          {kind === "child" ? (
                            (() => {
                              const canEditParentSet = Boolean(
                                link.product_set_id && canAddToSet(link.product_set_id)
                              );
                              return (
                                <CustomMenu
                                  placement="bottom-end"
                                  closeOnSelect
                                  ellipsis
                                  menuItemsClassName="min-w-44"
                                  ariaLabel={t("project_products.sets.unlink_project_only")}
                                >
                                  <CustomMenu.MenuItem
                                    onClick={() =>
                                      setPendingUnlink({ link, mode: "unlink-child", canEditParentSet })
                                    }
                                    disabled={isMutating || isSetMemberMutating}
                                    className="whitespace-nowrap"
                                  >
                                    {t("project_products.sets.unlink_project_only")}
                                  </CustomMenu.MenuItem>
                                  {canEditParentSet && (
                                    <>
                                      <div className="my-1 border-t border-subtle" />
                                      <CustomMenu.MenuItem
                                        onClick={() =>
                                          setPendingUnlink({
                                            link,
                                            mode: "remove-and-unlink",
                                            canEditParentSet: true,
                                          })
                                        }
                                        disabled={isMutating || isSetMemberMutating}
                                        className="whitespace-nowrap text-danger-primary"
                                      >
                                        {t("project_products.sets.remove_from_set_and_unlink")}
                                      </CustomMenu.MenuItem>
                                    </>
                                  )}
                                </CustomMenu>
                              );
                            })()
                          ) : (
                            <CustomMenu
                              placement="bottom-end"
                              closeOnSelect
                              ellipsis
                              ariaLabel={t("project_products.unlink")}
                            >
                              <CustomMenu.MenuItem
                                onClick={() =>
                                  setPendingUnlink({ link, mode: "unlink-generic", canEditParentSet: false })
                                }
                                disabled={isMutating || isSetMemberMutating}
                                className="whitespace-nowrap text-danger-primary"
                              >
                                {t("project_products.unlink")}
                              </CustomMenu.MenuItem>
                            </CustomMenu>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </ContentWrapper>

      <ProjectProductUnlinkModal
        target={pendingUnlink}
        isSubmitting={isMutating || isSetMemberMutating}
        onClose={() => setPendingUnlink(null)}
        onConfirm={handleUnlinkConfirm}
      />

      {canManage && (
        <ProjectProductsModal
          isOpen={isModalOpen}
          products={products}
          productSets={productSets}
          isProductsLoading={isProductsLoading || isProductSetsLoading}
          links={links}
          projectCode={projectDetail?.code?.trim() ?? ""}
          isSubmitting={isMutating}
          handleClose={() => setIsModalOpen(false)}
          onSubmit={handleModalSubmit}
        />
      )}

      {canManage && (
        <ProjectSetAddProductsModal
          workspaceSlug={slug}
          productSetLink={addToSetLink}
          products={products}
          linkedProductIds={linkedProductIds}
          isLinking={isMutating}
          linkProducts={(productIds) => updateProducts({ products: productIds })}
          onClose={() => setAddToSetLink(null)}
          onMembersChanged={() => {
            void refreshLinks().catch(() => undefined);
            void refreshProducts().catch(() => undefined);
            void refreshProductSets().catch(() => undefined);
          }}
        />
      )}

      {canCreateProductSet && (
        <ProductSetModalCore
          workspaceSlug={slug}
          isOpen={isCreateSetOpen}
          productSet={null}
          createProductSet={createProductSet}
          onClose={() => setIsCreateSetOpen(false)}
          onCreated={handleProductSetCreated}
          headerContext={projectChip}
          footerNote={createdNote}
          projectCode={projectCode}
        />
      )}
    </>
  );
});
