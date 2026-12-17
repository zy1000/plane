import { observer } from "mobx-react";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { ProductsRoot, ProductsViewHeader } from "@/components/products";
import { ProductSetsRoot } from "@/components/products/sets/product-sets-root";
import { useIsProductSetsTab } from "@/components/products/sets/use-products-list-tab";

export default observer(function ProductsPage() {
  const isSetsTab = useIsProductSetsTab();

  return (
    <>
      <ProductsViewHeader />
      <ContentWrapper className="!overflow-hidden">{isSetsTab ? <ProductSetsRoot /> : <ProductsRoot />}</ContentWrapper>
    </>
  );
});
