/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// i18n
import { useTranslation } from "@plane/i18n";
import { Logo } from "@plane/propel/emoji-icon-picker";
// icons
import {
  DueDatePropertyIcon,
  MembersPropertyIcon,
  PriorityPropertyIcon,
  ProjectIcon,
  StartDatePropertyIcon,
  StatePropertyIcon,
  WorkItemsIcon,
} from "@plane/propel/icons";
// utils
import { cn, getDate, renderFormattedPayloadDate, shouldHighlightIssueDueDate } from "@plane/utils";
// components
import { DateDropdown } from "@/components/dropdowns/date";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { PriorityDropdown } from "@/components/dropdowns/priority";
import { StateDropdown } from "@/components/dropdowns/state/dropdown";
import { WorkItemTypeIcon } from "@/components/issues/work-item-type-icon";
// hooks
import { issueTransitionDraft } from "@/hooks/store/use-issue-transition-draft";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useProject } from "@/hooks/store/use-project";
import { useProjectIssueTypes } from "@/hooks/store/use-project-issue-types";
import { useProjectState } from "@/hooks/store/use-project-state";
import { useStateTransitionAssigneeGuard } from "@/hooks/store/use-state-transition-assignee-guard";
import { projectIssueTypesCache } from "@/services/project";
// plane web
import { DateAlert } from "@/plane-web/components/issues/issue-details/sidebar/date-alert";
// local
import type { TIssueOperations } from "../issue-detail";
import { StateTransitionAssigneeModal } from "../state-transition-assignee-modal";
import { PropertyGroupSection, StructureFieldLabel, StructureFieldValue } from "./property-field";

type TPeekOverviewBasicProperties = {
  workspaceSlug: string;
  projectId: string;
  issueId: string;
  issueOperations: TIssueOperations;
  disabled: boolean;
  dropdownDisabled?: boolean;
  /** 与标题下属性条重复的行（类型/状态/优先级/负责人）：false = 不渲染，字符串 = 外层 class（响应式显隐） */
  core?: boolean | string;
  /** 跟在重复行之后、始终显示的行（工时、标签） */
  children?: ReactNode;
};

type TPeekOverviewDateProperties = {
  workspaceSlug: string;
  projectId: string;
  issueId: string;
  issueOperations: TIssueOperations;
  disabled: boolean;
  dropdownDisabled?: boolean;
  className?: string;
};

const BUTTON_CONTAINER = "w-full text-left h-7.5 rounded-sm";
const ARROW = "h-3.5 w-3.5 hidden group-hover:inline";

/**
 * 右栏「基本」组：所属项目（点击进入项目）、类型（只读）、状态、优先级、负责人，后接工时、标签（children）。
 * 类型到负责人四项与标题下的 PeekOverviewCorePropertyBar 重复，属性条可见时用 core 隐藏；改状态同样走执行人确认弹窗。
 * 所属项目不在属性条里，始终显示：从首页、我的工作等跨项目入口打开时靠它分辨归属。
 */
