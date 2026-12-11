/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import React, { useMemo } from "react";
import { observer } from "mobx-react";
import { PERMISSION_KEYS } from "@plane/constants";
import type { TIssueServiceType } from "@plane/types";
import { Collapsible, CollapsibleButton } from "@plane/ui";
import { CustomerRequirementLinkRows } from "@/components/customer-requirements/customer-requirement-link-rows";
import { useOwnerCustomerRequirements } from "@/hooks/store/use-customer-requirement-links";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useUserPermissions } from "@/hooks/store/user";
import { WorkItemCustomerRequirementsActionButton } from "./quick-action-button";

type Props = {
  workspaceSlug: string;
  projectId: string;
  issueId: string;
  disabled?: boolean;
  issueServiceType: TIssueServiceType;
};

/** 改客户需求的关联要客户需求的编辑权限（project.customer_requirement.edit），且工作项本身可编辑 */
export const useCanManageWorkItemCustomerRequirements = (workspaceSlug: string, projectId: string, disabled: boolean) => {
  const { allowProjectPermissionKeys } = useUserPermissions();
  return (
    !disabled &&
    allowProjectPermissionKeys([PERMISSION_KEYS.PROJECT_CUSTOMER_REQUIREMENT_EDIT], workspaceSlug, projectId)
  );
};

/**
 * 工作项详情的「关联客户需求」区块：客户需求 ↔ 工作项多对多，这里列出这条工作项挂的客户需求。
 * 无行时整块不渲染（同「关联需求」），新增靠快捷操作条。
 */
export const WorkItemCustomerRequirementsCollapsible = observer(function WorkItemCustomerRequirementsCollapsible(
  props: Props
) {
  const { workspaceSlug, projectId, issueId, disabled = false, issueServiceType } = props;
  const { openWidgets, toggleOpenWidget } = useIssueDetail(issueServiceType);
  const { customerRequirements, unlinkCustomerRequirement } = useOwnerCustomerRequirements({
    workspaceSlug,
    projectId,
    owner: "issue",
    ownerId: issueId,
  });
  const canManage = useCanManageWorkItemCustomerRequirements(workspaceSlug, projectId, disabled);
  const isOpen = openWidgets.includes("customer-requirements");
  const count = customerRequirements.length;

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
      onToggle={() => toggleOpenWidget("customer-requirements")}
      title={
        <CollapsibleButton
          isOpen={isOpen}
          title="关联客户需求"
          indicatorElement={indicatorElement}
          actionItemElement={
            canManage && <WorkItemCustomerRequirementsActionButton issueServiceType={issueServiceType} />
          }
        />
      }
      buttonClassName="w-full"
    >
      <CustomerRequirementLinkRows
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        items={customerRequirements}
        onUnlink={canManage ? unlinkCustomerRequirement : undefined}
      />
    </Collapsible>
  );
});
