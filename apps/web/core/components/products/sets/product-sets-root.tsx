import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { observer } from "mobx-react";
import { Link } from "react-router";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  ChevronsDown,
  ChevronsRight,
  Layers,
} from "lucide-react";
import { PaginationBar } from "@/components/common/pagination-bar";
import {
  PERMISSION_KEYS,
  PRODUCT_SET_SETTINGS_DELETE_PERMISSION_KEY,
  PRODUCT_SET_SETTINGS_EDIT_PERMISSION_KEY,
} from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TProductSet, TProductSetListMember } from "@plane/types";
import { AlertModalCore, ContentWrapper, ERowVariant, Loader } from "@plane/ui";
import { cn } from "@plane/utils";
import { ColumnResizeHandle, useColumnWidths } from "@/components/common/resizable-table-head";
import { PageHead } from "@/components/core/page-title";
import { FiltersRow } from "@/components/rich-filters/filters-row";
import { useProductSetMemberActions } from "@/hooks/store/use-product-set-members";
import type { TProductSetRequestError } from "@/hooks/store/use-product-sets";
import { useUserPermissions } from "@/hooks/store/user";
import { useProductsContext } from "../context";
import { hasProductPermission } from "../permissions";
import { AddProductsModal } from "./add-products-modal";
import { productSetMatchesConditions } from "./filters/match-product-set";
import { useProductSetListFiltering } from "./filters/use-product-set-list-filter";
import {
  PRODUCT_SET_ACTIONS_MIN_WIDTH,
  PRODUCT_SET_COLUMN_MIN_WIDTH,
  PRODUCT_SET_COLUMNS,
  PRODUCT_SET_DEFAULT_WIDTHS,
  PRODUCT_SET_NAME_KEY,
  PRODUCT_SET_NAME_MIN_WIDTH,
} from "./product-set-columns";
import type { TProductSetColumnKey } from "./product-set-columns";
import { ProductSetModal } from "./product-set-modal";
import {
  getDefaultProductSetOrderDirection,
  orderProductSets,
  parseProductSetOrderBy,
  PRODUCT_SET_SORTABLE_COLUMN_KEYS,
  toProductSetOrderBy,
} from "./product-set-sort";
import type { TProductSetOrderByKey } from "./product-set-sort";
import { ProductKindIcon, ProductSetTreeGuide } from "./product-set-tree";

const I18N = "workspace_product_sets";
const TEXT_BUTTON = "text-13 font-medium text-accent-primary hover:underline";
const TH = "px-4 py-3 text-left font-medium text-secondary";
/** 列之间的竖线（表头 + 表体，与行分隔线同色），操作列在最右不画 */
const COL_DIVIDER = "border-r border-subtle";
/** 可拖宽的表头格：右缘热区靠 relative + group/header 定位和显示悬停线 */
const RESIZABLE_TH = `${TH} ${COL_DIVIDER} group/header relative truncate`;
/** 子行竖线的横坐标：产品集图标的中心（td 左内边距 16 + 箭头 22 + 间距 8 + 图标 24 的一半） */
const GUIDE_LEFT = 58;
/** 名称、产品简称、项目代号、编号四列整格可点击进入详情 */
const NAVIGABLE_PRODUCT_SET_COLUMN_KEYS = new Set<TProductSetColumnKey>(["short_name", "code", "identifier"]);

