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

/** 打开「关联客户需求」弹窗：快捷操作条与折叠头的 + 两个入口共用一个弹窗（挂在 issue-detail-widget-modals） */
export const WorkItemCustomerRequirementsActionButton = observer(function WorkItemCustomerRequirementsActionButton(
  props: Props
) {
  const { customButton, className, disabled = false, issueServiceType } = props;
  const { toggleWorkItemCustomerRequirementLinkModal } = useIssueDetail(issueServiceType);

  const handleOnClick = (e: React.MouseEvent<HTMLButtonElement, MouseEvent>) => {
    e.preventDefault();
    e.stopPropagation();
    toggleWorkItemCustomerRequirementLinkModal(true);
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