export const PeekOverviewBasicProperties = observer(function PeekOverviewBasicProperties(
  props: TPeekOverviewBasicProperties
) {
  const {
    workspaceSlug,
    projectId,
    issueId,
    issueOperations,
    disabled,
    dropdownDisabled = disabled,
    core = true,
    children,
  } = props;
  const { t } = useTranslation();
  const {
    issue: { getIssueById },
    setPeekIssue,
  } = useIssueDetail();
  const stateTransitionGuard = useStateTransitionAssigneeGuard(workspaceSlug, projectId);
  const { issueTypes } = useProjectIssueTypes(workspaceSlug, projectId);
  const { getProjectById } = useProject();

  const issue = getIssueById(issueId);
  if (!issue) return null;
  const projectDetails = getProjectById(issue.project_id);
  const issueTypeLogoIcon = issue.type_id
    ? (issueTypes?.find((issueType) => issueType.id === issue.type_id)?.logo_props?.icon ??
      (issue.project_id ? projectIssueTypesCache.get(issue.project_id)?.[issue.type_id]?.logo_props?.icon : undefined))
    : undefined;
  const assigneeCount = issue.assignee_ids?.length ?? 0;

  const handleStateChange = async (nextStateId: string) => {
    if (nextStateId === issue.state_id) return;
    await stateTransitionGuard.requestStateChange(issue, nextStateId, async (payload) => {
      await issueOperations.update(workspaceSlug, projectId, issueId, payload);
    });
  };

  return (
    <>
      <PropertyGroupSection title="基本">
        {projectDetails && (
          <div className="grid w-full grid-cols-[minmax(7.5rem,max-content)_minmax(0,1fr)] gap-x-2">
            <StructureFieldLabel icon={ProjectIcon} label="所属项目" />
            <StructureFieldValue>
              {/* 落点同项目列表点项目名；抽屉的开合存在 store 里、不随路由变，跳走前要自己关掉 */}
              <Link
                href={`/${workspaceSlug}/projects/${projectDetails.id}/overview`}
                onClick={() => setPeekIssue(undefined)}
                title={projectDetails.name}
                className="flex h-7.5 w-full min-w-0 items-center gap-1.5 rounded-sm px-2 text-body-sm-regular text-primary hover:bg-layer-transparent-hover hover:text-primary"
              >
                <span className="grid size-3.5 flex-shrink-0 place-items-center">
                  <Logo logo={projectDetails.logo_props} size={14} />
                </span>
                <span className="min-w-0 truncate">{projectDetails.name}</span>
              </Link>
            </StructureFieldValue>
          </div>
        )}
        {core !== false && (
          // 显隐 class 可能带 xx:block，不能直接挂在 grid 上
          <div className={typeof core === "string" ? core : undefined}>
            <div className="grid w-full grid-cols-[minmax(7.5rem,max-content)_minmax(0,1fr)] gap-x-2 gap-y-2">
              {issue.type_name && (
                <>
                  <StructureFieldLabel icon={WorkItemsIcon} label="类型" />
                  <StructureFieldValue>
                    <div className="flex h-7.5 min-w-0 items-center gap-1.5 px-2 text-body-sm-regular text-primary">
                      <WorkItemTypeIcon
                        typeName={issue.type_name}
                        fallbackIcon={issueTypeLogoIcon}
                        className="size-3.5 flex-shrink-0"
                      />
                      <span className="min-w-0 truncate">{issue.type_name}</span>
                    </div>
                  </StructureFieldValue>
                </>
              )}

              <StructureFieldLabel icon={StatePropertyIcon} label={t("common.state")} />
              <StructureFieldValue>
                <StateDropdown
                  value={issue.state_id}
                  onChange={handleStateChange}
                  projectId={projectId}
                  issueTypeId={issue.type_id}
                  disabled={dropdownDisabled || !!issueTransitionDraft.get(issueId)}
                  buttonVariant="transparent-with-text"
                  className="group w-full"
                  buttonContainerClassName={BUTTON_CONTAINER}
                  buttonClassName="text-body-sm-regular text-primary justify-between"
                  dropdownArrow
                  dropdownArrowClassName={ARROW}
                />
              </StructureFieldValue>

              <StructureFieldLabel icon={PriorityPropertyIcon} label={t("common.priority")} />
              <StructureFieldValue>
                <PriorityDropdown
                  value={issue.priority}
                  onChange={(val) => {
                    if ((issue.priority ?? "none") === val) return;
                    void issueOperations.update(workspaceSlug, projectId, issueId, { priority: val });
                  }}
                  disabled={dropdownDisabled}
                  buttonVariant="transparent-with-text"
                  className="group w-full"
                  buttonContainerClassName={BUTTON_CONTAINER}
                  buttonClassName={cn(
                    "text-body-sm-regular justify-between [&_svg]:size-3.5",
                    (!issue.priority || issue.priority === "none") ? "text-tertiary" : "text-primary"
                  )}
                  dropdownArrow
                  dropdownArrowClassName={ARROW}
                />
              </StructureFieldValue>

              <StructureFieldLabel icon={MembersPropertyIcon} label={t("common.assignees")} />
              <StructureFieldValue>
                <MemberDropdown
                  value={issue.assignee_ids ?? undefined}
                  onChange={(val) => issueOperations.update(workspaceSlug, projectId, issueId, { assignee_ids: val })}
                  disabled={dropdownDisabled}
                  projectId={projectId}
                  placeholder={disabled ? "未设置" : t("issue.add.assignee")}
                  multiple
                  buttonVariant={assigneeCount > 1 ? "transparent-without-text" : "transparent-with-text"}
                  className="group w-full"
                  buttonContainerClassName={BUTTON_CONTAINER}
                  buttonClassName={cn("text-body-sm-regular justify-between", assigneeCount === 0 ? "text-tertiary" : "text-primary")}
                  hideIcon={assigneeCount === 0}
                  dropdownArrow
                  dropdownArrowClassName={ARROW}
                />
              </StructureFieldValue>
            </div>
          </div>
        )}
        {children}
      </PropertyGroupSection>
      <StateTransitionAssigneeModal {...stateTransitionGuard.modalProps} />
    </>
  );
});

