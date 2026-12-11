import { observer } from "mobx-react";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { useTemplatePermissions } from "@/components/template-management";
import { ProductCategoriesPage } from "@/components/template-management/product-categories";
import { useUserPermissions } from "@/hooks/store/user";
import type { Route } from "./+types/page";

const TemplateProductCategoriesPage = observer(function TemplateProductCategoriesPage({
  workspaceSlug,
}: {
  workspaceSlug: string;
}) {
  const { workspaceInfoBySlug } = useUserPermissions();
  const { canViewProductTemplates } = useTemplatePermissions(workspaceSlug);

  // 产品模板使用独立权限（workspace.product_template.view / manage）
  if (workspaceInfoBySlug(workspaceSlug) && !canViewProductTemplates)
    return <NotAuthorizedView className="h-full" />;

  return <ProductCategoriesPage workspaceSlug={workspaceSlug} />;
});

export default function TemplateProductCategoriesRoutePage({ params }: Route.ComponentProps) {
  return <TemplateProductCategoriesPage workspaceSlug={params.workspaceSlug} />;
}
