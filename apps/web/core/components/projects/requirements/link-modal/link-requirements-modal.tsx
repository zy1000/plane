/**
 * 「关联需求」弹窗：左栏产品列表，中间只列当前产品的候选需求，右栏已选。
 *
 * 候选池是当前用户看得见的全部产品下、尚未关联进本项目的需求（服务端 linkable_requirements_queryset）。
 * 一次只看一个产品，表头勾选只管这个产品 —— 不再有跨产品的全选，免得一下勾上一堆别的产品的需求、
 * 又因为列表太长看不到下面勾了什么。左栏每个产品带「已选 / 候选数」，右栏按产品汇总。
 * 已关联本项目的产品排在前面；勾了其他产品的需求，提交时服务端会把产品一并关联进本项目。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { CheckCircle2 } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { CloseIcon, SearchIcon } from "@plane/propel/icons";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TProduct, TRequirement } from "@plane/types";
import { EModalPosition, EModalWidth, Loader, ModalCore } from "@plane/ui";
import { buildProductSetTree, flattenProductSetTree } from "@/components/products/sets/product-set-tree";
import { ModuleTreeResizeHandle, useModuleTreeResize } from "@/components/qa/module-tree";
import { useRequirementTypes } from "@/hooks/store/use-requirement-types";
import { LinkRequirementsFilter } from "./link-requirements-filter";
import { LinkRequirementsProductList } from "./link-requirements-product-list";
import { LinkRequirementsProductPanel } from "./link-requirements-product-panel";
import type { TLinkGroupProduct } from "./link-requirements-product-panel";
import { LinkRequirementsSelectedRail } from "./link-requirements-selected-rail";
import type { TSelectedRailGroup } from "./link-requirements-selected-rail";
import { useLinkableRequirementGroups } from "./use-linkable-requirement-groups";

/** 弹窗只读产品的名称 / 编号 / 图标；产品集（is_set）也按这个形状传进来 */
export type TLinkModalProduct = Pick<TProduct, "id" | "name" | "identifier" | "logo_props"> & {
  short_name?: string | null;
  is_set?: boolean;
  /** 所属产品集 id：左栏按父子排 */
  product_set?: string | null;
};

type TProps = {
  isOpen: boolean;
  workspaceSlug: string;
  projectId: string;
  /** 来源：当前用户可见的产品，以及产品集（is_set）；左栏的名称、图标都从这里取 */
  products: TLinkModalProduct[];
  linkedProductIds: ReadonlySet<string>;
  handleClose: () => void;
  /** 返回后由调用方负责刷新列表与产品关联 */
  onSubmit: (requirementIds: string[]) => Promise<void>;
  /** 页脚「没找到想要的需求？创建需求」（无 project.requirement.create 权限时不传，隐藏入口） */
  onCreate?: () => void;
};

