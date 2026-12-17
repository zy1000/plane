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
import { PRODUCT_SET_COLUMNS } from "../sets/product-set-columns";
import { useIsProductSetsTab } from "../sets/use-products-list-tab";

const MAX_LISTED_PROPERTIES = 4;
const NOOP_APPLY = () => undefined;

const ProductsToolbar = observer(function ProductsToolbar() {
  const { workspaceSlug } = useParams();
  const { t } = useTranslation();
  const { allowWorkspacePermissionKeys } = useUserPermissions();
  const {
    searchQuery,
    setSearchQuery,
    filter,
    productDisplay,
    productSetDisplay,
    productOrderBy,
    setProductOrderBy,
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
          <ListDisplayDropdown columns={PRODUCT_SET_COLUMNS} display={productSetDisplay} />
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
 * 产品管理页顶部统一页签栏（方案 A）：
 * 左侧「产品集」「全部产品」两个固定页签 + 竖分隔线 + 自定义产品视图，右侧承载搜索 / 筛选 / 显示 / 新建。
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
    productOrderBy,
    productDisplay,
    applyProductViewSnapshot,
  } = useProductsContext();
  const isSetsTab = useIsProductSetsTab();
  const slug = workspaceSlug?.toString() ?? "";
  const currentKind = isSetsTab ? "sets" : "products";
  const productCount = useMemo(
    () => products.reduce((count, product) => count + (product.is_set ? 0 : 1), 0),
    [products]
  );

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
      setSearchParams({ tab: nextKind === "products" ? "products" : "sets" }, { replace: true });
    },
    [searchQuery, setSearchParams, setSearchQuery]
  );

  const viewKinds = useMemo<TViewKindsParams>(
    () => ({
      kinds: [
        {
          key: "sets",
          label: t("workspace_product_sets.tabs.product_sets"),
          count: sets.productSets.length,
          icon: <Layers className="size-3.5" />,
          disableMenu: true,
        },
        {
          key: "products",
          label: t("workspace_products.all_products"),
          count: productCount,
          icon: <PackageOpen className="size-3.5" />,
        },
      ],
      current: currentKind,
      kindOf: () => "products",
      onSwitch: handleSwitchKind,
      locked: isKindLocked,
    }),
    [currentKind, handleSwitchKind, isKindLocked, productCount, sets.productSets.length, t]
  );

  // 产品集页签本身不存视图，current 传 undefined 使 isDirty 恒为 false
  const currentViewSnapshot: TViewSnapshot | undefined = isSetsTab
    ? undefined
    : {
        rich_filters: productFiltersAdapter.toExternal(filter.expression) as unknown as TInPageView["rich_filters"],
        display_filters: {
          order_by: productOrderBy,
        } as unknown as TInPageView["display_filters"],
        display_properties: { ...productDisplay.displayProperties } as unknown as TInPageView["display_properties"],
      };

  const getViewSummary = useCallback(
    (snapshot: TViewSnapshot): TViewSummaryRow[] => {
      const displayFilters = (snapshot.display_filters ?? {}) as Record<string, unknown>;
      const { key: orderKey } = parseProductOrderBy(displayFilters.order_by as never);
      const orderOption = PRODUCT_ORDER_BY_OPTIONS.find((item) => item.key === orderKey);
      const orderLabel = orderOption ? t(orderOption.i18n_label) : orderKey;

      const displayProps = (snapshot.display_properties ?? {}) as Record<string, boolean>;
      const enabledLabels = PRODUCT_COLUMNS.filter((item) => displayProps[item.key]).map((item) => t(item.label));
      const listed = enabledLabels.slice(0, MAX_LISTED_PROPERTIES).join("、");
      const propertiesText =
        enabledLabels.length === 0
          ? "仅固定列"
          : enabledLabels.length > MAX_LISTED_PROPERTIES
            ? `${listed} 等 ${enabledLabels.length} 列`
            : listed;

      return [
        getFilterSummaryRow(snapshot.rich_filters, getFilterPropertyLabels(filter)),
        { kind: "layout", label: "排序", text: `按${orderLabel}排序` },
        { kind: "properties", label: "显示列", text: propertiesText },
      ];
    },
    [filter, t]
  );

  if (!slug) return null;

  return (
    <ViewTabsRoot
      key={currentKind}
      workspaceSlug={slug}
      scope="products"
      allLabel={t("workspace_products.all_products")}
      disableCreate={isSetsTab}
      current={currentViewSnapshot}
      apply={isSetsTab ? NOOP_APPLY : applyProductViewSnapshot}
      applyOnMount
      ready
      getSummary={getViewSummary}
      kinds={viewKinds}
      trailing={<ProductsToolbar />}
    />
  );
});
