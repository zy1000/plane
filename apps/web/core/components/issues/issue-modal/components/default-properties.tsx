/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import type { Control, UseFormSetValue } from "react-hook-form";
import { Controller, useFormState } from "react-hook-form";
import {
  ETabIndices,
  PERMISSION_KEYS,
  PROJECT_SPRINTS_ISSUE_MANAGE_PERMISSION_KEY,
  PROJECT_MODULES_ISSUE_MANAGE_PERMISSION_KEY,
  PROJECT_RELEASES_ISSUE_MANAGE_PERMISSION_KEY,
} from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { ParentPropertyIcon } from "@plane/propel/icons";
// types
import type { ISearchIssueResponse, TIssue } from "@plane/types";
// ui
import { CustomMenu, Tooltip } from "@plane/ui";
import { cn, getDate, renderFormattedPayloadDate, getTabIndex, isProjectFeatureEnabled } from "@plane/utils";
// components
import { CycleDropdown } from "@/components/dropdowns/cycle";
import { DateDropdown } from "@/components/dropdowns/date";
import { EstimateDropdown } from "@/components/dropdowns/estimate";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { ModuleDropdown } from "@/components/dropdowns/module/dropdown";
import { ReleaseDropdown } from "@/components/dropdowns/release/dropdown";
import { IssueProductFields } from "./product-fields";
import { ProjectStageDropdown } from "@/components/dropdowns/project-stage/dropdown";
import { TestPlanDropdown } from "@/components/dropdowns/test-plan/dropdown";
import { PriorityDropdown } from "@/components/dropdowns/priority";
import { StateDropdown } from "@/components/dropdowns/state/dropdown";
import { ParentIssuesListModal } from "@/components/issues/parent-issues-list-modal";
import { IssueLabelSelect } from "@/components/issues/select";
// helpers
// hooks
import { useProjectEstimates } from "@/hooks/store/estimates";
import { useProject } from "@/hooks/store/use-project";
import { useUserPermissions } from "@/hooks/store/user";
import { usePlatformOS } from "@/hooks/use-platform-os";
// plane web components
import { IssueIdentifier } from "@/plane-web/components/issues/issue-details/issue-identifier";
import { CustomerRequirementProperty } from "./customer-requirement-property";

type TIssueDefaultPropertiesProps = {
  control: Control<TIssue>;
  id: string | undefined;
  projectId: string | null;
  workspaceSlug: string;
  issueTypeId?: string | null;
  selectedParentIssue: ISearchIssueResponse | null;
  startDate: string | null;
  targetDate: string | null;
  parentId: string | null;
  isDraft: boolean;
  handleFormChange: () => void;
  setSelectedParentIssue: (issue: ISearchIssueResponse) => void;
  /** 换产品时清空产品模块用；不传则只改产品字段本身 */
  setValue?: UseFormSetValue<TIssue>;
  /** 显示「测试计划」下拉（缺陷来源），只有缺陷新建弹窗打开 */
  showTestPlan?: boolean;
  /** 新建（非草稿）时才出「客户需求」：建成后在 base.tsx 里挂上 */
  showCustomerRequirements?: boolean;
};

