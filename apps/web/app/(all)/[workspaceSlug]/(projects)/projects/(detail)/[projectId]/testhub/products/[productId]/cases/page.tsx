"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Database, Lock } from "lucide-react";
import { RepositoryCasesView, type TCaseModuleTreeSlot } from "@/components/qa/cases/repository-cases-view";
import { TESTHUB_HEADER_ACTIONS_ID } from "@/components/qa/shared/testhub-header-actions";
import { ProjectCaseScopeTree, useCaseScopeTreeUi } from "@/components/qa/shared/testhub/project-case-scope-tree";
import {
  readLastRepository,
  useLinkedProductRepositories,
  writeLastRepository,
} from "@/components/qa/shared/testhub/project-case-scope";
import { useScopeRepositoryModules } from "@/components/qa/shared/testhub/use-scope-repository-modules";
import { tmProductBasePath, tmProjectProductBasePath } from "@/components/qa/shared/testhub/route-helpers";

/** 没有可看的用例库时：左栏仍是产品与用例库树（好换到别的产品），右侧给说明 */
const ScopeOnlyLayout = ({ tree, children }: { tree: ReactNode; children?: ReactNode }) => (
  <div className="flex h-full w-full">
    {tree}
    <div className="min-w-0 flex-1">{children}</div>
  </div>
);

