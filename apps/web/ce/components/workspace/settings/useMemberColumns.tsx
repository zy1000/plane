/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import useSWR from "swr";
import {
  PERMISSION_KEYS,
  WORKSPACE_MEMBER_EDIT_PERMISSION_KEY,
  WORKSPACE_MEMBER_LEAVE_PERMISSION_KEY,
  WORKSPACE_MEMBER_READ_PERMISSION_KEYS,
  WORKSPACE_MEMBER_REMOVE_PERMISSION_KEY,
} from "@plane/constants";
import type { TMemberOrderByOptions } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Avatar } from "@plane/ui";
import { getFileURL, renderFormattedDate, renderFormattedDateTime } from "@plane/utils";
import type { RowData } from "@/components/workspace/settings/member-columns";
import {
  MemberActionsColumn,
  NetworkZoneColumn,
  PermissionGroupsColumn,
  getHeldJobRoleIds,
} from "@/components/workspace/settings/member-columns";
import { MemberInlineMultiSelect } from "@/components/workspace/settings/member-inline-select";
import type { TInlineSelectOption } from "@/components/workspace/settings/member-inline-select";
import type { TMembersViewMode } from "@/components/workspace/settings/members-node-header";
import type { TAssignablePermissionGroupKind } from "@/components/workspace/settings/permission-group-kind";
import { PERMISSION_GROUP_KIND_LABELS } from "@/components/workspace/settings/permission-group-kind";
import { JobRoleTags } from "@/components/workspace/settings/permission-groups/job-role-tags";
import { MemberIdentityCell } from "@/components/workspace/settings/permission-groups/member-identity-cell";
import { useInstance } from "@/hooks/store/use-instance";
import { useJobRoles } from "@/hooks/store/use-job-roles";
import { useMember } from "@/hooks/store/use-member";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useWorkspaceRoles } from "@/hooks/store/use-workspace-roles";
import { useUser, useUserPermissions } from "@/hooks/store/user";
import type { IMemberFilters } from "@/store/member/utils";

export type TMemberTableColumn = {
  key: string;
  content: string;
  width?: number | string;
  thRender?: () => ReactNode;
  tdRender: (rowData: RowData) => ReactNode;
};

type TUseMemberColumnsOptions = {
  viewMode?: TMembersViewMode;
  showDepartment?: boolean;
};

/** 「2026-09-04 09:35」：精确到分钟 */
const formatLastLogin = (value: string) => renderFormattedDateTime(value).slice(0, 16);

function SortableHeader(props: {
  label: string;
  ascKey: TMemberOrderByOptions;
  descKey: TMemberOrderByOptions;
  orderBy?: TMemberOrderByOptions;
  onChange: (next?: TMemberOrderByOptions) => void;
}) {
  const { label, ascKey, descKey, orderBy, onChange } = props;
  const isAsc = orderBy === ascKey;
  const isDesc = orderBy === descKey;
  const isActive = isAsc || isDesc;
  const handleToggle = () => {
    if (!isActive) onChange(ascKey);
    else if (isAsc) onChange(descKey);
    else onChange(undefined);
  };
  return (
    <button
      type="button"
      onClick={handleToggle}
      className={`inline-flex items-center gap-1 text-12 font-medium transition-colors ${
        isActive ? "text-accent-primary" : "text-tertiary hover:text-primary"
      }`}
    >
      <span>{label}</span>
      {isAsc ? (
        <ArrowUp className="size-3" />
      ) : isDesc ? (
        <ArrowDown className="size-3" />
      ) : (
        <ChevronsUpDown className="size-3 opacity-50" />
      )}
    </button>
  );
}

/**
 * 工作区成员表列定义（支持「授权信息 / 组织信息」双视角与条件部门列）：
 * - 授权信息：成员 / 工号 / [部门] / 角色 / 工作区权限组 / 数据权限 / [网络] / 操作
 * - 组织信息：成员 / 工号 / [部门] / 上级 / 域账号 / 加入时间 / 最近登录 / 操作
 */
