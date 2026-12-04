import { useEffect, useState } from "react";
import type { TProductCategory } from "@plane/types";
import { useProductTemplate } from "@/hooks/store/use-product-template";
import { RepositoryService } from "@/services/qa/repository.service";

const repositoryService = new RepositoryService();

const toList = (response: unknown): Record<string, unknown>[] => {
  if (Array.isArray(response)) return response;
  const payload = response as { data?: unknown; results?: unknown } | null;
  const list = payload?.data ?? payload?.results;
  return Array.isArray(list) ? list : [];
};

/**
 * 产品下用例库所属产品的产品模板：用例库第一层由它统一维护，「从模板导入」只列同模板的模板库。
 *
 * 用例库列表接口（depth=1）把所属产品整行带出来，从里面读 product_template —— 产品入口和项目入口
 * 都能用，不依赖产品列表上下文。repositoryId 为空时不拉。
 * templateId：undefined = 还在取，null = 所属产品没设置产品模板（或是模板库）。
 */
export const useRepositoryProductTemplate = (
  workspaceSlug: string | undefined,
  repositoryId: string | null | undefined
): { templateId: string | null | undefined; template: TProductCategory | null; isLoading: boolean } => {
  const [templateId, setTemplateId] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    setTemplateId(undefined);
    if (!workspaceSlug || !repositoryId) return;
    let cancelled = false;
    repositoryService
      .getRepositories(workspaceSlug, { id: repositoryId, page: 1, page_size: 1 })
      .then((response) => {
        if (cancelled) return;
        const product = toList(response)[0]?.product as { product_template?: string | null } | null | undefined;
        setTemplateId(product && typeof product === "object" ? (product.product_template ?? null) : null);
      })
      .catch(() => {
        if (!cancelled) setTemplateId(null);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceSlug, repositoryId]);

  const { template, isLoading } = useProductTemplate(workspaceSlug, templateId ?? null);
  return {
    templateId,
    template,
    isLoading: Boolean(workspaceSlug && repositoryId) && (templateId === undefined || isLoading),
  };
};
