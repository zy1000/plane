import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Pagination } from "antd";
import { ChevronDown, ChevronRight, Search } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { CloseIcon } from "@plane/propel/icons";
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
const PAGE_SIZE = 20;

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
};

/**
 * 产品集「添加产品」：上段是没加入任何产品集的产品（可勾、分页）；下段「已属于其他产品集」
 * 按产品集分组挂着（一个产品只能属于一个产品集，不能勾），组默认收起。
 */
const SectionLabel = ({ label, count }: { label: string; count: number }) => (
  <div className="flex h-8 items-center gap-1.5 px-6 pt-2 text-12 font-medium text-tertiary">
    {label}
    <span className="font-normal text-placeholder tabular-nums">· {count}</span>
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
}: TProps) {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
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
  /** 本产品集以外的产品：代号筛选的计数口径 */
  const pool = useMemo(
    () => products.filter((product) => product.product_set !== productSetId),
    [products, productSetId]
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
  const candidates = useMemo(() => matched.filter((product) => !product.product_set), [matched]);
  /** 已属于其他产品集的，按产品集分组（组名取产品上带的 product_set_detail） */
  const takenGroups = useMemo(() => {
    const groups = new Map<string, { id: string; name: string; identifier: string; products: TProduct[] }>();
    for (const product of matched) {
      if (!product.product_set) continue;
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
  }, [matched]);
  const takenCount = takenGroups.reduce((sum, group) => sum + group.products.length, 0);
  const [expandedSetIds, setExpandedSetIds] = useState<Set<string>>(() => new Set());
  const toggleSet = (id: string) =>
    setExpandedSetIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const pageRows = candidates.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const toggle = (productId: string) =>
    setSelectedIds((current) =>
      current.includes(productId) ? current.filter((id) => id !== productId) : [...current, productId]
    );
  /** 表头勾选框只管当前页：别的页、被搜索 / 代号筛掉的已选项不动 */
  const pageSelectedCount = pageRows.filter((product) => selectedIds.includes(product.id)).length;
  const isPageAllSelected = pageRows.length > 0 && pageSelectedCount === pageRows.length;
  const togglePage = () => {
    const pageIds = pageRows.map((product) => product.id);
    setSelectedIds((current) =>
      isPageAllSelected
        ? current.filter((id) => !pageIds.includes(id))
        : [...current, ...pageIds.filter((id) => !current.includes(id))]
    );
  };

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
              {pageRows.length > 0 ? (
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
            {candidates.length === 0 && takenCount === 0 ? (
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
              {candidates.length > 0 && (
                <>
                  {/* 只有下面还挂着「已属于其他产品集」时才需要分段标题，否则表头已经说清楚了 */}
                  {takenGroups.length > 0 && (
                    <SectionLabel label={t(`${I18N}.group_available`)} count={candidates.length} />
                  )}
                  {pageRows.map((product) => (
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
                      <span className="flex min-w-0 items-center gap-2.5">
                        <ProductKindIcon isSet={false} />
                        <span className="line-clamp-2 leading-snug font-medium break-words" title={product.name}>
                          {product.name}
                        </span>
                      </span>
                      <span className="line-clamp-2 text-13 leading-snug break-words text-secondary" title={product.short_name ?? undefined}>
                        {product.short_name || "-"}
                      </span>
                      <span className="truncate font-mono text-12 text-secondary">{product.identifier}</span>
                      <span className="hidden truncate text-13 text-secondary sm:block">{product.code}</span>
                    </label>
                  ))}
                </>
              )}
              {takenGroups.length > 0 && (
                <>
                  <SectionLabel label={t(`${I18N}.group_taken`)} count={takenCount} />
                  {takenGroups.map((group) => {
                    const isExpanded = Boolean(query) || expandedSetIds.has(group.id);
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
                          <span className="shrink-0 text-12 text-tertiary">
                            {group.identifier} · {group.products.length}
                          </span>
                        </button>
                        {isExpanded && (
                          <div className="mb-1 ml-[33px] border-l border-subtle-1">
                            {group.products.map((product) => (
                              <div
                                key={product.id}
                                className="grid min-h-9 grid-cols-[minmax(14rem,1.6fr)_136px_112px] sm:grid-cols-[minmax(16rem,1.8fr)_minmax(8rem,0.9fr)_112px_136px] items-center gap-3 py-1.5 pr-6 pl-3 text-13 text-tertiary"
                              >
                                <span className="flex min-w-0 items-center gap-2.5">
                                  <ProductKindIcon isSet={false} muted />
                                  <span className="truncate" title={product.name}>
                                    {product.name}
                                  </span>
                                </span>
                                <span className="truncate text-12" title={product.short_name ?? undefined}>
                                  {product.short_name || "-"}
                                </span>
                                <span className="truncate font-mono text-12">{product.identifier}</span>
                                <span className="hidden truncate text-12 sm:block">{product.code}</span>
                              </div>
                            ))}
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
        <div className="flex shrink-0 items-center gap-2.5 border-t border-subtle px-6 py-4">
          <span className="shrink-0 text-13 font-medium text-primary">
            {t(`${I18N}.selected`, { count: selectedIds.length })}
          </span>
          {footerNote}
          {/* 一页放得下就不出分页器 */}
          {candidates.length > PAGE_SIZE && (
            <Pagination
              simple
              current={currentPage}
              pageSize={PAGE_SIZE}
              total={candidates.length}
              showSizeChanger={false}
              onChange={setCurrentPage}
              size="small"
            />
          )}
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
            {selectedIds.length > 0 ? t(`${I18N}.add_count`, { count: selectedIds.length }) : t(`${I18N}.add`)}
          </Button>
        </div>
      </div>
    </ModalCore>
  );
}
