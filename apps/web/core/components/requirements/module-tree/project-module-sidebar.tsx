"use client";

import { useState } from "react";
import { useTranslation } from "@plane/i18n";
import type { TProductProject } from "@plane/types";
import { ScopeTreeAside } from "@/components/products/scope-tree";
import type { TRequirementModulesStore } from "@/hooks/store/use-requirement-modules";
import { ProjectRequirementTree } from "./project-requirement-tree";

type TProps = {
  store: TRequirementModulesStore;
  selectedModuleId: string | null;
  onSelect: (moduleId: string | null) => void;
  productLinks: TProductProject[];
  isProductsLoading: boolean;
  selectedProductId: string | null;
  onSelectProduct: (productId: string | null) => void;
};

/**
 * 项目需求页左侧浏览栏：标题 + 全部收起 + 搜索，下面是「全部需求 → 产品集 / 产品 → 模块」的树，
 * 只做浏览与筛选。产品关联的增删在项目「产品」子菜单页（components/projects/products）。
 *
 * 树的数据来自「已关联需求所涉及的产品模块」（祖先闭包 + 子树计数），项目本身不落模块字段；
 * 关联了但没有需求的产品从关联行里补出来，排在本组末尾。外壳与项目用例 / 评审页共用 ScopeTreeAside。
 */
export const ProjectRequirementModuleSidebar = (props: TProps) => {
  const {
    store,
    selectedModuleId,
    onSelect,
    productLinks,
    isProductsLoading,
    selectedProductId,
    onSelectProduct,
  } = props;
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [collapseSignal, setCollapseSignal] = useState(0);

  return (
    <ScopeTreeAside
      className="hidden sm:flex"
      title={t("project_requirements.tree.title")}
      searchPlaceholder={t("project_requirements.tree.search_placeholder")}
      query={query}
      onQueryChange={setQuery}
      onCollapseAll={() => setCollapseSignal((value) => value + 1)}
      collapseAllLabel={t("project_requirements.tree.collapse_all")}
      clearLabel={t("common.clear")}
    >
      <ProjectRequirementTree
        groups={store.groups}
        total={store.total}
        productLinks={productLinks}
        isProductsLoading={isProductsLoading}
        selectedProductId={selectedProductId}
        selectedModuleId={selectedModuleId}
        onSelect={onSelect}
        onSelectProduct={onSelectProduct}
        query={query}
        collapseSignal={collapseSignal}
      />
    </ScopeTreeAside>
  );
};
