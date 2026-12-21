"use client";

import { useParams } from "react-router";
import { ClarificationDetailPage } from "@/components/requirement-clarifications";

/** 项目侧需求澄清独立详情页 */
export default function ProjectClarificationDetailRoute() {
  const { workspaceSlug, projectId, clarificationId } = useParams();
  if (!workspaceSlug || !projectId || !clarificationId) return null;
  return (
    <ClarificationDetailPage
      workspaceSlug={workspaceSlug}
      scope={{ kind: "project", projectId }}
      clarificationId={clarificationId}
    />
  );
}
