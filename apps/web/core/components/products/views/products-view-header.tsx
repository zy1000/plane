import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { observer } from "mobx-react";
import { useParams } from "next/navigation";
import { useSearchParams } from "react-router";
import { Layers, PackageOpen, Search } from "lucide-react";
import { PERMISSION_KEYS } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { FiltersToggle } from "@/components/rich-filters/filters-toggle";
import {
  getFilterPropertyLabels,
  getFilterSummaryRow,
  ViewTabsRoot,
} from "@/components/views/in-page";
import type { TInPageView, TViewKindsParams, TViewSnapshot, TViewSummaryRow } from "@/components/views/in-page";
import { useUserPermissions } from "@/hooks/store/user";
import { useProductsContext } from "../context";
import { productFiltersAdapter } from "../filters/adapter";
import { ListDisplayDropdown } from "../list-display-dropdown";
import { PRODUCT_COLUMNS } from "../product-list-columns";
import { parseProductOrderBy, PRODUCT_ORDER_BY_OPTIONS } from "../product-sort";
import { productSetFiltersAdapter } from "../sets/filters/adapter";
import { PRODUCT_SET_COLUMNS } from "../sets/product-set-columns";
import { parseProductSetOrderBy, PRODUCT_SET_ORDER_BY_OPTIONS } from "../sets/product-set-sort";
import { useIsProductSetsTab } from "../sets/use-products-list-tab";
import {
  getProductViewKind,
  PRODUCT_VIEW_KIND_PRODUCTS,
  PRODUCT_VIEW_KIND_SETS,
  writeStoredProductActiveKind,
} from "./product-view-kinds";

const MAX_LISTED_PROPERTIES = 4;

const ProductsToolbar = observer(function ProductsToolbar() {
  const { workspaceSlug } = useParams();
  const { t } = useTranslation();
  const { allowWorkspacePermissionKeys } = useUserPermissions();
  const {
    searchQuery,
    setSearchQuery,
    filter,
    productSetFilter,
    productDisplay,
    productSetDisplay,
    productOrderBy,
    setProductOrderBy,
    productSetOrderBy,
    setProductSetOrderBy,
    openProductModal,
    openProductSetModal,
  } = useProductsContext();
  const isSetsTab = useIsProductSetsTab();
  const slug = workspaceSlug?.toString() ?? "";
  const canCreateProduct = allowWorkspacePermissionKeys([PERMISSION_KEYS.WORKSPACE_PRODUCT_CREATE], slug);
  const canCreateProductSet = allowWorkspacePermissionKeys([PERMISSION_KEYS.WORKSPACE_PRODUCT_SET_CREATE], slug);

  return (
    <div className="flex items-center gap-2">
      <label className="relative block w-36 sm:w-52">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-placeholder" />
        <input
          type="search"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder={t(
            isSetsTab ? "workspace_product_sets.search_placeholder" : "workspace_products.search_placeholder"
          )}
          className="focus:border-accent-primary h-8 w-full rounded-md border border-subtle bg-surface-1 pr-2 pl-8 text-12 text-primary outline-none placeholder:text-placeholder"
        />
      </label>
      <div className="hidden items-center gap-2 md:flex">
        {isSetsTab ? (
          <>
            <FiltersToggle filter={productSetFilter} enableQuickAddFilter={false} />
            <ListDisplayDropdown
              columns={PRODUCT_SET_COLUMNS}
              display={productSetDisplay}
              orderBy={productSetOrderBy}
              orderByOptions={PRODUCT_SET_ORDER_BY_OPTIONS}
              onOrderByChange={setProductSetOrderBy}
            />
          </>
        ) : (
          <>
            <FiltersToggle filter={filter} enableQuickAddFilter={false} />
            <ListDisplayDropdown
              columns={PRODUCT_COLUMNS}
              display={productDisplay}
              orderBy={productOrderBy}
              onOrderByChange={setProductOrderBy}
            />
          </>
        )}
      </div>
      {isSetsTab
        ? canCreateProductSet && (
            <Button variant="primary" size="lg" onClick={() => openProductSetModal()}>
              {t("workspace_product_sets.create")}
            </Button>
          )
        : canCreateProduct && (
            <Button variant="primary" size="lg" onClick={() => openProductModal("create")}>
              {t("workspace_products.create_product")}
            </Button>
          )}
    </div>
  );
});

/**
 * 产品管理页顶部统一页签栏：
 * 左侧「产品集」「全部产品」两个固定页签 + 竖分隔线 + 两类自定义视图（以图标区分），右侧承载搜索 / 筛选 / 显示 / 新建。
 */
