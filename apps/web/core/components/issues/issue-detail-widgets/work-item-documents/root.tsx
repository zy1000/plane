/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import React, { useMemo } from "react";
import { observer } from "mobx-react";
import { PERMISSION_KEYS } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TIssueServiceType } from "@plane/types";
import { Collapsible, CollapsibleButton } from "@plane/ui";
import { isProjectFeatureEnabled } from "@plane/utils";
import { EntityLinkedDocumentsList } from "@/components/documents/entity-linked-documents-list";
import { useEntityPages } from "@/hooks/store/use-entity-pages";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useProject } from "@/hooks/store/use-project";
import { useUserPermissions } from "@/hooks/store/user";
import { WorkItemDocumentsActionButton } from "./quick-action-button";

type Props = {
  workspaceSlug: string;
  projectId: string;
  issueId: string;
  disabled?: boolean;
  issueServiceType: TIssueServiceType;
};

/** 关联文档需要：工作项可编辑 + 项目开启文档功能 + 当前用户有文档查看权限 */
export const useCanManageWorkItemDocuments = (workspaceSlug: string, projectId: string, disabled: boolean) => {
  const { allowProjectPermissionKeys } = useUserPermissions();
  const { getProjectById } = useProject();
  const project = getProjectById(projectId);
  const docsEnabled = project ? isProjectFeatureEnabled(project, "page_view") : true;
  return (
    !disabled &&
    docsEnabled &&
    allowProjectPermissionKeys([PERMISSION_KEYS.PROJECT_PAGE_VIEW], workspaceSlug, projectId)
  );
};

export const WorkItemDocumentsCollapsible = observer(function WorkItemDocumentsCollapsible(props: Props) {
  const { workspaceSlug, projectId, issueId, disabled = false, issueServiceType } = props;
  const { t } = useTranslation();
  const { openWidgets, toggleOpenWidget } = useIssueDetail(issueServiceType);
  const { pages, docsEnabled, canViewDocs, unlinkPage } = useEntityPages({
    entityType: "issue",
    workspaceSlug,
    projectId,
    entityId: issueId,
  });
  const canManage = useCanManageWorkItemDocuments(workspaceSlug, projectId, disabled) && docsEnabled && canViewDocs;
  const isOpen = openWidgets.includes("documents");
  const count = pages.length;

  const indicatorElement = useMemo(
    () => (
      <span className="flex items-center justify-center">
        <p className="text-14 !leading-3 text-tertiary">{count}</p>
      </span>
    ),
    [count]
  );

  if (count === 0) return null;

  return (
    <Collapsible
      isOpen={isOpen}
      onToggle={() => toggleOpenWidget("documents")}
      title={
        <CollapsibleButton
          isOpen={isOpen}
          title={t("project_page.actions.link")}
          indicatorElement={indicatorElement}
          actionItemElement={canManage && <WorkItemDocumentsActionButton issueServiceType={issueServiceType} />}
        />
      }
      buttonClassName="w-full"
    >
      <EntityLinkedDocumentsList
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        items={pages}
        onUnlink={canManage ? unlinkPage : undefined}
      />
    </Collapsible>
  );
});
