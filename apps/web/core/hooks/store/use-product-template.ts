import { useMemo } from "react";
import type { TProductCategory } from "@plane/types";
import { useProductCategories } from "@/hooks/store/use-product-categories";

/**
 * 某个产品的产品模板（模板中心「产品模板」，模型 ProductCategory）：名称与两份一级模块清单。
 *
 * 产品列表行只带 product_template_id，不带 detail，所以统一按 id 到模板列表里取。
 * templateId 为空时不拉列表，返回 null。
 */
export const useProductTemplate = (
  workspaceSlug: string | undefined,
  templateId: string | null | undefined
): { template: TProductCategory | null; isLoading: boolean } => {
  // 精简列表：能看产品的人不一定有模板中心的权限
  const { categories, isLoading } = useProductCategories(templateId ? workspaceSlug : undefined, {
    optionsOnly: true,
  });
  const template = useMemo(
    () => (templateId ? (categories.find((category) => category.id === templateId) ?? null) : null),
    [categories, templateId]
  );
  return { template, isLoading: Boolean(templateId) && isLoading };
};
