/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import React, { useCallback } from "react";
import { observer } from "mobx-react";
// plane imports
import type { TIssueServiceType, TWorkItemWidgets } from "@plane/types";
// components
import { useAttachmentSectionToggle } from "@/components/common/custom-attachment";
// hooks
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
// local imports
import { IssueDetailWidgetActionButtons } from "./action-buttons";
import { IssueDetailWidgetCollapsibles } from "./issue-detail-widget-collapsibles";
import { IssueDetailWidgetModals } from "./issue-detail-widget-modals";

type Props = {
  workspaceSlug: string;
  projectId: string;
  issueId: string;
  disabled: boolean;
  renderWidgetModals?: boolean;
  issueServiceType: TIssueServiceType;
  hideWidgets?: TWorkItemWidgets[];
};

export const IssueDetailWidgets = observer(function IssueDetailWidgets(props: Props) {
  const {
    workspaceSlug,
    projectId,
    issueId,
    disabled,
    renderWidgetModals = true,
    issueServiceType,
    hideWidgets,
  } = props;
  const {
    attachment: { getAttachmentsCountByIssueId, getAttachmentsUploadStatusByIssueId },
    openWidgets,
    toggleOpenWidget,
  } = useIssueDetail(issueServiceType);

  const attachmentsCount = getAttachmentsCountByIssueId(issueId);
  const attachmentUploads = getAttachmentsUploadStatusByIssueId(issueId);
  const isAttachmentsCollapsibleOpen = openWidgets.includes("attachments");
  const setAttachmentsCollapsibleOpen = useCallback(
    (open: boolean) => {
      if (open !== openWidgets.includes("attachments")) {
        toggleOpenWidget("attachments");
      }
    },
    [openWidgets, toggleOpenWidget]
  );

  const {
    isManuallyExpanded: isAttachmentsExpanded,
    sectionRef: attachmentSectionRef,
    panelRef: attachmentPanelRef,
    handleActionClick: handleAttachmentActionClick,
  } = useAttachmentSectionToggle({
    entityId: issueId,
    attachmentsCount,
    hasUploads: Boolean(attachmentUploads && attachmentUploads.length > 0),
    disabled,
    isCollapsibleOpen: isAttachmentsCollapsibleOpen,
    setCollapsibleOpen: setAttachmentsCollapsibleOpen,
  });

  return (
    <>
      <div className="flex min-w-0 flex-col space-y-4">
        <IssueDetailWidgetActionButtons
          workspaceSlug={workspaceSlug}
          projectId={projectId}
          issueId={issueId}
          disabled={disabled}
          issueServiceType={issueServiceType}
          hideWidgets={hideWidgets}
          onAttachmentClick={handleAttachmentActionClick}
        />
        <IssueDetailWidgetCollapsibles
          workspaceSlug={workspaceSlug}
          projectId={projectId}
          issueId={issueId}
          disabled={disabled}
          issueServiceType={issueServiceType}
          hideWidgets={hideWidgets}
          forceShowAttachments={isAttachmentsExpanded}
          attachmentSectionRef={attachmentSectionRef}
          attachmentPanelRef={attachmentPanelRef}
        />
      </div>
      {renderWidgetModals && (
        <IssueDetailWidgetModals
          workspaceSlug={workspaceSlug}
          projectId={projectId}
          issueId={issueId}
          issueServiceType={issueServiceType}
          hideWidgets={hideWidgets}
        />
      )}
    </>
  );
});
