import {
  PRODUCT_PROJECT_LINK_MANAGE_PERMISSION_KEY,
  PRODUCT_SET_PROJECT_LINK_MANAGE_PERMISSION_KEY,
  PRODUCT_SET_SETTINGS_DELETE_PERMISSION_KEY,
  PRODUCT_SET_SETTINGS_EDIT_PERMISSION_KEY,
  PRODUCT_SETTINGS_DELETE_PERMISSION_KEY,
  PRODUCT_SETTINGS_EDIT_PERMISSION_KEY,
} from "@plane/constants";
import type { TProduct } from "@plane/types";

type TProductLike = Pick<TProduct, "my_permission_keys"> | null | undefined;
type TProductKindLike = { is_set?: boolean } | null | undefined;

/**
 * 产品内的按钮显隐统一读产品对象上的 my_permission_keys（后端按当前用户算好）。
 * 产品 / 产品集负责人、工作区管理员、实例管理员在后端已直通，前端不用再叠一层判断。
 */
export const hasProductPermission = (product: TProductLike, ...permissionKeys: string[]) => {
  const held = product?.my_permission_keys ?? [];
  return permissionKeys.some((key) => held.includes(key));
};

export const getProductEditPermissionKey = (product: TProductKindLike) =>
  product?.is_set ? PRODUCT_SET_SETTINGS_EDIT_PERMISSION_KEY : PRODUCT_SETTINGS_EDIT_PERMISSION_KEY;

export const getProductDeletePermissionKey = (product: TProductKindLike) =>
  product?.is_set ? PRODUCT_SET_SETTINGS_DELETE_PERMISSION_KEY : PRODUCT_SETTINGS_DELETE_PERMISSION_KEY;

export const getProductProjectLinkManagePermissionKey = (product: TProductKindLike) =>
  product?.is_set ? PRODUCT_SET_PROJECT_LINK_MANAGE_PERMISSION_KEY : PRODUCT_PROJECT_LINK_MANAGE_PERMISSION_KEY;
