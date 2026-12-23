import { useMemo } from "react";
import useSWR from "swr";
import type { TProductProject } from "@plane/types";
import { buildProductSetTree, flattenProductSetTree } from "@/utils/product-set-tree";
import { useProjectProducts } from "@/hooks/store/use-project-products";
import { RepositoryService, type TCaseRepositoryModule } from "@/services/qa/repository.service";

/**
 * 项目里看产品用例时的「范围」：哪个关联产品、哪个用例库。
 * 用例归产品（2026-11），项目只是入口：一次看一个产品，记住上次看的产品和用例库。
 */

export type TScopeRepository = {
  id: string;
  name: string;
  description: string;
  /** 所属用例库模块 id（CaseRepositoryModule），未归类或引用库为 null */
  moduleId: string | null;
  caseCount?: number;
  /** 库内用例模块数 */
  moduleCount?: number;
  createdAt?: string | null;
  createdBy?: { id: string; display_name: string } | null;
  /** 是否引用自所属产品集的用例库（只读） */
  isReference: boolean;
  sourceSetId?: string | null;
  sourceSetName?: string | null;
};

export type TScopeProductGroup = {
  productId: string;
  productName: string;
  productShortName?: string | null;
  productIdentifier: string;
  /** 产品集与所属产品集：切换器据此把集内产品画在产品集下面 */
  productIsSet: boolean;
  productSetId: string | null;
  productSetName: string | null;
  /** 产品下的用例库分组模块树（CaseRepositoryModule） */
  repositoryModules: TCaseRepositoryModule[];
  repositories: TScopeRepository[];
  /** 这个产品的用例库没取到（通常是没有该产品的用例查看权限） */
  failed: boolean;
  /** 是否具备该产品的用例库及用例库模块管理权限 */
  canManageRepositories: boolean;
  /** 是否具备该产品的用例库模块管理权限（拖拽/排序用例库模块） */
  canManageRepositoryModules: boolean;
  /** 是否具备该产品的用例模块管理权限（拖拽/排序/跨库移动用例模块） */
  canManageCaseModules: boolean;
  /** 该产品用例库一级模块是否受产品模板锁定 */
  rootLocked: boolean;
};

const repositoryService = new RepositoryService();

const lastProductKey = (projectId: string) => `testhub_last_product_${projectId}`;
const lastRepositoryKey = (productId: string) => `testhub_last_repository_${productId}`;

const readStorage = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const writeStorage = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {}
};

export const readLastProduct = (projectId: string) => readStorage(lastProductKey(projectId));
export const writeLastProduct = (projectId: string, productId: string) =>
  writeStorage(lastProductKey(projectId), productId);
export const readLastRepository = (productId: string) => readStorage(lastRepositoryKey(productId));
export const writeLastRepository = (productId: string, repositoryId: string) =>
  writeStorage(lastRepositoryKey(productId), repositoryId);

/** 进项目「测试用例 / 用例评审」时默认看哪个产品：上次看的还关联着就用它，否则第一个 */
export const pickDefaultProduct = (projectId: string, links: TProductProject[]): string | null => {
  const last = readLastProduct(projectId);
  if (last && links.some((link) => link.product === last)) return last;
  return links[0]?.product ?? null;
};

/** 关联行按产品集父子排：产品集、它的集内产品、下一个产品集…、独立产品（只影响切换器里的顺序） */
export const sortLinksByProductSetTree = (links: TProductProject[]): TProductProject[] =>
  flattenProductSetTree(
    buildProductSetTree(links, {
      getId: (link) => link.product,
      isSet: (link) => link.product_is_set,
      getSetId: (link) => link.product_set_id,
    })
  ).map(({ item }) => item);

/** 项目已关联产品及各自的用例库（切换器、项目用例页共用一份 SWR 数据） */
export const useLinkedProductRepositories = (workspaceSlug: string | undefined, projectId: string | undefined) => {
  const { links, isLoading: linksLoading, error: linksError } = useProjectProducts({ workspaceSlug, projectId });
  const orderedLinks = useMemo(() => sortLinksByProductSetTree(links), [links]);

  // 与项目关联产品并行一次批量取回全部关联产品的用例库与用例库模块树（替代逐产品 2N 路扇出）
  const {
    data: scopeResp,
    isLoading: repositoriesLoading,
    mutate,
  } = useSWR(
    workspaceSlug && projectId ? `testhub-project-case-scope-${workspaceSlug}-${projectId}` : null,
    workspaceSlug && projectId ? () => repositoryService.getProjectCaseScope(workspaceSlug, projectId) : null,
    { revalidateOnFocus: false }
  );

  const groups = useMemo<TScopeProductGroup[]>(() => {
    const scopeProducts = scopeResp?.products;
    return orderedLinks.map((link) => {
      const entry = scopeProducts?.[link.product];
      const canManageRepo = Boolean(entry?.can_manage_repository_modules);
      return {
        productId: link.product,
        productName: link.product_name,
        productShortName: link.product_short_name ?? null,
        productIdentifier: link.product_identifier ?? "",
        productIsSet: link.product_is_set,
        productSetId: link.product_set_id,
        productSetName: link.product_set_name ?? null,
        failed: entry ? Boolean(entry.failed) : false,
        canManageRepositories: canManageRepo,
        canManageRepositoryModules: canManageRepo,
        canManageCaseModules: Boolean(entry?.can_manage_case_modules),
        rootLocked: Boolean(entry?.root_locked),
        repositoryModules: entry?.repository_modules ?? [],
        repositories: (entry?.repositories ?? []).map((row) => ({
          id: String(row.id),
          name: String(row.name ?? ""),
          description: String(row.description ?? ""),
          moduleId: row.module_id ? String(row.module_id) : null,
          caseCount: typeof row.case_count === "number" ? row.case_count : undefined,
          moduleCount: typeof row.module_count === "number" ? row.module_count : undefined,
          createdAt: row.created_at ?? null,
          createdBy: row.created_by ?? null,
          isReference: Boolean(row.is_reference),
          sourceSetId: row.source_set_id ?? null,
          sourceSetName: row.source_set_name ?? null,
        })),
      };
    });
  }, [scopeResp, orderedLinks]);

  return {
    links,
    groups,
    linksLoading,
    linksError,
    /** 关联产品已取到、各产品的用例库还在取 */
    repositoriesLoading: links.length > 0 && (repositoriesLoading || !scopeResp),
    hasNoLinkedProduct: !linksLoading && !linksError && links.length === 0,
    refresh: mutate,
  };
};
