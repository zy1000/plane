import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Header } from "@plane/ui";
import type { TRequirementClarificationOptions, TRequirementClarificationScope } from "@plane/types";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { EMPTY_CLARIFICATION_OPTIONS } from "@/hooks/store/use-requirement-clarifications";
import { RequirementClarificationService } from "@/services/requirement-clarification.service";
import {
  CLARIFICATION_HEADER_ACTIONS_ID,
  CLARIFICATION_HEADER_TITLE_ID,
  clarificationListPath,
} from "../constants";
import { ClarificationDetailRoot } from "./clarification-detail-root";

const service = new RequirementClarificationService();

export function ClarificationDetailPage({
  workspaceSlug,
  scope,
  clarificationId,
}: {
  workspaceSlug: string;
  scope: TRequirementClarificationScope;
  clarificationId: string;
}) {
  const navigate = useNavigate();
  const [options, setOptions] = useState<TRequirementClarificationOptions>(EMPTY_CLARIFICATION_OPTIONS);

  useEffect(() => {
    let active = true;
    void service
      .options(workspaceSlug, scope)
      .then((res) => {
        if (active) setOptions(res);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceSlug, scope.kind === "project" ? scope.projectId : scope.productId]);

  const listUrl = clarificationListPath(workspaceSlug, scope);

  if (scope.kind === "product") {
    return (
      <>
        <PageHead title="需求澄清详情" />
        <AppHeader
          header={
            <Header>
              <Header.LeftItem className="max-w-none min-w-0 flex-nowrap gap-2">
                <Link
                  to={listUrl}
                  className="shrink-0 text-13 text-secondary hover:text-primary"
                >
                  需求澄清
                </Link>
                <span className="shrink-0 text-13 text-tertiary">/</span>
                <div id={CLARIFICATION_HEADER_TITLE_ID} className="flex min-w-0 items-center" />
              </Header.LeftItem>
              <Header.RightItem>
                <div id={CLARIFICATION_HEADER_ACTIONS_ID} className="flex items-center" />
              </Header.RightItem>
            </Header>
          }
        />
        <ContentWrapper className="overflow-hidden">
          <ClarificationDetailRoot
            variant="page"
            workspaceSlug={workspaceSlug}
            scope={scope}
            clarificationId={clarificationId}
            productCategoryDictionary={options.product_category}
            canEdit={options.permissions.can_edit}
            canDelete={options.permissions.can_delete}
            onDeleted={() => navigate(listUrl, { replace: true })}
          />
        </ContentWrapper>
      </>
    );
  }

  return (
    <>
      <PageHead title="需求澄清详情" />
      <ClarificationDetailRoot
        variant="page"
        workspaceSlug={workspaceSlug}
        scope={scope}
        clarificationId={clarificationId}
        productCategoryDictionary={options.product_category}
        canEdit={options.permissions.can_edit}
        canDelete={options.permissions.can_delete}
        onDeleted={() => navigate(listUrl, { replace: true })}
      />
    </>
  );
}
