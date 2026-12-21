"use client";

import { observer } from "mobx-react";
import { useParams } from "react-router";
import { MessageCircleQuestion } from "lucide-react";
import { Breadcrumbs, Header } from "@plane/ui";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import {
  CLARIFICATION_HEADER_ACTIONS_ID,
  CLARIFICATION_HEADER_TITLE_ID,
  clarificationListPath,
} from "@/components/requirement-clarifications";
import { useProject } from "@/hooks/store/use-project";
import { useAppRouter } from "@/hooks/use-app-router";
import { CommonProjectBreadcrumbs } from "@/plane-web/components/breadcrumbs/common";

/** 需求澄清独立详情页顶栏：面包屑到「需求澄清」，末段编号与右侧操作由详情组件 portal 进来 */
export const ClarificationDetailHeader = observer(function ClarificationDetailHeader() {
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
                  label="需求澄清"
                  href={clarificationListPath(slug, { kind: "project", projectId: project })}
                  icon={<MessageCircleQuestion className="h-4 w-4 text-tertiary" />}
                />
              }
            />
          </Breadcrumbs>
          {/* 标题挂点放在 Breadcrumbs 外面，避免加载态骨架卸掉挂点 */}
          <div id={CLARIFICATION_HEADER_TITLE_ID} className="flex h-6 min-w-0 items-center" />
        </div>
      </Header.LeftItem>
      <Header.RightItem className="shrink-0">
        <div id={CLARIFICATION_HEADER_ACTIONS_ID} className="flex items-center gap-2" />
      </Header.RightItem>
    </Header>
  );
});
