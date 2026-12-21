"use client";

import { useParams } from "react-router";
import { ClarificationDetailPage } from "@/components/requirement-clarifications";

/** 产品侧需求澄清独立详情页 */
export default function ProductClarificationDetailRoute() {
  const { workspaceSlug, productId, clarificationId } = useParams();
  if (!workspaceSlug || !productId || !clarificationId) return null;
  return (
    <ClarificationDetailPage
      workspaceSlug={workspaceSlug}
      scope={{ kind: "product", productId }}
      clarificationId={clarificationId}
    />
  );
}