/** 「工期」组里的开始/结束日期两行；与标题下属性条重复，属性条可见时由调用方用 className 隐藏 */
export const PeekOverviewDateProperties = observer(function PeekOverviewDateProperties(
  props: TPeekOverviewDateProperties
) {
  const { workspaceSlug, projectId, issueId, issueOperations, disabled, dropdownDisabled = disabled, className } = props;
  const { t } = useTranslation();
  const {
    issue: { getIssueById },
  } = useIssueDetail();
  const { getStateById } = useProjectState();

  const issue = getIssueById(issueId);
  if (!issue) return null;
  const stateDetails = getStateById(issue.state_id);

  return (
    <div className={className}>
      <div className="grid w-full grid-cols-[minmax(7.5rem,max-content)_minmax(0,1fr)] gap-x-2 gap-y-2">
        <StructureFieldLabel icon={StartDatePropertyIcon} label={t("issue.add.start_date")} />
        <StructureFieldValue>
          <DateDropdown
            value={issue.start_date ?? null}
            onChange={(date) =>
              issueOperations.update(workspaceSlug, projectId, issueId, {
                start_date: date ? renderFormattedPayloadDate(date) : null,
              })
            }
            maxDate={getDate(issue.target_date)}
            placeholder="未设置"
            buttonVariant="transparent-with-text"
            disabled={dropdownDisabled}
            className="group w-full"
            buttonContainerClassName={BUTTON_CONTAINER}
            buttonClassName={cn("text-body-sm-regular justify-between", !issue.start_date ? "text-tertiary" : "text-primary")}
            clearIconClassName="text-tertiary opacity-0 group-hover:opacity-100"
            hideIcon
          />
        </StructureFieldValue>

        <StructureFieldLabel icon={DueDatePropertyIcon} label={t("issue.add.due_date")} />
        <StructureFieldValue>
          <div className="flex w-full min-w-0 items-center gap-1">
            <div className="min-w-0 flex-1">
              <DateDropdown
                value={issue.target_date ?? null}
                onChange={(date) =>
                  issueOperations.update(workspaceSlug, projectId, issueId, {
                    target_date: date ? renderFormattedPayloadDate(date) : null,
                  })
                }
                minDate={getDate(issue.start_date)}
                placeholder="未设置"
                buttonVariant="transparent-with-text"
                disabled={dropdownDisabled}
                className="group w-full"
                buttonContainerClassName={BUTTON_CONTAINER}
                buttonClassName={cn(
                  "text-body-sm-regular justify-between",
                  shouldHighlightIssueDueDate(issue.target_date, stateDetails?.group)
                    ? "text-red-500"
                    : !issue.target_date ? "text-tertiary" : "text-primary"
                )}
                clearIconClassName="text-tertiary opacity-0 group-hover:opacity-100"
                hideIcon
              />
            </div>
            {issue.target_date ? (
              <span className="shrink-0">
                <DateAlert date={issue.target_date} workItem={issue} projectId={projectId} />
              </span>
            ) : null}
          </div>
        </StructureFieldValue>
      </div>
    </div>
  );
});
