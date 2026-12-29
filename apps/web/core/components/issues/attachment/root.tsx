/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
import { EIssueServiceType } from "@plane/types";
import { useAttachmentOperations } from "../issue-detail-widgets/attachments/helper";
import { IssueAttachmentItemList } from "./attachment-item-list";

export type TIssueAttachmentRoot = {
  workspaceSlug: string;
  projectId: string;
  issueId: string;
  disabled?: boolean;
};

export const IssueAttachmentRoot = observer(function IssueAttachmentRoot(props: TIssueAttachmentRoot) {
  const { workspaceSlug, projectId, issueId, disabled = false } = props;
  const attachmentHelpers = useAttachmentOperations(workspaceSlug, projectId, issueId);

  return (
    <div className="relative space-y-2">
      <h3 className="text-body-sm-medium">附件</h3>
      <IssueAttachmentItemList
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        issueId={issueId}
        attachmentHelpers={attachmentHelpers}
        disabled={disabled}
        issueServiceType={EIssueServiceType.ISSUES}
      />
    </div>
  );
});
