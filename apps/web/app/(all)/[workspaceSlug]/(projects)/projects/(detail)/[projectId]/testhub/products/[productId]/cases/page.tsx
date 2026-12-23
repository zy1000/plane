"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import type { TProductSet } from "@plane/types";
import { RepositoryCasesView } from "@/components/qa/cases/repository-cases-view";
import { TESTHUB_HEADER_ACTIONS_ID } from "@/components/qa/shared/testhub-header-actions";
import {
  useLinkedProductRepositories,
  writeLastProduct,
  writeLastRepository,
} from "@/components/qa/shared/testhub/project-case-scope";
import { ProjectRepositoryEntityBar } from "@/components/qa/shared/testhub/project-repository-entity-bar";
import { tmProjectBasePath, tmProjectProductBasePath } from "@/components/qa/shared/testhub/route-helpers";
import { useProductSets } from "@/hooks/store/use-product-sets";

/**
 * 项目 › 测试 › 测试用例（二级库内用例页）：
 * - 顶部实体栏面包屑：「全部用例库 › 产品名称 › 目录层级 › 当前用例库 ▾」，支持返回一级列表或一步跨产品切库；
 * - 左栏：纯粹展示当前用例库内部的模块目录树（ModuleTreePanel）；
 * - 右栏：当前用例库下的测试用例列表。
 */
export default function ProjectProductCasesPage() {
  const { workspaceSlug, projectId, productId } = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const ws = String(workspaceSlug || "");
  const project = String(projectId || "");
  const product = String(productId || "");
  const repositoryIdFromUrl = searchParams.get("repositoryId");

  const { groups, linksLoading, repositoriesLoading, refresh } = useLinkedProductRepositories(
    ws || undefined,
    project || undefined
  );
  const group = groups.find((item) => item.productId === product);
  const listReady = !linksLoading && !repositoriesLoading && Boolean(group);
  const currentRepository = group?.repositories.find((repo) => repo.id === repositoryIdFromUrl);

  const isProductSet = Boolean(group?.productIsSet);
  const { productSets } = useProductSets(isProductSet && ws ? ws : undefined);
  const setMembers = useMemo<TProductSet["products"] | undefined>(
    () => (isProductSet ? (productSets.find((item) => item.id === product)?.products ?? []) : undefined),
    [isProductSet, product, productSets]
  );

  const isReference = Boolean(currentRepository?.isReference);
  const reference = useMemo(
    () =>
      isReference && group && currentRepository?.sourceSetName
        ? { productIdentifier: group.productIdentifier, productSetName: currentRepository.sourceSetName }
        : null,
    [isReference, group, currentRepository?.sourceSetName]
  );

  const [caseTotal, setCaseTotal] = useState<number | undefined>(undefined);
  const [toolbarHost, setToolbarHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setToolbarHost(document.getElementById(TESTHUB_HEADER_ACTIONS_ID));
  }, []);

  // 未携带 repositoryId 或所带库已不属于当前关联产品：退回一级用例库列表并定位到该产品
  useEffect(() => {
    if (!ws || !project || !product) return;
    if (!repositoryIdFromUrl) {
      router.replace(`${tmProjectBasePath(ws, project)}/cases?productId=${encodeURIComponent(product)}`);
      return;
    }
    if (listReady && !currentRepository) {
      router.replace(`${tmProjectBasePath(ws, project)}/cases?productId=${encodeURIComponent(product)}`);
    }
  }, [ws, project, product, repositoryIdFromUrl, listReady, currentRepository, router]);

  useEffect(() => {
    if (!currentRepository) return;
    writeLastProduct(project, product);
    writeLastRepository(product, currentRepository.id);
    try {
      sessionStorage.setItem("selectedRepositoryId", currentRepository.id);
      sessionStorage.setItem("selectedRepositoryName", currentRepository.name);
    } catch {}
  }, [currentRepository, product, project]);

  if (!ws || !project || !product || !repositoryIdFromUrl) return null;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden">
      <ProjectRepositoryEntityBar
        workspaceSlug={ws}
        projectId={project}
        productId={product}
        repositoryId={repositoryIdFromUrl}
        groups={groups}
        caseTotal={caseTotal}
        onSelectRepository={(nextProductId, nextRepositoryId, nextRepositoryName) => {
          writeLastProduct(project, nextProductId);
          writeLastRepository(nextProductId, nextRepositoryId);
          try {
            sessionStorage.setItem("selectedRepositoryId", nextRepositoryId);
            if (nextRepositoryName) sessionStorage.setItem("selectedRepositoryName", nextRepositoryName);
          } catch {}
          router.push(
            `${tmProjectProductBasePath(ws, project, nextProductId)}/cases?repositoryId=${encodeURIComponent(nextRepositoryId)}`
          );
        }}
      />
      <div className="min-h-0 flex-1">
        <RepositoryCasesView
          key={`${product}:${repositoryIdFromUrl}`}
          workspaceSlug={ws}
          productId={product}
          repositoryId={repositoryIdFromUrl}
          repositoryName={currentRepository?.name ?? ""}
          toolbarPortalEl={toolbarHost}
          onAllTotalChange={setCaseTotal}
          setMembers={setMembers}
          referenceProductId={group?.productSetId ? product : undefined}
          reference={reference}
          onExternalModuleMoved={() => void refresh()}
          createScope={{
            groups,
            onCreated: () => void refresh(),
          }}
        />
      </div>
    </div>
  );
}
