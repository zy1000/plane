import { useMemo, useState } from "react";
import { Link } from "react-router";
import { Search } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import type { TProductCategoryProduct } from "@plane/types";
import { EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { ProductKindIcon } from "@/components/products/sets/product-set-tree";
import { getProductPath, includesQuery } from "./helpers";

type Props = {
  workspaceSlug: string;
  isOpen: boolean;
  templateName: string;
  products: TProductCategoryProduct[];
  /** 当前用户看不到的在用产品数：不列名称，只在底部说明 */
  hiddenCount?: number;
  onClose: () => void;
};

/** 产品模板页「查看全部」：使用这个产品模板的全部产品（含产品集），可搜索，点名称进产品 */
export function InUseProductsModal({ workspaceSlug, isOpen, templateName, products, hiddenCount = 0, onClose }: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const filtered = useMemo(
    () =>
      query.trim()
        ? products.filter(
            (product) =>
              includesQuery(product.name, query) ||
              includesQuery(product.short_name ?? "", query) ||
              includesQuery(product.identifier, query)
          )
        : products,
    [products, query]
  );

  const handleClose = () => {
    setQuery("");
    onClose();
  };

  return (
    <ModalCore isOpen={isOpen} handleClose={handleClose} position={EModalPosition.CENTER} width={EModalWidth.LG}>
      <div className="flex items-baseline gap-2 px-6 pt-5 pb-4">
        <h3 className="text-16 font-semibold text-primary">{t("product_categories.in_use_products")}</h3>
        <span className="truncate text-13 text-tertiary">
          {templateName} · {t("product_categories.product_count", { count: products.length })}
        </span>
      </div>
      <div className="px-6">
        <label className="flex h-8 items-center gap-2 rounded-md border border-subtle-1 px-2.5">
          <Search className="size-3.5 shrink-0 text-tertiary" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("product_categories.search_products")}
            className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
          />
        </label>
      </div>
      <div className="vertical-scrollbar scrollbar-sm mx-6 mt-3 max-h-[420px] overflow-y-auto rounded-[10px] border border-subtle">
        {filtered.length === 0 ? (
          <p className="px-4 py-8 text-center text-13 text-tertiary">{t("product_categories.empty.products")}</p>
        ) : (
          filtered.map((product) => (
            <Link
              key={product.id}
              to={getProductPath(workspaceSlug, product.id)}
              onClick={handleClose}
              className="flex h-11 items-center gap-2.5 border-b border-subtle px-3.5 transition-colors last:border-b-0 hover:bg-layer-1-hover"
            >
              <ProductKindIcon isSet={product.is_set} size="sm" />
              <span className="min-w-0 flex-1 truncate text-14 text-primary" title={product.name}>
                {product.name}
              </span>
              {product.short_name && (
                <span className="max-w-36 shrink-0 truncate text-12 text-secondary" title={product.short_name}>
                  {product.short_name}
                </span>
              )}
              <span className="shrink-0 text-12 text-tertiary tabular-nums">{product.identifier}</span>
            </Link>
          ))
        )}
      </div>
      <div className="flex items-center justify-between gap-3 px-6 pt-4 pb-5">
        <span className="min-w-0 truncate text-12 text-tertiary">
          {hiddenCount > 0 ? t("product_categories.hidden_products", { count: hiddenCount }) : null}
        </span>
        <Button variant="secondary" size="xl" className="px-3" onClick={handleClose}>
          {t("close")}
        </Button>
      </div>
    </ModalCore>
  );
}
