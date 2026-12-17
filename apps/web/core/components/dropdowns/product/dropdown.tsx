import type { ReactNode } from "react";
import { useEffect } from "react";
import { observer } from "mobx-react";
import { useParams } from "next/navigation";
import { useProjectProduct } from "@/hooks/store/use-project-product";
import type { TDropdownProps } from "../types";
import { ProductDropdownBase } from "./base";
import type { TProductDropdownValueProps } from "./base";

type TProductDropdownProps = TDropdownProps &
  TProductDropdownValueProps & {
    button?: ReactNode;
    dropdownArrow?: boolean;
    dropdownArrowClassName?: string;
    projectId: string | undefined;
    onClose?: () => void;
    renderByDefault?: boolean;
    valueName?: string | null;
    /** 候选里不列产品集（迭代 / 发布只能挂产品） */
    excludeSets?: boolean;
    /** 单选时不出「无产品」项（必填场景） */
    hideNoneOption?: boolean;
    /** 必填：占位后面显示红星 */
    required?: boolean;
  };

/** 候选 = 项目关联产品池；有已选产品或点开下拉时自动拉取（store 内请求去重）。 */
export const ProductDropdown = observer(function ProductDropdown(props: TProductDropdownProps) {
  const { projectId, excludeSets = false, ...rest } = props;
  const { workspaceSlug } = useParams();
  const { getProductById, getProjectProductIds, fetchProducts } = useProjectProduct();
  const pooledIds = projectId ? getProjectProductIds(projectId) : [];
  const productIds = excludeSets ? pooledIds?.filter((productId) => !getProductById(productId)?.is_set) : pooledIds;
  const hasSelectedValue = rest.multiple ? (rest.value?.length ?? 0) > 0 : Boolean(rest.value);

  useEffect(() => {
    if (hasSelectedValue && !pooledIds && projectId && workspaceSlug) {
      void fetchProducts(workspaceSlug.toString(), projectId);
    }
  }, [hasSelectedValue, pooledIds, projectId, workspaceSlug, fetchProducts]);

  const onDropdownOpen = () => {
    if (!pooledIds && projectId && workspaceSlug) fetchProducts(workspaceSlug.toString(), projectId);
  };

  return (
    <ProductDropdownBase
      {...rest}
      getProductById={getProductById}
      productIds={productIds ?? []}
      onDropdownOpen={onDropdownOpen}
    />
  );
});
