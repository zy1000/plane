"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Layers } from "lucide-react";
import { SearchIcon } from "@plane/propel/icons";
import { Breadcrumbs } from "@plane/ui";
import { cn } from "@plane/utils";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { ButtonAvatars } from "@/components/dropdowns/member/avatar";
import { UNASSIGNED_MODULE_KEY, UNASSIGNED_MODULE_LABEL } from "@/components/qa/module-tree";
import { TestHubEntityBar } from "@/components/qa/shared/testhub-entity-bar";
import { getCachedRepositoryMeta } from "@/hooks/store/use-case-repository-modules";
import { findRepoModuleTrail } from "./project-case-scope-tree";
import type { TScopeProductGroup, TScopeRepository } from "./project-case-scope";
import { tmProjectBasePath } from "./route-helpers";

type TProps = {
  workspaceSlug: string;
  projectId: string;
  productId: string;
  repositoryId: string;
  groups: TScopeProductGroup[];
  caseTotal?: number;
  onSelectRepository: (nextProductId: string, nextRepositoryId: string, nextRepositoryName?: string) => void;
};

/**
 * 项目 › 测试 › 测试用例（二级库内页）顶部实体栏：
 * 左侧面包屑：「全部用例库 › 产品名称 › 目录层级 › 当前用例库 ▾」（支持一步跨产品分组切库）；
 * 右侧元信息：所属产品 / 用例数 / 创建者。
 */
