"use client";

import { observer } from "mobx-react";
import { useParams } from "next/navigation";
import { UserRound } from "lucide-react";
import { Breadcrumbs, Header } from "@plane/ui";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import {
  CUSTOMER_REQUIREMENT_HEADER_ACTIONS_ID,
  CUSTOMER_REQUIREMENT_HEADER_TITLE_ID,
  customerRequirementsListPath,
} from "@/components/customer-requirements";
import { useProject } from "@/hooks/store/use-project";
import { useAppRouter } from "@/hooks/use-app-router";
import { CommonProjectBreadcrumbs } from "@/plane-web/components/breadcrumbs/common";

/** 独立详情页顶栏：面包屑到「客户需求」，末段编号与右侧「编辑 / 取消 / 保存」由详情组件 portal 进来 */
export const CustomerRequirementDetailHeader = observer(function CustomerRequirementDetailHeader() {
  const router = useAppRouter();
  const { workspaceSlug, projectId } = useParams();
  const { loader } = useProject();

  const slug = workspaceSlug?.toString() ?? "";
  const project = projectId?.toString() ?? "";

  return (
    <Header>
      <Header.LeftItem>
        <div className="flex min-w-0 items-center">
          <Breadcrumbs className="grow-0" onBack={router.back} isLoading={loader === "init-loader"}>
            <CommonProjectBreadcrumbs workspaceSlug={slug} projectId={project} />
            <Breadcrumbs.Item
              component={
                <BreadcrumbLink
                  label="客户需求"
                  href={customerRequirementsListPath(slug, project)}
                  icon={<UserRound className="h-4 w-4 text-tertiary" />}
                />
              }
            />
          </Breadcrumbs>
          {/* 标题挂点放在 Breadcrumbs 外面：它加载中会把子元素整批换成骨架，挂点跟着被卸掉，portal 就找不到了 */}
          <div id={CUSTOMER_REQUIREMENT_HEADER_TITLE_ID} className="flex h-6 min-w-0 items-center" />
        </div>
      </Header.LeftItem>
      <Header.RightItem className="shrink-0">
        <div id={CUSTOMER_REQUIREMENT_HEADER_ACTIONS_ID} className="flex items-center gap-2" />
      </Header.RightItem>
    </Header>
  );
});
