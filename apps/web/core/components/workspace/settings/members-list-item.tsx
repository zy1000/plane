/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { isEmpty } from "lodash-es";
import { observer } from "mobx-react";
import useSWR from "swr";
// plane imports
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { IWorkspaceMember, TNetworkZone } from "@plane/types";
import { Checkbox } from "@plane/ui";
import { cn } from "@plane/utils";
// components
import { MembersLayoutLoader } from "@/components/ui/loader/layouts/members-layout-loader";
import { ConfirmWorkspaceMemberRemove } from "@/components/workspace/confirm-workspace-member-remove";
import { DictionaryItemsPagination } from "@/components/workspace/settings/data-dictionaries/dictionary-items-pagination";
import { MemberAccessModal } from "@/components/workspace/settings/member-access-modal";
import type { TBulkAccessMode, TBulkOption } from "@/components/workspace/settings/member-bulk-access-modal";
import { MemberBulkAccessModal } from "@/components/workspace/settings/member-bulk-access-modal";
import { MemberBulkNetworkZoneModal } from "@/components/workspace/settings/member-bulk-network-zone-modal";
import { MemberProjectAccessModal } from "@/components/workspace/settings/member-project-access";
import type { TBulkAccessTarget } from "@/components/workspace/settings/members-bulk-bar";
import { MembersBulkBar } from "@/components/workspace/settings/members-bulk-bar";
import type { TMembersViewMode } from "@/components/workspace/settings/members-node-header";
import { splitAssignablePermissionGroups } from "@/components/workspace/settings/permission-group-kind";
import { useMemberSelection } from "@/components/workspace/settings/use-member-selection";
// hooks
import { DEPARTMENT_PAGE_SIZE_OPTIONS } from "@/hooks/store/use-departments";
import { useMember } from "@/hooks/store/use-member";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useWorkspaceGroups } from "@/hooks/store/use-workspace-groups";
import { useUser, useUserPermissions, useUserSettings } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
// plane web imports
import { useMemberColumns } from "@/plane-web/components/workspace/settings/useMemberColumns";

type Props = {
  memberDetails: IWorkspaceMember[];
  viewMode: TMembersViewMode;
  showDepartment: boolean;
  hasFilters: boolean;
  /** 切换部门时变化，触发自动清空批量勾选以防误改其他部门成员 */
  selectionScopeKey: string;
  /** 移出成员后通知父组件刷新左栏部门树计数 */
  onMemberRemoved?: () => void;
  page: number;
  perPage: number;
  onPageChange: (page: number) => void;
  onPerPageChange: (size: number) => void;
};

const TH =
  "h-9 whitespace-nowrap border-b border-subtle bg-layer-1 px-2 text-left text-12 font-medium text-tertiary";
const TD = "h-14 border-b border-subtle px-2 py-1.5 text-13 align-middle";

const BULK_TARGET_LABEL: Record<TBulkAccessTarget, string> = {
  job_role: "角色",
  workspace: "工作区权限组",
  data: "数据权限",
};