export function ProjectRepositoryEntityBar({
  workspaceSlug,
  projectId,
  productId,
  repositoryId,
  groups,
  caseTotal,
  onSelectRepository,
}: TProps) {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [query, setQuery] = useState("");
  const dropdownWrapRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!dropdownOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (dropdownWrapRef.current && !dropdownWrapRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    requestAnimationFrame(() => searchInputRef.current?.focus());
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [dropdownOpen]);

  const currentGroup = useMemo(() => groups.find((item) => item.productId === productId), [groups, productId]);
  const currentRepo: TScopeRepository | undefined = useMemo(
    () => currentGroup?.repositories.find((item) => item.id === repositoryId),
    [currentGroup, repositoryId]
  );

  const cachedMeta = getCachedRepositoryMeta(repositoryId);
  const displayRepoName = currentRepo?.name || cachedMeta?.name || "…";
  const isReference = Boolean(currentRepo?.isReference);
  const referenceSetName = currentRepo?.sourceSetName ?? null;
  const total = caseTotal ?? currentRepo?.caseCount ?? cachedMeta?.case_count;
  const creator = currentRepo?.createdBy ?? cachedMeta?.created_by;

  const moduleAncestors = useMemo(() => {
    if (!currentGroup || !currentRepo || currentRepo.isReference || !currentRepo.moduleId) return null;
    return findRepoModuleTrail(currentGroup.repositoryModules, currentRepo.moduleId);
  }, [currentGroup, currentRepo]);

  const isUnassigned = Boolean(currentGroup && currentRepo && !currentRepo.isReference && !currentRepo.moduleId);

  const listBaseHref = `${tmProjectBasePath(workspaceSlug, projectId)}/cases`;
  const productHref = `${listBaseHref}?productId=${encodeURIComponent(productId)}`;

  const q = query.trim().toLowerCase();
  const filteredGroups = useMemo(() => {
    return groups
      .filter((group) => !group.failed && group.repositories.length > 0)
      .map((group) => {
        const prodMatched =
          !q ||
          group.productName.toLowerCase().includes(q) ||
          group.productIdentifier.toLowerCase().includes(q) ||
          (group.productShortName ?? "").toLowerCase().includes(q);
        const repos = prodMatched
          ? group.repositories
          : group.repositories.filter((repo) => repo.name.toLowerCase().includes(q));
        return { group, repos };
      })
      .filter((entry) => entry.repos.length > 0);
  }, [groups, q]);

  return (
    <TestHubEntityBar
      className="[&>div:first-child_.font-medium]:font-normal"
      meta={
        <>
          {currentGroup && (
            <>
              <TestHubEntityBar.Meta label="所属产品">
                {currentGroup.productIdentifier && (
                  <span className="rounded bg-layer-1 px-1 font-mono text-11 font-semibold leading-[17px] text-secondary">
                    {currentGroup.productIdentifier}
                  </span>
                )}
                <span className="max-w-[200px] truncate">{currentGroup.productName}</span>
              </TestHubEntityBar.Meta>
              <TestHubEntityBar.Divider />
            </>
          )}
          <TestHubEntityBar.Meta label={isReference ? "引用用例" : "用例"}>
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
      <Breadcrumbs.Item component={<BreadcrumbLink href={listBaseHref} label="全部用例库" />} />
      {currentGroup && (
        <Breadcrumbs.Item component={<BreadcrumbLink href={productHref} label={currentGroup.productName} />} />
      )}
      {moduleAncestors?.map((mod) => (
        <Breadcrumbs.Item
          key={mod.id}
          component={
            <BreadcrumbLink
              href={`${productHref}&moduleId=${encodeURIComponent(mod.id)}`}
              label={mod.name}
            />
          }
        />
      ))}
      {isUnassigned && (
        <Breadcrumbs.Item
          key={UNASSIGNED_MODULE_KEY}
          component={
            <BreadcrumbLink
              href={`${productHref}&moduleId=${encodeURIComponent(UNASSIGNED_MODULE_KEY)}`}
              label={UNASSIGNED_MODULE_LABEL}
            />
          }
        />
      )}
      <Breadcrumbs.Item
        key="current-repository"
        component={
          <div ref={dropdownWrapRef} className="relative flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setDropdownOpen((prev) => !prev);
                setQuery("");
              }}
              className={cn(
                "inline-flex h-7 min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-13 font-semibold text-primary transition-colors hover:bg-layer-1",
                dropdownOpen && "bg-layer-1"
              )}
            >
              <span className="max-w-[240px] truncate">{displayRepoName}</span>
              <ChevronDown className="size-3.5 shrink-0 text-tertiary" />
            </button>
            {isReference && (
              <span
                title={referenceSetName ? `产品集「${referenceSetName}」引用用例库，只读` : "产品集引用用例库，只读"}
                className="inline-flex h-[22px] shrink-0 items-center gap-1 rounded-md bg-accent-subtle px-2 text-12 font-medium text-accent-primary"
              >
                <Layers className="size-3" />
                产品集
              </span>
            )}

            {dropdownOpen && (
              <div className="absolute top-[calc(100%+6px)] left-0 z-[80] flex w-[328px] flex-col overflow-hidden rounded-lg border border-subtle bg-surface-1 shadow-lg">
                <div className="border-b border-subtle p-2">
                  <label className="flex h-8 items-center gap-2 rounded-md border border-subtle bg-surface-1 px-2.5 text-placeholder focus-within:border-accent-strong">
                    <SearchIcon className="size-3.5 shrink-0" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setDropdownOpen(false);
                      }}
                      placeholder="搜索并切换用例库…"
                      className="min-w-0 flex-1 border-none bg-transparent text-13 text-primary placeholder:text-placeholder focus:outline-none"
                    />
                  </label>
                </div>
                <div className="vertical-scrollbar scrollbar-sm max-h-[300px] overflow-y-auto p-1">
                  {filteredGroups.length === 0 ? (
                    <div className="px-3 py-6 text-center text-12 text-tertiary">无匹配用例库</div>
                  ) : (
                    filteredGroups.map(({ group, repos }) => (
                      <div key={group.productId} className="mb-1 last:mb-0">
                        <div className="flex items-center gap-1.5 px-2 pt-1.5 pb-1 text-11 font-semibold text-tertiary">
                          {group.productIdentifier && (
                            <span className="shrink-0 rounded bg-layer-1 px-1 font-mono text-11 font-semibold leading-[16px] text-secondary">
                              {group.productIdentifier}
                            </span>
                          )}
                          <span className="truncate">{group.productName}</span>
                        </div>
                        {repos.map((repo) => {
                          const active = group.productId === productId && repo.id === repositoryId;
                          return (
                            <button
                              key={`${group.productId}:${repo.id}`}
                              type="button"
                              onClick={() => {
                                setDropdownOpen(false);
                                onSelectRepository(group.productId, repo.id, repo.name);
                              }}
                              className={cn(
                                "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-13 transition-colors",
                                active
                                  ? "bg-accent-subtle font-semibold text-accent-primary"
                                  : "text-primary hover:bg-layer-1"
                              )}
                            >
                              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                                <span className="truncate">{repo.name}</span>
                                {repo.isReference && (
                                  <span className="inline-flex h-[18px] shrink-0 items-center rounded bg-accent-subtle px-1.5 text-11 font-medium text-accent-primary">
                                    产品集
                                  </span>
                                )}
                              </span>
                              {typeof repo.caseCount === "number" && (
                                <span className="shrink-0 text-12 text-tertiary tabular-nums">
                                  {repo.caseCount.toLocaleString()}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        }
      />
    </TestHubEntityBar>
  );
}