export const LinkRequirementsModal = (props: TProps) => {
  const { isOpen, workspaceSlug, projectId, products, linkedProductIds, handleClose: onClose, onSubmit, onCreate } =
    props;
  const { t } = useTranslation();
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [searchTerm, setSearchTerm] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<string | null>(null);
  /** 左栏选中的产品：中间只列它的需求 */
  const [activeProductId, setActiveProductId] = useState<string | null>(null);
  const [selected, setSelected] = useState<TRequirement[]>([]);
  /** 正在为表头勾选拉整个产品的行：那个产品的 id */
  const [selectingProductId, setSelectingProductId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { width: productListWidth, isResizing: isResizingProductList, startResize: startResizeProductList } =
    useModuleTreeResize({
      defaultWidth: 252,
      minWidth: 180,
      maxWidth: 420,
    });
  /**
   * 第几次打开。弹窗关掉并不卸载，表头勾选的请求可能在关掉之后才回来 ——
   * 对不上当前这一轮就丢掉，否则重开时会冒出上一轮没完成的勾选。
   */
  const sessionRef = useRef(0);

  // 防抖不走共享 hook：关闭时要能立刻清掉防抖值，否则重开会带着旧搜索词发请求
  useEffect(() => {
    const timeout = setTimeout(() => setDebouncedSearch(searchTerm.trim()), 400);
    return () => clearTimeout(timeout);
  }, [searchTerm]);

  const { facets, isFacetsLoading, facetsError, groups, loadGroup, fetchAll, reload } = useLinkableRequirementGroups({
    isOpen,
    workspaceSlug,
    projectId,
    search: debouncedSearch,
    requirementTypeId: typeFilter,
  });
  const { requirementTypes } = useRequirementTypes(isOpen ? workspaceSlug : undefined, "dev");

  const handleClose = useCallback(() => {
    sessionRef.current += 1;
    onClose();
    setSearchTerm("");
    setDebouncedSearch("");
    setTypeFilter(null);
    setActiveProductId(null);
    setSelected([]);
    setSelectingProductId(null);
  }, [onClose]);

  const productById = useMemo(() => new Map(products.map((product) => [product.id, product])), [products]);
  const toGroupProduct = useCallback(
    (productId: string): TLinkGroupProduct => {
      const product = productById.get(productId);
      return {
        id: productId,
        name: product?.name ?? "",
        shortName: product?.short_name ?? null,
        identifier: product?.identifier ?? "",
        logoProps: product?.logo_props ?? null,
        isSet: Boolean(product?.is_set),
        setId: product?.product_set ?? null,
      };
    },
    [productById]
  );

  /** 有候选的产品，顺序与服务端一致：已关联本项目的产品在前，再按开发编号 */
  const allGroupIds = useMemo(() => {
    const ids = Object.keys(facets?.by_product ?? {});
    const rank = (id: string) => (linkedProductIds.has(id) ? 0 : 1);
    return ids.sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (productById.get(a)?.identifier ?? "").localeCompare(productById.get(b)?.identifier ?? "", "zh-CN")
    );
  }, [facets, linkedProductIds, productById]);

  /** 每一段按父子排：产品集后面紧跟同一段里它的集内产品，其余产品照原顺序 */
  const toGroupTree = useCallback(
    (ids: string[]) =>
      buildProductSetTree(ids, {
        getId: (id) => id,
        isSet: (id) => Boolean(productById.get(id)?.is_set),
        getSetId: (id) => productById.get(id)?.product_set,
      }),
    [productById]
  );
  const linkedGroupTree = useMemo(
    () => toGroupTree(allGroupIds.filter((id) => linkedProductIds.has(id))),
    [allGroupIds, linkedProductIds, toGroupTree]
  );
  const otherGroupTree = useMemo(
    () => toGroupTree(allGroupIds.filter((id) => !linkedProductIds.has(id))),
    [allGroupIds, linkedProductIds, toGroupTree]
  );
  /** 左栏从上到下的顺序：默认选中第一个，右栏也按它排 */
  const displayOrder = useMemo(
    () => [...flattenProductSetTree(linkedGroupTree), ...flattenProductSetTree(otherGroupTree)].map(({ item }) => item),
    [linkedGroupTree, otherGroupTree]
  );

  /** 左栏名单一换（打开、改搜索词或类型）：当前产品还在就留着，否则落到第一个 */
  useEffect(() => {
    if (!facets) return;
    setActiveProductId((current) => (current && displayOrder.includes(current) ? current : (displayOrder[0] ?? null)));
  }, [displayOrder, facets]);

  // 名单还在换代时先不拉：当前产品可能在新结果里已经没有了
  useEffect(() => {
    if (isFacetsLoading || !activeProductId || groups[activeProductId]) return;
    void loadGroup(activeProductId);
  }, [activeProductId, groups, isFacetsLoading, loadGroup]);

  const selectedIds = useMemo(() => new Set(selected.map((row) => row.id)), [selected]);
  const selectedCountByProduct = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of selected) {
      if (row.product_id) counts.set(row.product_id, (counts.get(row.product_id) ?? 0) + 1);
    }
    return counts;
  }, [selected]);

  const toggleRow = (row: TRequirement) =>
    setSelected((current) =>
      current.some((item) => item.id === row.id) ? current.filter((item) => item.id !== row.id) : [...current, row]
    );
  /** 一个产品在当前搜索 / 类型下的全部候选：已经全选就只去掉这一批，否则补上没选的；筛选外已勾的不动 */
  const toggleRows = (rows: TRequirement[]) =>
    setSelected((current) => {
      const ids = new Set(current.map((item) => item.id));
      if (rows.length > 0 && rows.every((row) => ids.has(row.id))) {
        const drop = new Set(rows.map((row) => row.id));
        return current.filter((item) => !drop.has(item.id));
      }
      return [...current, ...rows.filter((row) => !ids.has(row.id))];
    });
  const removeProduct = (productId: string) =>
    setSelected((current) => current.filter((row) => row.product_id !== productId));

  /**
   * 有搜索词或类型筛选时，产品的候选条数是筛选后的，不能拿这个产品下全部已选去比 ——
   * 先选了 A、再搜到只剩同产品的 B，按产品计数会误判成「已全选」。这时只数已加载、
   * 且在当前结果中的已选行；没筛选时候选就是这个产品的全部候选，按产品计数是准的。
   */
  const hasRowFilter = Boolean(debouncedSearch || typeFilter);
  const selectedInGroup = (productId: string) =>
    hasRowFilter
      ? (groups[productId]?.rows.filter((row) => selectedIds.has(row.id)).length ?? 0)
      : (selectedCountByProduct.get(productId) ?? 0);

  const toggleProduct = async (productId: string) => {
    // 没筛选时本产品已全选：按产品去掉即可，不必再拉一遍
    if (!hasRowFilter && selectedInGroup(productId) >= (facets?.by_product[productId] ?? 0)) {
      removeProduct(productId);
      return;
    }
    const session = sessionRef.current;
    setSelectingProductId(productId);
    try {
      const rows = await fetchAll(productId);
      if (session !== sessionRef.current) return;
      toggleRows(rows);
    } catch {
      if (session !== sessionRef.current) return;
      setToast({ type: TOAST_TYPE.ERROR, title: t("error"), message: t("project_requirements.linkable.load_failed") });
    } finally {
      if (session === sessionRef.current) setSelectingProductId(null);
    }
  };

  /** 右栏按左栏顺序排；不在当前结果里的已选（换了搜索词）排在最后 */
  const railGroups = useMemo<TSelectedRailGroup[]>(() => {
    const byProduct = new Map<string, TRequirement[]>();
    for (const row of selected) {
      const key = row.product_id ?? "";
      byProduct.set(key, [...(byProduct.get(key) ?? []), row]);
    }
    const order = [...displayOrder, ...[...byProduct.keys()].filter((id) => !displayOrder.includes(id))];
    return order
      .filter((id) => byProduct.has(id))
      .map((id) => ({ product: toGroupProduct(id), isLinked: linkedProductIds.has(id), rows: byProduct.get(id) ?? [] }));
  }, [displayOrder, linkedProductIds, selected, toGroupProduct]);

  /** 提交时会被自动关联进本项目的产品：页脚点名 */
  const productsToLink = railGroups.filter((group) => !group.isLinked);
  const firstToLinkName = productsToLink[0] ? productsToLink[0].product.name || productsToLink[0].product.identifier : "";

  const handleSubmit = async () => {
    if (!selected.length) return;
    setIsSubmitting(true);
    try {
      await onSubmit(selected.map((row) => row.id));
      handleClose();
    } catch (error) {
      const payload = error as { error?: string } | null;
      setToast({
        type: TOAST_TYPE.ERROR,
        title: t("error"),
        message: payload?.error ?? t("project_requirements.toast.failed"),
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const typeFilterGroups = useMemo(
    () => [
      {
        key: "types",
        options: requirementTypes
          .filter((requirementType) => requirementType.is_active)
          .map((requirementType) => ({ id: requirementType.id, label: requirementType.name })),
      },
    ],
    [requirementTypes]
  );
  const typeNames = useMemo(
    () => new Map(requirementTypes.map((requirementType) => [requirementType.id, requirementType.name])),
    [requirementTypes]
  );

  const renderBody = () => {
    if (isFacetsLoading && !facets) {
      return (
        <Loader className="space-y-2 px-5 pt-3">
          {Array.from({ length: 6 }, (_, index) => (
            <Loader.Item key={index} height="52px" />
          ))}
        </Loader>
      );
    }
    if (facetsError) {
      return (
        <div className="flex h-full min-h-64 flex-col items-center justify-center gap-3 text-13 text-secondary">
          {t("project_requirements.linkable.load_failed")}
          <Button variant="secondary" size="sm" onClick={reload}>
            {t("retry")}
          </Button>
        </div>
      );
    }
    if (allGroupIds.length === 0) {
      if (hasRowFilter) {
        return (
          <div className="flex h-full min-h-64 items-center justify-center text-14 text-tertiary">
            {t("project_requirements.linkable.filtered_empty")}
          </div>
        );
      }
      return (
        <div className="flex h-full min-h-64 flex-col items-center justify-center px-6 pb-12 text-center">
          <div className="grid size-16 place-items-center rounded-2xl border border-subtle bg-layer-1 text-placeholder">
            <CheckCircle2 className="size-7.5" strokeWidth={1.5} />
          </div>
          <p className="mt-5 text-16 font-semibold text-primary">{t("project_requirements.linkable.empty_title")}</p>
          <p className="mt-2 max-w-md text-14 leading-6 text-tertiary">
            {t("project_requirements.linkable.empty_description")}
          </p>
          {onCreate && (
            <Button
              variant="primary"
              size="lg"
              className="mt-5"
              onClick={() => {
                handleClose();
                onCreate();
              }}
            >
              {t("project_requirements.create")}
            </Button>
          )}
        </div>
      );
    }
    return (
      <div
        style={{ "--link-req-sidebar-width": `${productListWidth}px` } as CSSProperties}
        className="grid h-full min-h-0 grid-rows-[9rem_minmax(0,1fr)] md:grid-cols-[var(--link-req-sidebar-width)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)]"
      >
        <div className="relative grid min-h-0">
          <LinkRequirementsProductList
            linkedTree={linkedGroupTree}
            otherTree={otherGroupTree}
            getProduct={toGroupProduct}
            getTotal={(productId) => facets?.by_product[productId] ?? 0}
            getSelected={selectedInGroup}
            activeProductId={activeProductId}
            onSelect={setActiveProductId}
          />
          <ModuleTreeResizeHandle
            onMouseDown={startResizeProductList}
            isResizing={isResizingProductList}
            className="hidden md:block"
          />
        </div>
        {activeProductId && (
          <LinkRequirementsProductPanel
            key={activeProductId}
            product={toGroupProduct(activeProductId)}
            isLinked={linkedProductIds.has(activeProductId)}
            total={facets?.by_product[activeProductId] ?? 0}
            selectedCount={selectedInGroup(activeProductId)}
            isSelecting={selectingProductId === activeProductId}
            state={groups[activeProductId]}
            selectedIds={selectedIds}
            typeNames={typeNames}
            onToggleAll={() => void toggleProduct(activeProductId)}
            onToggleRow={toggleRow}
            // 首屏失败重拉第一页；翻页失败接着已加载的页往下拉
            onLoadMore={() =>
              void loadGroup(activeProductId, { more: (groups[activeProductId]?.rows.length ?? 0) > 0 })
            }
          />
        )}
      </div>
    );
  };

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={handleClose}
      position={EModalPosition.CENTER}
      width={EModalWidth.XXXXL}
      className="rounded-2xl sm:max-w-[77rem]"
      initialFocus={searchInputRef}
    >
      <div className="flex h-[min(90vh,50.75rem)] min-h-0 flex-col">
        <div className="flex h-15 shrink-0 items-center gap-4 border-b border-subtle pr-4.5 pl-6">
          <h2 className="text-18 font-semibold text-primary">{t("project_requirements.linkable.title")}</h2>
          <button
            type="button"
            onClick={handleClose}
            aria-label={t("close")}
            className="ml-auto grid size-8 shrink-0 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
          >
            <CloseIcon className="size-4" />
          </button>
        </div>

        {/* 宽屏：左（产品 + 需求）右（已选）；窄屏已选栏落到下方 */}
        <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_12rem] lg:grid-cols-[minmax(0,1fr)_18.75rem] lg:grid-rows-[minmax(0,1fr)]">
          <section className="flex min-h-0 min-w-0 flex-col">
            <div className="flex h-16 shrink-0 items-center gap-2.5 border-b border-subtle px-5">
              <label className="flex h-10 w-full items-center gap-2 rounded-[10px] border border-subtle-1 bg-surface-1 px-3.5 focus-within:border-accent-strong sm:w-72">
                <SearchIcon className="size-4 shrink-0 text-placeholder" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchTerm}
                  onChange={(event) => setSearchTerm(event.target.value)}
                  placeholder={t("project_requirements.linkable.search_placeholder")}
                  className="min-w-0 flex-1 bg-transparent text-14 text-primary outline-none placeholder:text-placeholder"
                />
                {searchTerm && (
                  <button
                    type="button"
                    aria-label={t("project_products.search_clear")}
                    onClick={() => setSearchTerm("")}
                    className="grid size-5 shrink-0 place-items-center rounded text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
                  >
                    <CloseIcon className="size-3.5" />
                  </button>
                )}
              </label>
              <LinkRequirementsFilter
                label={t("project_requirements.linkable.type_filter")}
                allLabel={t("project_requirements.linkable.all_types")}
                value={typeFilter}
                groups={typeFilterGroups}
                searchPlaceholder={t("project_requirements.linkable.search_types")}
                onChange={setTypeFilter}
              />
              {facets && (
                <span className="ml-auto text-13 whitespace-nowrap text-tertiary">
                  {hasRowFilter
                    ? t("project_requirements.linkable.matched_count", {
                        count: facets.total,
                        products: allGroupIds.length,
                      })
                    : t("project_requirements.linkable.total_count", { count: facets.total })}
                </span>
              )}
            </div>
            <div className="min-h-0 flex-1">{renderBody()}</div>
          </section>

          <LinkRequirementsSelectedRail
            groups={railGroups}
            count={selected.length}
            onRemove={(requirementId) => setSelected((current) => current.filter((row) => row.id !== requirementId))}
            onRemoveGroup={removeProduct}
            onClear={() => setSelected([])}
          />
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-subtle px-6 py-3.5">
          {onCreate && (
            <div className="flex min-w-0 items-center gap-2 text-13 text-tertiary">
              <span>{t("project_requirements.linkable.not_found")}</span>
              <button
                type="button"
                onClick={() => {
                  handleClose();
                  onCreate();
                }}
                className="font-medium text-accent-primary hover:text-accent-secondary"
              >
                {t("project_requirements.create")}
              </button>
            </div>
          )}
          <div className="ml-auto flex min-w-0 items-center gap-2.5">
            {selected.length > 0 && (
              <span className="truncate text-13 text-secondary">
                {t("project_requirements.linkable.summary", { count: selected.length })}
                {productsToLink.length > 0 && (
                  <span className="font-medium text-warning-primary">
                    {productsToLink.length === 1
                      ? t("project_requirements.linkable.summary_link_one", { product: firstToLinkName })
                      : t("project_requirements.linkable.summary_link_many", {
                          product: firstToLinkName,
                          count: productsToLink.length,
                        })}
                  </span>
                )}
              </span>
            )}
            <Button variant="secondary" size="lg" onClick={handleClose}>
              {t("cancel")}
            </Button>
            <Button
              variant="primary"
              size="lg"
              loading={isSubmitting}
              disabled={!selected.length || isSubmitting || selectingProductId !== null}
              onClick={() => void handleSubmit()}
            >
              {selected.length > 0
                ? t("project_requirements.linkable.submit_count", { count: selected.length })
                : t("project_requirements.linkable.submit")}
            </Button>
          </div>
        </div>
      </div>
    </ModalCore>
  );
};
