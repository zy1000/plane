"use client";

import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type { TProductSet } from "@plane/types";
import { useProductsContext } from "@/components/products/context";
import { useSetProductTemplateAction } from "@/components/products/use-set-product-template-action";
import { RepositoryCasesView } from "@/components/qa/cases/repository-cases-view";
import { TESTHUB_HEADER_ACTIONS_ID } from "@/components/qa/shared/testhub-header-actions";
import { getCachedRepositoryMeta } from "@/hooks/store/use-case-repository-modules";
import { qaCaseSetToastWarning } from "@/utils/qa-case-error";
import { RepositoryEntityBar } from "../repository-entity-bar";

export default function TestCasesPage() {
  const { workspaceSlug, productId } = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const repositoryIdFromUrl = searchParams.get("repositoryId");
  const [repositoryId, setRepositoryId] = useState<string | null>(repositoryIdFromUrl);
  const [repositoryName, setRepositoryName] = useState<string>("");
  const [caseTotal, setCaseTotal] = useState<number | undefined>(undefined);
  /*
   * 产品集相关（后端 utils/case_product_scope.py）：
   * - 当前是产品集：用例表多「使用范围」列（集内产品来自产品集列表）；
   * - 当前产品属于某个产品集：打开的库若是产品集的（引用），只读 + 转为自有。是不是引用看库记录的所属产品。
   */
  const { products, sets } = useProductsContext();
  const product = products.find((item) => item.id === String(productId || ""));
  // 「从模板导入」空态里的「设置产品模板」：产品去设置页，产品集打开编辑弹窗
  const openSetProductTemplate = useSetProductTemplateAction(
    workspaceSlug ? String(workspaceSlug) : undefined,
    productId ? String(productId) : undefined
  );
  const isProductSet = Boolean(product?.is_set);
  const parentSet = isProductSet ? null : (product?.product_set_detail ?? null);
  const setMembers = useMemo<TProductSet["products"] | undefined>(
    () => (isProductSet ? (sets.productSets.find((item) => item.id === productId)?.products ?? []) : undefined),
    [isProductSet, productId, sets.productSets]
  );
  const [repositoryProductId, setRepositoryProductId] = useState<string | null>(() => {
    const cached = getCachedRepositoryMeta(repositoryIdFromUrl);
    return cached?.product?.id ? String(cached.product.id) : null;
  });
  // 换库后优先用共享缓存里的所属产品，没命中再清空等新库记录回来，避免引用标记闪跳
  useEffect(() => {
    const cached = getCachedRepositoryMeta(repositoryId);
    setRepositoryProductId(cached?.product?.id ? String(cached.product.id) : null);
  }, [repositoryId]);
  const isReference = Boolean(parentSet && repositoryProductId && repositoryProductId !== String(productId || ""));
  const reference = useMemo(
    () =>
      isReference && product && parentSet
        ? { productIdentifier: product.identifier, productSetName: parentSet.name }
        : null,
    [isReference, parentSet, product]
  );
  // 本页操作（搜索 / 筛选 / 新建 / 导入导出）挂到页签行右侧，正文第一行留给实体栏
  const [toolbarHost, setToolbarHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setToolbarHost(document.getElementById(TESTHUB_HEADER_ACTIONS_ID));
  }, []);

  useEffect(() => {
    if (repositoryIdFromUrl) {
      setRepositoryId(repositoryIdFromUrl);
    } else if (typeof window !== "undefined") {
      const storedId = sessionStorage.getItem("selectedRepositoryId");
      if (storedId) setRepositoryId(storedId);
    }
    if (typeof window !== "undefined") {
      const storedName = sessionStorage.getItem("selectedRepositoryName");
      if (storedName) setRepositoryName(storedName);
    }
  }, [repositoryIdFromUrl]);

  // URL 携带 repositoryId 时持久化到 sessionStorage（与原页面在 repositoryId 变化时的写入保持一致）
  useEffect(() => {
    if (!repositoryId) return;
    try {
      if (repositoryIdFromUrl) sessionStorage.setItem("selectedRepositoryId", repositoryIdFromUrl);
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repositoryId]);

  useEffect(() => {
    if (!repositoryId && workspaceSlug) {
      const ws = String(workspaceSlug || "");
      const current = `/${ws}/products/${productId}/testhub/cases${searchParams.toString() ? `?${searchParams.toString()}` : ""}`;
      try {
        qaCaseSetToastWarning("未检测到用例库，请选择一个用例库后自动跳回");
      } catch {}
      router.push(`/${ws}/products/${productId}/testhub?redirect_to=${encodeURIComponent(current)}`);
    }
  }, [repositoryId, workspaceSlug, searchParams, router]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden">
      {/* 实体栏：当前在哪个用例库（切换用例库也在这里） */}
      <RepositoryEntityBar
        workspaceSlug={String(workspaceSlug || "")}
        productId={String(productId || "")}
        repositoryId={repositoryId}
        caseTotal={caseTotal}
        referenceProductId={parentSet ? String(productId || "") : undefined}
        referenceSetName={reference?.productSetName ?? null}
        onRepositoryLoaded={(record) => setRepositoryProductId(record?.product?.id ? String(record.product.id) : null)}
        onRepositoryChange={({ id, name }) => {
          setRepositoryId(id);
          setRepositoryName(name ? String(name) : "");
          try {
            if (id) {
              sessionStorage.setItem("selectedRepositoryId", String(id));
              if (name) sessionStorage.setItem("selectedRepositoryName", String(name));
            } else {
              sessionStorage.removeItem("selectedRepositoryId");
              sessionStorage.removeItem("selectedRepositoryName");
            }
          } catch {}
          const ws = String(workspaceSlug || "");
          const pid = String(productId || "");
          if (id) router.push(`/${ws}/products/${pid}/testhub/cases?repositoryId=${encodeURIComponent(String(id))}`);
          else router.push(`/${ws}/products/${pid}/testhub/cases`);
        }}
      />
      <div className="min-h-0 flex-1">
        <RepositoryCasesView
          workspaceSlug={String(workspaceSlug || "")}
          productId={String(productId || "")}
          repositoryId={repositoryId}
          repositoryName={repositoryName}
          toolbarPortalEl={toolbarHost}
          onAllTotalChange={setCaseTotal}
          setMembers={setMembers}
          referenceProductId={parentSet ? String(productId || "") : undefined}
          reference={reference}
          onSetProductTemplate={openSetProductTemplate}
        />
      </div>
    </div>
  );
}