export const ProductsViewHeader = observer(function ProductsViewHeader() {
  const { workspaceSlug } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t } = useTranslation();
  const {
    products,
    sets,
    searchQuery,
    setSearchQuery,
    filter,
    productSetFilter,
    productOrderBy,
    productSetOrderBy,
    productDisplay,
    productSetDisplay,
    applyProductViewSnapshot,
    applyProductSetViewSnapshot,
  } = useProductsContext();
  const isSetsTab = useIsProductSetsTab();
  const slug = workspaceSlug?.toString() ?? "";
  const currentKind = isSetsTab ? PRODUCT_VIEW_KIND_SETS : PRODUCT_VIEW_KIND_PRODUCTS;
  const productCount = useMemo(
    () => products.reduce((count, product) => count + (product.is_set ? 0 : 1), 0),
    [products]
  );

  // 记录最近停留的分类，供无 ?tab= 刷新时在视图列表尚未返回前作首帧兜底
  useEffect(() => {
    if (slug) writeStoredProductActiveKind(slug, currentKind);
  }, [currentKind, slug]);

  // 地址显式带了 ?tab= 或用户手动切换过页签后，锁定当前分类，不让默认视图跨分类跳转
  const [hasExplicitTab] = useState(() => searchParams.has("tab"));
  const initialKindRef = useRef(currentKind);
  const [hasSwitched, setHasSwitched] = useState(false);
  useEffect(() => {
    if (currentKind !== initialKindRef.current) setHasSwitched(true);
  }, [currentKind]);
  const isKindLocked = hasExplicitTab || hasSwitched || currentKind !== initialKindRef.current;

  const handleSwitchKind = useCallback(
    (nextKind: string) => {
      if (searchQuery) setSearchQuery("");
      setSearchParams(
        { tab: nextKind === PRODUCT_VIEW_KIND_PRODUCTS ? PRODUCT_VIEW_KIND_PRODUCTS : PRODUCT_VIEW_KIND_SETS },
        { replace: true }
      );
    },
    [searchQuery, setSearchParams, setSearchQuery]
  );

  const viewKinds = useMemo<TViewKindsParams>(
    () => ({
      kinds: [
        {
          key: PRODUCT_VIEW_KIND_SETS,
          label: t("workspace_product_sets.tabs.product_sets"),
          count: sets.productSets.length,
          icon: <Layers className="size-3.5 text-label-indigo-text" />,
        },
        {
          key: PRODUCT_VIEW_KIND_PRODUCTS,
          label: t("workspace_products.all_products"),
          count: productCount,
          icon: <PackageOpen className="size-3.5 text-accent-primary" />,
        },
      ],
      current: currentKind,
      kindOf: getProductViewKind,
      onSwitch: handleSwitchKind,
      locked: isKindLocked,
    }),
    [currentKind, handleSwitchKind, isKindLocked, productCount, sets.productSets.length, t]
  );

  // 产品集视图在 display_properties 里带 kind: "sets"；全部产品视图不写 kind 以完全兼容既有视图
  const currentViewSnapshot: TViewSnapshot = isSetsTab
    ? {
        rich_filters: productSetFiltersAdapter.toExternal(
          productSetFilter.expression
        ) as unknown as TInPageView["rich_filters"],
        display_filters: {
          order_by: productSetOrderBy,
        } as unknown as TInPageView["display_filters"],
        display_properties: {
          ...productSetDisplay.displayProperties,
          kind: PRODUCT_VIEW_KIND_SETS,
        } as unknown as TInPageView["display_properties"],
      }
    : {
        rich_filters: productFiltersAdapter.toExternal(filter.expression) as unknown as TInPageView["rich_filters"],
        display_filters: {
          order_by: productOrderBy,
        } as unknown as TInPageView["display_filters"],
        display_properties: { ...productDisplay.displayProperties } as unknown as TInPageView["display_properties"],
      };

  const getViewSummary = useCallback(
    (snapshot: TViewSnapshot): TViewSummaryRow[] => {
      const displayProps = (snapshot.display_properties ?? {}) as Record<string, unknown>;
      const isSetSnapshot = displayProps.kind === PRODUCT_VIEW_KIND_SETS;
      const displayFilters = (snapshot.display_filters ?? {}) as Record<string, unknown>;

      const orderLabel = isSetSnapshot
        ? (() => {
            const { key } = parseProductSetOrderBy(displayFilters.order_by as never);
            const option = PRODUCT_SET_ORDER_BY_OPTIONS.find((item) => item.key === key);
            return option ? t(option.i18n_label) : key;
          })()
        : (() => {
            const { key } = parseProductOrderBy(displayFilters.order_by as never);
            const option = PRODUCT_ORDER_BY_OPTIONS.find((item) => item.key === key);
            return option ? t(option.i18n_label) : key;
          })();

      const columns = isSetSnapshot ? PRODUCT_SET_COLUMNS : PRODUCT_COLUMNS;
      const enabledLabels = columns.filter((item) => Boolean(displayProps[item.key])).map((item) => t(item.label));
      const listed = enabledLabels.slice(0, MAX_LISTED_PROPERTIES).join("、");
      const propertiesText =
        enabledLabels.length === 0
          ? "仅固定列"
          : enabledLabels.length > MAX_LISTED_PROPERTIES
            ? `${listed} 等 ${enabledLabels.length} 列`
            : listed;

      return [
        {
          kind: "scope",
          label: "分类",
          text: isSetSnapshot ? t("workspace_product_sets.tabs.product_sets") : t("workspace_products.all_products"),
        },
        getFilterSummaryRow(
          snapshot.rich_filters,
          getFilterPropertyLabels(isSetSnapshot ? productSetFilter : filter)
        ),
        { kind: "layout", label: "排序", text: `按${orderLabel}排序` },
        { kind: "properties", label: "显示列", text: propertiesText },
      ];
    },
    [filter, productSetFilter, t]
  );

  if (!slug) return null;

  return (
    <ViewTabsRoot
      key={currentKind}
      workspaceSlug={slug}
      scope="products"
      allLabel={isSetsTab ? t("workspace_product_sets.tabs.product_sets") : t("workspace_products.all_products")}
      current={currentViewSnapshot}
      apply={isSetsTab ? applyProductSetViewSnapshot : applyProductViewSnapshot}
      applyOnMount
      ready
      getSummary={getViewSummary}
      kinds={viewKinds}
      trailing={<ProductsToolbar />}
    />
  );
});
