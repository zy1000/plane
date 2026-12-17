import { useCallback, useMemo } from "react";
import { observer } from "mobx-react";
import { ChevronDown, Layers, MoreHorizontal, Package, Settings } from "lucide-react";
import { Link, useLocation } from "react-router";
import { PRODUCT_SET_SETTINGS_EDIT_PERMISSION_KEY } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { Logo } from "@plane/propel/emoji-icon-picker";
import { Menu } from "@plane/propel/menu";
import { TabNavigationItem, TabNavigationList } from "@plane/propel/tab-navigation";
import type { ICustomSearchSelectOption, TProduct } from "@plane/types";
import { CustomSearchSelect, Header, Loader, Row, Tooltip } from "@plane/ui";
import { cn } from "@plane/utils";
import {
  ProductCompactName,
  ProductIdentifierBadge,
  ProductInfoTooltip,
  ProductOptionRow,
} from "./product-display";
import { useResponsiveTabLayout } from "@/components/navigation/use-responsive-tab-layout";
import { useAppTheme } from "@/hooks/store/use-app-theme";
import { useAppRouter } from "@/hooks/use-app-router";
import { useProductsContext } from "./context";
import {
  getProductTabPath,
  PRODUCT_NAVIGATION_ITEMS,
  PRODUCT_PREFIX_ACTIVE_TABS,
  PRODUCT_SET_NAVIGATION_ITEMS,
} from "./navigation";
import { hasProductPermission } from "./permissions";
import { buildProductSetTree, flattenProductSetTree } from "./sets/product-set-tree";
import { buildProductSettingsPath } from "./settings/navigation";

type TProductTopNavigationProps = {
  workspaceSlug: string;
  productId: string;
  canManage: boolean;
};

type TProductRouteNavigationItem = (typeof PRODUCT_NAVIGATION_ITEMS)[number] & {
  href: string;
};

/** 产品集与产品用不同的默认图标，切换器、页签行一眼能分清当前是哪一种；图形和颜色同 ProductKindIcon */
function ProductIcon({ product, size }: { product: Pick<TProduct, "logo_props"> & { is_set?: boolean }; size: number }) {
  if (product.logo_props?.in_use) return <Logo logo={product.logo_props} size={size} />;
  const Icon = product.is_set ? Layers : Package;
  return (
    <Icon
      className={product.is_set ? "text-label-indigo-icon" : "text-accent-primary"}
      style={{ width: size, height: size }}
    />
  );
}

function ProductSwitcherButton({ product }: { product: TProduct }) {
  return (
    <ProductInfoTooltip
      position="bottom"
      products={{
        id: product.id,
        name: product.name,
        shortName: product.short_name,
        identifier: product.identifier,
        isSet: product.is_set,
        logoProps: product.logo_props,
      }}
    >
      <div className="relative flex w-full max-w-60 items-center gap-1.5 pr-1 text-left select-none">
        <div className="flex size-7 flex-shrink-0 items-center justify-center rounded-md text-secondary">
          <ProductIcon product={product} size={16} />
        </div>
        <ProductIdentifierBadge identifier={product.identifier} tone="accent" size="xs" />
        <div className="relative flex min-w-0 flex-1 items-center overflow-hidden pr-5 hover:rounded">
          <span className="flex min-w-0 flex-1 overflow-hidden text-13 font-medium text-secondary">
            <ProductCompactName name={product.name} shortName={product.short_name} tailChars={7} />
          </span>
          <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center justify-end opacity-0 transition-opacity duration-200 group-hover:opacity-100">
            <div className="relative flex h-full w-6 items-center justify-end">
              <div className="absolute inset-0 rounded-r bg-gradient-to-r from-transparent to-surface-2" />
              <ChevronDown className="relative z-10 size-3.5 text-tertiary" />
            </div>
          </div>
        </div>
      </div>
    </ProductInfoTooltip>
  );
}

const ProductNavigationItem = ({
  item,
  isActive,
  itemRef,
}: {
  item: TProductRouteNavigationItem;
  isActive: boolean;
  itemRef?: (element: HTMLDivElement | null) => void;
}) => {
  const { t } = useTranslation();

  return (
    <div className="relative flex h-full items-center transition-all duration-300">
      {isActive && (
        <span className="absolute -bottom-px left-1/2 h-0.5 w-[80%] -translate-x-1/2 rounded-t-md bg-(--text-color-icon-primary)" />
      )}
      <div ref={itemRef}>
        <Link to={item.href}>
          <TabNavigationItem isActive={isActive}>
            <span>{t(item.i18nKey)}</span>
          </TabNavigationItem>
        </Link>
      </div>
    </div>
  );
};