export const WorkspaceMembersListItem = observer(function WorkspaceMembersListItem(props: Props) {
  const {
    memberDetails,
    viewMode,
    showDepartment,
    hasFilters,
    selectionScopeKey,
    onMemberRemoved,
    page,
    perPage,
    onPageChange,
    onPerPageChange,
  } = props;
  const {
    columns,
    workspaceSlug,
    canEditMember,
    ownerId,
    networkZoneEnabled,
    removeMemberModal,
    setRemoveMemberModal,
    editingMember,
    setEditingMember,
    projectAccessMember,
    setProjectAccessMember,
    jobRoles,
    jobRoleMap,
    isColored,
    groups,
  } = useMemberColumns({ viewMode, showDepartment });

  const [bulkAccessTarget, setBulkAccessTarget] = useState<TBulkAccessTarget | null>(null);
  const [isBulkNetworkOpen, setIsBulkNetworkOpen] = useState(false);

  // router
  const router = useAppRouter();
  // store hooks
  const { data: currentUser } = useUser();
  const {
    workspace: {
      removeMemberFromWorkspace,
      updateMemberAccess,
      bulkUpdateMembersAccess,
      bulkUpdateMembersNetworkZone,
    },
  } = useMember();
  const { leaveWorkspace, fetchWorkspacePermissionKeys } = useUserPermissions();
  const { getWorkspaceRedirectionUrl } = useWorkspace();
  const { fetchCurrentUserSettings } = useUserSettings();
  const { t } = useTranslation();

  // 团队名单只为编辑弹窗里标「经团队「X」」用，打开弹窗才拉一次
  const { groups: teams, fetchGroups } = useWorkspaceGroups(workspaceSlug);
  useSWR(editingMember && workspaceSlug ? `WORKSPACE_GROUPS_${workspaceSlug}` : null, fetchGroups, {
    revalidateOnFocus: false,
  });

  const teamGroups = useMemo(() => {
    const result = new Map<string, string | null>();
    if (!editingMember) return result;
    const direct = new Set(editingMember.custom_role_ids ?? []);
    const memberTeamIds = editingMember.group_ids ?? [];
    const teamName =
      memberTeamIds.length === 1 ? (teams.find((team) => team.id === memberTeamIds[0])?.name ?? null) : null;
    (editingMember.group_role_ids ?? []).forEach((id) => {
      if (!direct.has(id)) result.set(id, teamName);
    });
    return result;
  }, [editingMember, teams]);

  const total = memberDetails.length;
  const pageCount = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(page, pageCount);
  const pageRows = memberDetails.slice((safePage - 1) * perPage, safePage * perPage);

  const isRowSelectable = useCallback(
    (row: IWorkspaceMember) =>
      row.is_active !== false &&
      !(ownerId && row.member.id === ownerId) &&
      !(currentUser?.id && row.member.id === currentUser.id),
    [ownerId, currentUser?.id]
  );
  const selection = useMemberSelection(memberDetails, pageRows, isRowSelectable);
  const { clear: clearSelection } = selection;

  // 切换部门范围时清空勾选，防止误操作到不可见的上一部门成员
  useEffect(() => {
    clearSelection();
  }, [selectionScopeKey, clearSelection]);

  const bulkOptions: TBulkOption[] = useMemo(() => {
    if (!bulkAccessTarget) return [];
    if (bulkAccessTarget === "job_role") {
      return jobRoles.map((item) => ({ id: item.id, label: item.label }));
    }
    const byKind = splitAssignablePermissionGroups(groups);
    return byKind[bulkAccessTarget].map((group) => ({ id: group.id, label: group.name }));
  }, [bulkAccessTarget, jobRoles, groups]);

  const handleBulkAccessSubmit = async (payload: {
    target: TBulkAccessTarget;
    mode: TBulkAccessMode;
    ids: string[];
  }) => {
    const response = await bulkUpdateMembersAccess(workspaceSlug, {
      member_ids: selection.selectedMemberIds,
      ...payload,
    });
    if (currentUser?.id && response.members[currentUser.id]) {
      await fetchWorkspacePermissionKeys(workspaceSlug);
    }
    setToast({
      type: TOAST_TYPE.SUCCESS,
      title: `已为 ${response.updated} 名成员更新${BULK_TARGET_LABEL[payload.target]}`,
    });
    setBulkAccessTarget(null);
    clearSelection();
  };

  const handleBulkNetworkSubmit = async (zone: TNetworkZone | null) => {
    const response = await bulkUpdateMembersNetworkZone(workspaceSlug, {
      member_ids: selection.selectedMemberIds,
      network_zone: zone,
    });
    setToast({
      type: TOAST_TYPE.SUCCESS,
      title: `已更新 ${response.updated} 名成员的网络归属`,
    });
    setIsBulkNetworkOpen(false);
    clearSelection();
  };

  const handleLeaveWorkspace = async () => {
    if (!workspaceSlug || !currentUser) return;

    try {
      await leaveWorkspace(workspaceSlug.toString());
      await fetchCurrentUserSettings();
      router.push(getWorkspaceRedirectionUrl());
    } catch (err: unknown) {
      const error = err as { error?: string };
      setToast({
        type: TOAST_TYPE.ERROR,
        title: "Error!",
        message: error?.error || t("something_went_wrong_please_try_again"),
      });
    }
  };

  const handleRemoveMember = async (memberId: string) => {
    if (!workspaceSlug || !memberId) return;

    try {
      await removeMemberFromWorkspace(workspaceSlug.toString(), memberId);
      onMemberRemoved?.();
    } catch (err: unknown) {
      const error = err as { error?: string };
      setToast({
        type: TOAST_TYPE.ERROR,
        title: "Error!",
        message: error?.error || t("something_went_wrong_please_try_again"),
      });
    }
  };

  const handleRemove = async (memberId: string) => {
    if (memberId === currentUser?.id) await handleLeaveWorkspace();
    else await handleRemoveMember(memberId);
  };

  if (isEmpty(columns)) return <MembersLayoutLoader />;

  const showSelectionColumn = canEditMember;
  const minTableWidth =
    (viewMode === "access" ? (showDepartment ? 976 : 876) : showDepartment ? 936 : 836) +
    (showSelectionColumn ? 40 : 0);

  return (
    <>
      <MemberProjectAccessModal
        workspaceSlug={workspaceSlug}
        member={projectAccessMember}
        jobRoles={jobRoles}
        jobRoleMap={jobRoleMap}
        isColored={isColored}
        onClose={() => setProjectAccessMember(null)}
      />
      <MemberAccessModal
        member={editingMember}
        jobRoles={jobRoles}
        groups={groups}
        teamGroups={teamGroups}
        onClose={() => setEditingMember(null)}
        onSubmit={async (value) => {
          if (!editingMember) return;
          await updateMemberAccess(workspaceSlug, editingMember.member.id, value);
          if (editingMember.member.id === currentUser?.id) await fetchWorkspacePermissionKeys(workspaceSlug);
          setToast({ type: TOAST_TYPE.SUCCESS, title: "已保存", message: "成员的角色与权限组已更新" });
          setEditingMember(null);
        }}
      />
      <MemberBulkAccessModal
        target={bulkAccessTarget}
        memberCount={selection.selectedCount}
        options={bulkOptions}
        onClose={() => setBulkAccessTarget(null)}
        onSubmit={handleBulkAccessSubmit}
      />
      <MemberBulkNetworkZoneModal
        isOpen={isBulkNetworkOpen}
        memberCount={selection.selectedCount}
        onClose={() => setIsBulkNetworkOpen(false)}
        onSubmit={handleBulkNetworkSubmit}
      />
      {removeMemberModal && (
        <ConfirmWorkspaceMemberRemove
          isOpen={removeMemberModal.member.id.length > 0}
          onClose={() => setRemoveMemberModal(null)}
          userDetails={{
            id: removeMemberModal.member.id,
            display_name: removeMemberModal.member.display_name || "",
          }}
          onSubmit={() => handleRemove(removeMemberModal.member.id)}
        />
      )}

      <div className="vertical-scrollbar horizontal-scrollbar scrollbar-sm min-h-0 flex-1 overflow-auto border-t border-subtle">
        {pageRows.length === 0 ? (
          <p className="py-16 text-center text-13 text-tertiary">
            {hasFilters ? t("no_matching_members") : "当前部门暂无成员"}
          </p>
        ) : (
          <table className="w-full table-fixed border-collapse" style={{ minWidth: minTableWidth }}>
            <colgroup>
              {showSelectionColumn && <col style={{ width: 42 }} />}
              {columns.map((column) => (
                <col key={column.key} style={column.width ? { width: column.width } : undefined} />
              ))}
            </colgroup>
            <thead className="sticky top-0 z-[1]">
              <tr>
                {showSelectionColumn && (
                  <th className={`${TH} pr-1 pl-5`}>
                    <div className="flex items-center">
                      <Checkbox
                        checked={selection.pageChecked}
                        indeterminate={selection.pageIndeterminate}
                        disabled={!selection.pageSelectable}
                        onChange={(event) => selection.togglePage(event.target.checked)}
                        aria-label="全选当前页成员"
                      />
                    </div>
                  </th>
                )}
                {columns.map((column, index) => (
                  <th
                    key={column.key}
                    className={`${TH} ${index === 0 && !showSelectionColumn ? "pl-5" : ""} ${index === columns.length - 1 ? "pr-5" : ""}`}
                  >
                    {(column.thRender && column.thRender()) || column.content}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((rowData) => {
                const selectable = isRowSelectable(rowData);
                const checked = selectable && selection.isSelected(rowData.member.id);
                const disabledTip =
                  rowData.is_active === false
                    ? "已停用成员不可批量修改"
                    : ownerId && rowData.member.id === ownerId
                      ? "工作区所有者不可修改"
                      : currentUser?.id && rowData.member.id === currentUser.id
                        ? "不可批量修改自己"
                        : undefined;
                return (
                  <tr
                    key={rowData.member.id}
                    className={cn(
                      "transition-colors",
                      checked ? "bg-accent-subtle/40 hover:bg-accent-subtle/60" : "hover:bg-layer-transparent-hover"
                    )}
                  >
                    {showSelectionColumn && (
                      <td className={`${TD} pr-1 pl-5`} title={disabledTip}>
                        <div className="flex items-center">
                          <Checkbox
                            checked={checked}
                            disabled={!selectable}
                            onChange={(event) => selection.toggleMember(rowData.member.id, event.target.checked)}
                            aria-label={`选择 ${rowData.member.display_name || rowData.member.email || "成员"}`}
                          />
                        </div>
                      </td>
                    )}
                    {columns.map((column, index) => (
                      <td
                        key={`${column.key}-${rowData.member.id}`}
                        className={`${TD} ${index === 0 && !showSelectionColumn ? "pl-5" : ""} ${index === columns.length - 1 ? "pr-5" : ""}`}
                      >
                        {column.tdRender(rowData)}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* relative 容器承载贴在分页行上方的居中悬浮批量操作条 */}
      <div className="relative shrink-0">
        {showSelectionColumn && (
          <MembersBulkBar
            selectedCount={selection.selectedCount}
            showNetworkZone={networkZoneEnabled}
            onClearSelection={clearSelection}
            onOpenAccessModal={setBulkAccessTarget}
            onOpenNetworkZoneModal={() => setIsBulkNetworkOpen(true)}
          />
        )}
        {total > 0 && (
          <DictionaryItemsPagination
            total={total}
            page={safePage}
            pageCount={pageCount}
            pageSize={perPage}
            pageSizeOptions={DEPARTMENT_PAGE_SIZE_OPTIONS}
            onPageChange={onPageChange}
            onPageSizeChange={onPerPageChange}
          />
        )}
      </div>
    </>
  );
});
