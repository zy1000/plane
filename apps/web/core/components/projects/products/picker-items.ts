/**
 * 关联产品弹窗的数据整理：把「可见产品」「可见产品集」和「已关联记录」合成一份候选项，并算出每项的勾选状态。
 * 表格、已选栏、页脚都读这里的结果，避免三处各自判断「新增 / 将解除 / 锁定」。
 * 产品集与产品走同一个关联接口，所以同一份候选项里一起勾；勾产品集不联动集内产品。
 */
import type { TLogoProps, TProduct, TProductProject, TProductSet } from "@plane/types";

export type TProductPickItem = {
  id: string;
  name: string;
  /** 产品简称（产品集与本地自建为空） */
  shortName: string | null;
  /** 开发编号 */
  identifier: string;
  /** 项目代号；存量产品可能为空串 */
  code: string;
  logoProps: TLogoProps | null;
  /** 产品集本身（不是集内产品） */
  isSet: boolean;
  isLinked: boolean;
  /** 本项目从该产品引了多少需求；大于 0 时后端拒绝解除，所以前端直接锁住 */
  requirementCount: number;
  /** 所属产品集：表格把同一产品集的产品挂在它下面；产品集自己恒为 null */
  productSet: { id: string; name: string; identifier: string } | null;
};

/**
 * locked：已关联且有需求引用，不能取消；linked：已关联且保持；remove：已关联但取消勾选；
 * new：本次新勾；none：未关联也未勾
 */
export type TProductPickState = "locked" | "linked" | "remove" | "new" | "none";

export const getProductPickState = (item: TProductPickItem, isSelected: boolean): TProductPickState => {
  if (item.isLinked && item.requirementCount > 0) return "locked";
  if (item.isLinked) return isSelected ? "linked" : "remove";
  return isSelected ? "new" : "none";
};

/**
 * 表格候选项 = 当前用户可见的产品集 + 产品，已关联的排前面；勾选不改变顺序，免得点一下行就跳走。
 * 已关联但当前用户看不见的产品（如私有产品）不进表格，只在已选栏里出现，见 buildLinkOnlyItems。
 */
export const buildProductPickItems = (
  products: TProduct[],
  productSets: TProductSet[],
  links: TProductProject[]
): TProductPickItem[] => {
  const linkByProductId = new Map(links.map((link) => [link.product, link]));
  const setItems = productSets.map((productSet) => {
    const link = linkByProductId.get(productSet.id);
    return {
      id: productSet.id,
      name: productSet.name,
      shortName: null,
      identifier: productSet.identifier,
      code: productSet.code ?? "",
      logoProps: productSet.logo_props ?? null,
      isSet: true,
      isLinked: Boolean(link),
      requirementCount: link?.requirement_count ?? 0,
      productSet: null,
    };
  });
  // 产品列表里若混进了产品集，以产品集列表那份为准
  const productItems = products
    .filter((product) => !product.is_set)
    .map((product) => {
      const link = linkByProductId.get(product.id);
      return {
        id: product.id,
        name: product.name,
        shortName: product.short_name ?? null,
        identifier: product.identifier,
        code: product.code ?? "",
        logoProps: product.logo_props ?? null,
        isSet: false,
        isLinked: Boolean(link),
        requirementCount: link?.requirement_count ?? 0,
        productSet: product.product_set_detail
          ? {
              id: product.product_set_detail.id,
              name: product.product_set_detail.name,
              identifier: product.product_set_detail.identifier,
            }
          : null,
      };
    });
  const items = [...setItems, ...productItems];
  return [...items.filter((item) => item.isLinked), ...items.filter((item) => !item.isLinked)];
};

/** 已关联、但不在可见产品 / 产品集列表里的：用关联记录上的冗余字段补出展示信息 */
export const buildLinkOnlyItems = (
  products: TProduct[],
  productSets: TProductSet[],
  links: TProductProject[]
): TProductPickItem[] => {
  const visibleIds = new Set([
    ...products.filter((product) => !product.is_set).map((product) => product.id),
    ...productSets.map((productSet) => productSet.id),
  ]);
  return links
    .filter((link) => !visibleIds.has(link.product))
    .map((link) => ({
      id: link.product,
      name: link.product_name,
      shortName: link.product_short_name ?? null,
      identifier: link.product_identifier,
      code: link.product_code ?? "",
      logoProps: link.product_logo_props,
      isSet: link.product_is_set,
      isLinked: true,
      requirementCount: link.requirement_count,
      productSet:
        !link.product_is_set && link.product_set_id
          ? { id: link.product_set_id, name: link.product_set_name ?? "", identifier: "" }
          : null,
    }));
};
