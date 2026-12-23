"use client";

import { useEffect, useMemo, useState } from "react";
import { Layers } from "lucide-react";
import { Breadcrumbs } from "@plane/ui";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { ButtonAvatars } from "@/components/dropdowns/member/avatar";
import { UNASSIGNED_MODULE_KEY, UNASSIGNED_MODULE_LABEL } from "@/components/qa/module-tree";
import { TestHubEntityBar } from "@/components/qa/shared/testhub-entity-bar";
import {
  findRepositoryModuleAncestors,
  getCachedRepositoryMeta,
  primeRepositoryMetaCache,
  readStoredRepositoryMeta,
  type TRepositoryMeta,
  useCaseRepositoryModules,
} from "@/hooks/store/use-case-repository-modules";
import { RepositoryService } from "@/services/qa/repository.service";
import { RepositorySelect } from "./repository-select";

const repositoryService = new RepositoryService();

export type { TRepositoryMeta };

type TRepositoryEntityBarProps = {
  workspaceSlug: string;
  productId: string;
  repositoryId: string | null;
  /** 库内用例总数，跟着用例增删实时变；还没拿到时用列表接口带回的数 */
  caseTotal?: number;
  onRepositoryChange: (repository: { id: string | null; name?: string | null }) => void;
  /**
   * 本产品属于某个产品集时传本产品 id：取库记录时带上（引用的库凭本产品权限读），
   * 切换下拉里也并入引用的产品集用例库。
   */
  referenceProductId?: string;
  /** 打开的是产品集的库（引用）时传产品集名：库名后挂「产品集」标记，计数改叫「引用用例」 */
  referenceSetName?: string | null;
  /** 库记录取到后回调（页面据此判断是不是引用的库） */
  onRepositoryLoaded?: (repository: TRepositoryMeta | null) => void;
};

/**
 * 库内用例页的实体栏：「用例库 › 目录层级 › 当前库 ▾」+ 用例数 / 创建者。
 * 点击「用例库」回到全部用例库，点击任意一级目录回到列表页并定位展开该目录，点击当前库名称可快速切换。
 */
