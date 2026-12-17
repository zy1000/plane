import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { TProduct, TProductSet } from "@plane/types";
import type { TViewSnapshot } from "@/components/views/in-page";
import { useProductSets } from "@/hooks/store/use-product-sets";
import { useProducts } from "@/hooks/store/use-products";
import { getValueFromLocalStorage, setValueIntoLocalStorage } from "@/hooks/use-local-storage";
import type { TProductFilterExpression } from "./filters/types";
import type { TProductRichFilter } from "./filters/use-product-list-filter";
import { useProductListFilterInstance } from "./filters/use-product-list-filter";
import { DEFAULT_PRODUCT_DISPLAY_PROPERTIES } from "./product-list-columns";
import type { TProductColumnKey } from "./product-list-columns";
import { DEFAULT_PRODUCT_ORDER_BY, isValidProductOrderBy } from "./product-sort";
import type { TProductOrderByOptions } from "./product-sort";
import { DEFAULT_PRODUCT_SET_DISPLAY_PROPERTIES } from "./sets/product-set-columns";
import type { TProductSetColumnKey } from "./sets/product-set-columns";
import { useListDisplayProperties } from "./use-list-display-properties";
import type { TListDisplay } from "./use-list-display-properties";

const getOrderStorageKey = (workspaceSlug: string) => `products-order:v1:${workspaceSlug}`;
const getFilterStorageKey = (workspaceSlug: string) => `products-filter:v1:${workspaceSlug}`;

const readStoredOrderBy = (workspaceSlug: string): TProductOrderByOptions => {
  const stored = getValueFromLocalStorage(getOrderStorageKey(workspaceSlug), DEFAULT_PRODUCT_ORDER_BY);
  return isValidProductOrderBy(stored) ? stored : DEFAULT_PRODUCT_ORDER_BY;
};

export type TProductModalMode = "view" | "create" | "edit";

export type TProductModalState = {
  isOpen: boolean;
  mode: TProductModalMode;
  product: TProduct | null;
};

/** 产品集的创建 / 编辑弹窗：productSet 为空是创建 */
export type TProductSetModalState = {
  isOpen: boolean;
  productSet: TProductSet | null;
};

type TProductsContext = ReturnType<typeof useProducts> & {
  workspaceSlug: string;
  /** 产品集列表与增删改（列表页的「产品集」页签、详情页的切换器与编辑入口共用） */
  sets: ReturnType<typeof useProductSets>;
  productSetModal: TProductSetModalState;
  openProductSetModal: (productSet?: TProductSet) => void;
  closeProductSetModal: () => void;
  searchQuery: string;
  setSearchQuery: (value: string) => void;
  /** 列表页的富筛选实例（页头漏斗 + 筛选行共用），属性配置由列表页根注册 */
  filter: TProductRichFilter;
  /** 产品页签的排序方式，按工作区记在本地，同时随自定义视图保存 */
  productOrderBy: TProductOrderByOptions;
  setProductOrderBy: (orderBy: TProductOrderByOptions) => void;
  /** 两个页签各自的「显示属性」（页头下拉 + 表格共用），按工作区记在本地 */
  productDisplay: TListDisplay<TProductColumnKey>;
  productSetDisplay: TListDisplay<TProductSetColumnKey>;
  /** 切换产品自定义视图时一次应用筛选、排序与显示列；null 表示回到「全部产品」（只清筛选，显示设置不动） */
  applyProductViewSnapshot: (snapshot: TViewSnapshot | null) => void;
  modal: TProductModalState;
  productToDelete: TProduct | null;
  openProductModal: (mode: TProductModalMode, product?: TProduct) => void;
  closeProductModal: () => void;
  setProductToDelete: (product: TProduct | null) => void;
};

const ProductsContext = createContext<TProductsContext | undefined>(undefined);

