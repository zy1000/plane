import { useCallback, useEffect, useMemo, useState } from "react";
import { observer } from "mobx-react";
import { useParams } from "next/navigation";
import { Link } from "react-router";
import { Pagination } from "antd";
import { AlertCircle, ArrowDown, ArrowUp, ArrowUpDown, Eye, PackageOpen, Pencil, Settings, Trash2 } from "lucide-react";
import {
  PERMISSION_KEYS,
  PRODUCT_SETTINGS_DELETE_PERMISSION_KEY,
  PRODUCT_SETTINGS_EDIT_PERMISSION_KEY,
} from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { Tooltip } from "@plane/propel/tooltip";
import type { TProduct } from "@plane/types";
import { ContentWrapper, ERowVariant, Loader } from "@plane/ui";
import { cn } from "@plane/utils";
import { ColumnResizeHandle, useColumnWidths } from "@/components/common/resizable-table-head";
import { PageHead } from "@/components/core/page-title";
import { TABLE_HEADER_CELL_CLASS, TABLE_STICKY_CELL_CLASS } from "@/components/project/table/columns";
import { FiltersRow } from "@/components/rich-filters/filters-row";
import { useUserPermissions } from "@/hooks/store/user";
import { DeleteProductModal } from "./delete-modal";
import { ProductModal } from "./modal";
import { useProductsContext } from "./context";
import { productMatchesConditions } from "./filters/match-product";
import { ProductKindIcon } from "./sets/product-set-tree";
import { useProductListFiltering } from "./filters/use-product-list-filter";
import { hasProductPermission } from "./permissions";
import {
  PRODUCT_ACTIONS_MIN_WIDTH,
  PRODUCT_COLUMN_MIN_WIDTH,
  PRODUCT_COLUMNS,
  PRODUCT_DEFAULT_WIDTHS,
  PRODUCT_NAME_KEY,
  PRODUCT_NAME_MIN_WIDTH,
} from "./product-list-columns";
import type { TProductColumnKey } from "./product-list-columns";
import {
  getDefaultProductOrderDirection,
  orderProducts,
  parseProductOrderBy,
  PRODUCT_SORTABLE_COLUMN_KEYS,
  toProductOrderBy,
} from "./product-sort";
import type { TProductOrderByKey } from "./product-sort";

/** 列之间的竖线（表头 + 表体，与行分隔线同色，同产品集页签），操作列在最右不画 */
const COL_DIVIDER = "border-r border-subtle";
/**
 * 左固定的名称列：折叠边框模型下 border 不跟着 sticky 走，横向滚动时竖线会留在原地，
 * 改用内阴影画在格子自己身上
 */
const STICKY_COL_DIVIDER = "shadow-[inset_-1px_0_0_var(--border-subtle)]";
/** 可拖宽的表头格：右缘热区靠 relative + group/header 定位和显示悬停线 */
const RESIZABLE_TH = `${TABLE_HEADER_CELL_CLASS} ${COL_DIVIDER} group/header relative truncate`;
/** 名称、产品简称、项目代号、开发编号四列整格可点击进入产品概览 */
const NAVIGABLE_PRODUCT_COLUMN_KEYS = new Set<TProductColumnKey>(["short_name", "code", "identifier"]);