export function RepositoryEntityBar(props: TRepositoryEntityBarProps) {
  const {
    workspaceSlug,
    productId,
    repositoryId,
    caseTotal,
    onRepositoryChange,
    referenceProductId,
    referenceSetName,
    onRepositoryLoaded,
  } = props;
  const [repository, setRepository] = useState<TRepositoryMeta | null>(() => getCachedRepositoryMeta(repositoryId));
  const [settledRepoId, setSettledRepoId] = useState<string | null>(() =>
    getCachedRepositoryMeta(repositoryId) ? repositoryId : null
  );
  const { modules, hasLoaded: modulesReady } = useCaseRepositoryModules(
    workspaceSlug || undefined,
    productId || undefined
  );

  // 切库那一帧直接同步命中缓存，不等 useEffect 即可零闪烁切换到新库的目录与名称
  const activeRepository =
    repositoryId && repository?.id && String(repository.id) === String(repositoryId)
      ? repository
      : getCachedRepositoryMeta(repositoryId);
  const repoReady = !repositoryId || Boolean(activeRepository) || settledRepoId === repositoryId;

  useEffect(() => {
    if (!workspaceSlug || !repositoryId) {
      setRepository(null);
      setSettledRepoId(null);
      return;
    }
    const cached = getCachedRepositoryMeta(repositoryId) ?? readStoredRepositoryMeta(repositoryId);
    if (cached) {
      setRepository(cached);
      setSettledRepoId(repositoryId);
      onRepositoryLoaded?.(cached);
    }
    let cancelled = false;
    repositoryService
      .getRepositories(workspaceSlug, {
        id: repositoryId,
        ...(referenceProductId ? { reference_product_id: referenceProductId } : {}),
      })
      .then((response) => {
        if (cancelled) return;
        const record = response?.data?.[0] ?? null;
        if (record) primeRepositoryMetaCache([record], { persist: true });
        setRepository(record);
        setSettledRepoId(repositoryId);
        onRepositoryLoaded?.(record);
      })
      .catch(() => {
        if (!cancelled) setSettledRepoId(repositoryId);
      });
    return () => {
      cancelled = true;
    };
    // onRepositoryLoaded 只在取到时调一次，不随调用方重渲染重新拉
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceSlug, repositoryId, referenceProductId]);

  const total = caseTotal ?? activeRepository?.case_count;
  const isOwnRepository =
    Boolean(activeRepository) &&
    !referenceSetName &&
    (!activeRepository?.product?.id || String(activeRepository.product.id) === String(productId));
  const moduleAncestors = useMemo(
    () => (isOwnRepository ? findRepositoryModuleAncestors(modules, activeRepository?.module_id) : null),
    [isOwnRepository, modules, activeRepository?.module_id]
  );
  const isUnassigned = isOwnRepository && !activeRepository?.module_id;
  // 冷启动直达且无任何缓存时，等库元信息与目录树就绪后一次性渲染完整路径，避免先出库名再被目录挤跑
  const isPathPending =
    Boolean(repositoryId) &&
    (!repoReady || (Boolean(activeRepository?.module_id) && isOwnRepository && !modulesReady));
  const creator = activeRepository?.created_by;
  const listBaseHref = `/${workspaceSlug}/products/${productId}/testhub`;

  return (
    <TestHubEntityBar
      className="[&>div:first-child_.font-medium]:font-normal"
      meta={
        <>
          <TestHubEntityBar.Meta label={referenceSetName ? "引用用例" : "用例"}>
            {total?.toLocaleString() ?? "—"}
          </TestHubEntityBar.Meta>
          {creator?.id && (
            <>
              <TestHubEntityBar.Divider />
              <TestHubEntityBar.Meta label="创建者">
                <ButtonAvatars userIds={creator.id} size="sm" showTooltip={false} />
                {creator.display_name}
              </TestHubEntityBar.Meta>
            </>
          )}
        </>
      }
    >
      <Breadcrumbs.Item component={<BreadcrumbLink href={listBaseHref} label="用例库" />} />
      {isPathPending && (
        <Breadcrumbs.Item
          key="path-loading"
          component={
            <span className="inline-flex items-center gap-2 px-1.5">
              <span className="inline-block h-4 w-24 animate-pulse rounded-sm bg-layer-1" />
              <span className="inline-block h-4 w-32 animate-pulse rounded-sm bg-layer-1" />
            </span>
          }
        />
      )}
      {!isPathPending &&
        moduleAncestors?.map((mod) => (
          <Breadcrumbs.Item
            key={mod.id}
            component={
              <BreadcrumbLink href={`${listBaseHref}?moduleId=${encodeURIComponent(mod.id)}`} label={mod.name} />
            }
          />
        ))}
      {!isPathPending && isUnassigned && (
        <Breadcrumbs.Item
          key={UNASSIGNED_MODULE_KEY}
          component={
            <BreadcrumbLink
              href={`${listBaseHref}?moduleId=${encodeURIComponent(UNASSIGNED_MODULE_KEY)}`}
              label={UNASSIGNED_MODULE_LABEL}
            />
          }
        />
      )}
      {!isPathPending && (
        <Breadcrumbs.Item
          key="current-repository"
          component={
            <span className="flex min-w-0 items-center gap-1.5">
              <RepositorySelect
                workspaceSlug={workspaceSlug}
                productId={productId}
                className="inline-flex"
                buttonClassName="min-w-0 border-0 px-1.5 py-1 text-13 font-normal text-primary hover:bg-layer-1 cursor-pointer gap-2 h-full"
                labelClassName="max-w-[240px] leading-4"
                defaultRepositoryId={repositoryId}
                fallbackLabel={activeRepository?.name}
                allowAll={false}
                onRepositoryChange={onRepositoryChange}
                referenceProductId={referenceProductId}
              />
              {referenceSetName && (
                <span
                  title={`来自产品集「${referenceSetName}」，只读`}
                  className="inline-flex h-[22px] shrink-0 items-center gap-1 rounded-md bg-accent-subtle px-2 text-12 font-medium text-accent-primary"
                >
                  <Layers className="size-3" />
                  产品集
                </span>
              )}
            </span>
          }
        />
      )}
    </TestHubEntityBar>
  );
}