export const IssueDefaultProperties = observer(function IssueDefaultProperties(props: TIssueDefaultPropertiesProps) {
  const {
    control,
    id,
    projectId,
    workspaceSlug,
    issueTypeId,
    selectedParentIssue,
    startDate,
    targetDate,
    parentId,
    isDraft,
    handleFormChange,
    setSelectedParentIssue,
    setValue,
    showTestPlan = false,
    showCustomerRequirements = false,
  } = props;
  // states
  const [parentIssueListModalOpen, setParentIssueListModalOpen] = useState(false);
  // store hooks
  const { t } = useTranslation();
  const { areEstimateEnabledByProjectId } = useProjectEstimates();
  const { getProjectById } = useProject();
  const { isMobile } = usePlatformOS();
  const { allowProjectPermissionKeys } = useUserPermissions();
  // derived values
  const projectDetails = getProjectById(projectId);

  const { getIndex } = getTabIndex(ETabIndices.ISSUE_FORM, isMobile);

  const canCreateLabel =
    projectId && allowProjectPermissionKeys([PERMISSION_KEYS.PROJECT_LABEL_MANAGE], workspaceSlug, projectId);

  // 以下三个是后端独立细粒度权限，对应三条独立的关联接口：
  //   /cycle-issues/        sprints.issue.manage
  //   /issues/:id/modules/  modules.issue.manage
  //   /issues/:id/releases/ releases.issue.manage
  // 用户拥有「创建工作项」权限不代表就能把工作项绑到 cycle/module/release 上。
  // 这里在表单侧就禁掉对应控件，避免用户选了之后提交时拿到 403。
  const canManageCycleIssues = !!(
    projectId &&
    allowProjectPermissionKeys([PROJECT_SPRINTS_ISSUE_MANAGE_PERMISSION_KEY], workspaceSlug, projectId)
  );
  const canManageModuleIssues = !!(
    projectId &&
    allowProjectPermissionKeys([PROJECT_MODULES_ISSUE_MANAGE_PERMISSION_KEY], workspaceSlug, projectId)
  );
  const canManageReleaseIssues = !!(
    projectId &&
    allowProjectPermissionKeys([PROJECT_RELEASES_ISSUE_MANAGE_PERMISSION_KEY], workspaceSlug, projectId)
  );

  const { errors } = useFormState({ control });
  const assigneeError = errors.assignee_ids;

  const ASSIGNEE_REQUIRED_HINT = "请至少选择一名负责人";

  const NO_CYCLE_PERMISSION_HINT = "你没有将工作项加入迭代的权限，如需使用请联系项目管理员";
  const NO_MODULE_PERMISSION_HINT = "你没有将工作项加入模块的权限，如需使用请联系项目管理员";
  const NO_RELEASE_PERMISSION_HINT = "你没有将工作项加入发布的权限，如需使用请联系项目管理员";

  const minDate = getDate(startDate);
  minDate?.setDate(minDate.getDate());

  const maxDate = getDate(targetDate);
  maxDate?.setDate(maxDate.getDate());

  return (
    <div className={cn("flex flex-wrap items-center gap-2", assigneeError && "pb-5")}>
      <Controller
        control={control}
        name="state_id"
        render={({ field: { value, onChange } }) => (
          <div className="h-7">
            <StateDropdown
              value={value}
              onChange={(stateId) => {
                onChange(stateId);
                handleFormChange();
              }}
              projectId={projectId ?? undefined}
              issueTypeId={issueTypeId}
              buttonVariant="border-with-text"
              tabIndex={getIndex("state_id")}
              isForWorkItemCreation={!id}
            />
          </div>
        )}
      />
      <Controller
        control={control}
        name="priority"
        render={({ field: { value, onChange } }) => (
          <div className="h-7">
            <PriorityDropdown
              value={value}
              onChange={(priority) => {
                onChange(priority);
                handleFormChange();
              }}
              buttonVariant="border-with-text"
              tabIndex={getIndex("priority")}
            />
          </div>
        )}
      />
      <Controller
        control={control}
        name="assignee_ids"
        rules={{
          // 创建工作项时负责人必填；编辑模式（id 存在）不强制，避免阻断历史数据的更新。
          validate: (value) => (!id && (!Array.isArray(value) || value.length === 0) ? ASSIGNEE_REQUIRED_HINT : undefined),
        }}
        render={({ field: { value, onChange }, fieldState: { error } }) => (
          <div className="relative h-7">
            <MemberDropdown
              projectId={projectId ?? undefined}
              value={value}
              onChange={(assigneeIds) => {
                onChange(assigneeIds);
                handleFormChange();
              }}
              buttonVariant={value?.length > 0 ? "transparent-without-text" : "border-with-text"}
              buttonClassName={cn(value?.length > 0 ? "hover:bg-transparent" : "", error ? "border-danger-strong" : "")}
              placeholder={t("assignees")}
              multiple
              tabIndex={getIndex("assignee_ids")}
            />
            {error?.message && (
              <span className="absolute left-0 top-full z-10 mt-0.5 whitespace-nowrap text-caption-sm-medium text-danger-primary">
                {error.message}
              </span>
            )}
          </div>
        )}
      />
      <Controller
        control={control}
        name="label_ids"
        render={({ field: { value, onChange } }) => (
          <div className="h-7">
            <IssueLabelSelect
              value={value}
              onChange={(labelIds) => {
                onChange(labelIds);
                handleFormChange();
              }}
              projectId={projectId ?? undefined}
              tabIndex={getIndex("label_ids")}
              createLabelEnabled={!!canCreateLabel}
            />
          </div>
        )}
      />
      <Controller
        control={control}
        name="start_date"
        render={({ field: { value, onChange } }) => (
          <div className="h-7">
            <DateDropdown
              value={value}
              onChange={(date) => {
                onChange(date ? renderFormattedPayloadDate(date) : null);
                handleFormChange();
              }}
              buttonVariant="border-with-text"
              maxDate={maxDate ?? undefined}
              placeholder={t("start_date")}
              tabIndex={getIndex("start_date")}
            />
          </div>
        )}
      />
      <Controller
        control={control}
        name="target_date"
        render={({ field: { value, onChange } }) => (
          <div className="h-7">
            <DateDropdown
              value={value}
              onChange={(date) => {
                onChange(date ? renderFormattedPayloadDate(date) : null);
                handleFormChange();
              }}
              buttonVariant="border-with-text"
              minDate={minDate ?? undefined}
              placeholder={t("due_date")}
              tabIndex={getIndex("target_date")}
            />
          </div>
        )}
      />
      {isProjectFeatureEnabled(projectDetails, "cycle_view") && (
        <Controller
          control={control}
          name="cycle_id"
          render={({ field: { value, onChange } }) => (
            <Tooltip tooltipContent={NO_CYCLE_PERMISSION_HINT} disabled={canManageCycleIssues}>
              <div className="h-7">
                <CycleDropdown
                  projectId={projectId ?? undefined}
                  onChange={(cycleId) => {
                    onChange(cycleId);
                    handleFormChange();
                  }}
                  placeholder={t("cycle.label", { count: 1 })}
                  value={value}
                  buttonVariant="border-with-text"
                  tabIndex={getIndex("cycle_id")}
                  disabled={!canManageCycleIssues}
                />
              </div>
            </Tooltip>
          )}
        />
      )}
      {isProjectFeatureEnabled(projectDetails, "module_view") && workspaceSlug && (
        <Controller
          control={control}
          name="module_ids"
          render={({ field: { value, onChange } }) => (
            <Tooltip tooltipContent={NO_MODULE_PERMISSION_HINT} disabled={canManageModuleIssues}>
              <div className="h-7">
                <ModuleDropdown
                  projectId={projectId ?? undefined}
                  value={value ?? []}
                  onChange={(moduleIds) => {
                    onChange(moduleIds);
                    handleFormChange();
                  }}
                  placeholder={t("modules")}
                  buttonVariant="border-with-text"
                  tabIndex={getIndex("module_ids")}
                  multiple
                  showCount
                  disabled={!canManageModuleIssues}
                />
              </div>
            </Tooltip>
          )}
        />
      )}
      {isProjectFeatureEnabled(projectDetails, "release_view") && workspaceSlug && (
        <Controller
          control={control}
          name="release_ids"
          render={({ field: { value, onChange } }) => (
            <Tooltip tooltipContent={NO_RELEASE_PERMISSION_HINT} disabled={canManageReleaseIssues}>
              <div className="h-7">
                <ReleaseDropdown
                  projectId={projectId ?? undefined}
                  value={value ?? []}
                  onChange={(releaseIds) => {
                    onChange(releaseIds);
                    handleFormChange();
                  }}
                  placeholder={t("issue.display.properties.release")}
                  buttonVariant="border-with-text"
                  tabIndex={getIndex("release_ids")}
                  multiple
                  showCount
                  disabled={!canManageReleaseIssues}
                />
              </div>
            </Tooltip>
          )}
        />
      )}
      {projectId && workspaceSlug && (
        <IssueProductFields
          control={control}
          setValue={setValue}
          projectId={projectId}
          workspaceSlug={workspaceSlug}
          issueTypeId={issueTypeId}
          // 草稿也有 id，但发布时要带产品，不能当成「编辑已有工作项」
          isEdit={!!id && !isDraft}
          getIndex={getIndex}
          handleFormChange={handleFormChange}
        />
      )}
      {projectId && workspaceSlug && (
        <Controller
          control={control}
          name="stage_id"
          render={({ field: { value, onChange } }) => (
            <div className="h-7">
              <ProjectStageDropdown
                projectId={projectId}
                value={value ?? null}
                onChange={(stageId) => {
                  onChange(stageId);
                  handleFormChange();
                }}
                placeholder={t("stage_field.label")}
                buttonVariant="border-with-text"
                tabIndex={getIndex("stage_id")}
              />
            </div>
          )}
        />
      )}
      {showCustomerRequirements && projectId && workspaceSlug && (
        <Controller
          control={control}
          name="customer_requirement_ids"
          render={({ field: { value, onChange } }) => (
            <CustomerRequirementProperty
              workspaceSlug={workspaceSlug}
              projectId={projectId}
              value={value ?? []}
              onChange={(ids) => {
                onChange(ids);
                handleFormChange();
              }}
            />
          )}
        />
      )}
      {showTestPlan && projectId && workspaceSlug && (
        <Controller
          control={control}
          name="test_plan_id"
          render={({ field: { value, onChange } }) => (
            <div className="h-7">
              <TestPlanDropdown
                workspaceSlug={workspaceSlug}
                projectId={projectId}
                value={value ?? null}
                onChange={(testPlanId) => {
                  onChange(testPlanId);
                  handleFormChange();
                }}
                placeholder="测试计划"
                buttonVariant="border-with-text"
                tabIndex={getIndex("stage_id")}
              />
            </div>
          )}
        />
      )}
      {projectId && areEstimateEnabledByProjectId(projectId) && (
        <Controller
          control={control}
          name="estimate_point"
          render={({ field: { value, onChange } }) => (
            <div className="h-7">
              <EstimateDropdown
                value={value || undefined}
                onChange={(estimatePoint) => {
                  onChange(estimatePoint);
                  handleFormChange();
                }}
                projectId={projectId}
                buttonVariant="border-with-text"
                tabIndex={getIndex("estimate_point")}
                placeholder={t("estimate")}
              />
            </div>
          )}
        />
      )}
      <div className="h-7">
        {parentId ? (
          <CustomMenu
            customButton={
              <button
                type="button"
                className="flex h-full cursor-pointer items-center justify-between gap-1 rounded-sm border-[0.5px] border-strong px-2 py-0.5 text-caption-sm-regular hover:bg-layer-1"
              >
                {selectedParentIssue?.project_id && (
                  <IssueIdentifier
                    projectId={selectedParentIssue.project_id}
                    issueTypeId={selectedParentIssue.type_id}
                    projectIdentifier={selectedParentIssue?.project__identifier}
                    issueSequenceId={selectedParentIssue.sequence_id}
                    size="xs"
                  />
                )}
              </button>
            }
            placement="bottom-start"
            className="h-full w-full"
            customButtonClassName="h-full"
            tabIndex={getIndex("parent_id")}
          >
            <>
              <CustomMenu.MenuItem className="!p-1" onClick={() => setParentIssueListModalOpen(true)}>
                {t("change_parent_issue")}
              </CustomMenu.MenuItem>
              <Controller
                control={control}
                name="parent_id"
                render={({ field: { onChange } }) => (
                  <CustomMenu.MenuItem
                    className="!p-1"
                    onClick={() => {
                      onChange(null);
                      handleFormChange();
                    }}
                  >
                    {t("remove_parent_issue")}
                  </CustomMenu.MenuItem>
                )}
              />
            </>
          </CustomMenu>
        ) : (
          <button
            type="button"
            className="flex h-full cursor-pointer items-center justify-between gap-1 rounded-sm border-[0.5px] border-strong px-2 py-0.5 text-caption-sm-regular hover:bg-layer-1"
            onClick={() => setParentIssueListModalOpen(true)}
          >
            <ParentPropertyIcon className="h-3 w-3 flex-shrink-0" />
            <span className="whitespace-nowrap">{t("add_parent")}</span>
          </button>
        )}
      </div>
      <Controller
        control={control}
        name="parent_id"
        render={({ field: { onChange } }) => (
          <ParentIssuesListModal
            isOpen={parentIssueListModalOpen}
            handleClose={() => setParentIssueListModalOpen(false)}
            onChange={(issue) => {
              onChange(issue.id);
              handleFormChange();
              setSelectedParentIssue(issue);
            }}
            projectId={projectId ?? undefined}
            issueId={isDraft ? undefined : id}
            issueTypeId={!id ? issueTypeId : undefined}
          />
        )}
      />
    </div>
  );
});