export const ProductsRoot = observer(function ProductsRoot() {
  const { workspaceSlug } = useParams();
  const { t } = useTranslation();
  const { allowWorkspacePermissionKeys } = useUserPermissions();
  const {
    products: allProducts,
    searchQuery,
    filter,
    isLoading,
    error,
    fetchProducts,
    openProductModal,
    setProductToDelete,
    productDisplay,
    productOrderBy,
    setProductOrderBy,
  } = useProductsContext();
  // 产品集也是产品对象：进过它的详情页后会留在 context 的 products 里，产品列表不列
  const products = useMemo(() => allProducts.filter((product) => !product.is_set), [allProducts]);
  const slug = workspaceSlug?.toString() ?? "";
  const { currentUserId } = useProductListFiltering(slug, filter, products);
  // 这里是 observer，直接读实例上的条件，改筛选时会重渲
  const conditions = filter.allConditionsForDisplay;
  const hasConditions = conditions.length > 0;
  const canCreate = allowWorkspacePermissionKeys([PERMISSION_KEYS.WORKSPACE_PRODUCT_CREATE], slug);
  const canEditProduct = (product: TProduct) => hasProductPermission(product, PRODUCT_SETTINGS_EDIT_PERMISSION_KEY);
  const canDeleteProduct = (product: TProduct) => hasProductPermission(product, PRODUCT_SETTINGS_DELETE_PERMISSION_KEY);
  const normalizedSearch = searchQuery.trim().toLocaleLowerCase();
  const filteredProducts = useMemo(() => {
    if (!normalizedSearch && !hasConditions) {
      return orderProducts(products, productOrderBy);
    }
    const matched = products.filter(
      (product) =>
        (!normalizedSearch ||
          [product.name, product.short_name, product.code, product.identifier].some((text) =>
            (text ?? "").toLocaleLowerCase().includes(normalizedSearch)
          )) &&
        (!hasConditions || productMatchesConditions(product, conditions, currentUserId))
    );
    return orderProducts(matched, productOrderBy);
  }, [normalizedSearch, hasConditions, products, conditions, currentUserId, productOrderBy]);
  const { key: sortKey, direction: sortDirection } = parseProductOrderBy(productOrderBy);
  const handleSortClick = useCallback(
    (key: TProductOrderByKey) => {
      const nextDirection =
        sortKey === key ? (sortDirection === "asc" ? "desc" : "asc") : getDefaultProductOrderDirection(key);
      setProductOrderBy(toProductOrderBy(key, nextDirection));
    },
    [setProductOrderBy, sortDirection, sortKey]
  );
  const renderSortIcon = (key: TProductOrderByKey) => {
    if (sortKey !== key) return <ArrowUpDown className="size-3 shrink-0 opacity-40" />;
    return sortDirection === "asc" ? (
      <ArrowUp className="size-3 shrink-0 text-accent-primary" />
    ) : (
      <ArrowDown className="size-3 shrink-0 text-accent-primary" />
    );
  };
  const hasActiveQuery = Boolean(normalizedSearch) || hasConditions;

  // 名称、操作两列常驻，中间的列按「显示属性」开关；拖过的列宽按工作区记在本地
  const visibleColumns = useMemo(
    () => PRODUCT_COLUMNS.filter((column) => productDisplay.displayProperties[column.key]),
    [productDisplay.displayProperties]
  );
  const { widthOf, setWidth } = useColumnWidths(PRODUCT_DEFAULT_WIDTHS, `products-column-widths:v1:${slug}`);
  const tableMinWidth =
    widthOf(PRODUCT_NAME_KEY) +
    PRODUCT_ACTIONS_MIN_WIDTH +
    visibleColumns.reduce((sum, column) => sum + widthOf(column.key), 0);

  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  useEffect(() => {
    setCurrentPage(1);
  }, [filteredProducts.length, normalizedSearch, conditions, productOrderBy]);

  const total = filteredProducts.length;
  const startIndex = (currentPage - 1) * pageSize;
  const endIndex = Math.min(currentPage * pageSize, total);
  const currentPageProducts = useMemo(
    () => filteredProducts.slice(startIndex, startIndex + pageSize),
    [filteredProducts, startIndex, pageSize]
  );
  const handlePaginationChange = useCallback((page: number, size: number) => {
    setCurrentPage(page);
    setPageSize(size);
  }, []);

  return (
    <div className="flex h-full w-full flex-col">
      <PageHead title={t("workspace_products.title")} />
      <FiltersRow
        filter={filter}
        summary={t("workspace_products.filters.summary", { filtered: filteredProducts.length, total: products.length })}
      />
      <div className="min-h-0 flex-1 overflow-hidden">
        {isLoading ? (
          <ContentWrapper variant={ERowVariant.HUGGING} className="overflow-hidden">
            <div className="m-0 flex h-full w-full flex-col overflow-hidden rounded border border-subtle bg-surface-1">
              <div className="vertical-scrollbar scrollbar-lg min-h-0 flex-1 overflow-auto p-4">
                <div className="space-y-3">
                  {Array.from({ length: 8 }).map((_, row) => (
                    <Loader.Item key={row} height="40px" width="100%" />
                  ))}
                </div>
              </div>
            </div>
          </ContentWrapper>
        ) : error ? (
          <div className="flex h-full min-h-80 items-center justify-center p-6">
            <div className="max-w-sm text-center">
              <span className="mx-auto grid size-10 place-items-center rounded-full bg-danger-subtle text-danger-primary">
                <AlertCircle className="size-5" />
              </span>
              <h2 className="mt-3 text-14 font-medium text-primary">{t("workspace_products.error.title")}</h2>
              <p className="mt-1 text-12 text-secondary">{t("workspace_products.error.description")}</p>
              <Button className="mt-4" variant="secondary" onClick={() => void fetchProducts().catch(() => undefined)}>
                {t("retry")}
              </Button>
            </div>
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="flex h-full min-h-80 items-center justify-center p-6">
            <div className="max-w-md text-center">
              <span className="mx-auto grid size-11 place-items-center rounded-lg border border-subtle bg-layer-1 text-secondary">
                <PackageOpen className="size-5" />
              </span>
              <h2 className="mt-3 text-14 font-medium text-primary">
                {hasActiveQuery ? t("workspace_products.empty.search_title") : t("workspace_products.empty.title")}
              </h2>
              <p className="mt-1 text-12 leading-5 text-secondary">
                {hasConditions
                  ? t("workspace_products.empty.filter_description")
                  : normalizedSearch
                    ? t("workspace_products.empty.search_description")
                    : t("workspace_products.empty.description")}
              </p>
              {!hasActiveQuery && canCreate && (
                <Button className="mt-4" variant="primary" onClick={() => openProductModal("create")}>
                  {t("workspace_products.create_product")}
                </Button>
              )}
            </div>
          </div>
        ) : (
          <ContentWrapper variant={ERowVariant.HUGGING} className="overflow-hidden">
            <div className="m-0 flex h-full w-full flex-col overflow-hidden rounded border border-subtle bg-surface-1">
              <div className="vertical-scrollbar horizontal-scrollbar scrollbar-lg min-h-0 flex-1 overflow-auto">
                {/* 样式与项目列表（project/table-list.tsx）一致：吸顶表头、行分隔线、名称列左固定 */}
                <table className="w-full table-fixed text-sm" style={{ minWidth: tableMinWidth }}>
                  <colgroup>
                    <col style={{ width: widthOf(PRODUCT_NAME_KEY) }} />
                    {visibleColumns.map((column) => (
                      <col key={column.key} style={{ width: widthOf(column.key) }} />
                    ))}
                    {/* 操作列不定宽：吃掉剩余宽度 */}
                    <col />
                  </colgroup>
                  <thead className="sticky top-0 z-[2] border-b border-subtle bg-layer-1">
                    <tr>
                      {/* sticky 本身就是定位元素，拖宽热区以它为参照，不能再加 relative */}
                      <th
                        className={`${TABLE_HEADER_CELL_CLASS} ${TABLE_STICKY_CELL_CLASS} ${STICKY_COL_DIVIDER} group/header truncate bg-layer-1`}
                      >
                        <button
                          type="button"
                          onClick={() => handleSortClick("name")}
                          className="inline-flex max-w-full items-center gap-1 hover:text-primary"
                        >
                          <span className="truncate">{t("workspace_products.fields.name")}</span>
                          {renderSortIcon("name")}
                        </button>
                        <ColumnResizeHandle
                          minWidth={PRODUCT_NAME_MIN_WIDTH}
                          onResize={(width) => setWidth(PRODUCT_NAME_KEY, width)}
                        />
                      </th>
                      {visibleColumns.map((column) => {
                        const sortable = PRODUCT_SORTABLE_COLUMN_KEYS.has(column.key);
                        return (
                          <th key={column.key} className={RESIZABLE_TH}>
                            {sortable ? (
                              <button
                                type="button"
                                onClick={() => handleSortClick(column.key as TProductOrderByKey)}
                                className="inline-flex max-w-full items-center gap-1 hover:text-primary"
                              >
                                <span className="truncate">{t(column.label)}</span>
                                {renderSortIcon(column.key as TProductOrderByKey)}
                              </button>
                            ) : (
                              t(column.label)
                            )}
                            <ColumnResizeHandle
                              minWidth={PRODUCT_COLUMN_MIN_WIDTH}
                              onResize={(width) => setWidth(column.key, width)}
                            />
                          </th>
                        );
                      })}
                      <th className={TABLE_HEADER_CELL_CLASS}>{t("workspace_products.fields.actions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {currentPageProducts.map((product) => {
                      const editable = canEditProduct(product);
                      const deletable = canDeleteProduct(product);
                      const productHref = `/${slug}/products/${product.id}/overview`;
                      const settingsPath = `/${slug}/settings/products/${product.id}`;

                      return (
                        <tr key={product.id} className="group border-b border-subtle hover:bg-layer-1-hover">
                          <td
                            className={cn(
                              TABLE_STICKY_CELL_CLASS,
                              STICKY_COL_DIVIDER,
                              "h-px bg-surface-1 p-0 group-hover:bg-layer-1-hover"
                            )}
                          >
                            <Link
                              to={productHref}
                              className="flex h-full w-full min-w-0 items-center gap-2 overflow-hidden px-4 py-3 text-primary"
                            >
                              {/* 与产品集页签同一套图标块 */}
                              <ProductKindIcon isSet={false} logoProps={product.logo_props} />
                              <p className="min-w-0 flex-1 truncate text-sm font-medium text-primary">{product.name}</p>
                            </Link>
                          </td>
                          {visibleColumns.map((column) =>
                            NAVIGABLE_PRODUCT_COLUMN_KEYS.has(column.key) ? (
                              <td key={column.key} className={`h-px p-0 ${COL_DIVIDER}`}>
                                <Link
                                  to={productHref}
                                  className="flex h-full w-full min-w-0 items-center overflow-hidden px-4 py-3"
                                >
                                  <div className="min-w-0 flex-1">{column.render(product)}</div>
                                </Link>
                              </td>
                            ) : (
                              <td key={column.key} className={`truncate px-4 py-3 ${COL_DIVIDER}`}>
                                {column.render(product)}
                              </td>
                            )
                          )}
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-start gap-2">
                              <Tooltip
                                tooltipContent={
                                  <div className="text-xs text-primary">{t("workspace_products.actions.view")}</div>
                                }
                                position="top"
                              >
                                <button
                                  type="button"
                                  className="grid h-6 w-6 place-items-center rounded text-secondary transition-colors hover:bg-layer-1-hover hover:text-primary"
                                  aria-label={t("workspace_products.actions.view")}
                                  onClick={() => openProductModal("view", product)}
                                >
                                  <Eye className="h-3 w-3" />
                                </button>
                              </Tooltip>
                              <Tooltip
                                tooltipContent={
                                  <div className="text-xs text-primary">
                                    {editable
                                      ? t("workspace_products.actions.edit")
                                      : t("workspace_products.actions.no_permission_edit")}
                                  </div>
                                }
                                position="top"
                              >
                                <button
                                  type="button"
                                  disabled={!editable}
                                  className={cn(
                                    "grid h-6 w-6 place-items-center rounded text-secondary transition-colors",
                                    editable
                                      ? "hover:bg-layer-1-hover hover:text-primary"
                                      : "cursor-not-allowed opacity-50"
                                  )}
                                  aria-label={t("workspace_products.actions.edit")}
                                  onClick={() => editable && openProductModal("edit", product)}
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                              </Tooltip>
                              <Tooltip
                                tooltipContent={
                                  <div className="text-xs text-primary">
                                    {deletable
                                      ? t("workspace_products.actions.delete")
                                      : t("workspace_products.actions.no_permission_delete")}
                                  </div>
                                }
                                position="top"
                              >
                                <button
                                  type="button"
                                  disabled={!deletable}
                                  className={cn(
                                    "grid h-6 w-6 place-items-center rounded text-secondary transition-colors",
                                    deletable
                                      ? "hover:bg-layer-1-hover hover:text-primary"
                                      : "cursor-not-allowed opacity-50"
                                  )}
                                  aria-label={t("workspace_products.actions.delete")}
                                  onClick={() => deletable && setProductToDelete(product)}
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </Tooltip>
                              <Tooltip
                                tooltipContent={<div className="text-xs text-primary">{t("settings")}</div>}
                                position="top"
                              >
                                <Link
                                  to={settingsPath}
                                  className="flex items-center justify-center rounded p-1 text-placeholder hover:bg-layer-1-hover hover:text-primary"
                                  onClick={(event) => event.stopPropagation()}
                                >
                                  <Settings className="h-3.5 w-3.5" />
                                </Link>
                              </Tooltip>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-shrink-0 items-center justify-between border-t border-subtle bg-surface-1 px-4 py-3">
                <div className="flex items-center gap-4 text-sm">
                  <span className="text-secondary">
                    {total > 0 ? `第 ${startIndex + 1}-${endIndex} 条，共 ${total} 条` : ""}
                  </span>
                </div>
                <Pagination
                  simple
                  current={currentPage}
                  pageSize={pageSize}
                  total={total}
                  showSizeChanger
                  pageSizeOptions={["10", "20", "50", "100"]}
                  onChange={handlePaginationChange}
                  onShowSizeChange={handlePaginationChange}
                  size="small"
                />
              </div>
            </div>
          </ContentWrapper>
        )}
      </div>
      <ProductModal />
      <DeleteProductModal />
    </div>
  );
});
