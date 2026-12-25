import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { ChevronDown, ChevronRight, Search } from "lucide-react";
import { PaginationBar } from "@/components/common/pagination-bar";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { CloseIcon } from "@plane/propel/icons";
import { Tooltip } from "@plane/propel/tooltip";
import type { TProduct } from "@plane/types";
import { Checkbox, EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import { ProjectProductsCodeFilter } from "@/components/projects/products/project-products-code-filter";
import { ProductKindIcon } from "./product-set-tree";

const I18N = "workspace_product_sets.members";
/** 窄屏（< sm，弹窗占满宽度）不出项目代号列，否则名称列会被挤没 */
const ROW_GRID =
  "grid grid-cols-[20px_minmax(14rem,1.6fr)_136px_112px] sm:grid-cols-[20px_minmax(16rem,1.8fr)_minmax(8rem,0.9fr)_112px_136px] items-center gap-3 px-6";
/** 工作区的产品可能有几千个，候选分页列出，靠搜索缩小范围 */
const DEFAULT_PAGE_SIZE = 20;

type TProps = {
  isOpen: boolean;
  productSetId: string;
  /** 产品集的项目代号：默认只列出代号相同的产品，清除筛选可加入其他代号的产品 */
  productSetCode: string;
  /** 工作区里当前用户可见的全部产品（不含产品集） */
  products: TProduct[];
  isSubmitting: boolean;
  handleClose: () => void;
  onSubmit: (productIds: string[]) => void;
  /** 标题旁的标记：从别处（如项目产品页）打开时说明加到哪个产品集 */
  headerContext?: ReactNode;
  /** 页脚「已选」后面的一句：加入之外还会顺带做什么 */
  footerNote?: ReactNode;
  /** 仅勾选了「本产品集未关联产品」时的页脚说明（无需重新加入产品集，仅补建项目关联） */
  existingSetFooterNote?: ReactNode;
  /**
   * 当前项目已关联的产品 id 集合（仅从项目「产品」页打开时传入）：
   * 1. 把「已在本产品集中、但尚未关联到本项目」的产品单独列在第一段（不受代号筛选隐藏），允许直接勾选关联回本项目；
   * 2. 「未加入产品集」中已单独关联本项目的产品标注「本项目已关联」；
   * 3. 下方「已属于其他产品集」的分组头与成员行同步标出本项目已关联情况，与项目列表计数对齐。
   */
  linkedProductIds?: ReadonlySet<string>;
};

/**
 * 产品集「添加产品」：上段是可勾选的产品（项目入口下先列「本产品集未关联产品」，再列「未加入产品集」分页）；
 * 下段「已属于其他产品集」按产品集分组挂着（一个产品只能属于一个产品集，不能勾），组默认收起。
 */
const SectionLabel = ({
  label,
  count,
  note,
  highlight = false,
}: {
  label: string;
  count: number;
  note?: string;
  highlight?: boolean;
}) => (
  <div
    className={cn(
      "flex h-8.5 items-center gap-1.5 px-6 pt-1.5 text-12",
      highlight ? "bg-accent-primary/[0.03] font-semibold text-accent-strong" : "font-medium text-tertiary"
    )}
  >
    <span>{label}</span>
    <span className="font-normal text-placeholder tabular-nums">· {count}</span>
    {note && <span className="ml-1.5 border-l border-subtle pl-2 font-normal text-placeholder">{note}</span>}
  </div>
);

export function AddProductsModal({
  isOpen,
  productSetId,
  productSetCode,
  products,
  isSubmitting,
  handleClose,
  onSubmit,
  headerContext,
  footerNote,
  existingSetFooterNote,
  linkedProductIds,
}: TProps) {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const setCode = productSetCode.trim();
  const [codeFilter, setCodeFilter] = useState<string | null>(setCode || null);

  useEffect(() => {
    if (!isOpen) return;
    setSearchQuery("");
    setSelectedIds([]);
    setCodeFilter(setCode || null);
  }, [isOpen, setCode]);

  useEffect(() => {
    setCurrentPage(1);
  }, [isOpen, searchQuery, codeFilter]);

  const query = searchQuery.trim().toLocaleLowerCase();
  /**
   * 候选池（代号筛选的计数口径）：
   * - 产品管理入口：排除已属于本产品集的产品；
   * - 项目产品入口：只排除「已在本产品集中且已关联本项目」的产品，保留未关联本项目的本集成员供找回。
   */
  const pool = useMemo(
    () =>
      products.filter((product) =>
        linkedProductIds
          ? !(product.product_set === productSetId && linkedProductIds.has(product.id))
          : product.product_set !== productSetId
      ),
    [linkedProductIds, products, productSetId]
  );
  const codeCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const product of pool) {
      const code = (product.code ?? "").trim();
      if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    return counts;
  }, [pool]);
  const matched = useMemo(
    () =>
      pool
        .filter((product) => codeFilter === null || (product.code ?? "").trim() === codeFilter)
        .filter(
          (product) =>
            !query ||
            [product.name, product.short_name ?? "", product.identifier].some((text) =>
              text.toLocaleLowerCase().includes(query)
            )
        ),
    [pool, codeFilter, query]
  );
  /**
   * 项目入口下：已在本产品集中、但尚未关联到本项目的产品。
   * 它们已经是本集正式成员（含跨项目代号成员），不受项目代号筛选隐藏，仅受搜索关键字过滤，保证与列表页计数始终一致。
   */
  const inThisSetUnlinkedAll = useMemo(
    () =>
      linkedProductIds
        ? products.filter((product) => product.product_set === productSetId && !linkedProductIds.has(product.id))
        : [],
    [linkedProductIds, products, productSetId]
  );
  const inThisSetUnlinkedIdSet = useMemo(
    () => new Set(inThisSetUnlinkedAll.map((product) => product.id)),
    [inThisSetUnlinkedAll]
  );
  const inThisSetUnlinked = useMemo(
    () =>
      inThisSetUnlinkedAll.filter(
        (product) =>
          !query ||
          [product.name, product.short_name ?? "", product.identifier].some((text) =>
            text.toLocaleLowerCase().includes(query)
          )
      ),
    [inThisSetUnlinkedAll, query]
  );
  /**
   * 搜索命中「已在当前产品集中（项目入口下且已关联本项目）」的产品：
   * 默认未搜索时不展示（不占首屏版面）；输入搜索词且命中时只读勾选展示，避免误报「没有可添加的产品」。
   */
  const inThisSetAlreadyAdded = useMemo(
    () =>
      query
        ? products.filter(
            (product) =>
              product.product_set === productSetId &&
              (!linkedProductIds || linkedProductIds.has(product.id)) &&
              [product.name, product.short_name ?? "", product.identifier].some((text) =>
                text.toLocaleLowerCase().includes(query)
              )
          )
        : [],
    [linkedProductIds, products, productSetId, query]
  );
  const candidates = useMemo(() => matched.filter((product) => !product.product_set), [matched]);
  /** 已属于其他产品集的，按产品集分组（组名取产品上带的 product_set_detail） */
  const takenGroups = useMemo(() => {
    const groups = new Map<string, { id: string; name: string; identifier: string; products: TProduct[] }>();
    for (const product of matched) {
      if (!product.product_set || product.product_set === productSetId) continue;
      const group = groups.get(product.product_set) ?? {
        id: product.product_set,
        name: product.product_set_detail?.name ?? "",
        identifier: product.product_set_detail?.identifier ?? "",
        products: [],
      };
      group.products.push(product);
      groups.set(product.product_set, group);
    }
    return [...groups.values()];
  }, [matched, productSetId]);
  const takenCount = takenGroups.reduce((sum, group) => sum + group.products.length, 0);
  const [expandedSetIds, setExpandedSetIds] = useState<Set<string>>(() => new Set());
  const toggleSet = (id: string) =>
    setExpandedSetIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const pageRows = candidates.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const selectableOnScreen = useMemo(() => [...inThisSetUnlinked, ...pageRows], [inThisSetUnlinked, pageRows]);

  const toggle = (productId: string) =>
    setSelectedIds((current) =>
      current.includes(productId) ? current.filter((id) => id !== productId) : [...current, productId]
    );
  /** 表头勾选框只管当前屏可勾选项：别的页、被搜索 / 代号筛掉的已选项不动 */
  const pageSelectedCount = selectableOnScreen.filter((product) => selectedIds.includes(product.id)).length;
  const isPageAllSelected = selectableOnScreen.length > 0 && pageSelectedCount === selectableOnScreen.length;
  const togglePage = () => {
    const pageIds = selectableOnScreen.map((product) => product.id);
    setSelectedIds((current) =>
      isPageAllSelected
        ? current.filter((id) => !pageIds.includes(id))
        : [...current, ...pageIds.filter((id) => !current.includes(id))]
    );
  };

  const isOnlyExistingInSet =
    Boolean(linkedProductIds) &&
    selectedIds.length > 0 &&
    selectedIds.every((id) => inThisSetUnlinkedIdSet.has(id));

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={() => !isSubmitting && handleClose()}
      position={EModalPosition.TOP}
      width={EModalWidth.VXL}
      className="sm:max-w-[66rem]"
    >
      <div className="flex max-h-[min(80vh,40rem)] min-h-0 flex-col">
        <div className="flex h-16 shrink-0 items-center gap-3 pr-4 pl-6">
          <h2 className="shrink-0 text-16 font-semibold text-primary">{t(`${I18N}.add_title`)}</h2>
          {headerContext}
          <span className="flex-1" />
          <button
            type="button"
            onClick={handleClose}
            className="grid size-8 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
            aria-label={t("close")}
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2 px-6 pb-3">
          <label className="flex h-9 min-w-48 flex-1 items-center gap-2 rounded-lg border border-subtle-1 bg-surface-1 px-3 focus-within:border-accent-strong">
            <Search className="size-4 shrink-0 text-placeholder" />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={t(`${I18N}.search_placeholder`)}
              className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
            />
          </label>
          <ProjectProductsCodeFilter
            compact
            value={codeFilter}
            currentCode={setCode}
            currentLabel={t("project_products.code_filter.current_product_set")}
            codeCounts={codeCounts}
            totalCount={pool.length}
            onChange={setCodeFilter}
          />
        </div>
        <div className="vertical-scrollbar horizontal-scrollbar scrollbar-sm min-h-40 flex-1 overflow-auto">
          <div className="min-w-[36rem] sm:min-w-[47rem]">
            <div
              className={cn(
                ROW_GRID,
                "sticky top-0 z-[1] h-10 border-y border-subtle bg-layer-1 text-13 font-medium text-secondary"
              )}
            >
              {selectableOnScreen.length > 0 ? (
                <Checkbox
                  checked={isPageAllSelected}
                  indeterminate={pageSelectedCount > 0 && !isPageAllSelected}
                  onChange={togglePage}
                  aria-label={t(`${I18N}.select_page`)}
                />
              ) : (
                <span />
              )}
              <span>{t(`${I18N}.product`)}</span>
              <span>{t("workspace_products.fields.short_name")}</span>
              <span>{t(`${I18N}.identifier`)}</span>
              <span className="hidden sm:block">{t("workspace_product_sets.fields.code")}</span>
            </div>
            {inThisSetUnlinked.length === 0 &&
            candidates.length === 0 &&
            takenCount === 0 &&
            inThisSetAlreadyAdded.length === 0 ? (
            codeFilter !== null && !query ? (
              <div className="flex flex-col items-center gap-3 py-12">
                <p className="text-13 text-tertiary">{t(`${I18N}.no_candidates_in_code`, { code: codeFilter })}</p>
                {pool.length > 0 && (
                  <Button variant="secondary" size="lg" type="button" onClick={() => setCodeFilter(null)}>
                    {t("project_products.code_filter.show_all")}
                  </Button>
                )}
              </div>
            ) : (
              <p className="py-12 text-center text-13 text-tertiary">{t(`${I18N}.no_candidates`)}</p>
            )
          ) : (
            <>
              {inThisSetUnlinked.length > 0 && (
                <>
                  <SectionLabel
                    label={t("project_products.sets.group_in_this_set_unlinked")}
                    count={inThisSetUnlinked.length}
                    highlight
                  />
                  {inThisSetUnlinked.map((product) => {
                    const prodCode = (product.code ?? "").trim();
                    const isCrossCode = Boolean(setCode && prodCode && prodCode !== setCode);
                    return (
                      <label
                        key={product.id}
                        className={cn(
                          ROW_GRID,
                          "min-h-12 cursor-pointer border-b border-subtle py-2 text-14 text-primary",
                          selectedIds.includes(product.id)
                            ? "bg-accent-primary/5 hover:bg-accent-primary/10"
                            : "hover:bg-layer-1-hover"
                        )}
                      >
                        <Checkbox checked={selectedIds.includes(product.id)} onChange={() => toggle(product.id)} />
                        <span className="flex min-w-0 items-center gap-2">
                          <ProductKindIcon isSet={false} />
                          <span className="line-clamp-2 leading-snug font-medium break-words" title={product.name}>
                            {product.name}
                          </span>
                          <span className="shrink-0 rounded bg-accent-subtle px-1.5 py-0.5 text-11 font-medium whitespace-nowrap text-accent-primary">
                            {t("project_products.sets.badge_in_this_set")}
                          </span>
                        </span>
                        <span
                          className="line-clamp-2 text-13 leading-snug break-words text-secondary"
                          title={product.short_name ?? undefined}
                        >
                          {product.short_name || "-"}
                        </span>
                        <span className="truncate font-mono text-12 text-secondary">{product.identifier}</span>
                        <span className="hidden truncate text-13 text-secondary sm:block">
                          {isCrossCode ? (
                            <Tooltip tooltipContent={t("project_products.sets.cross_code_in_set_hint")}>
                              <span className="inline-flex h-5 max-w-full items-center truncate rounded border border-warning-subtle bg-warning-subtle px-1.5 text-11 font-medium text-warning-primary">
                                {prodCode}
                              </span>
                            </Tooltip>
                          ) : (
                            product.code
                          )}
                        </span>
                      </label>
                    );
                  })}
                </>
              )}
              {candidates.length > 0 && (
                <>
                  {/* 只有上/下还挂着其他分段时才需要分段标题，否则表头已经说清楚了 */}
                  {(inThisSetUnlinked.length > 0 ||
                    takenGroups.length > 0 ||
                    inThisSetAlreadyAdded.length > 0) && (
                    <SectionLabel label={t(`${I18N}.group_available`)} count={candidates.length} />
                  )}
                  {pageRows.map((product) => {
                    const isStandaloneLinked = linkedProductIds?.has(product.id) ?? false;
                    return (
                      <label
                        key={product.id}
                        className={cn(
                          ROW_GRID,
                          "min-h-12 cursor-pointer border-b border-subtle py-2 text-14 text-primary",
                          selectedIds.includes(product.id)
                            ? "bg-accent-primary/5 hover:bg-accent-primary/10"
                            : "hover:bg-layer-1-hover"
                        )}
                      >
                        <Checkbox checked={selectedIds.includes(product.id)} onChange={() => toggle(product.id)} />
                        <span className="flex min-w-0 items-center gap-2">
                          <ProductKindIcon isSet={false} />
                          <span className="line-clamp-2 leading-snug font-medium break-words" title={product.name}>
                            {product.name}
                          </span>
                          {isStandaloneLinked && (
                            <span className="shrink-0 rounded bg-layer-2 px-1.5 py-0.5 text-11 font-medium whitespace-nowrap text-secondary">
                              {t("project_products.sets.badge_linked_to_project")}
                            </span>
                          )}
                        </span>
                        <span
                          className="line-clamp-2 text-13 leading-snug break-words text-secondary"
                          title={product.short_name ?? undefined}
                        >
                          {product.short_name || "-"}
                        </span>
                        <span className="truncate font-mono text-12 text-secondary">{product.identifier}</span>
                        <span className="hidden truncate text-13 text-secondary sm:block">{product.code}</span>
                      </label>
                    );
                  })}
                </>
              )}
              {inThisSetAlreadyAdded.length > 0 && (
                <>
                  <SectionLabel
                    label={t(`${I18N}.group_already_in_this_set`)}
                    count={inThisSetAlreadyAdded.length}
                  />
                  {inThisSetAlreadyAdded.map((product) => (
                    <div
                      key={product.id}
                      className={cn(
                        ROW_GRID,
                        "min-h-11 border-b border-subtle bg-layer-1/35 py-1.5 text-13 text-tertiary"
                      )}
                    >
                      <Checkbox checked disabled />
                      <span className="flex min-w-0 items-center gap-2">
                        <ProductKindIcon isSet={false} muted />
                        <span className="truncate font-medium" title={product.name}>
                          {product.name}
                        </span>
                        {linkedProductIds && (
                          <span className="shrink-0 rounded bg-layer-2 px-1.5 py-0.5 text-11 font-medium whitespace-nowrap text-secondary">
                            {t("project_products.sets.badge_linked_to_project")}
                          </span>
                        )}
                      </span>
                      <span className="truncate text-12" title={product.short_name ?? undefined}>
                        {product.short_name || "-"}
                      </span>
                      <span className="truncate font-mono text-12">{product.identifier}</span>
                      <span className="hidden truncate text-12 sm:block">{product.code}</span>
                    </div>
                  ))}
                </>
              )}
              {takenGroups.length > 0 && (
                <>
                  <SectionLabel
                    label={t(`${I18N}.group_taken`)}
                    count={takenCount}
                    note={t(`${I18N}.group_taken_rule`)}
                  />
                  {takenGroups.map((group) => {
                    const isExpanded = Boolean(query) || expandedSetIds.has(group.id);
                    const linkedInGroupCount = linkedProductIds
                      ? group.products.filter((product) => linkedProductIds.has(product.id)).length
                      : 0;
                    const isOnlyExistingInSet =
    Boolean(linkedProductIds) &&
    selectedIds.length > 0 &&
    selectedIds.every((id) => inThisSetUnlinkedIdSet.has(id));

  return (
                      <div key={group.id}>
                        <button
                          type="button"
                          onClick={() => toggleSet(group.id)}
                          aria-expanded={isExpanded}
                          className="flex h-11 w-full items-center gap-2 px-6 text-left text-13 hover:bg-layer-1-hover"
                        >
                          <span className="grid size-5 shrink-0 place-items-center text-tertiary">
                            {isExpanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                          </span>
                          <ProductKindIcon isSet />
                          <span className="truncate font-medium text-primary">{group.name}</span>
                          <span className="shrink-0 text-12 text-tertiary tabular-nums">
                            {linkedProductIds
                              ? t("project_products.sets.taken_group_meta", {
                                  identifier: group.identifier,
                                  total: group.products.length,
                                  linked: linkedInGroupCount,
                                })
                              : `${group.identifier} · ${group.products.length}`}
                          </span>
                        </button>
                        {isExpanded && (
                          <div className="mb-1 ml-[33px] border-l border-subtle-1">
                            {group.products.map((product) => {
                              const isLinkedToProject = linkedProductIds?.has(product.id) ?? false;
                              const isOnlyExistingInSet =
    Boolean(linkedProductIds) &&
    selectedIds.length > 0 &&
    selectedIds.every((id) => inThisSetUnlinkedIdSet.has(id));

  return (
                                <div
                                  key={product.id}
                                  className="grid min-h-9 grid-cols-[minmax(14rem,1.6fr)_136px_112px] sm:grid-cols-[minmax(16rem,1.8fr)_minmax(8rem,0.9fr)_112px_136px] items-center gap-3 py-1.5 pr-6 pl-3 text-13 text-tertiary"
                                >
                                  <span className="flex min-w-0 items-center gap-2">
                                    <ProductKindIcon isSet={false} muted />
                                    <span className="truncate" title={product.name}>
                                      {product.name}
                                    </span>
                                    {linkedProductIds && (
                                      <span
                                        className={cn(
                                          "shrink-0 rounded px-1.5 py-0.5 text-11 font-medium whitespace-nowrap",
                                          isLinkedToProject
                                            ? "bg-layer-2 text-secondary"
                                            : "border border-subtle bg-layer-1 text-tertiary"
                                        )}
                                      >
                                        {t(
                                          isLinkedToProject
                                            ? "project_products.sets.badge_linked_to_project"
                                            : "project_products.sets.badge_unlinked_to_project"
                                        )}
                                      </span>
                                    )}
                                  </span>
                                  <span className="truncate text-12" title={product.short_name ?? undefined}>
                                    {product.short_name || "-"}
                                  </span>
                                  <span className="truncate font-mono text-12">{product.identifier}</span>
                                  <span className="hidden truncate text-12 sm:block">{product.code}</span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </>
              )}
            </>
          )}
          </div>
        </div>
        <PaginationBar
          current={currentPage}
          pageSize={pageSize}
          total={candidates.length}
          onChange={(page, size) => {
            setCurrentPage(page);
            if (size !== pageSize) setPageSize(size);
          }}
          className="px-6"
        />
        <div className="flex shrink-0 items-center gap-2.5 border-t border-subtle px-6 py-4">
          <span className="shrink-0 text-13 font-medium text-primary">
            {t(`${I18N}.selected`, { count: selectedIds.length })}
          </span>
          {isOnlyExistingInSet && existingSetFooterNote ? existingSetFooterNote : footerNote}
          <span className="flex-1" />
          <Button variant="secondary" size="lg" type="button" onClick={handleClose} disabled={isSubmitting}>
            {t("cancel")}
          </Button>
          <Button
            variant="primary"
            size="lg"
            type="button"
            loading={isSubmitting}
            disabled={selectedIds.length === 0}
            onClick={() => onSubmit(selectedIds)}
          >
            {selectedIds.length > 0
              ? isOnlyExistingInSet
                ? t("project_products.sets.link_count", { count: selectedIds.length })
                : t(`${I18N}.add_count`, { count: selectedIds.length })
              : t(`${I18N}.add`)}
          </Button>
        </div>
      </div>
    </ModalCore>
  );
}
