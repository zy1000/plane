import { useEffect, useRef, useState } from "react";
import type { Placement } from "@popperjs/core";
import { observer } from "mobx-react";
import { usePopper } from "react-popper";
import { Combobox } from "@headlessui/react";
import { Package } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { CheckIcon, SearchIcon } from "@plane/propel/icons";
import type { TProductOption } from "@plane/types";
import { cn } from "@plane/utils";
import { ProductOptionRow } from "@/components/products/product-display";
import { usePlatformOS } from "@/hooks/use-platform-os";

interface Props {
  getProductById: (productId: string) => TProductOption | null;
  isOpen: boolean;
  productIds?: string[];
  onDropdownOpen?: () => void;
  placement: Placement | undefined;
  referenceElement: HTMLButtonElement | null;
  /** 多选（缺陷）：没有「无产品」项，选中项打勾不关闭 */
  multiple?: boolean;
  /** 单选必填：同样不出「无产品」项 */
  hideNoneOption?: boolean;
}

export const ProductOptions = observer(function ProductOptions(props: Props) {
  const { getProductById, isOpen, productIds, onDropdownOpen, placement, referenceElement, multiple, hideNoneOption } =
    props;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [popperElement, setPopperElement] = useState<HTMLDivElement | null>(null);
  const { t } = useTranslation();
  const { isMobile } = usePlatformOS();

  useEffect(() => {
    if (isOpen) {
      onDropdownOpen?.();
      if (!isMobile) {
        inputRef.current && inputRef.current.focus();
      }
    }
  }, [isOpen, isMobile, onDropdownOpen]);

  const { styles, attributes } = usePopper(referenceElement, popperElement, {
    placement: placement ?? "bottom-start",
    modifiers: [{ name: "preventOverflow", options: { padding: 12 } }],
  });

  const searchInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (query !== "" && e.key === "Escape") {
      e.stopPropagation();
      setQuery("");
    }
  };

  const trimmedQuery = query.trim().toLowerCase();
  // productIds 已由 store 按父子排好（产品集后面紧跟集内产品）；这里只判断每项是父、子还是独立产品
  const allRows = (productIds ?? [])
    .map((productId) => {
      const product = getProductById(productId);
      if (!product) return null;
      const parentName = product.product_set_id ? getProductById(product.product_set_id)?.name : undefined;
      const searchText = `${product.name} ${product.short_name ?? ""} ${product.identifier ?? ""} ${product.code ?? ""} ${parentName ?? ""}`.toLowerCase();
      return { productId, product, searchText };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null);

  const matchedRows = trimmedQuery === "" ? allRows : allRows.filter((row) => row.searchText.includes(trimmedQuery));
  const shownSetIds = new Set(matchedRows.filter((row) => row.product.is_set).map((row) => row.productId));

  const noProductLabel = t("product_field.no_product");
  const showNoneOption =
    !multiple && !hideNoneOption && (trimmedQuery === "" || noProductLabel.toLowerCase().includes(trimmedQuery));

  const hasResults = productIds !== undefined && (showNoneOption || matchedRows.length > 0);

  return (
    <Combobox.Options className="fixed z-30" static>
      <div
        className="my-1 w-[min(34rem,calc(100vw-1.5rem))] rounded-lg border-[0.5px] border-strong bg-surface-1 p-2 text-13 shadow-raised-200 focus:outline-none"
        ref={setPopperElement}
        style={styles.popper}
        {...attributes.popper}
      >
        <div className="flex items-center gap-2 rounded-md border border-subtle bg-surface-2 px-2.5">
          <SearchIcon className="h-3.5 w-3.5 shrink-0 text-placeholder" strokeWidth={1.5} />
          <Combobox.Input
            as="input"
            ref={inputRef}
            className="w-full bg-transparent py-1.5 text-12 text-primary placeholder:text-placeholder focus:outline-none"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索产品名称、产品简称或开发编号"
            displayValue={(assigned: any) => assigned?.name}
            onKeyDown={searchInputKeyDown}
          />
        </div>
        <div className="vertical-scrollbar scrollbar-xs mt-1.5 max-h-72 space-y-0.5 overflow-y-auto">
          {productIds ? (
            hasResults ? (
              <>
                {showNoneOption && (
                  <Combobox.Option
                    key="none"
                    value={null}
                    className={({ active, selected }) =>
                      cn(
                        "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-13 select-none",
                        {
                          "bg-layer-transparent-hover": active,
                          "font-medium text-primary": selected,
                          "text-secondary": !selected,
                        }
                      )
                    }
                  >
                    {({ selected }) => (
                      <>
                        <span className="flex min-w-0 flex-grow items-center gap-2">
                          <Package className="h-3.5 w-3.5 flex-shrink-0 text-placeholder" />
                          <span className="truncate">{noProductLabel}</span>
                        </span>
                        {selected && <CheckIcon className="h-3.5 w-3.5 flex-shrink-0 text-accent-primary" />}
                      </>
                    )}
                  </Combobox.Option>
                )}
                {matchedRows.map(({ productId, product }) => {
                  const isSet = Boolean(product.is_set);
                  const isChild = Boolean(product.product_set_id && shownSetIds.has(product.product_set_id));
                  return (
                    <Combobox.Option
                      key={productId}
                      value={productId}
                      className={({ active, selected }) =>
                        cn(
                          "flex w-full cursor-pointer items-start justify-between gap-2 rounded-md px-2 py-1.5 select-none",
                          {
                            "bg-accent-subtle": selected,
                            "bg-layer-transparent-hover": active && !selected,
                          }
                        )
                      }
                    >
                      {({ selected }) => (
                        <>
                          <span className="min-w-0 flex-1">
                            <ProductOptionRow
                              name={product.name}
                              shortName={product.short_name}
                              identifier={product.identifier}
                              isSet={isSet}
                              kind={isSet ? "set" : isChild ? "child" : "standalone"}
                              logoProps={product.logo_props}
                              query={query}
                              selected={selected}
                            />
                          </span>
                          {selected ? (
                            <CheckIcon className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-accent-primary" />
                          ) : (
                            <span className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
                          )}
                        </>
                      )}
                    </Combobox.Option>
                  );
                })}
              </>
            ) : (
              <p className="px-2 py-3 text-center text-12 text-placeholder">{t("common.search.no_matching_results")}</p>
            )
          ) : (
            <p className="px-2 py-3 text-center text-12 text-placeholder">{t("common.loading")}</p>
          )}
        </div>
      </div>
    </Combobox.Options>
  );
});
