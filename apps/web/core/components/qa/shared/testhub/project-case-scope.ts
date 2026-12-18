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
  /** 所属用例库模块 id（CaseRepositoryModule），未归类为 null */
  moduleId: string | null;
  caseCount?: number;
  /** 库内用例模块数：左栏没选中的库据此决定有没有展开箭头（选中后看实时的模块树） */
  moduleCount?: number;
};

export type TScopeProductGroup = {
  productId: string;
  productName: string;
  productShortName?: string | null;
  productIdentifier: string;
  /** 产品集与所属产品集：切换器据此把集内产品画在产品集下面 */
  productIsSet: boolean;
  productSetId: string | null;
  /** 产品下的用例库分组模块树（CaseRepositoryModule） */
  repositoryModules: TCaseRepositoryModule[];
  repositories: TScopeRepository[];
  /** 这个产品的用例库没取到（通常是没有该产品的用例查看权限） */
  failed: boolean;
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

const fetchProductRepositories = async (
  workspaceSlug: string,
  link: TProductProject
): Promise<TScopeProductGroup> => {
  const base = {
    productId: link.product,
    productName: link.product_name,
    productShortName: link.product_short_name ?? null,
    productIdentifier: link.product_identifier ?? "",
    productIsSet: link.product_is_set,
    productSetId: link.product_set_id,
  };
  try {
    // 逐个产品并发取用例库列表与用例库分组模块树：其中一个没权限不影响其他产品
    const [resp, moduleTreeResp] = await Promise.all([
      repositoryService.getRepositories(workspaceSlug, { product_id: link.product, page_size: 100 }),
      repositoryService.listRepositoryModules(workspaceSlug, link.product),
    ]);
    const rows: any[] = Array.isArray(resp?.data) ? resp.data : [];
    const repositoryModules: TCaseRepositoryModule[] = Array.isArray(moduleTreeResp?.modules)
      ? moduleTreeResp.modules
      : [];
    return {
      ...base,
      failed: false,
      repositoryModules,
      repositories: rows.map((row) => ({
        id: String(row.id),
        name: String(row.name ?? ""),
        moduleId: row.module_id ? String(row.module_id) : null,
        caseCount: typeof row.case_count === "number" ? row.case_count : undefined,
        moduleCount: typeof row.module_count === "number" ? row.module_count : undefined,
      })),
    };
  } catch {
    return { ...base, failed: true, repositoryModules: [], repositories: [] };
  }
};

/** 项目已关联产品及各自的用例库（切换器、项目用例页共用一份 SWR 数据） */
export const useLinkedProductRepositories = (workspaceSlug: string | undefined, projectId: string | undefined) => {
  const { links, isLoading: linksLoading, error: linksError } = useProjectProducts({ workspaceSlug, projectId });
  const orderedLinks = useMemo(() => sortLinksByProductSetTree(links), [links]);
  const productIds = useMemo(() => orderedLinks.map((link) => link.product).join(","), [orderedLinks]);

  const {
    data,
    isLoading: repositoriesLoading,
    mutate,
  } = useSWR(
    workspaceSlug && projectId && links.length > 0
      ? `testhub-linked-repositories-${workspaceSlug}-${projectId}-${productIds}`
      : null,
    workspaceSlug ? () => Promise.all(orderedLinks.map((link) => fetchProductRepositories(workspaceSlug, link))) : null,
    { revalidateOnFocus: false }
  );

  const groups = useMemo<TScopeProductGroup[]>(
    () =>
      data ??
      orderedLinks.map((link) => ({
        productId: link.product,
        productName: link.product_name,
        productShortName: link.product_short_name ?? null,
        productIdentifier: link.product_identifier ?? "",
        productIsSet: link.product_is_set,
        productSetId: link.product_set_id,
        repositoryModules: [],
        repositories: [],
        failed: false,
      })),
    [data, orderedLinks]
  );

  return {
    links,
    groups,
    linksLoading,
    linksError,
    /** 关联产品已取到、各产品的用例库还在取 */
    repositoriesLoading: links.length > 0 && (repositoriesLoading || !data),
    hasNoLinkedProduct: !linksLoading && !linksError && links.length === 0,
    refresh: mutate,
  };
};