export const useMemberColumns = (options?: TUseMemberColumnsOptions) => {
  const viewMode = options?.viewMode ?? "access";
  const showDepartment = options?.showDepartment ?? true;

  // states
  const [removeMemberModal, setRemoveMemberModal] = useState<RowData | null>(null);
  const [editingMember, setEditingMember] = useState<RowData | null>(null);
  const [projectAccessMember, setProjectAccessMember] = useState<RowData | null>(null);

  const { workspaceSlug } = useParams();
  const slug = workspaceSlug?.toString() ?? "";

  const { data: currentUser } = useUser();
  const { allowWorkspacePermissionKeys, fetchWorkspacePermissionKeys } = useUserPermissions();
  const { currentWorkspace } = useWorkspace();
  const {
    workspace: {
      filtersStore: { filters, updateFilters },
      updateMemberAccess,
    },
  } = useMember();
  const { t } = useTranslation();
  const { config } = useInstance();

  // derived values
  const canEditMember = allowWorkspacePermissionKeys([WORKSPACE_MEMBER_EDIT_PERMISSION_KEY], slug);
  const canViewProjectAccess = allowWorkspacePermissionKeys(
    [...WORKSPACE_MEMBER_READ_PERMISSION_KEYS, PERMISSION_KEYS.WORKSPACE_TEAM_MANAGE],
    slug
  );
  const canRemoveMember = allowWorkspacePermissionKeys([WORKSPACE_MEMBER_REMOVE_PERMISSION_KEY], slug);
  const canLeaveWorkspace = allowWorkspacePermissionKeys([WORKSPACE_MEMBER_LEAVE_PERMISSION_KEY], slug);
  const ownerId = currentWorkspace?.owner?.id;

  const { roles, fetchRoles } = useWorkspaceRoles(slug);
  useSWR(slug ? `WORKSPACE_PERMISSION_GROUPS_${slug}` : null, fetchRoles, { revalidateOnFocus: false });
  const { jobRoles, jobRoleMap, isColored } = useJobRoles(slug);

  const groupMap = useMemo(() => new Map(roles.map((role) => [role.id, role])), [roles]);

  const isSuspended = (rowData: RowData) => rowData.is_active === false;
  /** 表格里能直接改角色 / 权限组：有编辑成员权限、不是所有者、没停用（与「编辑」按钮同口径） */
  const canInlineEdit = (rowData: RowData) =>
    canEditMember && !isSuspended(rowData) && !(ownerId && rowData.member.id === ownerId);

  const jobRoleOptions: TInlineSelectOption[] = useMemo(
    () => jobRoles.map((item) => ({ id: item.id, label: item.label })),
    [jobRoles]
  );

  const saveAccess = async (rowData: RowData, payload: { custom_role_ids?: string[]; job_role_ids?: string[] }) => {
    try {
      await updateMemberAccess(slug, rowData.member.id, payload);
      // 改的是自己：权限可能变了，刷新自己的 key
      if (rowData.member.id === currentUser?.id) await fetchWorkspacePermissionKeys(slug);
      setToast({ type: TOAST_TYPE.SUCCESS, title: "已保存" });
    } catch (error) {
      const payloadError = error as { error?: string; custom_role_ids?: string[]; job_role_ids?: string[] } | undefined;
      setToast({
        type: TOAST_TYPE.ERROR,
        title: "保存失败",
        message: payloadError?.error ?? payloadError?.custom_role_ids?.[0] ?? payloadError?.job_role_ids?.[0],
      });
    }
  };

  /** 某一类权限组的单元格：只改这一类，另一类（及未识别的 id）原样带回；经团队 / 经角色拿到的组勾着不可取消 */
  const renderGroupCell = (rowData: RowData, kind: TAssignablePermissionGroupKind) => {
    const isKind = (id: string) => groupMap.get(id)?.kind === kind;
    const direct = rowData.custom_role_ids ?? [];
    const directOfKind = direct.filter(isKind);
    const viaTeam = new Set(rowData.group_role_ids ?? []);
    const options: TInlineSelectOption[] = roles
      .filter((group) => group.kind === kind)
      .map((group) => {
        if (direct.includes(group.id)) return { id: group.id, label: group.name };
        if (viaTeam.has(group.id)) return { id: group.id, label: group.name, locked: true, hint: "经团队" };
        if (getHeldJobRoleIds(group, rowData.job_role_ids).length > 0)
          return { id: group.id, label: group.name, locked: true, hint: "经角色" };
        return { id: group.id, label: group.name };
      });
    return (
      <MemberInlineMultiSelect
        value={directOfKind}
        options={options}
        disabled={!canInlineEdit(rowData)}
        searchPlaceholder={`搜索${PERMISSION_GROUP_KIND_LABELS[kind]}`}
        display={<PermissionGroupsColumn rowData={rowData} groupMap={groupMap} jobRoleMap={jobRoleMap} kind={kind} />}
        onSave={(ids) => saveAccess(rowData, { custom_role_ids: [...direct.filter((id) => !isKind(id)), ...ids] })}
      />
    );
  };

  const handleDisplayFilterUpdate = (filterUpdates: Partial<IMemberFilters>) => {
    updateFilters(filterUpdates);
  };

  const memberColumn: TMemberTableColumn = {
    key: "Member",
    content: "成员",
    width: viewMode === "access" ? (showDepartment ? "22%" : "24%") : showDepartment ? "24%" : "27%",
    thRender: () => (
      <SortableHeader
        label="成员"
        ascKey="full_name"
        descKey="-full_name"
        orderBy={filters?.order_by}
        onChange={(order_by) => handleDisplayFilterUpdate({ order_by })}
      />
    ),
    tdRender: (rowData: RowData) => <MemberIdentityCell user={rowData.member} muted={isSuspended(rowData)} />,
  };

  const employeeIdColumn: TMemberTableColumn = {
    key: "Employee id",
    content: "工号",
    width: viewMode === "access" ? 76 : 84,
    tdRender: (rowData: RowData) => (
      <div className={`truncate tabular-nums ${isSuspended(rowData) ? "text-placeholder" : "text-secondary"}`}>
        {rowData.member.employee_id || "—"}
      </div>
    ),
  };

  const departmentColumn: TMemberTableColumn = {
    key: "Department",
    content: "部门",
    width: viewMode === "access" ? 112 : 126,
    tdRender: (rowData: RowData) => {
      const shortName = rowData.member.department_name || rowData.member.department;
      if (!shortName) return <span className="text-placeholder">—</span>;
      return (
        <span
          className={`inline-block h-6 max-w-full truncate rounded bg-layer-1 px-2 align-middle text-12 leading-6 ${
            isSuspended(rowData) ? "text-placeholder" : "text-secondary"
          }`}
          title={rowData.member.department ?? shortName}
        >
          {shortName}
        </span>
      );
    },
  };

  const actionsColumn: TMemberTableColumn = {
    key: "Actions",
    content: "操作",
    width: 148,
    thRender: () => <span className="block text-right">操作</span>,
    tdRender: (rowData: RowData) => (
      <MemberActionsColumn
        rowData={rowData}
        isCurrentUser={rowData.member.id === currentUser?.id}
        isOwner={Boolean(ownerId && rowData.member.id === ownerId)}
        canEditMember={canEditMember}
        canViewProjectAccess={canViewProjectAccess}
        canRemoveMember={canRemoveMember}
        canLeaveWorkspace={canLeaveWorkspace}
        onEdit={setEditingMember}
        onProjectAccess={setProjectAccessMember}
        onRemove={setRemoveMemberModal}
      />
    ),
  };

  const accessColumns: TMemberTableColumn[] = [
    memberColumn,
    employeeIdColumn,
    ...(showDepartment ? [departmentColumn] : []),
    {
      key: "Job roles",
      content: "角色",
      width: showDepartment ? "15%" : "17%",
      tdRender: (rowData: RowData) =>
        isSuspended(rowData) ? null : (
          <MemberInlineMultiSelect
            value={rowData.job_role_ids ?? []}
            options={jobRoleOptions}
            disabled={!canInlineEdit(rowData)}
            searchPlaceholder="搜索角色"
            display={<JobRoleTags jobRoleIds={rowData.job_role_ids} jobRoleMap={jobRoleMap} isColored={isColored} />}
            onSave={(ids) => saveAccess(rowData, { job_role_ids: ids })}
          />
        ),
    },
    {
      key: "Workspace permission groups",
      content: PERMISSION_GROUP_KIND_LABELS.workspace,
      width: showDepartment ? "17%" : "19%",
      tdRender: (rowData: RowData) => renderGroupCell(rowData, "workspace"),
    },
    {
      key: "Data permission groups",
      content: PERMISSION_GROUP_KIND_LABELS.data,
      width: showDepartment ? "16%" : "17%",
      tdRender: (rowData: RowData) => renderGroupCell(rowData, "data"),
    },
    // 大网 / 小网归属：隔离开关开着、且能编辑成员才有这一列（后端只给管理员视图返回归属）
    ...(config?.network_zone_enabled && canEditMember
      ? [
          {
            key: "Network zone",
            content: t("network_zone.label"),
            width: 68,
            tdRender: (rowData: RowData) => (
              <NetworkZoneColumn rowData={rowData} workspaceSlug={slug} canEditMember={canEditMember} />
            ),
          },
        ]
      : []),
    actionsColumn,
  ];

  const orgColumns: TMemberTableColumn[] = [
    memberColumn,
    employeeIdColumn,
    ...(showDepartment ? [departmentColumn] : []),
    {
      key: "Leader",
      content: "上级",
      width: showDepartment ? "13%" : "14%",
      tdRender: (rowData: RowData) => {
        const leader = rowData.member.leader;
        if (!leader) return <span className="text-placeholder">—</span>;
        return (
          <span className="flex min-w-0 items-center gap-2 text-secondary" title={leader.display_name}>
            <span className="shrink-0">
              <Avatar
                name={leader.display_name}
                src={leader.avatar_url ? getFileURL(leader.avatar_url) : undefined}
                size={20}
                showTooltip={false}
              />
            </span>
            <span className="min-w-0 truncate">{leader.display_name}</span>
          </span>
        );
      },
    },
    {
      key: "AD account",
      content: "域账号",
      width: showDepartment ? "13%" : "14%",
      tdRender: (rowData: RowData) => (
        <div
          className={`truncate ${isSuspended(rowData) ? "text-placeholder" : "text-secondary"}`}
          title={rowData.member.ad_account ?? undefined}
        >
          {rowData.member.ad_account || "—"}
        </div>
      ),
    },
    {
      key: "Joining date",
      content: "加入时间",
      width: 106,
      thRender: () => (
        <SortableHeader
          label="加入时间"
          ascKey="joining_date"
          descKey="-joining_date"
          orderBy={filters?.order_by}
          onChange={(order_by) => handleDisplayFilterUpdate({ order_by })}
        />
      ),
      tdRender: (rowData: RowData) =>
        isSuspended(rowData) ? (
          <span className="text-placeholder">—</span>
        ) : (
          <div className="truncate tabular-nums text-secondary">{renderFormattedDate(rowData?.member?.joining_date)}</div>
        ),
    },
    {
      key: "Last login",
      content: "最近登录",
      width: 152,
      tdRender: (rowData: RowData) =>
        rowData.member.last_login_time ? (
          <span className="tabular-nums text-secondary">{formatLastLogin(rowData.member.last_login_time)}</span>
        ) : (
          <span className="text-placeholder">从未登录</span>
        ),
    },
    actionsColumn,
  ];

  const columns = viewMode === "org" ? orgColumns : accessColumns;

  return {
    columns,
    workspaceSlug: slug,
    canEditMember,
    ownerId,
    networkZoneEnabled: Boolean(config?.network_zone_enabled),
    removeMemberModal,
    setRemoveMemberModal,
    editingMember,
    setEditingMember,
    projectAccessMember,
    setProjectAccessMember,
    jobRoles,
    jobRoleMap,
    isColored,
    groups: roles,
    groupMap,
  };
};
