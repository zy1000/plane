import { useCallback, useEffect, useMemo, useState } from "react";
import { observer } from "mobx-react";
import { useParams } from "next/navigation";
import { Link } from "react-router";
import { Pagination } from "antd";
import { AlertCircle, Eye, PackageOpen, Pencil, Settings, Trash2 } from "lucide-react";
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
import { PageHead } from "@/components/core/page-title";
import { DictionaryValueTag, resolveDictionaryItemColor } from "@/components/data-dictionaries";
import {
  DateCell,
  EmptyCell,
  NAME_COLUMN_MIN_WIDTH,
  TABLE_HEADER_CELL_CLASS,
  TABLE_STICKY_CELL_CLASS,
  TextCell,
  UserCell,
} from "@/components/project/table/columns";
import { FiltersRow } from "@/components/rich-filters/filters-row";
import { useUserPermissions } from "@/hooks/store/user";
import { DeleteProductModal } from "./delete-modal";
import { ProductModal } from "./modal";
import { useProductsContext } from "./context";
import { productMatchesConditions } from "./filters/match-product";
import { ProductKindIcon } from "./sets/product-set-tree";
import { useProductListFiltering } from "./filters/use-product-list-filter";
import { hasProductPermission } from "./permissions";

/** 名称列之后各列宽度：代号 / 编号 / 产品模板 / 阶段 / 状态 / 负责人 / 更新时间 / 操作（4 个图标按钮），与项目列表同档 */
const PRODUCT_COLUMN_WIDTHS = [140, 168, 112, 120, 112, 112, 140, 112, 160];
const PRODUCT_TABLE_MIN_WIDTH = NAME_COLUMN_MIN_WIDTH + PRODUCT_COLUMN_WIDTHS.reduce((sum, width) => sum + width, 0);

const ProductDictionaryCell = ({ item }: { item: TProduct["stage_detail"] }) =>
  item ? (
    <DictionaryValueTag label={item.label} color={resolveDictionaryItemColor(item)} className="text-xs" />
  ) : (
    <EmptyCell />
  );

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
  const filteredProducts = useMemo(
    () =>
      products.filter(
        (product) =>
          (!normalizedSearch ||
            [product.name, product.code, product.identifier].some((text) =>
              (text ?? "").toLocaleLowerCase().includes(normalizedSearch)
            )) &&
          productMatchesConditions(product, conditions, currentUserId)
      ),
    [normalizedSearch, products, conditions, currentUserId]
  );
  const hasActiveQuery = Boolean(normalizedSearch) || hasConditions;

  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  useEffect(() => {
    setCurrentPage(1);
  }, [filteredProducts.length, normalizedSearch, conditions]);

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
                <table className="w-full table-fixed text-sm" style={{ minWidth: PRODUCT_TABLE_MIN_WIDTH }}>
                  <colgroup>
                    <col />
                    {PRODUCT_COLUMN_WIDTHS.map((width, index) => (
                      <col key={index} style={{ width }} />
                    ))}
                  </colgroup>
                  <thead className="sticky top-0 z-[2] border-b border-subtle bg-layer-1">
                    <tr>
                      <th className={cn(TABLE_HEADER_CELL_CLASS, TABLE_STICKY_CELL_CLASS, "bg-layer-1")}>
                        {t("workspace_products.fields.name")}
                      </th>
                      <th className={TABLE_HEADER_CELL_CLASS}>{t("workspace_products.fields.short_name")}</th>
                      <th className={TABLE_HEADER_CELL_CLASS}>{t("workspace_products.fields.code")}</th>
                      <th className={TABLE_HEADER_CELL_CLASS}>{t("workspace_products.fields.identifier")}</th>
                      <th className={TABLE_HEADER_CELL_CLASS}>{t("workspace_products.product_template.label")}</th>
                      <th className={TABLE_HEADER_CELL_CLASS}>{t("workspace_products.fields.stage")}</th>
                      <th className={TABLE_HEADER_CELL_CLASS}>{t("workspace_products.fields.status")}</th>
                      <th className={TABLE_HEADER_CELL_CLASS}>{t("workspace_products.fields.owner")}</th>
                      <th className={TABLE_HEADER_CELL_CLASS}>{t("workspace_products.fields.updated_at")}</th>
                      <th className={TABLE_HEADER_CELL_CLASS}>{t("workspace_products.fields.actions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {currentPageProducts.map((product) => {
                      const editable = canEditProduct(product);
                      const deletable = canDeleteProduct(product);
                      const settingsPath = `/${slug}/settings/products/${product.id}`;

                      return (
                        <tr key={product.id} className="group border-b border-subtle hover:bg-layer-1-hover">
                          <td
                            className={cn(TABLE_STICKY_CELL_CLASS, "bg-surface-1 px-4 py-3 group-hover:bg-layer-1-hover")}
                          >
                            <Link
                              to={`/${slug}/products/${product.id}/overview`}
                              className="flex min-w-0 items-center gap-2 text-primary"
                            >
                              {/* 与产品集页签同一套图标块 */}
                              <ProductKindIcon isSet={false} logoProps={product.logo_props} />
                              <p className="min-w-0 truncate text-sm font-medium text-primary">{product.name}</p>
                            </Link>
                          </td>
                          <td className="px-4 py-3">
                            <TextCell value={product.short_name} />
                          </td>
                          <td className="px-4 py-3">
                            <TextCell value={product.code} />
                          </td>
                          <td className="px-4 py-3">
                            <TextCell value={product.identifier} />
                          </td>
                          <td className="px-4 py-3">
                            <TextCell value={product.product_template_detail?.name} />
                          </td>
                          <td className="px-4 py-3">
                            <ProductDictionaryCell item={product.stage_detail} />
                          </td>
                          <td className="px-4 py-3">
                            <ProductDictionaryCell item={product.status_detail} />
                          </td>
                          <td className="px-4 py-3">
                            <UserCell user={product.owner_detail} />
                          </td>
                          <td className="px-4 py-3">
                            <DateCell value={product.updated_at} />
                          </td>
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
