/**
 * 「提研发需求」弹窗的所属产品选择器。
 *
 * 已关联本项目的产品排在前面；其他产品选中后，保存时由服务端一并关联到本项目。
 * 浮层用 popper 的 fixed 定位，不会被弹窗左栏的滚动裁掉。
 *
 * 工作区产品有两千多个，列表只挂载可视区附近的几十行；也不用 Headless UI 的 Combobox.Option：
 * 它每注册一个选项都要把全部选项按 DOM 位置重排，几千项一打开页面就卡死。
 */
import type { KeyboardEvent } from "react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { usePopper } from "react-popper";
import { ChevronDown, Info, Package } from "lucide-react";
import { useOutsideClickDetector } from "@plane/hooks";
import { useTranslation } from "@plane/i18n";
import { CheckIcon, SearchIcon } from "@plane/propel/icons";
import type { TProduct } from "@plane/types";
import { Loader } from "@plane/ui";
import { cn } from "@plane/utils";
import {
  ProductCompactName,
  ProductIdentifierBadge,
  ProductInfoTooltip,
  ProductOptionRow,
} from "@/components/products/product-display";
import { ProductPickTile } from "@/components/projects/products/project-products-table";

const OPTION_ROW_HEIGHT = 36;
const GROUP_ROW_HEIGHT = 30;
/** 「其他产品」组标题上方的分隔线 + 留白 */
const GROUP_DIVIDER_HEIGHT = 5;
const LIST_MAX_HEIGHT = 320;

type TRow =
  | { type: "group"; key: string; title: string; count: number; hint?: string; divider: boolean }
  | { type: "option"; key: string; product: TProduct };

export const ProductUnlinkedBadge = () => {
  const { t } = useTranslation();
  return (
    <span className="inline-flex h-5 shrink-0 items-center rounded-[5px] border border-warning-subtle bg-warning-subtle px-1.5 text-11 font-semibold text-warning-primary">
      {t("project_requirements.create_modal.unlinked_badge")}
    </span>
  );
};

const GroupLabel = ({ title, count, hint, divider }: { title: string; count: number; hint?: string; divider: boolean }) => (
  <div className="flex h-full flex-col">
    {divider && <div className="mx-1.5 mt-1 border-t border-subtle" />}
    <div className="flex h-[30px] items-end gap-1.5 px-2.5 pb-1 text-11 font-semibold tracking-wide text-tertiary">
      {title}
      <span className="font-medium text-placeholder tabular-nums">{count}</span>
      {hint && <span className="ml-auto truncate font-normal text-placeholder">{hint}</span>}
    </div>
  </div>
);

type TProps = {
  /** 当前用户看得见的工作区产品 */
  products: TProduct[];
  linkedProductIds: ReadonlySet<string>;
  value: string | null;
  onChange: (productId: string) => void;
  isLoading?: boolean;
};

