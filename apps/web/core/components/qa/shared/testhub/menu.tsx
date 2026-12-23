"use client";

import { usePathname, useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import React from "react";
import { observer } from "mobx-react";
import {
  PRODUCT_CASE_REVIEW_CREATE_PERMISSION_KEY,
  PRODUCT_CASE_REVIEW_VIEW_PERMISSION_KEY,
  PRODUCT_TEST_CASE_REPOSITORY_MANAGE_PERMISSION_KEY,
  PRODUCT_TEST_CASE_VIEW_PERMISSION_KEY,
  PROJECT_QA_PLAN_VIEW_PERMISSION_KEY,
  PROJECT_QA_REPORT_VIEW_PERMISSION_KEY,
} from "@plane/constants";
import { cn } from "@plane/utils";
import { useProductPermissions } from "@/hooks/store/use-product-permissions";
import { useUserPermissions } from "@/hooks/store/user";
import { CasesSearchInput } from "@/components/qa/cases/cases-search";
import { TESTHUB_HEADER_ACTIONS_ID } from "@/components/qa/shared/testhub-header-actions";
import {
  isTMOverviewActive,
  isTMOverviewMenuActive,
  isTMPlansActive,
  isTMPlansMenuActive,
  isTMProjectCasesActive,
  isTMProjectCasesMenuActive,
  isTMProjectReviewsActive,
  isTMProjectReviewsMenuActive,
  isTMReviewsActive,
  isTMReviewsMenuActive,
  isTMReportsActive,
  isTMReportsMenuActive,
  tmBasePath,
  type TTestHubScopeKind,
} from "./route-helpers";
import { useTestHub } from "./testhub-context";

const PROJECT_QA_PLAN_CREATE_PERMISSION_KEY = "project.test_plan.create" as const;
const PROJECT_QA_REPORT_CREATE_PERMISSION_KEY = "project.test_report.create" as const;

type TMenuItem = {
  key: string;
  label: string;
  sub: string;
  isActive: (pathname: string, base: string) => boolean;
  /** 页签查看权限 key（产品侧按产品权限并集判，项目侧按项目权限判） */
  permissionKey?: string;
  /** 项目侧的用例 / 评审：内容是关联产品的，路径里要带产品 id（权限也按产品，不设项目权限键） */
  productScoped?: boolean;
};

// 产品下：用例 / 评审；项目下：关联产品的用例 / 评审 + 本项目的计划 / 报告
const MENU_ITEMS: Record<TTestHubScopeKind, TMenuItem[]> = {
  product: [
    {
      key: "overview",
      label: "测试用例",
      sub: "",
      isActive: isTMOverviewMenuActive,
      permissionKey: PRODUCT_TEST_CASE_VIEW_PERMISSION_KEY,
    },
    {
      key: "reviews",
      label: "用例评审",
      sub: "/reviews",
      isActive: isTMReviewsMenuActive,
      permissionKey: PRODUCT_CASE_REVIEW_VIEW_PERMISSION_KEY,
    },
  ],
  project: [
    { key: "cases", label: "测试用例", sub: "/cases", isActive: isTMProjectCasesMenuActive },
    { key: "reviews", label: "用例评审", sub: "/reviews", isActive: isTMProjectReviewsMenuActive, productScoped: true },
    {
      key: "plans",
      label: "测试计划",
      sub: "/plans",
      isActive: isTMPlansMenuActive,
      permissionKey: PROJECT_QA_PLAN_VIEW_PERMISSION_KEY,
    },
    {
      key: "reports",
      label: "测试报告",
      sub: "/reports",
      isActive: isTMReportsMenuActive,
      permissionKey: PROJECT_QA_REPORT_VIEW_PERMISSION_KEY,
    },
  ],
};

export const TestManagementMenuBar = observer(({ scope }: { scope: TTestHubScopeKind }) => {
  const pathname = usePathname();
  const { workspaceSlug, projectId, productId } = useParams();
  const searchParams = useSearchParams();
  const {
    overviewSearchValue,
    overviewCanCreate,
    planSearchValue,
    reportSearchValue,
    reviewSearchValue,
    triggerOpenNewModal,
    triggerOpenNewPlanModal,
    triggerOpenNewReportModal,
    triggerOpenNewReviewModal,
    triggerOverviewSearch,
    triggerPlanSearch,
    triggerReportSearch,
    triggerReviewSearch,
  } = useTestHub();
  const { allowProjectPermissionKeys } = useUserPermissions();
  const [repositoryIdFromStorage, setRepositoryIdFromStorage] = React.useState<string | null>(null);
  const [isClient, setIsClient] = React.useState(false);

  const ws = workspaceSlug?.toString() || "";
  const pid = projectId?.toString() || "";
  const prodId = productId?.toString() || "";
  const scopeId = (scope === "product" ? productId : projectId)?.toString() || "";
  const base = ws && scopeId ? tmBasePath(ws, scope, scopeId) : "";
  const isProduct = scope === "product";
  const productPerms = useProductPermissions(ws, prodId);

  const isOverviewActive =
    !!pathname && !!base && (isProduct ? isTMOverviewActive(pathname, base) : isTMProjectCasesActive(pathname, base));
  const isReviewsActive =
    !!pathname && !!base && (isProduct ? isTMReviewsActive(pathname, base) : isTMProjectReviewsActive(pathname, base));
  const isPlansActive = !isProduct && !!pathname && !!base && isTMPlansActive(pathname, base);
  const isReportsActive = !isProduct && !!pathname && !!base && isTMReportsActive(pathname, base);
  const canCreatePlan = !!ws && !!pid && allowProjectPermissionKeys([PROJECT_QA_PLAN_CREATE_PERMISSION_KEY], ws, pid);
  const canCreateReport =
    !!ws && !!pid && allowProjectPermissionKeys([PROJECT_QA_REPORT_CREATE_PERMISSION_KEY], ws, pid);
  const canManageRepositories = isProduct
    ? productPerms.fetched && productPerms.hasPermission(PRODUCT_TEST_CASE_REPOSITORY_MANAGE_PERMISSION_KEY)
    : overviewCanCreate;
  const canCreateReview =
    productPerms.fetched && productPerms.hasPermission(PRODUCT_CASE_REVIEW_CREATE_PERMISSION_KEY);
  const visibleMenuItems = MENU_ITEMS[scope].filter((item) => {
    if (!item.permissionKey) return true;
    if (isProduct) return !productPerms.fetched || productPerms.hasPermission(item.permissionKey);
    return !!ws && !!pid && allowProjectPermissionKeys([item.permissionKey], ws, pid);
  });

  React.useEffect(() => {
    setIsClient(true);
  }, []);

  React.useEffect(() => {
    if (!isClient) return;
    const storedRepositoryId = sessionStorage.getItem("selectedRepositoryId");
    setRepositoryIdFromStorage(storedRepositoryId);
  }, [isClient, pathname]);

  const repositoryIdFromUrl = searchParams.get("repositoryId");
  const repositoryIdForLinks = repositoryIdFromStorage || repositoryIdFromUrl;

  return (
    <div className="w-full border-b border-subtle bg-surface-1">
      <div className="-ml-3 flex w-full items-center">
        <div className="no-scrollbar flex flex-1 items-center overflow-x-auto">
          {visibleMenuItems.map((item) => {
            // 项目侧的用例 / 评审：当前路径里已有产品就留在这个产品，没有则交给入口页挑默认产品
            const href =
              item.productScoped && productId ? `${base}/products/${productId}${item.sub}` : `${base}${item.sub}`;
            const active = !!base && item.isActive(pathname, base);
            const finalHref =
              // 选中的用例库只对产品侧（用例 / 评审）有意义
              isProduct && repositoryIdForLinks && item.key !== "overview"
                ? `${href}?repositoryId=${encodeURIComponent(String(repositoryIdForLinks))}`
                : href;
            return (
              <Link
                key={item.key}
                href={finalHref}
                className={cn(
                  "px-4 text-13 font-medium whitespace-nowrap transition-colors",
                  active ? "text-[#006399]" : "text-secondary hover:text-primary"
                )}
              >
                <span
                  className={cn("inline-block border-b-2 py-3", active ? "border-[#006399]" : "border-transparent")}
                >
                  {item.label}
                </span>
              </Link>
            );
          })}
        </div>
        {isOverviewActive && (
          <div className="ml-2 flex shrink-0 items-center gap-2">
            <CasesSearchInput
              ariaLabel="搜索用例库"
              clearAriaLabel="清空用例库搜索"
              placeholder="搜索用例库名称"
              value={overviewSearchValue}
              onSearch={triggerOverviewSearch}
            />
            <button
              type="button"
              disabled={!canManageRepositories}
              onClick={() => {
                if (!canManageRepositories) return;
                triggerOpenNewModal();
              }}
              className="flex shrink-0 items-center justify-center gap-1.5 rounded bg-accent-primary px-3 py-1.5 text-xs font-medium whitespace-nowrap text-on-color transition-all hover:bg-accent-primary-hover focus:bg-accent-primary-hover focus:text-on-color disabled:cursor-not-allowed disabled:opacity-50"
            >
              新建用例库
            </button>
          </div>
        )}
        {isPlansActive && (
          <div className="ml-2 flex shrink-0 items-center gap-2">
            <CasesSearchInput
              ariaLabel="搜索计划"
              clearAriaLabel="清空计划搜索"
              placeholder="搜索计划名称"
              value={planSearchValue}
              onSearch={triggerPlanSearch}
            />
            <button
              type="button"
              disabled={!canCreatePlan}
              onClick={() => {
                if (!canCreatePlan) return;
                triggerOpenNewPlanModal();
              }}
              className="flex shrink-0 items-center justify-center gap-1.5 rounded bg-accent-primary px-3 py-1.5 text-xs font-medium whitespace-nowrap text-on-color transition-all hover:bg-accent-primary-hover focus:bg-accent-primary-hover focus:text-on-color disabled:cursor-not-allowed disabled:opacity-50"
            >
              新建计划
            </button>
          </div>
        )}
        {isReportsActive && (
          <div className="ml-2 flex shrink-0 items-center gap-2">
            <CasesSearchInput
              ariaLabel="搜索报告"
              clearAriaLabel="清空报告搜索"
              placeholder="搜索报告名称"
              value={reportSearchValue}
              onSearch={triggerReportSearch}
            />
            <button
              type="button"
              disabled={!canCreateReport}
              onClick={() => {
                if (!canCreateReport) return;
                triggerOpenNewReportModal();
              }}
              className="flex shrink-0 items-center justify-center gap-1.5 rounded bg-accent-primary px-3 py-1.5 text-xs font-medium whitespace-nowrap text-on-color transition-all hover:bg-accent-primary-hover focus:bg-accent-primary-hover focus:text-on-color disabled:cursor-not-allowed disabled:opacity-50"
            >
              新建报告
            </button>
          </div>
        )}
        {isReviewsActive && (
          <div className="ml-2 flex shrink-0 items-center gap-2">
            <CasesSearchInput
              ariaLabel="搜索评审"
              clearAriaLabel="清空评审搜索"
              placeholder="搜索评审名称"
              value={reviewSearchValue}
              onSearch={triggerReviewSearch}
            />
            <button
              type="button"
              disabled={!canCreateReview}
              onClick={() => {
                if (!canCreateReview) return;
                triggerOpenNewReviewModal();
              }}
              className="flex shrink-0 items-center justify-center gap-1.5 rounded bg-accent-primary px-3 py-1.5 text-xs font-medium whitespace-nowrap text-on-color transition-all hover:bg-accent-primary-hover focus:bg-accent-primary-hover focus:text-on-color disabled:cursor-not-allowed disabled:opacity-50"
            >
              新建评审
            </button>
          </div>
        )}
        {/* 二级页：本页操作由页面 portal 进来，页签行始终是同一行 */}
        {!isOverviewActive && !isPlansActive && !isReviewsActive && !isReportsActive && (
          <div id={TESTHUB_HEADER_ACTIONS_ID} className="ml-2 flex shrink-0 items-center gap-2 empty:hidden" />
        )}
      </div>
    </div>
  );
});
