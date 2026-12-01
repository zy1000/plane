"use client";

import { CustomerRequirementDetailPage } from "@/components/customer-requirements";
import type { Route } from "./+types/page";

/** 一条客户需求的独立详情页：通知、我的工作、抽屉里「在新页面中打开」都来这里 */
export default function CustomerRequirementDetailRoute({ params }: Route.ComponentProps) {
  const { workspaceSlug, projectId, requirementId } = params;
  return (
    <CustomerRequirementDetailPage workspaceSlug={workspaceSlug} projectId={projectId} requirementId={requirementId} />
  );
}