export const ProjectRequirementProductSelect = ({ products, linkedProductIds, value, onChange, isLoading }: TProps) => {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  /** 键盘 / 鼠标当前指向的行（rows 下标） */
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [referenceElement, setReferenceElement] = useState<HTMLButtonElement | null>(null);
  const [popperElement, setPopperElement] = useState<HTMLDivElement | null>(null);
  const { styles, attributes } = usePopper(referenceElement, popperElement, {
    placement: "bottom-start",
    modifiers: [{ name: "preventOverflow", options: { padding: 12 } }],
  });

  const close = () => {
    setIsOpen(false);
    setQuery("");
    setActiveIndex(null);
  };
  useOutsideClickDetector(containerRef, close);

  const selected = useMemo(() => products.find((product) => product.id === value) ?? null, [products, value]);
  const keyword = query.trim().toLowerCase();
  const { rows, optionIndexes } = useMemo(() => {
    const matches = (product: TProduct) =>
      !keyword ||
      `${product.name} ${product.short_name ?? ""} ${product.identifier} ${product.code ?? ""}`
        .toLowerCase()
        .includes(keyword);
    const visible = products.filter(matches);
    const linked = visible.filter((product) => linkedProductIds.has(product.id));
    const others = visible.filter((product) => !linkedProductIds.has(product.id));
    const nextRows: TRow[] = [];
    const toOption = (product: TProduct): TRow => ({ type: "option", key: product.id, product });
    if (linked.length > 0) {
      nextRows.push({
        type: "group",
        key: "group-linked",
        title: t("project_requirements.create_modal.group_linked"),
        count: linked.length,
        divider: false,
      });
      nextRows.push(...linked.map(toOption));
    }
    if (others.length > 0) {
      nextRows.push({
        type: "group",
        key: "group-others",
        title: t("project_requirements.create_modal.group_others"),
        count: others.length,
        hint: t("project_requirements.create_modal.group_others_hint"),
        divider: linked.length > 0,
      });
      nextRows.push(...others.map(toOption));
    }
    const indexes: number[] = [];
    nextRows.forEach((row, index) => {
      if (row.type === "option") indexes.push(index);
    });
    return { rows: nextRows, optionIndexes: indexes };
  }, [keyword, linkedProductIds, products, t]);

  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: rows.length,
    getScrollElement: () => listRef.current,
    estimateSize: (index) => {
      const row = rows[index];
      if (row?.type !== "group") return OPTION_ROW_HEIGHT;
      return GROUP_ROW_HEIGHT + (row.divider ? GROUP_DIVIDER_HEIGHT : 0);
    },
    // 搜索后行变了，key 跟着行走，行高才会重算
    getItemKey: (index) => rows[index]?.key ?? index,
    initialRect: { width: 0, height: LIST_MAX_HEIGHT },
    overscan: 8,
  });

  // 打开时定位到已选产品
  useEffect(() => {
    if (!isOpen || !value) return;
    const index = rows.findIndex((row) => row.type === "option" && row.product.id === value);
    if (index < 0) return;
    setActiveIndex(index);
    virtualizer.scrollToIndex(index, { align: "center" });
    // 只在打开那一刻定位，之后搜索不再跳回去
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const handleQueryChange = (nextQuery: string) => {
    setQuery(nextQuery);
    setActiveIndex(null);
    listRef.current?.scrollTo({ top: 0 });
  };

  const selectProduct = (productId: string) => {
    close();
    referenceElement?.focus();
    if (productId !== value) onChange(productId);
  };

  const moveActive = (index: number | undefined) => {
    if (index === undefined) return;
    setActiveIndex(index);
    virtualizer.scrollToIndex(index);
  };

  // 有关键字时没指向任何行就把第一个结果当活动项，回车直接选中
  const effectiveActiveIndex =
    activeIndex !== null && rows[activeIndex]?.type === "option" ? activeIndex : keyword ? (optionIndexes[0] ?? null) : null;

  const handleKeyDown = (event: KeyboardEvent) => {
    switch (event.key) {
      case "ArrowDown": {
        event.preventDefault();
        const current = effectiveActiveIndex;
        moveActive(current === null ? optionIndexes[0] : optionIndexes.find((index) => index > current));
        break;
      }
      case "ArrowUp": {
        event.preventDefault();
        const current = effectiveActiveIndex;
        const before = current === null ? optionIndexes : optionIndexes.filter((index) => index < current);
        moveActive(before[before.length - 1]);
        break;
      }
      case "Enter": {
        if (event.nativeEvent.isComposing) return;
        event.preventDefault();
        const row = effectiveActiveIndex !== null ? rows[effectiveActiveIndex] : undefined;
        if (row?.type === "option") selectProduct(row.product.id);
        break;
      }
      case "Escape":
        // Esc 只收起下拉，不要冒泡到 Dialog 把整个弹窗关掉
        event.stopPropagation();
        close();
        referenceElement?.focus();
        break;
    }
  };

  return (
    <div ref={containerRef} className="relative w-full min-w-0">
      <ProductInfoTooltip
        disabled={!selected || isOpen}
        products={
          selected
            ? {
                id: selected.id,
                name: selected.name,
                shortName: selected.short_name,
                identifier: selected.identifier,
                isSet: selected.is_set,
                logoProps: selected.logo_props,
              }
            : []
        }
      >
        <button
          type="button"
          ref={setReferenceElement}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          onClick={() => (isOpen ? close() : setIsOpen(true))}
          className={cn(
            "flex h-[38px] w-full items-center gap-2 rounded-md border-[0.5px] bg-layer-2 px-3 text-13 text-primary transition-colors duration-150 hover:bg-layer-1",
            isOpen ? "border-accent-strong" : "border-subtle-1"
          )}
        >
          {selected ? (
            <>
              <ProductPickTile logoProps={selected.logo_props ?? null} size="xs" />
              <ProductIdentifierBadge identifier={selected.identifier} tone="accent" size="xs" />
              <span className="flex min-w-0 flex-1 overflow-hidden font-medium">
                <ProductCompactName
                  name={selected.name || selected.identifier}
                  shortName={selected.short_name}
                  tailChars={8}
                />
              </span>
              {!linkedProductIds.has(selected.id) && <ProductUnlinkedBadge />}
            </>
          ) : (
            <>
              <Package className="size-3.5 shrink-0 text-placeholder" />
              <span className="flex-1 truncate text-left text-placeholder">
                {t("project_requirements.create_modal.product_placeholder")}
              </span>
            </>
          )}
          <ChevronDown className="size-3 shrink-0 text-tertiary" />
        </button>
      </ProductInfoTooltip>

      {isOpen && (
        <div className="fixed z-20">
          <div
            ref={setPopperElement}
            style={styles.popper}
            {...attributes.popper}
            className="my-1 w-[min(35rem,calc(100vw-2rem))] rounded-[10px] border border-subtle bg-surface-1 shadow-overlay-200 focus:outline-none"
          >
            <label className="flex h-10 items-center gap-2 border-b border-subtle px-3">
              <SearchIcon className="size-3.75 shrink-0 text-placeholder" />
              <input
                autoFocus
                type="text"
                role="combobox"
                aria-expanded
                aria-controls={listboxId}
                aria-autocomplete="list"
                aria-activedescendant={
                  effectiveActiveIndex !== null ? `${listboxId}-${effectiveActiveIndex}` : undefined
                }
                className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
                value={query}
                onChange={(event) => handleQueryChange(event.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={t("project_requirements.create_modal.product_search")}
              />
            </label>
            {isLoading ? (
              <Loader className="space-y-1 p-2.5">
                <Loader.Item height="32px" />
                <Loader.Item height="32px" />
              </Loader>
            ) : rows.length === 0 ? (
              <p className="px-2.5 py-6 text-center text-13 text-tertiary">
                {products.length === 0
                  ? t("project_requirements.create_modal.no_products")
                  : t("project_requirements.create_modal.no_match")}
              </p>
            ) : (
              <div
                id={listboxId}
                role="listbox"
                ref={listRef}
                className="vertical-scrollbar scrollbar-sm max-h-80 overflow-y-auto px-1 pb-1"
              >
                <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
                  {virtualizer.getVirtualItems().map((item) => {
                    const row = rows[item.index];
                    if (row.type === "group") {
                      const style = { height: item.size, transform: `translateY(${item.start}px)` };
                      return (
                        <div key={row.key} role="presentation" className="absolute top-0 left-0 w-full" style={style}>
                          <GroupLabel title={row.title} count={row.count} hint={row.hint} divider={row.divider} />
                        </div>
                      );
                    }
                    const { product } = row;
                    const isSelected = product.id === value;
                    return (
                      <div
                        key={row.key}
                        id={`${listboxId}-${item.index}`}
                        data-index={item.index}
                        ref={virtualizer.measureElement}
                        role="option"
                        aria-selected={isSelected}
                        className="absolute top-0 left-0 w-full"
                        style={{ transform: `translateY(${item.start}px)` }}
                        // 点选时不让搜索框失焦
                        onMouseDown={(event) => event.preventDefault()}
                        onMouseMove={() => {
                          if (activeIndex !== item.index) setActiveIndex(item.index);
                        }}
                        onClick={() => selectProduct(product.id)}
                      >
                        <div
                          className={cn(
                            "flex min-h-9 cursor-pointer items-start justify-between gap-2.5 rounded-md px-2.5 py-1.5 text-13 text-primary",
                            isSelected
                              ? "bg-accent-subtle"
                              : effectiveActiveIndex === item.index && "bg-layer-transparent-hover"
                          )}
                        >
                          <span className="min-w-0 flex-1">
                            <ProductOptionRow
                              name={product.name || product.identifier}
                              shortName={product.short_name}
                              identifier={product.identifier}
                              isSet={product.is_set}
                              logoProps={product.logo_props}
                              query={query}
                              selected={isSelected}
                            />
                          </span>
                          {isSelected ? (
                            <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-accent-primary" />
                          ) : (
                            <span className="size-3.5 shrink-0" aria-hidden="true" />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="flex items-center gap-1.5 rounded-b-[10px] border-t border-subtle bg-layer-1 px-3 py-2 text-12 text-tertiary">
              <Info className="size-3.5 shrink-0" />
              {t("project_requirements.create_modal.switch_hint")}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
