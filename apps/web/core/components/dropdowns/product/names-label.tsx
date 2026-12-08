import { observer } from "mobx-react";
import { useTranslation } from "@plane/i18n";
import { Tooltip } from "@plane/propel/tooltip";
import { useProjectProduct } from "@/hooks/store/use-project-product";
import { ProductButtonContent } from "./button-content";

type Props = {
  productIds: string[];
};

/** 只读显示一组产品：首个产品名 +N，悬停看全部；没有产品时显示「无产品」。迭代 / 发布列表行用。 */
export const ProductNamesLabel = observer(function ProductNamesLabel(props: Props) {
  const { productIds } = props;
  const { t } = useTranslation();
  const { getProductById } = useProjectProduct();
  const names = productIds
    .map((productId) => getProductById(productId)?.name)
    .filter((name): name is string => !!name);

  return (
    <Tooltip tooltipHeading={t("product_field.label")} tooltipContent={names.join("、")} disabled={names.length === 0}>
      <div className="flex h-6 max-w-40 items-center gap-1.5 text-tertiary">
        <ProductButtonContent
          dropdownArrow={false}
          dropdownArrowClassName=""
          hideIcon={false}
          hideText={false}
          label={names[0] ?? null}
          placeholder={t("product_field.no_product")}
          extraCount={Math.max(names.length - 1, 0)}
        />
      </div>
    </Tooltip>
  );
});