const ProductNavigationOverflow = ({
  items,
  isActive,
}: {
  items: TProductRouteNavigationItem[];
  isActive: (item: TProductRouteNavigationItem) => boolean;
}) => {
  const { t } = useTranslation();
  const hasActiveItem = items.some(isActive);

  return (
    <Menu
      customButton={
        <div
          className={cn("flex items-center justify-center rounded-md p-1.5 transition-colors hover:bg-layer-1", {
            "bg-layer-transparent-active text-primary": hasActiveItem,
          })}
        >
          <MoreHorizontal className="size-4 text-secondary" />
        </div>
      }
      optionsClassName="min-w-40 space-y-1"
    >
      {items.map((item) => (
        <Menu.MenuItem key={item.key} className="w-full p-0">
          <Link
            to={item.href}
            className={cn("block w-full rounded-sm px-2 py-1.5 text-11 text-secondary hover:text-primary", {
              "bg-layer-transparent-active text-primary": isActive(item),
            })}
          >
            {t(item.i18nKey)}
          </Link>
        </Menu.MenuItem>
      ))}
    </Menu>
  );
};

const ProductNavigationRoot = observer(function ProductNavigationRoot(props: TProductTopNavigationProps) {
  const { workspaceSlug, productId, canManage } = props;
  const { t } = useTranslation();
  const router = useAppRouter();
  const { pathname, search } = useLocation();
  const { products, sets, openProductSetModal } = useProductsContext();
  const currentProduct = products.find((product) => product.id === productId);
  // 产品集沿用产品的详情外壳：页签、切换器候选、设置入口按 is_set 换一套
  const isSet = Boolean(currentProduct?.is_set);
  const currentSet = isSet ? sets.productSets.find((productSet) => productSet.id === productId) : undefined;
  const parentSet = currentProduct?.product_set_detail ?? null;

  const navigationItems = useMemo<TProductRouteNavigationItem[]>(
    () =>
      (isSet ? PRODUCT_SET_NAVIGATION_ITEMS : PRODUCT_NAVIGATION_ITEMS).filter((item) => !item.managerOnly || canManage).map((item) => ({
        key: item.key,
        icon: item.icon,
        i18nKey: item.i18nKey,
        managerOnly: item.managerOnly,
        href: getProductTabPath(workspaceSlug, productId, item.key),
      })),
    [canManage, isSet, productId, workspaceSlug]
  );
  /** 产品集与产品同一个切换器：产品集在前，集内产品缩进挂在它下面，其余产品在后 */
  const switcherOptions = useMemo<ICustomSearchSelectOption[]>(() => {
    const setNameById = new Map(sets.productSets.map((productSet) => [productSet.id, productSet.name]));
    const rows = flattenProductSetTree(
      buildProductSetTree(
        [
          ...sets.productSets.map((productSet) => ({ ...productSet, is_set: true, product_set: null })),
          ...products.filter((product) => !product.is_set),
        ],
        {
          getId: (product) => product.id,
          isSet: (product) => Boolean(product.is_set),
          getSetId: (product) => product.product_set,
        }
      )
    );
    return rows.map(({ item: product, kind }) => ({
      value: product.id,
      // 搜产品集名、简称、编号也能找到它的集内产品
      query: `${product.name} ${product.short_name ?? ""} ${product.identifier} ${product.code ?? ""} ${product.product_set ? (setNameById.get(product.product_set) ?? "") : ""}`,
      content: (
        <ProductOptionRow
          name={product.name}
          shortName={product.short_name}
          identifier={product.identifier}
          isSet={Boolean(product.is_set)}
          kind={kind}
          logoProps={product.logo_props}
        />
      ),
    }));
  }, [products, sets.productSets]);
  const isActive = useCallback(
    (item: TProductRouteNavigationItem) =>
      pathname === item.href ||
      pathname === `${item.href}/` ||
      (PRODUCT_PREFIX_ACTIVE_TABS.includes(item.key) && pathname.startsWith(`${item.href}/`)),
    [pathname]
  );
  const { visibleItems, overflowItems, hasOverflow, itemRefs, containerRef } = useResponsiveTabLayout({
    visibleNavigationItems: navigationItems,
    hiddenNavigationItems: [],
    isActive,
  });

  const handleProductChange = useCallback(
    (nextProductId: string) => {
      if (nextProductId !== productId) router.push(getProductTabPath(workspaceSlug, nextProductId, "overview"));
    },
    [productId, router, workspaceSlug]
  );

  return (
    <div className="flex size-full items-center gap-3 overflow-hidden">
      <div className="flex h-full shrink-0 items-center gap-2">
        <Link
          to={`/${workspaceSlug}/products${isSet ? "" : "?tab=products"}`}
          className="cursor-pointer text-13 font-medium text-primary"
        >
          {t("workspace_products.title")}
        </Link>
        <div className="mx-2 h-5 w-px shrink-0 border-l border-subtle" />
        {currentProduct ? (
          <>
            <CustomSearchSelect
              options={switcherOptions}
              value={currentProduct.id}
              onChange={handleProductChange}
              customButton={<ProductSwitcherButton product={currentProduct} />}
              className="h-full rounded"
              customButtonClassName="group flex h-full cursor-pointer items-center gap-0.5 rounded-sm outline-none hover:bg-surface-2"
              wrapOptions
              maxHeight="lg"
              optionsClassName="w-[min(34rem,calc(100vw-2rem))]"
              searchPlaceholder="搜索产品名称、产品简称或开发编号"
              noResultsMessage={t(
                isSet ? "workspace_product_sets.navigation.no_product_sets" : "workspace_products.navigation.no_products"
              )}
            />
            {isSet ? (
              currentSet &&
              hasProductPermission(currentSet, PRODUCT_SET_SETTINGS_EDIT_PERMISSION_KEY) && (
                <Tooltip tooltipContent={t("workspace_product_sets.edit")} position="bottom">
                  <button
                    type="button"
                    onClick={() => openProductSetModal(currentSet)}
                    className="ml-1 flex size-6 shrink-0 items-center justify-center rounded text-tertiary transition-colors hover:bg-surface-2 hover:text-secondary"
                    aria-label={t("workspace_product_sets.edit")}
                  >
                    <Settings className="size-3.5" />
                  </button>
                </Tooltip>
              )
            ) : (
              canManage && (
                <Tooltip tooltipContent={t("workspace_products.navigation.product_settings")} position="bottom">
                  <Link
                    to={buildProductSettingsPath({
                      currentPath: `${pathname}${search}`,
                      productId,
                      workspaceSlug,
                    })}
                    className="ml-1 flex size-6 shrink-0 items-center justify-center rounded text-tertiary transition-colors hover:bg-surface-2 hover:text-secondary"
                    aria-label={t("workspace_products.navigation.product_settings")}
                  >
                    <Settings className="size-3.5" />
                  </Link>
                </Tooltip>
              )
            )}
          </>
        ) : (
          <Loader.Item width="160px" height="28px" />
        )}
      </div>

      {currentProduct && (
        <>
          <div className="h-5 w-px shrink-0 border-l border-subtle" />
          <div ref={containerRef} className="relative flex h-full min-w-0 flex-1 items-center overflow-hidden">
            <TabNavigationList className="h-full">
              {visibleItems.map((item) => {
                const originalIndex = navigationItems.indexOf(item);
                return (
                  <ProductNavigationItem
                    key={item.key}
                    item={item}
                    isActive={isActive(item)}
                    itemRef={(element) => {
                      itemRefs.current[originalIndex] = element;
                    }}
                  />
                );
              })}
              {hasOverflow && <ProductNavigationOverflow items={overflowItems} isActive={isActive} />}
            </TabNavigationList>

            {hasOverflow && (
              <div className="pointer-events-none absolute -z-10 flex opacity-0">
                {navigationItems.map((item, index) => (
                  <div
                    key={`product-navigation-measure-${item.key}`}
                    ref={(element) => {
                      itemRefs.current[index] = element;
                    }}
                  >
                    <TabNavigationItem isActive={isActive(item)}>
                      <span>{t(item.i18nKey)}</span>
                    </TabNavigationItem>
                  </div>
                ))}
              </div>
            )}
          </div>
          {parentSet && (
            <Link
              to={getProductTabPath(workspaceSlug, parentSet.id, "overview")}
              className="flex h-7 max-w-64 shrink-0 items-center gap-1.5 rounded-md border border-subtle px-2.5 text-13 text-secondary hover:bg-surface-2"
            >
              <Layers className="size-3.5 shrink-0 text-label-indigo-icon" />
              <span className="shrink-0">{t("workspace_product_sets.title")}</span>
              <span className="truncate font-medium text-primary">{parentSet.name}</span>
            </Link>
          )}
        </>
      )}
    </div>
  );
});

export const ProductTopNavigation = observer(function ProductTopNavigation(props: TProductTopNavigationProps) {
  const { sidebarCollapsed } = useAppTheme();

  return (
    <div className="z-20">
      <Row className="flex h-header w-full items-center gap-2 border-b border-subtle bg-surface-1">
        <div className="flex size-full flex-1 items-center gap-2">
          <Header className={cn("h-full", { "pl-1.5": !sidebarCollapsed })}>
            <Header.LeftItem className="flex h-full w-full max-w-full items-center gap-2">
              <ProductNavigationRoot {...props} />
            </Header.LeftItem>
          </Header>
        </div>
      </Row>
    </div>
  );
});
