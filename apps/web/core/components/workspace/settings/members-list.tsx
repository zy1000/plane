/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useState } from "react";
import { observer } from "mobx-react";
import { useParams } from "next/navigation";
import useSWR from "swr";
// plane imports
import { Button } from "@plane/propel/button";
import type { IWorkspaceMember, TDepartmentLeaderOption, TDepartmentLoginFilter, TDepartmentTree } from "@plane/types";
import { Loader } from "@plane/ui";
// components
import { MembersSettingsLoader } from "@/components/ui/loader/settings/members";
import { DepartmentTree } from "@/components/workspace/settings/departments/department-tree";
import { resolveSelection } from "@/components/workspace/settings/departments/helpers";
import { getHeldJobRoleIds } from "@/components/workspace/settings/member-columns";
import type { TMemberStatusFilter } from "@/components/workspace/settings/members-filter-bar";
import { WorkspaceMembersFilterBar } from "@/components/workspace/settings/members-filter-bar";
import { WorkspaceMembersListItem } from "@/components/workspace/settings/members-list-item";
import type { TMembersViewMode } from "@/components/workspace/settings/members-node-header";
import { MembersNodeHeader } from "@/components/workspace/settings/members-node-header";
import { MembersPendingInvitesDock } from "@/components/workspace/settings/members-pending-invites-dock";
// hooks
import { matchesAnySearchTerm, parseMemberSearchTerms } from "@/helpers/member-search.helper";
import { useMember } from "@/hooks/store/use-member";
import { useWorkspaceRoles } from "@/hooks/store/use-workspace-roles";
import { getMemberSortKey, parseOrderKey } from "@/store/member/utils";

type Props = {
  isAdmin: boolean;
  tree: TDepartmentTree | null;
  isTreeLoading: boolean;
  treeError: unknown;
  onRetryTree: () => void;
  isTreeCollapsed: boolean;
  /** 邀请提交成功后递增，自动切回全部成员并展开底部待处理邀请 */
  invitePulse: number;
};

const DEFAULT_PAGE_SIZE = 50;

