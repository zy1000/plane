"use client";

import { observer } from "mobx-react";
import { useTranslation } from "@plane/i18n";
import { PageHead } from "@/components/core/page-title";
import { ReviewTailoringDetailRoot } from "@/components/review-tailorings";
import { useProject } from "@/hooks/store/use-project";
import type { Route } from "./+types/page";

/** 裁剪表独立详情页：支持非项目成员签批人对象级直达，准入由后端接口判定 */
function ProjectReviewTailoringDetailPage({ params }: Route.ComponentProps) {
  const { workspaceSlug, projectId, tailoringId } = params;
  const { t } = useTranslation();
  const { getProjectById } = useProject();

  const project = getProjectById(projectId);
  const pageTitle = project?.name
    ? `${project.name} - ${t("review_tailoring.page_title")}`
    : t("review_tailoring.page_title");

  return (
    <>
      <PageHead title={pageTitle} />
      <ReviewTailoringDetailRoot
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        tailoringId={tailoringId}
      />
    </>
  );
}

export default observer(ProjectReviewTailoringDetailPage);
