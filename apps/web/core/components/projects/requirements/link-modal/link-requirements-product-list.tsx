/**
 * 关联需求弹窗左栏：有候选需求的产品，分「已关联本项目 / 其他产品」两段，产品集下挂集内产品。
 * 点一个产品，中间就只列它的需求；每行带「已选 / 候选数」，勾了哪些产品在这里一眼能看到。
 */
import { Fragment } from "react";
import { useTranslation } from "@plane/i18n";
import { cn } from "@plane/utils";
import { ProductKindIcon } from "@/components/products/sets/product-set-tree";
import type { TProductSetTree } from "@/components/products/sets/product-set-tree";
import type { TLinkGroupProduct } from "./link-requirements-product-panel";

type TProps = {
  linkedTree: TProductSetTree<string>;
  otherTree: TProductSetTree<string>;
  getProduct: (productId: string) => TLinkGroupProduct;
  getTotal: (productId: string) => number;
  getSelected: (productId: string) => number;
  activeProductId: string | null;
  onSelect: (productId: string) => void;
};

const countOf = (tree: TProductSetTree<string>) =>
  tree.groups.reduce((sum, group) => sum + 1 + group.children.length, 0) + tree.standalone.length;

export const LinkRequirementsProductList = (props: TProps) => {
  const { linkedTree, otherTree, getProduct, getTotal, getSelected, activeProductId, onSelect } = props;
  const { t } = useTranslation();

  const renderRow = (productId: string) => {
    const product = getProduct(productId);
    const name = product.name || product.identifier;
    const total = getTotal(productId);
    const selected = getSelected(productId);
    const isActive = productId === activeProductId;
    const subParts = [product.shortName, product.identifier && product.identifier !== name ? product.identifier : null].filter(
      Boolean
    );
    const titleText = subParts.length > 0 ? `${name}（${subParts.join(" · ")}）` : name;
    return (
      <button
        key={productId}
        type="button"
        onClick={() => onSelect(productId)}
        aria-current={isActive ? "true" : undefined}
        title={titleText}
        className={cn(
          "flex h-12 w-full shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-left transition-colors",
          isActive ? "bg-layer-transparent-active" : "hover:bg-layer-transparent-hover"
        )}
      >
        <ProductKindIcon isSet={Boolean(product.isSet)} logoProps={product.logoProps} />
        <span className="min-w-0 flex-1">
          {/* 不走 cn：它会把 text-13 和 text-primary 当同组吞掉字号 */}
          <span className={`block truncate text-13 text-primary ${isActive ? "font-semibold" : "font-medium"}`}>
            {name}
          </span>
          {subParts.length > 0 && (
            <span className="mt-0.5 block truncate text-11 text-tertiary">
              {product.shortName && <span className="text-secondary">{product.shortName}</span>}
              {product.shortName && product.identifier && product.identifier !== name && " · "}
              {product.identifier && product.identifier !== name && (
                <span className="font-mono">{product.identifier}</span>
              )}
            </span>
          )}
        </span>
        <span
          className={`shrink-0 text-12 tabular-nums ${selected > 0 ? "font-semibold text-accent-primary" : "text-tertiary"}`}
        >
          {selected > 0 ? `${selected} / ${total}` : total}
        </span>
      </button>
    );
  };

  const renderTree = (tree: TProductSetTree<string>) => (
    <>
      {tree.groups.map(({ set, children }) => (
        <Fragment key={set}>
          {renderRow(set)}
          {children.length > 0 && (
            <div className="ml-5 flex flex-col gap-px border-l border-subtle-1 pl-1">{children.map(renderRow)}</div>
          )}
        </Fragment>
      ))}
      {tree.standalone.map(renderRow)}
    </>
  );

  const linkedCount = countOf(linkedTree);
  const otherCount = countOf(otherTree);

  return (
    <nav
      aria-label={t("project_requirements.linkable.product_list")}
      data-modal-wheel-scroll
      className="vertical-scrollbar scrollbar-sm min-h-0 overflow-y-auto border-subtle bg-surface-2 px-2 pt-1.5 pb-3 max-md:border-b md:border-r"
    >
      {linkedCount > 0 && (
        <>
          <div className="flex h-8.5 items-center gap-1.5 px-2.5 text-12">
            <span className="font-semibold text-secondary">{t("project_requirements.linkable.group_linked")}</span>
            <span className="text-tertiary tabular-nums">{linkedCount}</span>
          </div>
          <div className="flex flex-col gap-px">{renderTree(linkedTree)}</div>
        </>
      )}
      {otherCount > 0 && (
        <>
          <div className={`flex h-8.5 items-center gap-1.5 px-2.5 text-12 ${linkedCount > 0 ? "mt-2.5" : ""}`}>
            <span className="font-semibold text-secondary">{t("project_requirements.linkable.group_others")}</span>
            <span className="truncate text-tertiary">
              {t("project_requirements.linkable.others_hint")} · {otherCount}
            </span>
          </div>
          <div className="flex flex-col gap-px">{renderTree(otherTree)}</div>
        </>
      )}
    </nav>
  );
};
