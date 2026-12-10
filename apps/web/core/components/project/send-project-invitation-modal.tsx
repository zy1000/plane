/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { observer } from "mobx-react";
import { ChevronDown, Search, X } from "lucide-react";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TDataDictionaryItem } from "@plane/types";
import { Avatar, EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { cn, getFileURL } from "@plane/utils";
import { ModalFieldLabel } from "@/components/common/form-modal";
import { getDictionaryColorProps, resolveDictionaryItemColor } from "@/components/data-dictionaries";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { OptionMultiSelect } from "@/components/permission-groups";
import type { TChipOption } from "@/components/permission-groups";
import { errorMessage } from "@/components/project/settings/permission-groups/shared";
import {
  buildGroupOptions,
  buildJobRoleOptions,
  getJobRoleGroups,
  jobRoleSourceText,
} from "@/components/project/settings/members/helpers";
import type { TJobRoleGroup } from "@/components/project/settings/members/helpers";
import { MemberFileImport } from "@/components/project/settings/members/file-import";
import { useJobRoles } from "@/hooks/store/use-job-roles";
import { useMember } from "@/hooks/store/use-member";
import { useProjectGroups } from "@/hooks/store/use-project-groups";
import { useProjectRoles } from "@/hooks/store/use-project-roles";
import { TeamMemberPicker } from "./team-member-picker";

type TAddMemberTab = "member" | "team" | "excel";

type Props = {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  projectId: string;
  workspaceSlug: string;
};

const TABS: { key: TAddMemberTab; label: string }[] = [
  { key: "member", label: "按成员选择" },
  { key: "team", label: "从团队选择" },
  { key: "excel", label: "Excel 导入" },
];

const ROLE_GRID = "grid grid-cols-[240px_280px_minmax(0,1fr)_40px] items-center gap-3 px-4";

const formatMemberMeta = (employeeId?: string | null, department?: string | null) => {
  const leafDept = department ? department.split("/").pop() : null;
  return [employeeId, leafDept].filter(Boolean).join(" · ");
};

/** 成员配置表的一行：成员信息 + 行内项目角色多选 + 角色关联权限组 + 移除按钮 */
const MemberJobRoleRow = observer(function MemberJobRoleRow(props: {
  memberId: string;
  options: TChipOption[];
  value: string[];
  onChange: (value: string[]) => void;
  onRemove: () => void;
  jobRoleGroups: TJobRoleGroup[];
  jobRoleMap: Map<string, TDataDictionaryItem>;
  isJobRoleColored: boolean;
  portalContainerRef: React.RefObject<HTMLElement>;
}) {
  const {
    memberId,
    options,
    value,
    onChange,
    onRemove,
    jobRoleGroups,
    jobRoleMap,
    isJobRoleColored,
    portalContainerRef,
  } = props;
  const { getUserDetails } = useMember();
  const user = getUserDetails(memberId);
  const subText = formatMemberMeta(user?.employee_id, user?.department);

  const getRoleChipProps = (option: TChipOption) => {
    const item = jobRoleMap.get(option.id);
    const color = resolveDictionaryItemColor(item, { is_colored: isJobRoleColored });
    if (!color) return undefined;
    const { className, style } = getDictionaryColorProps(color);
    return { className: cn("dict-tag border-transparent", className), style };
  };

  return (
    <div className={cn(ROLE_GRID, "py-2.5")}>
      <div className="flex min-w-0 items-center gap-2.5">
        <Avatar name={user?.display_name} src={getFileURL(user?.avatar_url ?? "")} size="md" />
        <div className="min-w-0">
          <p className="truncate text-13 font-medium text-primary">{user?.display_name ?? "未知成员"}</p>
          {subText && <p className="truncate text-11 text-tertiary tabular-nums">{subText}</p>}
        </div>
      </div>

      <OptionMultiSelect
        options={options}
        value={value}
        onChange={onChange}
        getChipProps={getRoleChipProps}
        placeholder="选择角色"
        searchPlaceholder="搜索角色"
        portalContainerRef={portalContainerRef}
        className="min-h-8 rounded-md px-2 py-1"
      />

      <div className="flex min-w-0 flex-wrap gap-1.5">
        {jobRoleGroups.length === 0 ? (
          <span className="text-13 text-placeholder">—</span>
        ) : (
          jobRoleGroups.map(({ group, jobRoleIds }) => (
            <span
              key={group.id}
              title={`${jobRoleSourceText(jobRoleIds, jobRoleMap)}获得`}
              className="inline-flex h-6 max-w-full items-center truncate rounded-md border border-dashed border-accent-subtle-1 px-2 text-12 font-medium text-accent-primary"
            >
              {group.name}
            </span>
          ))
        )}
      </div>

      <button
        type="button"
        onClick={onRemove}
        aria-label={`移除 ${user?.display_name ?? "成员"}`}
        className="grid size-7 place-items-center justify-self-end rounded-md text-placeholder transition-colors hover:bg-layer-1-hover hover:text-primary"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
});

/**
 * 添加项目成员弹窗：统一顶栏分段切换（按成员选择 / 从团队选择 / Excel 导入）。
 */
export const SendProjectInvitationModal = observer(function SendProjectInvitationModal({
  isOpen,
  onClose,
  onSuccess,
  projectId,
  workspaceSlug,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [tab, setTab] = useState<TAddMemberTab>("member");
  const [memberIds, setMemberIds] = useState<string[]>([]);
  /** 只记手动改过的人；没改过的显示他在工作区的角色 */
  const [jobRoleOverrides, setJobRoleOverrides] = useState<Record<string, string[]>>({});
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isExcelBusy, setIsExcelBusy] = useState(false);

  const {
    project: { getProjectMemberDetails, bulkAddMembersToProject },
    workspace: { workspaceMemberIds, getWorkspaceMemberDetails },
  } = useMember();
  const { roles: groups, fetchRoles } = useProjectRoles(workspaceSlug, projectId);
  const { jobRoles, jobRoleMap, isColored } = useJobRoles(workspaceSlug);
  const {
    groups: teams,
    isLoading: isTeamsLoading,
    error: teamsError,
    fetchGroups: fetchTeams,
    getGroupMembers,
    loadGroupMembers,
  } = useProjectGroups(workspaceSlug, projectId);

  // 候选：工作区里还不是本项目成员、且没停用的人
  const candidateIds = useMemo(
    () =>
      (workspaceMemberIds ?? []).filter(
        (userId) =>
          getWorkspaceMemberDetails(userId)?.is_active !== false && !getProjectMemberDetails(userId, projectId)?.id
      ),
    [getProjectMemberDetails, getWorkspaceMemberDetails, projectId, workspaceMemberIds]
  );

  const jobRoleOptions = useMemo(() => buildJobRoleOptions(jobRoles), [jobRoles]);
  const getJobRoleIds = (memberId: string) => {
    if (jobRoleOverrides[memberId]) return jobRoleOverrides[memberId];
    const available = new Set(jobRoles.map((role) => role.id));
    return (getWorkspaceMemberDetails(memberId)?.job_role_ids ?? []).filter((id) => available.has(id));
  };

  useEffect(() => {
    if (!isOpen) return;
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    void fetchRoles();
    void fetchTeams();
  }, [fetchRoles, fetchTeams, isOpen]);

  useEffect(
    () => () => {
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    },
    []
  );

  const reset = () => {
    setMemberIds([]);
    setJobRoleOverrides({});
    setGroupIds([]);
    setTab("member");
    setIsExcelBusy(false);
  };

  const handleClose = () => {
    if (isSubmitting || isExcelBusy) return;
    onClose();
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    resetTimerRef.current = setTimeout(() => {
      resetTimerRef.current = null;
      reset();
    }, 300);
  };

  const handleSubmit = async () => {
    if (memberIds.length === 0 || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await bulkAddMembersToProject(workspaceSlug, projectId, {
        members: memberIds.map((memberId) => ({
          member_id: memberId,
          role_ids: groupIds,
          job_role_ids: getJobRoleIds(memberId),
        })),
      });
      setToast({ type: TOAST_TYPE.SUCCESS, title: `已添加 ${memberIds.length} 人` });
      onSuccess?.();
      onClose();
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
      resetTimerRef.current = setTimeout(() => {
        resetTimerRef.current = null;
        reset();
      }, 300);
    } catch (error) {
      setToast({ type: TOAST_TYPE.ERROR, title: "添加失败", message: errorMessage(error, "请稍后重试") });
    } finally {
      setIsSubmitting(false);
    }
  };

  const isHeaderDisabled = isSubmitting || isExcelBusy;

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={tab === "excel" || isHeaderDisabled ? undefined : handleClose}
      position={EModalPosition.CENTER}
      width={EModalWidth.VXL}
    >
      <div ref={containerRef} className="flex flex-col rounded-lg bg-surface-1">
        <div className="flex h-[60px] shrink-0 items-center justify-between gap-4 border-b border-subtle px-6">
          <div className="flex min-w-0 items-center gap-5">
            <h3 className="shrink-0 text-16 font-semibold text-primary">添加成员</h3>
            <div className="inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-layer-3 p-0.5" role="tablist">
              {TABS.map((item) => {
                const isActive = tab === item.key;
                const showStagedCount = item.key === "member" && !isActive && memberIds.length > 0;
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    disabled={isHeaderDisabled && !isActive}
                    onClick={() => setTab(item.key)}
                    className={cn(
                      "inline-flex h-[30px] items-center gap-1.5 rounded-md px-3 text-13 whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                      isActive
                        ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                        : "font-medium text-secondary hover:text-primary"
                    )}
                  >
                    {item.label}
                    {showStagedCount && (
                      <span className="text-12 font-medium text-tertiary tabular-nums">{memberIds.length}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            disabled={isHeaderDisabled}
            aria-label="关闭"
            className="grid size-8 shrink-0 place-items-center rounded-md text-tertiary transition-colors hover:bg-layer-1-hover hover:text-primary disabled:pointer-events-none disabled:opacity-40"
          >
            <X className="size-4" />
          </button>
        </div>

        {tab === "team" ? (
          <TeamMemberPicker
            groups={teams}
            isGroupsLoading={isTeamsLoading}
            groupsError={teamsError}
            excludedMemberIds={new Set(memberIds)}
            getGroupMembers={getGroupMembers}
            loadGroupMembers={loadGroupMembers}
            onCancel={handleClose}
            onConfirm={(ids) => {
              const allowed = new Set(candidateIds);
              setMemberIds((current) => Array.from(new Set([...current, ...ids.filter((id) => allowed.has(id))])));
              setTab("member");
            }}
          />
        ) : tab === "excel" ? (
          <MemberFileImport
            workspaceSlug={workspaceSlug}
            projectId={projectId}
            groups={groups}
            jobRoleMap={jobRoleMap}
            isJobRoleColored={isColored}
            onBusyChange={setIsExcelBusy}
            onCancel={handleClose}
            onImported={() => {
              onSuccess?.();
              onClose();
              if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
              resetTimerRef.current = setTimeout(() => {
                resetTimerRef.current = null;
                reset();
              }, 300);
            }}
          />
        ) : (
          <>
            <div className="flex flex-col gap-5 px-6 py-5">
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="flex items-center text-13 font-medium text-secondary">
                    成员
                    <span className="ml-0.5 text-danger-primary">*</span>
                  </span>
                  {memberIds.length > 0 && (
                    <div className="flex items-center gap-2 text-12 text-tertiary tabular-nums">
                      <span>已选 {memberIds.length} 人</span>
                      <span aria-hidden>·</span>
                      <button
                        type="button"
                        onClick={() => setMemberIds([])}
                        className="text-tertiary transition-colors hover:text-accent-primary"
                      >
                        清空
                      </button>
                    </div>
                  )}
                </div>

                <MemberDropdown
                  multiple
                  value={memberIds}
                  onChange={setMemberIds}
                  memberIds={candidateIds}
                  buttonVariant="transparent-without-text"
                  buttonContainerClassName="w-full"
                  className="w-full"
                  placement="bottom-start"
                  optionsClassName="w-[30rem]"
                  button={
                    <span className="flex h-[38px] w-full items-center gap-2 rounded-lg border border-subtle bg-surface-1 px-3 text-left transition-colors hover:border-strong">
                      <Search className="size-4 shrink-0 text-placeholder" />
                      <span className="min-w-0 flex-1 truncate text-13 text-placeholder">
                        搜索姓名或工号添加成员
                      </span>
                      <ChevronDown className="size-4 shrink-0 text-tertiary" />
                    </span>
                  }
                />

                <div className="mt-2.5">
                  {memberIds.length === 0 ? (
                    <div className="flex flex-col items-center justify-center gap-1 rounded-[10px] border border-subtle bg-surface-2 px-6 py-14 text-center">
                      <p className="text-13 font-medium text-secondary">暂未选择成员</p>
                      <p className="text-12 text-tertiary">选中成员后自动带出工作区默认角色，可逐人调整</p>
                    </div>
                  ) : (
                    <div className="overflow-hidden rounded-[10px] border border-subtle bg-surface-1">
                      <div className={cn(ROLE_GRID, "border-b border-subtle bg-surface-2 py-2.5 text-12 font-medium text-tertiary")}>
                        <span>成员</span>
                        <span>项目角色</span>
                        <span>角色关联权限组</span>
                        <span />
                      </div>
                      <div className="vertical-scrollbar scrollbar-sm max-h-[340px] divide-y divide-subtle overflow-y-auto">
                        {memberIds.map((memberId) => {
                          const jobRoleIds = getJobRoleIds(memberId);
                          return (
                            <MemberJobRoleRow
                              key={memberId}
                              memberId={memberId}
                              options={jobRoleOptions}
                              value={jobRoleIds}
                              onChange={(value) => setJobRoleOverrides((current) => ({ ...current, [memberId]: value }))}
                              onRemove={() => setMemberIds((current) => current.filter((id) => id !== memberId))}
                              jobRoleGroups={getJobRoleGroups(groups, jobRoleIds)}
                              jobRoleMap={jobRoleMap}
                              isJobRoleColored={isColored}
                              portalContainerRef={containerRef}
                            />
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div>
                <ModalFieldLabel>权限组</ModalFieldLabel>
                <OptionMultiSelect
                  options={buildGroupOptions(groups)}
                  value={groupIds}
                  onChange={setGroupIds}
                  tone="accent"
                  placeholder="选择统一分配的权限组"
                  searchPlaceholder="搜索权限组"
                  portalContainerRef={containerRef}
                />
              </div>
            </div>

            <div className="flex h-[60px] items-center justify-end gap-2 border-t border-subtle px-6">
              <Button variant="secondary" size="xl" className="px-3.5" onClick={handleClose} disabled={isSubmitting}>
                取消
              </Button>
              <Button
                variant="primary"
                size="xl"
                className="px-3.5"
                disabled={memberIds.length === 0}
                loading={isSubmitting}
                onClick={() => void handleSubmit()}
              >
                {memberIds.length > 0 ? `添加 ${memberIds.length} 人` : "添加"}
              </Button>
            </div>
          </>
        )}
      </div>
    </ModalCore>
  );
});