/** 产品管理页的「产品集」页签：列表 + 创建 / 编辑 / 删除。搜索词与产品页签共用页头的搜索框。 */
export const ProductSetsRoot = observer(function ProductSetsRoot() {
  const { t } = useTranslation();
  const { allowWorkspacePermissionKeys } = useUserPermissions();
  const {
    workspaceSlug,
    sets,
    searchQuery,
    openProductSetModal,
    products,
    fetchProducts,
    productSetDisplay,
    productSetFilter,
    productSetOrderBy,
    setProductSetOrderBy,
  } = useProductsContext();
  const { productSets, isLoading, hasError, fetchProductSets, deleteProductSet } = sets;
  const canCreate = allowWorkspacePermissionKeys([PERMISSION_KEYS.WORKSPACE_PRODUCT_SET_CREATE], workspaceSlug);
  const memberActions = useProductSetMemberActions(workspaceSlug || undefined);
  const { currentUserId } = useProductSetListFiltering(workspaceSlug, productSetFilter, productSets);
  const conditions = productSetFilter.allConditionsForDisplay;
  const hasConditions = conditions.length > 0;

  // ProductsProvider 在列表与详情间一直挂着，需求 / 用例 / 缺陷数在详情里变了它不知道：每次进列表重拉一次
  useEffect(() => {
    void fetchProductSets().catch(() => undefined);
  }, [fetchProductSets]);

  // 富筛选 + 搜索 + 客户端排序：搜索产品集名 / 编号 / 代号命中留整组，否则只留命中的集内产品（及其产品集）
  const normalizedSearch = searchQuery.trim().toLocaleLowerCase();
  const hasActiveQuery = Boolean(normalizedSearch) || hasConditions;
  const filteredSets = useMemo(() => {
    const hit = (texts: string[]) => texts.some((text) => text.toLocaleLowerCase().includes(normalizedSearch));
    const afterConditions = hasConditions
      ? productSets.filter((productSet) => productSetMatchesConditions(productSet, conditions, currentUserId))
      : productSets;
    const afterSearch = normalizedSearch
      ? afterConditions.flatMap((productSet) => {
          if (hit([productSet.name, productSet.identifier, productSet.code ?? ""])) return [productSet];
          const members = productSet.products.filter((member) =>
            hit([member.name, member.short_name ?? "", member.identifier, member.code ?? ""])
          );
          return members.length > 0 ? [{ ...productSet, products: members }] : [];
        })
      : afterConditions;
    return orderProductSets(afterSearch, productSetOrderBy);
  }, [conditions, currentUserId, hasConditions, normalizedSearch, productSetOrderBy, productSets]);
  const memberTotal = filteredSets.reduce((sum, productSet) => sum + productSet.products.length, 0);

  const { key: sortKey, direction: sortDirection } = parseProductSetOrderBy(productSetOrderBy);
  const handleSortClick = useCallback(
    (key: TProductSetOrderByKey) => {
      const nextDirection =
        sortKey === key ? (sortDirection === "asc" ? "desc" : "asc") : getDefaultProductSetOrderDirection(key);
      setProductSetOrderBy(toProductSetOrderBy(key, nextDirection));
    },
    [setProductSetOrderBy, sortDirection, sortKey]
  );
  const renderSortIcon = (key: TProductSetOrderByKey) => {
    if (sortKey !== key) return <ArrowUpDown className="size-3 shrink-0 opacity-40" />;
    return sortDirection === "asc" ? (
      <ArrowUp className="size-3 shrink-0 text-accent-primary" />
    ) : (
      <ArrowDown className="size-3 shrink-0 text-accent-primary" />
    );
  };

  // 名称、操作两列常驻，中间的列按「显示属性」开关；拖过的列宽按工作区记在本地
  const visibleColumns = PRODUCT_SET_COLUMNS.filter((column) => productSetDisplay.displayProperties[column.key]);
  const columnCount = visibleColumns.length + 2;
  const { widthOf, setWidth } = useColumnWidths(
    PRODUCT_SET_DEFAULT_WIDTHS,
    `product-sets-column-widths:v1:${workspaceSlug}`
  );
  const tableMinWidth =
    widthOf(PRODUCT_SET_NAME_KEY) +
    PRODUCT_SET_ACTIONS_MIN_WIDTH +
    visibleColumns.reduce((sum, column) => sum + widthOf(column.key), 0);

  // 默认全部折叠，正向记录展开的产品集 ID
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const toggleExpanded = (id: string) =>
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /** 加入 / 移出后：产品上的「所属产品集」和产品集列表的汇总都变了，各重拉一次 */
  const refreshRelated = () => {
    void fetchProducts().catch(() => undefined);
    void fetchProductSets().catch(() => undefined);
  };

  const [addTarget, setAddTarget] = useState<TProductSet | null>(null);
  const candidates = useMemo(() => products.filter((product) => !product.is_set), [products]);
  const handleAdd = (productIds: string[]) => {
    if (!addTarget) return;
    void (async () => {
      try {
        await memberActions.addMembers(addTarget.id, productIds);
        setAddTarget(null);
        setToast({ type: TOAST_TYPE.SUCCESS, title: t("success"), message: t(`${I18N}.members.toast_added`) });
      } catch (requestError) {
        const code = (requestError as TProductSetRequestError | undefined)?.code;
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message: t(
            code === "PRODUCT_ALREADY_IN_SET" ? `${I18N}.errors.product_already_in_set` : `${I18N}.toast.failed`
          ),
        });
      } finally {
        refreshRelated();
      }
    })();
  };

  const [pendingRemove, setPendingRemove] = useState<{ setId: string; member: TProductSetListMember } | null>(null);
  const handleRemove = () => {
    if (!pendingRemove) return;
    void (async () => {
      try {
        await memberActions.removeMember(pendingRemove.setId, pendingRemove.member.id);
        setPendingRemove(null);
        setToast({ type: TOAST_TYPE.SUCCESS, title: t("success"), message: t(`${I18N}.members.toast_removed`) });
        refreshRelated();
      } catch {
        setToast({ type: TOAST_TYPE.ERROR, title: t("error"), message: t(`${I18N}.toast.failed`) });
      }
    })();
  };

  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  useEffect(() => {
    setCurrentPage(1);
  }, [filteredSets.length, normalizedSearch, conditions, productSetOrderBy]);
  const pageRows = filteredSets.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const allPageRowsExpanded =
    pageRows.length > 0 && pageRows.every((row) => Boolean(normalizedSearch) || expandedIds.has(row.id));
  const toggleAllPageRows = () => {
    if (normalizedSearch) return;
    setExpandedIds((current) => {
      const next = new Set(current);
      if (allPageRowsExpanded) {
        pageRows.forEach((row) => next.delete(row.id));
      } else {
        pageRows.forEach((row) => next.add(row.id));
      }
      return next;
    });
  };

  const [setToDelete, setSetToDelete] = useState<TProductSet | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const handleDelete = async () => {
    if (!setToDelete) return;
    setIsDeleting(true);
    try {
      await deleteProductSet(setToDelete.id);
      setToast({ type: TOAST_TYPE.SUCCESS, title: t("success"), message: t(`${I18N}.toast.deleted`) });
      setSetToDelete(null);
    } catch (requestError) {
      const code = (requestError as TProductSetRequestError | undefined)?.code;
      setToast({
        type: TOAST_TYPE.ERROR,
        title: t("error"),
        message: t(code === "PRODUCT_SET_HAS_PRODUCTS" ? `${I18N}.errors.product_set_has_products` : `${I18N}.toast.failed`),
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const centered = (children: React.ReactNode) => (
    <div className="flex h-full min-h-80 items-center justify-center p-6">
      <div className="max-w-md text-center">{children}</div>
    </div>
  );

  return (
    <div className="flex h-full w-full flex-col">
      <PageHead title={t(`${I18N}.title`)} />
      <FiltersRow
        filter={productSetFilter}
        summary={`${filteredSets.length} / ${productSets.length} 个产品集`}
      />
      <div className="min-h-0 flex-1 overflow-hidden">
        {isLoading ? (
          <ContentWrapper variant={ERowVariant.HUGGING} className="overflow-hidden">
            <div className="space-y-3 rounded border border-subtle bg-surface-1 p-4">
              {Array.from({ length: 6 }).map((_, row) => (
                <Loader.Item key={row} height="40px" width="100%" />
              ))}
            </div>
          </ContentWrapper>
        ) : hasError ? (
          centered(
            <>
              <span className="mx-auto grid size-10 place-items-center rounded-full bg-danger-subtle text-danger-primary">
                <AlertCircle className="size-5" />
              </span>
              <h2 className="mt-3 text-14 font-medium text-primary">{t(`${I18N}.error_title`)}</h2>
              <Button className="mt-4" variant="secondary" onClick={() => void fetchProductSets().catch(() => undefined)}>
                {t("retry")}
              </Button>
            </>
          )
        ) : filteredSets.length === 0 ? (
          centered(
            <>
              <span className="mx-auto grid size-11 place-items-center rounded-lg border border-subtle bg-layer-1 text-secondary">
                <Layers className="size-5" />
              </span>
              <h2 className="mt-3 text-14 font-medium text-primary">
                {t(hasActiveQuery ? `${I18N}.empty.search_title` : `${I18N}.empty.title`)}
              </h2>
              {hasConditions && (
                <p className="mt-1 text-12 leading-5 text-secondary">
                  {t("workspace_products.empty.filter_description")}
                </p>
              )}
              {!hasActiveQuery && canCreate && (
                <Button className="mt-4" variant="primary" onClick={() => openProductSetModal()}>
                  {t(`${I18N}.create`)}
                </Button>
              )}
            </>
          )
        ) : (
          <ContentWrapper variant={ERowVariant.HUGGING} className="overflow-hidden">
            <div className="m-0 flex h-full w-full flex-col overflow-hidden rounded border border-subtle bg-surface-1">
              <div className="vertical-scrollbar scrollbar-lg min-h-0 flex-1 overflow-auto">
                <table className="w-full table-fixed text-sm" style={{ minWidth: tableMinWidth }}>
                  <thead className="sticky top-0 z-[2] border-b border-subtle bg-layer-1">
                    <tr>
                      <th className={RESIZABLE_TH} style={{ width: widthOf(PRODUCT_SET_NAME_KEY) }}>
                        <div className="flex min-w-0 items-center gap-2">
                          <button
                            type="button"
                            disabled={Boolean(normalizedSearch)}
                            onClick={toggleAllPageRows}
                            aria-label={allPageRowsExpanded ? "全部折叠" : "全部展开"}
                            title={allPageRowsExpanded ? "全部折叠" : "全部展开"}
                            className="grid size-[22px] shrink-0 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary disabled:cursor-default disabled:opacity-50"
                          >
                            {allPageRowsExpanded ? (
                              <ChevronsDown className="size-3.5" />
                            ) : (
                              <ChevronsRight className="size-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSortClick("name")}
                            className="inline-flex min-w-0 items-center gap-1 hover:text-primary"
                          >
                            <span className="truncate">{t(`${I18N}.fields.name`)}</span>
                            {renderSortIcon("name")}
                          </button>
                        </div>
                        <ColumnResizeHandle
                          minWidth={PRODUCT_SET_NAME_MIN_WIDTH}
                          onResize={(width) => setWidth(PRODUCT_SET_NAME_KEY, width)}
                        />
                      </th>
                      {visibleColumns.map((column) => {
                        const sortable = PRODUCT_SET_SORTABLE_COLUMN_KEYS.has(column.key);
                        return (
                          <th
                            key={column.key}
                            className={column.align === "right" ? `${RESIZABLE_TH} !text-right` : RESIZABLE_TH}
                            style={{ width: widthOf(column.key) }}
                          >
                            {sortable ? (
                              <button
                                type="button"
                                onClick={() => handleSortClick(column.key as TProductSetOrderByKey)}
                                className={cn(
                                  "inline-flex max-w-full items-center gap-1 hover:text-primary",
                                  column.align === "right" && "ml-auto"
                                )}
                              >
                                <span className="truncate">{t(column.label)}</span>
                                {renderSortIcon(column.key as TProductSetOrderByKey)}
                              </button>
                            ) : (
                              t(column.label)
                            )}
                            <ColumnResizeHandle
                              minWidth={PRODUCT_SET_COLUMN_MIN_WIDTH}
                              onResize={(width) => setWidth(column.key, width)}
                            />
                          </th>
                        );
                      })}
                      {/* 不定宽：吃掉剩余宽度 */}
                      <th className={TH}>{t(`${I18N}.fields.actions`)}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((productSet) => {
                      const editable = hasProductPermission(productSet, PRODUCT_SET_SETTINGS_EDIT_PERMISSION_KEY);
                      const deletable = hasProductPermission(productSet, PRODUCT_SET_SETTINGS_DELETE_PERMISSION_KEY);
                      // 搜索时强制展开，命中的集内产品才看得到
                      const isExpanded = Boolean(normalizedSearch) || expandedIds.has(productSet.id);
                      const members = productSet.products;
                      const productSetHref = `/${workspaceSlug}/products/${productSet.id}/overview`;
                      return (
                        <Fragment key={productSet.id}>
                          <tr
                            // 展开时与子行读作一组，不画分隔线（透明边框仍占 1px，会在带底色的子行间露白缝）
                            className={cn("hover:bg-layer-1-hover", !isExpanded && "border-b border-subtle")}
                          >
                            <td className={`h-px p-0 ${COL_DIVIDER}`}>
                              <div className="flex h-full min-w-0 items-center pl-4">
                                <button
                                  type="button"
                                  onClick={() => toggleExpanded(productSet.id)}
                                  aria-expanded={isExpanded}
                                  aria-label={t(
                                    isExpanded ? "project_requirements.tree.collapse" : "project_requirements.tree.expand"
                                  )}
                                  className="grid size-[22px] shrink-0 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
                                >
                                  {isExpanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                                </button>
                                <Link
                                  to={productSetHref}
                                  className="group/link flex h-full min-w-0 flex-1 items-center gap-2 overflow-hidden py-3 pr-4 pl-2 text-primary"
                                >
                                  <ProductKindIcon isSet />
                                  <span className="truncate text-sm font-medium text-primary group-hover/link:underline">
                                    {productSet.name}
                                  </span>
                                  <span className="inline-flex h-5 shrink-0 items-center rounded-full bg-label-indigo-bg px-2 text-12 font-medium text-label-indigo-text">
                                    {t(`${I18N}.product_count`, { count: members.length })}
                                  </span>
                                </Link>
                              </div>
                            </td>
                            {visibleColumns.map((column) =>
                              NAVIGABLE_PRODUCT_SET_COLUMN_KEYS.has(column.key) ? (
                                <td key={column.key} className={`h-px p-0 ${COL_DIVIDER}`}>
                                  <Link
                                    to={productSetHref}
                                    className="flex h-full w-full min-w-0 items-center overflow-hidden px-4 py-3"
                                  >
                                    <div className={cn("min-w-0 flex-1", column.cellClassName)}>{column.render(productSet)}</div>
                                  </Link>
                                </td>
                              ) : (
                                <td key={column.key} className={`px-4 py-3 ${COL_DIVIDER} ${column.cellClassName}`}>
                                  {column.render(productSet)}
                                </td>
                              )
                            )}
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-4">
                                {editable && (
                                  <button type="button" className={TEXT_BUTTON} onClick={() => setAddTarget(productSet)}>
                                    {t(`${I18N}.members.add_title`)}
                                  </button>
                                )}
                                {editable && (
                                  <button type="button" className={TEXT_BUTTON} onClick={() => openProductSetModal(productSet)}>
                                    {t(`${I18N}.actions.edit`)}
                                  </button>
                                )}
                                {deletable && (
                                  <button
                                    type="button"
                                    className="text-13 font-medium text-danger-primary hover:underline"
                                    onClick={() => setSetToDelete(productSet)}
                                  >
                                    {t(`${I18N}.actions.delete`)}
                                  </button>
                                )}
                                {!editable && !deletable && <span className="text-tertiary">-</span>}
                              </div>
                            </td>
                          </tr>
                          {isExpanded && members.length === 0 && (
                            <tr className="border-b border-subtle bg-layer-1/40">
                              <td colSpan={columnCount} className="relative py-2.5 pr-4 pl-[75px] text-13 text-tertiary">
                                <ProductSetTreeGuide left={GUIDE_LEFT} isLast />
                                {t(`${I18N}.members.empty_title`)}
                              </td>
                            </tr>
                          )}
                          {isExpanded &&
                            members.map((member, index) => {
                              const isLast = index === members.length - 1;
                              const memberHref = `/${workspaceSlug}/products/${member.id}/overview`;
                              return (
                                <tr
                                  key={member.id}
                                  className={cn("bg-layer-1/40 hover:bg-layer-1-hover", isLast && "border-b border-subtle")}
                                >
                                  <td className={`relative h-px p-0 ${COL_DIVIDER}`}>
                                    <ProductSetTreeGuide left={GUIDE_LEFT} isLast={isLast} />
                                    <Link
                                      to={memberHref}
                                      className="group/link flex h-full w-full min-w-0 items-center gap-2 overflow-hidden py-2.5 pr-4 pl-[75px] text-primary"
                                    >
                                      <ProductKindIcon isSet={false} />
                                      <span className="truncate text-13 text-primary group-hover/link:underline">
                                        {member.name}
                                      </span>
                                    </Link>
                                  </td>
                                  {visibleColumns.map((column) =>
                                    NAVIGABLE_PRODUCT_SET_COLUMN_KEYS.has(column.key) ? (
                                      <td key={column.key} className={`h-px p-0 ${COL_DIVIDER}`}>
                                        <Link
                                          to={memberHref}
                                          className="flex h-full w-full min-w-0 items-center overflow-hidden px-4 py-2.5"
                                        >
                                          <div className={cn("min-w-0 flex-1", column.cellClassName)}>{column.render(member)}</div>
                                        </Link>
                                      </td>
                                    ) : (
                                      <td key={column.key} className={`px-4 py-2.5 ${COL_DIVIDER} ${column.cellClassName}`}>
                                        {column.render(member)}
                                      </td>
                                    )
                                  )}
                                  <td className="px-4 py-2.5">
                                    {editable ? (
                                      <button
                                        type="button"
                                        className="text-13 text-secondary hover:text-primary hover:underline"
                                        onClick={() => setPendingRemove({ setId: productSet.id, member })}
                                      >
                                        {t(`${I18N}.members.remove`)}
                                      </button>
                                    ) : (
                                      <span className="text-tertiary">-</span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                current={currentPage}
                pageSize={pageSize}
                total={filteredSets.length}
                summary={t(`${I18N}.total_with_products`, { sets: filteredSets.length, products: memberTotal })}
                onChange={(page, size) => {
                  setCurrentPage(page);
                  setPageSize(size);
                }}
              />
            </div>
          </ContentWrapper>
        )}
      </div>
      <ProductSetModal />
      <AddProductsModal
        isOpen={Boolean(addTarget)}
        productSetId={addTarget?.id ?? ""}
        productSetCode={addTarget?.code ?? ""}
        products={candidates}
        isSubmitting={memberActions.isMutating}
        handleClose={() => setAddTarget(null)}
        onSubmit={handleAdd}
      />
      <AlertModalCore
        isOpen={Boolean(pendingRemove)}
        handleClose={() => !memberActions.isMutating && setPendingRemove(null)}
        handleSubmit={handleRemove}
        isSubmitting={memberActions.isMutating}
        title={t(`${I18N}.members.remove_title`)}
        content={t(`${I18N}.members.remove_description`, { name: pendingRemove?.member.name ?? "" })}
        primaryButtonText={{ default: t(`${I18N}.members.remove`), loading: t(`${I18N}.members.removing`) }}
        secondaryButtonText={t("cancel")}
      />
      <AlertModalCore
        isOpen={Boolean(setToDelete)}
        handleClose={() => !isDeleting && setSetToDelete(null)}
        handleSubmit={() => void handleDelete()}
        isSubmitting={isDeleting}
        title={t(`${I18N}.delete.title`)}
        content={t(`${I18N}.delete.description`, { name: setToDelete?.name ?? "" })}
        primaryButtonText={{ default: t(`${I18N}.actions.delete`), loading: t(`${I18N}.delete.deleting`) }}
        secondaryButtonText={t("cancel")}
      />
    </div>
  );
});
