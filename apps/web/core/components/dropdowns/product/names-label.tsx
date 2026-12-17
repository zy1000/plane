import { useEffect } from "react";
import { observer } from "mobx-react";
import { useParams } from "next/navigation";
import { useTranslation } from "@plane/i18n";
import { ProductInfoTooltip, type TProductDisplayInfo } from "@/components/products/product-display";
import { useProjectProduct } from "@/hooks/store/use-project-product";
import { ProductButtonContent } from "./button-content";

type Props = {
  productIds: string[];
};

/** 只读显示一组产品：首个产品编号 + 简称/首尾保留名 +N，悬停看全部；没有产品时显示「无产品」。迭代 / 发布列表行用。 */
export const ProductNamesLabel = observer(function ProductNamesLabel(props: Props) {
  const { productIds } = props;
  const { t } = useTranslation();
  const { workspaceSlug, projectId } = useParams();
  const { getProductById, getProjectProductIds, fetchProducts } = useProjectProduct();
  const projId = projectId?.toString();
  const pooledIds = projId ? getProjectProductIds(projId) : [];

  useEffect(() => {
    if (productIds.length > 0 && !pooledIds && projId && workspaceSlug) {
      void fetchProducts(workspaceSlug.toString(), projId);
    }
  }, [productIds.length, pooledIds, projId, workspaceSlug, fetchProducts]);

  const products: TProductDisplayInfo[] = productIds
    .map((productId): TProductDisplayInfo | null => {
      const prod = getProductById(productId);
      if (!prod) return null;
      return {
        id: prod.id,
        name: prod.name,
        shortName: prod.short_name,
        identifier: prod.identifier,
        isSet: prod.is_set,
        logoProps: prod.logo_props,
      };
    })
    .filter((item): item is TProductDisplayInfo => item !== null);

  const first = products[0] ?? null;

  return (
    <ProductInfoTooltip products={products} disabled={products.length === 0}>
      <div className="flex h-6 max-w-52 items-center gap-1.5 text-tertiary">
        <ProductButtonContent
          dropdownArrow={false}
          dropdownArrowClassName=""
          hideIcon={false}
          hideText={false}
          label={first?.name ?? null}
          identifier={first?.identifier ?? null}
          shortName={first?.shortName ?? null}
          isSet={Boolean(first?.isSet)}
          placeholder={t("product_field.no_product")}
          extraCount={Math.max(products.length - 1, 0)}
        />
      </div>
    </ProductInfoTooltip>
  );
});
