"use client";

import { useState } from "react";
import { observer } from "mobx-react";
import { Package } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { formatCycleUpdateError } from "@/components/cycles/use-cycle-error-message";
import { ProductDropdown } from "@/components/dropdowns/product/dropdown";
import { useCycle } from "@/hooks/store/use-cycle";
import { useProjectProduct } from "@/hooks/store/use-project-product";

type Props = {
  workspaceSlug: string;
  projectId: string;
  cycleId: string;
  productIds: string[];
  disabled: boolean;
};

/**
 * 迭代概览「产品」行：多选、原地可改；已有产品的迭代至少保留一个。
 *
 * 详情页要一眼看全关联了哪些产品：逐行列出全部产品名（不截断），点这一块弹出下拉修改。
 * 不用下拉按钮默认的「首个产品 +N」——那是给列表行这种窄位置用的。
 */
export const CycleProductsField = observer(function CycleProductsField(props: Props) {
  const { workspaceSlug, projectId, cycleId, productIds, disabled } = props;
  const { t } = useTranslation();
  const { updateCycleDetails } = useCycle();
  const { getProductById } = useProjectProduct();
  const [isUpdating, setIsUpdating] = useState(false);
  const products = productIds
    .map((productId) => {
      const product = getProductById(productId);
      return { id: productId, name: product?.name, shortName: product?.short_name };
    })
    .filter((product): product is { id: string; name: string; shortName: string | null | undefined } => !!product.name);

  const handleChange = (nextIds: string[]) => {
    if (isUpdating || disabled) return;
    if (nextIds.length === 0) {
      setToast({ type: TOAST_TYPE.ERROR, title: t("product_field.keep_at_least_one") });
      return;
    }
    void (async () => {
      setIsUpdating(true);
      try {
        await updateCycleDetails(workspaceSlug, projectId, cycleId, { product_ids: nextIds });
        setToast({
          type: TOAST_TYPE.SUCCESS,
          title: t("project_cycles.action.update.success.title"),
          message: t("project_cycles.action.update.success.description"),
        });
      } catch (err) {
        const { title, message } = formatCycleUpdateError(err);
        setToast({ type: TOAST_TYPE.ERROR, title, message });
      } finally {
        setIsUpdating(false);
      }
    })();
  };

  const productList = (
    <div className="flex flex-col gap-1 py-0.5 text-left">
      {products.length > 0 ? (
        products.map((product) => (
          <span key={product.id} className="flex min-w-0 items-start gap-1.5 text-sm text-primary">
            <Package className="mt-[3px] size-3 flex-shrink-0 text-accent-primary" />
            <span className="min-w-0 break-all">
              {product.name}
              {product.shortName && <span className="ml-1.5 text-12 text-tertiary">{product.shortName}</span>}
            </span>
          </span>
        ))
      ) : (
        <span className="text-sm text-secondary">{t("product_field.no_product")}</span>
      )}
    </div>
  );

  return (
    <div className="min-w-0 flex-1 text-left">
      <ProductDropdown
        multiple
        excludeSets
        projectId={projectId}
        value={productIds}
        onChange={handleChange}
        button={productList}
        className="w-full"
        buttonContainerClassName="rounded-sm text-left hover:bg-transparent"
        disabled={disabled || isUpdating}
      />
    </div>
  );
});
