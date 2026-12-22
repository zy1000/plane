/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import { Clock } from "lucide-react";
// plane imports
import { useTranslation } from "@plane/i18n";
import { Avatar, Row } from "@plane/ui";
import { cn, calculateTimeAgo, renderFormattedDate, renderFormattedTime, getFileURL } from "@plane/utils";
// helpers
import { getUserAvatarFallbackBackgroundColor } from "@/helpers/user-avatar.helper";
// hooks
import { customerRequirementDetailPath } from "@/components/customer-requirements/constants";
import { reviewTailoringDetailPath } from "@/components/reviews/routes";
import { useWorkspaceNotifications } from "@/hooks/store/notifications";
import { useNotification } from "@/hooks/store/notifications/use-notification";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useAppRouter } from "@/hooks/use-app-router";
// local imports
import { NotificationContent } from "./content";
import { NotificationOption } from "./options";

type TNotificationItem = {
  workspaceSlug: string;
  notificationId: string;
};

export const NotificationItem = observer(function NotificationItem(props: TNotificationItem) {
  const { workspaceSlug, notificationId } = props;
  // hooks
  const { t } = useTranslation();
  const { currentSelectedNotificationId, setCurrentSelectedNotificationId } = useWorkspaceNotifications();
  const { asJson: notification, markNotificationAsRead } = useNotification(notificationId);
  const { getIsIssuePeeked, setPeekIssue } = useIssueDetail();
  const { getWorkspaceBySlug } = useWorkspace();
  const router = useAppRouter();
  // states
  const [isSnoozeStateModalOpen, setIsSnoozeStateModalOpen] = useState(false);
  const [customSnoozeModal, setCustomSnoozeModal] = useState(false);

  // derived values
  const projectId = notification?.project || undefined;
  const issueId = notification?.data?.issue?.id || undefined;
  const workspace = getWorkspaceBySlug(workspaceSlug);

  const notificationField = notification?.data?.issue_activity.field || undefined;
  const notificationTriggeredBy = notification.triggered_by_details || undefined;
  const isApprovalNotification = notification?.sender === "in_app:workflow_approval:requested";
  /**
   * 需求审批通知没有 project —— 需求归产品。下面的渲染闸门原本硬性要求 projectId，
   * 不放开的话这类通知会静默不渲染（卡片直接 return <></>）。
   */
  const requirementChangeRequest = notification?.data?.requirement_change_request;
  const isRequirementNotification = Boolean(requirementChangeRequest);
  /**
   * 裁剪表签批通知。它有 project，闸门那关本来就过得去，但下面的跳转要求 issueId ——
   * 不单独分派的话点开既不标已读也不跳转。
   */
  const reviewTailoring = notification?.data?.review_tailoring;
  const isTailoringNotification = Boolean(reviewTailoring);
  /** 客户需求评审通知：同样没有 issueId，点开去那条需求的详情页 */
  const customerRequirement = notification?.data?.customer_requirement;
  const isCustomerRequirementNotification = Boolean(customerRequirement);
  /** 项目文档 @成员 提及通知：点开标已读并跳转到对应文档 */
  const pageNotification = notification?.data?.page;
  const isPageNotification = Boolean(pageNotification);

  const markRead = async () => {
    if (notification.read_at !== null) return;
    try {
      await markNotificationAsRead(workspaceSlug);
    } catch (error) {
      console.error(error);
    }
  };

  /** 需求审批通知点开就去那张变更单（支持产品研发需求与项目客户需求） */
  const handleRequirementNotification = async () => {
    if (isSnoozeStateModalOpen || customSnoozeModal) return;
    setCurrentSelectedNotificationId(notificationId);
    await markRead();
    if (!requirementChangeRequest) return;
    const productId = requirementChangeRequest.product_id;
    if (productId) {
      router.push(
        `/${workspaceSlug}/products/${productId}/requirements?tab=changes&cr=${requirementChangeRequest.id}`
      );
      return;
    }
    const targetProjectId = requirementChangeRequest.project_id || projectId;
    if (targetProjectId) {
      router.push(
        `/${workspaceSlug}/projects/${targetProjectId}/requirements?kind=customer&tab=changes&cr=${requirementChangeRequest.id}`
      );
    }
  };

  /** 裁剪表签批通知点开就去那张表 */
  const handleTailoringNotification = async () => {
    if (isSnoozeStateModalOpen || customSnoozeModal) return;
    setCurrentSelectedNotificationId(notificationId);
    await markRead();
    if (!reviewTailoring) return;
    router.push(reviewTailoringDetailPath(workspaceSlug, reviewTailoring.project_id, reviewTailoring.id));
  };

  /** 客户需求评审通知点开就去那条需求 */
  const handleCustomerRequirementNotification = async () => {
    if (isSnoozeStateModalOpen || customSnoozeModal) return;
    setCurrentSelectedNotificationId(notificationId);
    await markRead();
    if (!customerRequirement) return;
    router.push(customerRequirementDetailPath(workspaceSlug, customerRequirement.project_id, customerRequirement.id));
  };

  /** 文档提及通知点开标已读并跳转到文档 */
  const handlePageNotification = async () => {
    if (isSnoozeStateModalOpen || customSnoozeModal) return;
    setCurrentSelectedNotificationId(notificationId);
    await markRead();
    if (!pageNotification) return;
    router.push(`/${workspaceSlug}/projects/${pageNotification.project_id}/pages/${pageNotification.id}`);
  };

  const handleNotificationIssuePeekOverview = async () => {
    if (workspaceSlug && projectId && issueId && !isSnoozeStateModalOpen && !customSnoozeModal) {
      setCurrentSelectedNotificationId(notificationId);

      // make the notification as read
      if (notification.read_at === null) {
        try {
          await markNotificationAsRead(workspaceSlug);
        } catch (error) {
          console.error(error);
        }
      }

      // 审批通知：右侧面板展示审批详情，无需 peek issue
      if (isApprovalNotification) return;

      setPeekIssue(undefined);
      if (notification?.is_inbox_issue === false) {
        if (!getIsIssuePeeked(issueId)) {
          setPeekIssue({ workspaceSlug, projectId, issueId });
        }
      }
    }
  };

  if (!workspaceSlug || !notificationId || !notification?.id || !notificationField || !workspace?.id) return <></>;
  // 工作项通知仍然要求 projectId —— 没有它连 peek 都打不开
  if (!isRequirementNotification && !projectId) return <></>;

  return (
    <Row
      className={cn(
        "group relative flex cursor-pointer items-center gap-2 border-b border-subtle py-4 transition-all",
        {
          "bg-layer-1/30": currentSelectedNotificationId === notification?.id,
          "bg-accent-primary/5": notification.read_at === null,
        }
      )}
      onClick={
        isRequirementNotification
          ? handleRequirementNotification
          : isTailoringNotification
            ? handleTailoringNotification
            : isCustomerRequirementNotification
              ? handleCustomerRequirementNotification
              : isPageNotification
                ? handlePageNotification
                : handleNotificationIssuePeekOverview
      }
    >
      {notification.read_at === null && (
        <div className="absolute top-[50%] left-2 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-accent-primary" />
      )}

      <div className="relative flex w-full gap-2">
        <div className="relative flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-layer-1">
          {notificationTriggeredBy && (
            <Avatar
              name={notificationTriggeredBy.display_name || notificationTriggeredBy?.first_name}
              src={getFileURL(notificationTriggeredBy.avatar_url)}
              size={42}
              shape="circle"
              className="bg-layer-1 text-body-sm-medium"
              fallbackBackgroundColor={getUserAvatarFallbackBackgroundColor(notificationTriggeredBy)}
            />
          )}
        </div>

        <div className="-mt-2 w-full space-y-1">
          <div className="relative flex h-8 items-center gap-3">
            <div className="line-clamp-1 w-full truncate overflow-hidden text-body-xs-medium break-all whitespace-normal text-primary">
              <NotificationContent
                notification={notification}
                workspaceId={workspace.id}
                workspaceSlug={workspaceSlug}
                projectId={projectId}
              />
            </div>
            <NotificationOption
              workspaceSlug={workspaceSlug}
              notificationId={notification?.id}
              isSnoozeStateModalOpen={isSnoozeStateModalOpen}
              setIsSnoozeStateModalOpen={setIsSnoozeStateModalOpen}
              customSnoozeModal={customSnoozeModal}
              setCustomSnoozeModal={setCustomSnoozeModal}
            />
          </div>

          <div className="relative flex items-center gap-3 text-caption-sm-regular text-secondary">
            <div className="line-clamp-1 w-full truncate overflow-hidden break-words whitespace-normal">
              {isRequirementNotification ? (
                <>
                  CR-{requirementChangeRequest?.sequence_id}
                  {requirementChangeRequest?.reason ? `\u00A0${requirementChangeRequest.reason}` : ""}
                </>
              ) : isTailoringNotification ? (
                /* 裁剪表通知没有 issue，照原样渲染会剩一个孤零零的「-」 */
                <>{reviewTailoring?.title}</>
              ) : isCustomerRequirementNotification ? (
                <>
                  {customerRequirement?.code}&nbsp;{customerRequirement?.title}
                </>
              ) : isPageNotification ? (
                <>{t("project_page.labels.notification_badge", { name: pageNotification?.name || "" })}</>
              ) : (
                <>
                  {notification?.data?.issue?.identifier}-{notification?.data?.issue?.sequence_id}&nbsp;
                  {notification?.data?.issue?.name}
                </>
              )}
            </div>
            <div className="flex-shrink-0">
              {notification?.snoozed_till ? (
                <p className="flex flex-shrink-0 items-center justify-end gap-x-1 text-tertiary">
                  <Clock className="h-4 w-4" />
                  <span>
                    Till {renderFormattedDate(notification.snoozed_till)},&nbsp;
                    {renderFormattedTime(notification.snoozed_till, "12-hour")}
                  </span>
                </p>
              ) : (
                <p className="mt-auto flex-shrink-0 text-tertiary">
                  {notification.created_at && calculateTimeAgo(notification.created_at)}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </Row>
  );
});