export function ProductsProvider(props: { children: React.ReactNode; workspaceSlug: string }) {
  const { children, workspaceSlug } = props;
  const products = useProducts(workspaceSlug);
  const sets = useProductSets(workspaceSlug);
  const [productSetModal, setProductSetModal] = useState<TProductSetModalState>({ isOpen: false, productSet: null });
  const filter = useProductListFilterInstance(workspaceSlug);
  const [productOrderBy, setProductOrderByState] = useState<TProductOrderByOptions>(() =>
    readStoredOrderBy(workspaceSlug)
  );
  useEffect(() => {
    setProductOrderByState(readStoredOrderBy(workspaceSlug));
  }, [workspaceSlug]);

  const setProductOrderBy = useCallback(
    (next: TProductOrderByOptions) => {
      setProductOrderByState(next);
      setValueIntoLocalStorage(getOrderStorageKey(workspaceSlug), next);
    },
    [workspaceSlug]
  );

  const productDisplay = useListDisplayProperties(
    `products-display:v1:${workspaceSlug}`,
    DEFAULT_PRODUCT_DISPLAY_PROPERTIES
  );
  // v3：新增「产品简称」列且默认开启
  const productSetDisplay = useListDisplayProperties(
    `product-sets-display:v3:${workspaceSlug}`,
    DEFAULT_PRODUCT_SET_DISPLAY_PROPERTIES
  );

  const applyProductViewSnapshot = useCallback(
    (snapshot: TViewSnapshot | null) => {
      if (!snapshot) {
        if (filter.hasActiveFilters) {
          const emptyExpression = {} as unknown as TProductFilterExpression;
          filter.resetExpression(emptyExpression);
          setValueIntoLocalStorage(getFilterStorageKey(workspaceSlug), emptyExpression);
        }
        if (filter.isVisible) {
          filter.toggleVisibility(false);
        }
        return;
      }

      const nextExpression = (snapshot.rich_filters ?? {}) as unknown as TProductFilterExpression;
      filter.resetExpression(nextExpression);
      filter.toggleVisibility(filter.hasActiveFilters);
      setValueIntoLocalStorage(getFilterStorageKey(workspaceSlug), nextExpression);

      const orderBy = (snapshot.display_filters as Record<string, unknown> | undefined)?.order_by;
      if (isValidProductOrderBy(orderBy)) setProductOrderBy(orderBy);

      const cols = snapshot.display_properties as Partial<Record<TProductColumnKey, boolean>> | undefined;
      if (cols && Object.keys(cols).length > 0) productDisplay.setDisplayProperties(cols);
    },
    [filter, productDisplay, setProductOrderBy, workspaceSlug]
  );

  const [searchQuery, setSearchQuery] = useState("");
  const [modal, setModal] = useState<TProductModalState>({
    isOpen: false,
    mode: "view",
    product: null,
  });
  const [productToDelete, setProductToDelete] = useState<TProduct | null>(null);

  const openProductModal = (mode: TProductModalMode, product?: TProduct) => {
    setModal({ isOpen: true, mode, product: product ?? null });
    if (product) {
      void products
        .fetchProduct(product.id)
        .then((freshProduct) => {
          setModal((current) =>
            current.isOpen && current.product?.id === freshProduct.id ? { ...current, product: freshProduct } : current
          );
        })
        .catch(() => undefined);
    }
  };

  const closeProductModal = () => {
    setModal((current) => ({ ...current, isOpen: false }));
  };

  const openProductSetModal = (productSet?: TProductSet) => {
    setProductSetModal({ isOpen: true, productSet: productSet ?? null });
  };

  // 只收起、不清对象：关闭动画期间标题和表单不跳变
  const closeProductSetModal = () => {
    setProductSetModal((current) => ({ ...current, isOpen: false }));
  };

  const value = useMemo<TProductsContext>(
    () => ({
      ...products,
      workspaceSlug,
      sets,
      productSetModal,
      openProductSetModal,
      closeProductSetModal,
      searchQuery,
      setSearchQuery,
      filter,
      productOrderBy,
      setProductOrderBy,
      productDisplay,
      productSetDisplay,
      applyProductViewSnapshot,
      modal,
      productToDelete,
      openProductModal,
      closeProductModal,
      setProductToDelete,
    }),
    [
      applyProductViewSnapshot,
      filter,
      modal,
      productDisplay,
      productOrderBy,
      productSetDisplay,
      productSetModal,
      productToDelete,
      products,
      searchQuery,
      setProductOrderBy,
      sets,
      workspaceSlug,
    ]
  );

  return <ProductsContext.Provider value={value}>{children}</ProductsContext.Provider>;
}

export const useProductsContext = () => {
  const context = useContext(ProductsContext);
  if (!context) throw new Error("useProductsContext must be used within ProductsProvider");
  return context;
};

/** 不在 ProductsProvider 里时返回 undefined —— 给产品页内外都会用到的共享组件（如建行弹窗）取产品信息 */
export const useOptionalProductsContext = () => useContext(ProductsContext);
