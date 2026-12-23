"use client";

import { useParams } from "react-router";
import { ProjectRepositoriesView } from "@/components/qa/shared/testhub/project-repositories-view";

// 项目 › 测试 › 测试用例（一级页）：左栏「产品与目录」，右栏「用例库列表」
export default function ProjectCasesEntryPage() {
  const { workspaceSlug, projectId } = useParams();

  if (!workspaceSlug || !projectId) return null;

  return <ProjectRepositoriesView workspaceSlug={workspaceSlug} projectId={projectId} />;
}