const ScopeState = ({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) => (
  <div className="flex h-full flex-col items-center justify-center gap-2 px-10 pb-10 text-center">
    <span className="mb-3 flex size-16 items-center justify-center rounded-2xl bg-layer-1 text-secondary">{icon}</span>
    <h3 className="text-[17px] leading-snug font-semibold text-primary">{title}</h3>
    <p className="text-14 leading-relaxed text-secondary">{description}</p>
    {action}
  </div>
);

/**
 * 项目 › 测试 › 测试用例：看的是某个关联产品的某个用例库，数据和产品入口是同一份。
 * 与产品入口的区别只在外壳：左栏是「产品 › 用例库模块 › 用例库 › 用例模块」一棵树，表格多一列所属产品，本页操作挂到页签行右侧。
 */
export default function ProjectProductCasesPage() {
  const { workspaceSlug, projectId, productId } = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const ws = String(workspaceSlug || "");
  const project = String(projectId || "");
  const product = String(productId || "");
  const repositoryIdFromUrl = searchParams.get("repositoryId");

  const { groups, repositoriesLoading, refresh } = useLinkedProductRepositories(ws || undefined, project || undefined);
  const group = groups.find((item) => item.productId === product);
  const repositories = group?.repositories;
  const listReady = Boolean(group) && !repositoriesLoading;
  const currentRepository = repositories?.find((repository) => repository.id === repositoryIdFromUrl);

  const scopeTreeUi = useCaseScopeTreeUi();
  const repoModules = useScopeRepositoryModules(ws);
  const { setModuleExpandedKeys } = scopeTreeUi;
  const handleExpandedModuleKeysChange = useCallback(
    (keys: string[]) => {
      if (repositoryIdFromUrl) setModuleExpandedKeys(repositoryIdFromUrl, keys);
    },
    [repositoryIdFromUrl, setModuleExpandedKeys]
  );
  const [toolbarHost, setToolbarHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setToolbarHost(document.getElementById(TESTHUB_HEADER_ACTIONS_ID));
  }, []);

  // 链接里没带用例库（或带的库不属于这个产品）：回到上次看的库，没有就第一个
  useEffect(() => {
    if (!listReady || !repositories || currentRepository) return;
    const last = readLastRepository(product);
    const next = repositories.find((repository) => repository.id === last) ?? repositories[0];
    if (!next) return;
    const params = new URLSearchParams(searchParams.toString());
    // 原来的库不作数了，跟着它的模块定位也一起丢掉
    if (repositoryIdFromUrl) params.delete("moduleId");
    params.set("repositoryId", next.id);
    router.replace(`${tmProjectProductBasePath(ws, project, product)}/cases?${params.toString()}`);
  }, [listReady, repositories, currentRepository, product, project, ws, repositoryIdFromUrl, searchParams, router]);

  // 记住这次看的库；脑图页等仍从 sessionStorage 取当前库
  useEffect(() => {
    if (!currentRepository) return;
    writeLastRepository(product, currentRepository.id);
    try {
      sessionStorage.setItem("selectedRepositoryId", currentRepository.id);
      sessionStorage.setItem("selectedRepositoryName", currentRepository.name);
    } catch {}
  }, [currentRepository, product]);

  if (!ws || !project || !product) return null;

  const renderScopeTree = (moduleSlot?: TCaseModuleTreeSlot) => (
    <ProjectCaseScopeTree
      workspaceSlug={ws}
      groups={groups}
      loading={repositoriesLoading}
      productId={product}
      repositoryId={repositoryIdFromUrl}
      moduleSlot={moduleSlot}
      ui={scopeTreeUi}
      repoModules={repoModules}
      onSelectRepository={(nextProduct, nextRepository) =>
        router.push(
          `${tmProjectProductBasePath(ws, project, nextProduct)}/cases?repositoryId=${encodeURIComponent(nextRepository)}`
        )
      }
      onSelectModule={(nextProduct, nextRepository, nextModule) =>
        router.push(
          `${tmProjectProductBasePath(ws, project, nextProduct)}/cases?repositoryId=${encodeURIComponent(nextRepository)}&moduleId=${encodeURIComponent(nextModule)}`
        )
      }
      onSelectProduct={(nextProduct) => router.push(`${tmProjectProductBasePath(ws, project, nextProduct)}/cases`)}
      onOpenProductDetail={(nextProduct) => router.push(`/${ws}/products/${nextProduct}/overview`)}
      onOpenRepositoryDetail={(nextProduct, nextRepository) =>
        router.push(
          `${tmProductBasePath(ws, nextProduct)}/cases?repositoryId=${encodeURIComponent(nextRepository)}`
        )
      }
      onScopeRefresh={() => void refresh()}
    />
  );

  if (listReady && repositories && repositories.length === 0) {
    return (
      <ScopeOnlyLayout tree={renderScopeTree()}>
        {group?.failed ? (
          <ScopeState
            icon={<Lock className="size-[30px]" strokeWidth={1.5} />}
            title="无权查看该产品的用例"
            description="需要该产品的用例查看权限。"
          />
        ) : (
          <ScopeState
            icon={<Database className="size-[30px]" strokeWidth={1.5} />}
            title="该产品暂无用例库"
            description="用例库在产品的「测试」页中创建。"
            action={
              <Link
                href={tmProductBasePath(ws, product)}
                className="mt-3.5 inline-flex h-9 items-center justify-center rounded-lg bg-accent-primary px-[18px] text-14 font-medium text-on-color transition-colors hover:bg-accent-primary-hover"
              >
                前往产品
              </Link>
            }
          />
        )}
      </ScopeOnlyLayout>
    );
  }

  // 用例库还没定下来（等列表回来后由上面的 effect 补进链接）
  if (!repositoryIdFromUrl) return <ScopeOnlyLayout tree={renderScopeTree()} />;

  return (
    <RepositoryCasesView
      // 换库 / 换产品整体重来：选中的模块、勾选、筛选都是跟着库走的
      key={`${product}:${repositoryIdFromUrl}`}
      workspaceSlug={ws}
      productId={product}
      repositoryId={repositoryIdFromUrl}
      repositoryName={currentRepository?.name ?? ""}
      productName={group?.productName}
      renderTree={renderScopeTree}
      expandedModuleKeys={scopeTreeUi.getModuleExpandedKeys(repositoryIdFromUrl)}
      onExpandedModuleKeysChange={handleExpandedModuleKeysChange}
      toolbarPortalEl={toolbarHost}
      // 新建用例默认当前产品 / 测试库 / 模块，可改到别的关联产品
      createScope={{
        groups,
        onCreated: () => {
          void refresh();
          repoModules.refreshLoaded(Array.from(scopeTreeUi.expandedRepoIds), repositoryIdFromUrl);
        },
      }}
    />
  );
}
