/**
 * 项目「产品」页：往本项目已关联的产品集里加产品，加完顺带把这些产品关联到本项目。
 *
 * 候选与产品管理里的「添加产品」同一个弹窗：只能勾还没加入任何产品集的产品（一个产品只能属于一个产品集）。
 * 两步串行、不是原子的：加入产品集失败就停、弹窗不关；加入成功但关联失败只提示、不回滚加入
 * （同「创建产品集后自动关联」）。关联接口对已关联的产品是无操作，所以不用先剔除。
 */
import { useMemo, useState } from "react";
import { Link2 } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TProduct, TProductProject } from "@plane/types";
import { AddProductsModal } from "@/components/products/sets/add-products-modal";
import { ProductKindIcon } from "@/components/products/sets/product-set-tree";
import { useProductSetMemberActions } from "@/hooks/store/use-product-set-members";
import type { TProductSetRequestError } from "@/hooks/store/use-product-sets";

type TProps = {
  workspaceSlug: string;
  /** 产品集那一行的关联记录；null 时弹窗关闭 */
  productSetLink: TProductProject | null;
  /** 工作区里当前用户可见的产品（可能混有产品集，这里滤掉） */
  products: TProduct[];
  isLinking: boolean;
  linkProducts: (productIds: string[]) => Promise<void>;
  onClose: () => void;
  /** 加入产品集之后：产品的「所属产品集」、产品集的集内产品都变了，由调用方重拉 */
  onMembersChanged: () => void;
};

export function ProjectSetAddProductsModal({
  workspaceSlug,
  productSetLink,
  products,
  isLinking,
  linkProducts,
  onClose,
  onMembersChanged,
}: TProps) {
  const { t } = useTranslation();
  const { isMutating, addMembers } = useProductSetMemberActions(workspaceSlug || undefined);
  const candidates = useMemo(() => products.filter((product) => !product.is_set), [products]);
  // 关闭动画期间 productSetLink 已是 null，留住上一次的产品集，免得列表和代号筛选在淡出时跳一下
  const [shownLink, setShownLink] = useState(productSetLink);
  if (productSetLink && productSetLink !== shownLink) setShownLink(productSetLink);

  const handleSubmit = (productIds: string[]) => {
    const target = productSetLink;
    if (!target) return;
    void (async () => {
      try {
        await addMembers(target.product, productIds);
      } catch (requestError) {
        const code = (requestError as TProductSetRequestError | undefined)?.code;
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message: t(
            code === "PRODUCT_ALREADY_IN_SET"
              ? "workspace_product_sets.errors.product_already_in_set"
              : "workspace_product_sets.toast.failed"
          ),
        });
        // 多半是别人刚把其中某个产品加进了别的产品集，重拉一次让候选列表回到真实状态
        onMembersChanged();
        return;
      }
      onMembersChanged();
      try {
        await linkProducts(productIds);
        setToast({
          type: TOAST_TYPE.SUCCESS,
          title: t("success"),
          message: t("project_products.sets.toast_products_added", { count: productIds.length }),
        });
      } catch {
        setToast({
          type: TOAST_TYPE.WARNING,
          title: t("project_products.sets.add_link_failed_title"),
          message: t("project_products.sets.create_link_failed"),
        });
      }
      onClose();
    })();
  };

  return (
    <AddProductsModal
      isOpen={productSetLink !== null}
      productSetId={shownLink?.product ?? ""}
      productSetCode={shownLink?.product_code ?? ""}
      products={candidates}
      isSubmitting={isMutating || isLinking}
      handleClose={onClose}
      onSubmit={handleSubmit}
      headerContext={
        shownLink && (
          <span className="inline-flex h-6 min-w-0 items-center gap-1.5 rounded-md bg-layer-1 pr-2 pl-1 text-13 font-medium text-secondary">
            <ProductKindIcon isSet size="sm" />
            <span className="truncate" title={shownLink.product_name}>
              {shownLink.product_name || shownLink.product_identifier}
            </span>
            {shownLink.product_name && (
              <span className="shrink-0 font-mono text-12 text-tertiary">{shownLink.product_identifier}</span>
            )}
          </span>
        )
      }
      footerNote={
        <span className="flex min-w-0 items-center gap-1.5 text-12 text-tertiary">
          <Link2 className="size-3.5 shrink-0" />
          <span className="truncate">{t("project_products.sets.add_products_footer_note")}</span>
        </span>
      }
    />
  );
}