export const WorkspaceMembersList = observer(function WorkspaceMembersList(props: Props) {
  const { isAdmin, tree, isTreeLoading, treeError, onRetryTree, isTreeCollapsed, invitePulse } = props;
  const { workspaceSlug } = useParams();
  const slug = workspaceSlug?.toString() ?? "";

  // 左侧部门树选中 & 右侧视图 / 筛选 / 分页状态
  const [selectedDepartment, setSelectedDepartment] = useState<string | null>(null);
  const [includeChildren, setIncludeChildren] = useState(true);
  const [viewMode, setViewMode] = useState<TMembersViewMode>("access");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<TMemberStatusFilter>("all");
  const [leaderFilter, setLeaderFilter] = useState<string | null>(null);
  const [loginFilter, setLoginFilter] = useState<TDepartmentLoginFilter | null>(null);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState<number>(DEFAULT_PAGE_SIZE);

  // store hooks
  const {
    workspace: {
      filtersStore,
      fetchWorkspaceMembers,
      fetchWorkspaceMemberInvitations,
      getWorkspaceMemberIds,
      getSearchedWorkspaceInvitationIds,
      getWorkspaceMemberDetails,
    },
  } = useMember();
  const { roles, isLoading: isRolesLoading, fetchRoles } = useWorkspaceRoles(slug);

  useSWR(slug ? `WORKSPACE_PERMISSION_GROUPS_${slug}` : null, fetchRoles, {
    revalidateOnFocus: false,
  });
  const { isLoading: isMembersLoading } = useSWR(
    slug
      ? `WORKSPACE_MEMBERS_AND_MEMBER_INVITATIONS_${slug}_${isAdmin ? "WITH_INVITATIONS" : "MEMBERS_ONLY"}`
      : null,
    slug
      ? async () => {
          if (isAdmin) await fetchWorkspaceMemberInvitations(slug);
          await fetchWorkspaceMembers(slug);
        }
      : null
  );

  // 发完新邀请后自动回到「全部成员」以展示待处理邀请
  useEffect(() => {
    if (invitePulse > 0) {
      setSelectedDepartment(null);
      setPage(1);
    }
  }, [invitePulse]);

  const handleSelectDepartment = useCallback((next: string | null) => {
    setSelectedDepartment(next);
    setLeaderFilter(null);
    setPage(1);
  }, []);

  const handleIncludeChildrenChange = useCallback((value: boolean) => {
    setIncludeChildren(value);
    setLeaderFilter(null);
    setPage(1);
  }, []);

  const handleSearchChange = useCallback((value: string) => {
    setSearchQuery(value);
    setPage(1);
  }, []);

  const handleStatusChange = useCallback((value: TMemberStatusFilter) => {
    setStatusFilter(value);
    setPage(1);
  }, []);

  const handleLeaderChange = useCallback((value: string | null) => {
    setLeaderFilter(value);
    setPage(1);
  }, []);

  const handleLoginChange = useCallback((value: TDepartmentLoginFilter | null) => {
    setLoginFilter(value);
    setPage(1);
  }, []);

  const handlePerPageChange = useCallback((size: number) => {
    setPerPage(size);
    setPage(1);
  }, []);

  const handleResetFilters = useCallback(() => {
    setSearchQuery("");
    setStatusFilter("all");
    setLeaderFilter(null);
    setLoginFilter(null);
    filtersStore.updateFilters({
      job_role_ids: undefined,
      permission_group_ids: undefined,
      departments: undefined,
    });
    setPage(1);
  }, [filtersStore]);

  const selection = resolveSelection(tree, selectedDepartment);
  const showDepartmentColumn = selection.kind === "all" || (selection.kind === "center" && includeChildren);
  const showIncludeChildren = selection.kind === "center" && selection.node.children.length > 0;

  // 在 observer 渲染期直接读取 MobX store，确保任何行内编辑/弹窗保存/移出/同步后立即响应
  const allMemberIds = slug ? getWorkspaceMemberIds(slug) : [];
  const allMembers = allMemberIds
    .map((userId) => getWorkspaceMemberDetails(userId))
    .filter((item): item is IWorkspaceMember => Boolean(item && item.member));

  // 1. 按左栏部门树节点收窄范围
  const scopedMembers = allMembers.filter((item) => {
    if (selection.kind === "all") return true;
    const deptId = item.member.department_id ?? null;
    if (selection.kind === "unassigned") return !deptId;
    if (selection.kind === "department") return deptId === selection.node.id;
    if (selection.kind === "center") {
      if (!includeChildren) return deptId === selection.node.id;
      const validIds = new Set([selection.node.id, ...selection.node.children.map((child) => child.id)]);
      return Boolean(deptId && validIds.has(deptId));
    }
    return true;
  });

  // 2. 当前部门范围内的上级候选（不受搜索/登录筛选影响）
  const leaderCounts = new Map<string, TDepartmentLeaderOption>();
  scopedMembers.forEach((item) => {
    const leader = item.member.leader;
    if (!leader) return;
    const current = leaderCounts.get(leader.id);
    if (current) current.count += 1;
    else leaderCounts.set(leader.id, { id: leader.id, display_name: leader.display_name, count: 1 });
  });
  const leaders = [...leaderCounts.values()].sort(
    (a, b) => b.count - a.count || a.display_name.localeCompare(b.display_name, "zh-CN")
  );

  // 3. 按搜索词与当前视角筛选项过滤
  const filters = filtersStore.filters;
  const roleFilterIds = filters?.job_role_ids ?? [];
  const groupFilterIds = filters?.permission_group_ids ?? [];
  const storeFilterKey = `${roleFilterIds.join(",")}|${groupFilterIds.join(",")}|${filters?.order_by ?? ""}`;

  useEffect(() => {
    setPage(1);
  }, [storeFilterKey]);
  const groupMap = new Map(roles.map((role) => [role.id, role]));
  const searchTerms = parseMemberSearchTerms(searchQuery);

  const filteredMembers = scopedMembers.filter((item) => {
    if (searchTerms.length > 0) {
      const m = item.member;
      if (
        !matchesAnySearchTerm(
          [m.first_name, m.last_name, m.display_name, m.email, m.employee_id, m.ad_account],
          searchTerms
        )
      ) {
        return false;
      }
    }

    if (viewMode === "access") {
      if (statusFilter === "active" && item.is_active === false) return false;
      if (statusFilter === "suspended" && item.is_active !== false) return false;
      if (roleFilterIds.length > 0 && !(item.job_role_ids ?? []).some((id) => roleFilterIds.includes(id))) {
        return false;
      }
      if (groupFilterIds.length > 0) {
        const directAndTeam = new Set([...(item.custom_role_ids ?? []), ...(item.group_role_ids ?? [])]);
        const matched = groupFilterIds.some((gid) => {
          if (directAndTeam.has(gid)) return true;
          const group = groupMap.get(gid);
          return Boolean(group && getHeldJobRoleIds(group, item.job_role_ids).length > 0);
        });
        if (!matched) return false;
      }
    } else {
      if (leaderFilter && item.member.leader?.id !== leaderFilter) return false;
      if (loginFilter === "ever" && !item.member.last_login_time) return false;
      if (loginFilter === "never" && item.member.last_login_time) return false;
    }

    return true;
  });

  // 4. 排序：活跃成员始终在前；其余按表头 order_by 排序
  const orderBy = filters?.order_by;
  const sortedMembers = [...filteredMembers].sort((a, b) => {
    const aActive = a.is_active !== false;
    const bActive = b.is_active !== false;
    if (aActive !== bActive) return aActive ? -1 : 1;
    if (!orderBy) return 0;
    const { field, direction } = parseOrderKey(orderBy);
    const aVal = getMemberSortKey(a.member, field);
    const bVal = getMemberSortKey(b.member, field);
    let cmp = 0;
    if (field === "joining_date") {
      const aTime = aVal instanceof Date && !Number.isNaN(aVal.getTime()) ? aVal.getTime() : 0;
      const bTime = bVal instanceof Date && !Number.isNaN(bVal.getTime()) ? bVal.getTime() : 0;
      cmp = aTime - bTime;
    } else {
      cmp = String(aVal).localeCompare(String(bVal), "zh-CN");
    }
    return direction === "desc" ? -cmp : cmp;
  });

  const hasActiveFilters = Boolean(
    searchTerms.length > 0 ||
      (viewMode === "access"
        ? roleFilterIds.length > 0 || groupFilterIds.length > 0 || statusFilter !== "all"
        : Boolean(leaderFilter) || Boolean(loginFilter))
  );

  const searchedInvitationsIds = getSearchedWorkspaceInvitationIds(searchQuery) ?? [];
  const isInitialMembersLoading = allMembers.length === 0 && isMembersLoading;
  const activeCountInScope = scopedMembers.filter((m) => m.is_active !== false).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
      {!isTreeCollapsed && (
        <>
          {tree ? (
            <DepartmentTree
              tree={tree}
              selected={selectedDepartment}
              onSelect={handleSelectDepartment}
              allLabel="全部成员"
            />
          ) : isTreeLoading ? (
            <aside className="flex w-full shrink-0 flex-col gap-2 border-b border-subtle bg-surface-1 p-3 md:w-60 md:border-b-0 md:border-r">
              <Loader className="flex flex-col gap-2">
                <Loader.Item height="32px" width="100%" />
                <Loader.Item height="28px" width="100%" />
                <Loader.Item height="28px" width="85%" />
                <Loader.Item height="28px" width="90%" />
                <Loader.Item height="28px" width="80%" />
              </Loader>
            </aside>
          ) : treeError ? (
            <aside className="flex w-full shrink-0 flex-col items-center justify-center gap-2 border-b border-subtle bg-surface-1 p-4 text-center md:w-60 md:border-b-0 md:border-r">
              <p className="text-12 text-tertiary">部门信息加载失败</p>
              <Button variant="secondary" size="base" onClick={onRetryTree}>
                重试
              </Button>
            </aside>
          ) : null}
        </>
      )}

      <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface-1">
        <MembersNodeHeader
          selection={selection}
          countOverride={
            selection.kind === "center" && !includeChildren
              ? activeCountInScope
              : !tree
                ? activeCountInScope
                : undefined
          }
          viewMode={viewMode}
          onViewModeChange={(mode) => {
            setViewMode(mode);
            setPage(1);
          }}
          onSelectDepartment={handleSelectDepartment}
        />

        <WorkspaceMembersFilterBar
          workspaceSlug={slug}
          viewMode={viewMode}
          searchQuery={searchQuery}
          onSearchChange={handleSearchChange}
          statusFilter={statusFilter}
          onStatusFilterChange={handleStatusChange}
          leaders={leaders}
          leaderFilter={leaderFilter}
          onLeaderFilterChange={handleLeaderChange}
          loginFilter={loginFilter}
          onLoginFilterChange={handleLoginChange}
          showIncludeChildren={showIncludeChildren}
          includeChildren={includeChildren}
          onIncludeChildrenChange={handleIncludeChildrenChange}
          hasActiveFilters={hasActiveFilters}
          onResetFilters={handleResetFilters}
          resultCount={sortedMembers.length}
        />

        {isInitialMembersLoading ? (
          <div className="flex-1 overflow-auto border-t border-subtle px-5 py-4">
            <MembersSettingsLoader />
          </div>
        ) : (
          <WorkspaceMembersListItem
            memberDetails={sortedMembers}
            viewMode={viewMode}
            showDepartment={showDepartmentColumn}
            hasFilters={hasActiveFilters}
            selectionScopeKey={selectedDepartment ?? "__all__"}
            onMemberRemoved={onRetryTree}
            page={page}
            perPage={perPage}
            onPageChange={setPage}
            onPerPageChange={handlePerPageChange}
          />
        )}

        {isAdmin && selectedDepartment === null && searchedInvitationsIds.length > 0 && (
          <MembersPendingInvitesDock
            key={invitePulse}
            invitationIds={searchedInvitationsIds}
            roles={roles}
            isRolesLoading={isRolesLoading}
            defaultOpen={invitePulse > 0}
          />
        )}
      </section>
    </div>
  );
});
