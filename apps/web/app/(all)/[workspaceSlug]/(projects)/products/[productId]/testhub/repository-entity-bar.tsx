"use client";

import { useEffect, useMemo, useState } from "react";
import { Layers } from "lucide-react";
import { Breadcrumbs } from "@plane/ui";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { ButtonAvatars } from "@/components/dropdowns/member/avatar";
import { TestHubEntityBar } from "@/components/qa/shared/testhub-entity-bar";
import { buildRepositoryModulePathMap, useCaseRepositoryModules } from "@/hooks/store/use-case-repository-modules";
import { RepositoryService } from "@/services/qa/repository.service";
import { RepositorySelect } from "./repository-select";

const repositoryService = new RepositoryService();

export type TRepositoryMeta = {
  id?: string;
  /** depth=1：所属产品整行；集内产品看产品集的库时它是产品集 */
  product?: { id: string } | null;
  module_id?: string | null;
  case_count?: number;
  created_by?: { id: string; display_name?: string } | null;
};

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
 * 库内用例页的实体栏：「用例库 › 当前库 ▾」+ 用例数 / 所属模块 / 创建者。
 * 用例库列表页有同一条栏（只有「用例库」一级），两页靠这一行的层级区分。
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
  const [repository, setRepository] = useState<TRepositoryMeta | null>(null);
  const { modules } = useCaseRepositoryModules(workspaceSlug || undefined, productId || undefined);
  const modulePathMap = useMemo(() => buildRepositoryModulePathMap(modules), [modules]);

  useEffect(() => {
    setRepository(null);
    if (!workspaceSlug || !repositoryId) return;
    let cancelled = false;
    repositoryService
      .getRepositories(workspaceSlug, {
        id: repositoryId,
        ...(referenceProductId ? { reference_product_id: referenceProductId } : {}),
      })
      .then((response) => {
        if (cancelled) return;
        const record = response?.data?.[0] ?? null;
        setRepository(record);
        onRepositoryLoaded?.(record);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // onRepositoryLoaded 只在取到时调一次，不随调用方重渲染重新拉
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceSlug, repositoryId, referenceProductId]);

  const total = caseTotal ?? repository?.case_count;
  const modulePath = repository?.module_id ? modulePathMap.get(repository.module_id) : undefined;
  const creator = repository?.created_by;

  return (
    <TestHubEntityBar
      meta={
        <>
          <TestHubEntityBar.Meta label={referenceSetName ? "引用用例" : "用例"}>
            {total?.toLocaleString() ?? "—"}
          </TestHubEntityBar.Meta>
          {modulePath && (
            <>
              <TestHubEntityBar.Divider />
              <TestHubEntityBar.Meta label="所属模块">
                <span className="max-w-[220px] truncate" title={modulePath}>
                  {modulePath}
                </span>
              </TestHubEntityBar.Meta>
            </>
          )}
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
      <Breadcrumbs.Item
        component={<BreadcrumbLink href={`/${workspaceSlug}/products/${productId}/testhub`} label="用例库" />}
      />
      <Breadcrumbs.Item
        component={
          <span className="flex min-w-0 items-center gap-1.5">
            <RepositorySelect
              key={`repository-select-${repositoryId || "all"}`}
              workspaceSlug={workspaceSlug}
              productId={productId}
              className="inline-flex"
              buttonClassName="min-w-0 border-0 px-1.5 py-1 text-14 font-semibold text-primary hover:bg-layer-1 cursor-pointer gap-2 h-full"
              labelClassName="max-w-[240px] leading-4"
              defaultRepositoryId={repositoryId}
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
    </TestHubEntityBar>
  );
}
