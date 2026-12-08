import { useEffect } from "react";
import { observer } from "mobx-react";
import { Link } from "react-router";
import { useTranslation } from "@plane/i18n";
import { useProjectProduct } from "@/hooks/store/use-project-product";

type Props = {
  workspaceSlug: string;
  projectId: string | undefined;
  /** 点「前往关联」时调用（表单用它关掉弹窗） */
  onNavigate?: () => void;
};

/**
 * 迭代 / 发布表单用：候选池（项目已关联的非产品集产品）为空时，提示先到项目「产品」页关联。
 *
 * 挂载时重拉一次产品池：池由 project-wrapper 预热后不再刷新，用户刚去「产品」页关联完
 * 回来开表单，不重拉就还是旧的空池。
 */
export const ProjectProductPoolHint = observer(function ProjectProductPoolHint(props: Props) {
  const { workspaceSlug, projectId, onNavigate } = props;
  const { t } = useTranslation();
  const { getProductById, getProjectProductIds, fetchProducts } = useProjectProduct();

  useEffect(() => {
    if (workspaceSlug && projectId) void fetchProducts(workspaceSlug, projectId).catch(() => undefined);
  }, [workspaceSlug, projectId, fetchProducts]);

  const pooledIds = projectId ? getProjectProductIds(projectId) : null;
  // 池还没拉到时不提示，免得闪一下
  if (!projectId || !pooledIds) return null;
  if (pooledIds.some((productId) => !getProductById(productId)?.is_set)) return null;

  return (
    <p className="text-11 text-secondary">
      {t("product_field.no_linked_products_hint")}
      <Link
        to={`/${workspaceSlug}/projects/${projectId}/products`}
        className="ml-1 text-accent-primary hover:underline"
        onClick={onNavigate}
      >
        {t("product_field.go_link_products")}
      </Link>
    </p>
  );
});
