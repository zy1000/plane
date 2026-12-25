import { useEffect, useMemo } from "react";
import { useTranslation } from "@plane/i18n";
import { FilterInstance } from "@plane/shared-state";
import type { IFilterInstance } from "@plane/shared-state";
import type { TProductSet } from "@plane/types";
import { useUser } from "@/hooks/store/user";
import { getValueFromLocalStorage, setValueIntoLocalStorage } from "@/hooks/use-local-storage";
import { productSetFiltersAdapter } from "./adapter";
import type { TProductSetFilterExpression, TProductSetFilterProperty } from "./types";
import { useProductSetFiltersConfig } from "./use-product-set-filters-config";

export type TProductSetRichFilter = IFilterInstance<TProductSetFilterProperty, TProductSetFilterExpression>;

export const getProductSetFilterStorageKey = (workspaceSlug: string) => `product-sets-filter:v1:${workspaceSlug}`;

/**
 * 产品集列表的富筛选实例：挂在 ProductsProvider 上按工作区建一个，
 * 页头（漏斗按钮 / 视图保存）与产品集列表（筛选行 + 匹配）共用同一份，条件记在本地。
 */
export const useProductSetListFilterInstance = (workspaceSlug: string): TProductSetRichFilter =>
  useMemo(() => {
    const storageKey = getProductSetFilterStorageKey(workspaceSlug);
    return new FilterInstance<TProductSetFilterProperty, TProductSetFilterExpression>({
      adapter: productSetFiltersAdapter,
      initialExpression: getValueFromLocalStorage(storageKey, {}) as TProductSetFilterExpression,
      onExpressionChange: (expression) => setValueIntoLocalStorage(storageKey, expression),
    });
  }, [workspaceSlug]);

/**
 * 产品集列表根调用一次：按已加载的产品集注册筛选属性并返回当前用户 id。
 */
export const useProductSetListFiltering = (
  workspaceSlug: string,
  filter: TProductSetRichFilter,
  productSets: TProductSet[]
) => {
  const { t } = useTranslation();
  const { data: currentUser } = useUser();
  const shouldLoadCategories = filter.isVisible || filter.allConditionsForDisplay.length > 0;
  const configs = useProductSetFiltersConfig({
    workspaceSlug,
    productSets,
    currentUser: currentUser ?? undefined,
    shouldLoadCategories,
  });
  const clearLabel = t("workspace_products.filters.clear_all");

  useEffect(() => {
    filter.updateExpressionOptions({ clearFilterOptions: { label: clearLabel, onFilterClear: () => undefined } });
  }, [filter, clearLabel]);

  useEffect(() => {
    if (shouldLoadCategories || filter.configManager.filterConfigs.size === 0) {
      filter.configManager.registerAll(configs);
      filter.configManager.setAreConfigsReady(true);
      return;
    }
    const timer = window.setTimeout(() => {
      filter.configManager.registerAll(configs);
      filter.configManager.setAreConfigsReady(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [filter, configs, shouldLoadCategories]);

  return { currentUserId: currentUser?.id };
};
