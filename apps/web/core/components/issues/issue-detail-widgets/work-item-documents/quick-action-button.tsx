/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import React from "react";
import { observer } from "mobx-react";
import { PlusIcon } from "@plane/propel/icons";
import type { TIssueServiceType } from "@plane/types";
import { cn } from "@plane/utils";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";

type Props = {
  customButton?: React.ReactNode;
  className?: string;
  disabled?: boolean;
  issueServiceType: TIssueServiceType;
};

export const WorkItemDocumentsActionButton = observer(function WorkItemDocumentsActionButton(props: Props) {
  const { customButton, className, disabled = false, issueServiceType } = props;
  const { toggleWorkItemDocumentLinkModal } = useIssueDetail(issueServiceType);

  const handleOnClick = (e: React.MouseEvent<HTMLButtonElement, MouseEvent>) => {
    e.preventDefault();
    e.stopPropagation();
    toggleWorkItemDocumentLinkModal(true);
  };

  return (
    <button
      type="button"
      onClick={handleOnClick}
      disabled={disabled}
      className={cn(
        "inline-flex min-w-0 items-center justify-center gap-1 outline-none focus-visible:ring-0 disabled:cursor-not-allowed",
        className
      )}
    >
      {customButton ? customButton : <PlusIcon className="h-4 w-4" />}
    </button>
  );
});
