/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo, useState } from "react";
import type { IProjectRoleSource, IUserLite, TProjectPermissionGroup } from "@plane/types";
import { matchesAnySearchTerm, parseMemberSearchTerms } from "@/helpers/member-search.helper";
import { useMember } from "@/hooks/store/use-member";
import type { TJobRoleGroup } from "./helpers";
import { getJobRoleGroups } from "./helpers";

export type TProjectMemberRow = {
  /** 项目成员行 id */
  membershipId: string;
  user: IUserLite;
  department: string | null;
  joinedAt: string | null;
  jobRoleIds: string[];
  /** 直接绑定的本项目权限组 id */
  groupIds: string[];
  /** 通过团队继承来的权限组 */
  inheritedSources: IProjectRoleSource[];
  /** 经本项目角色获得的权限组（不含已直接分配 / 经团队拿到的） */
  jobRoleGroups: TJobRoleGroup[];
};

/**
 * 项目成员表的行与筛选（搜索姓名 / 邮箱 / 工号，按角色、权限组过滤）。
 * 数据来自成员 store（fetchProjectMembers 已带 job_role_ids / custom_role_ids / role_sources）；
 * 经角色获得的权限组由 ``groups``（项目权限组列表，带各组绑定的角色）按成员角色算出。
 */
export const useProjectMembersTable = (projectId: string, groups: TProjectPermissionGroup[]) => {
  const [query, setQuery] = useState("");
  const [jobRoleFilter, setJobRoleFilter] = useState<string[]>([]);
  const [groupFilter, setGroupFilter] = useState<string[]>([]);
  const {
    getUserDetails,
    project: { getProjectMemberIds, getProjectMemberDetails },
  } = useMember();

  const memberIds = getProjectMemberIds(projectId, true);

  // 不用 useMemo：保存角色 / 权限组只替换成员详情里的数组，成员 id 列表不变，
  // 缓存住会让表格和编辑弹窗一直拿旧值。调用方是 observer，渲染时读到的字段会被追踪。
  const rows: TProjectMemberRow[] = !memberIds
    ? []
    : memberIds
      .map((userId) => {
        const details = getProjectMemberDetails(userId, projectId);
        const user = details?.member ?? getUserDetails(userId);
        if (!details?.id || !user) return null;
        const jobRoleIds = details.job_role_ids ?? [];
        const groupIds = details.custom_role_ids ?? [];
        const inheritedSources = (details.role_sources ?? []).filter((source) => source.type === "group_role");
        return {
          membershipId: details.id,
          user,
          department: getUserDetails(userId)?.department ?? null,
          joinedAt: details.created_at ?? null,
          jobRoleIds,
          groupIds,
          inheritedSources,
          jobRoleGroups: getJobRoleGroups(groups, jobRoleIds, [
            ...groupIds,
            ...inheritedSources.map((source) => source.role.id),
          ]),
        };
      })
      .filter((row): row is TProjectMemberRow => row !== null);

  const filteredRows = useMemo(() => {
    const terms = parseMemberSearchTerms(query);
    return rows.filter((row) => {
      if (
        terms.length > 0 &&
        !matchesAnySearchTerm(
          [row.user.display_name, row.user.first_name, row.user.last_name, row.user.email, row.user.employee_id],
          terms
        )
      ) {
        return false;
      }
      if (jobRoleFilter.length && !jobRoleFilter.some((id) => row.jobRoleIds.includes(id))) return false;
      if (groupFilter.length) {
        const held = new Set([
          ...row.groupIds,
          ...row.inheritedSources.map((source) => source.role.id),
          ...row.jobRoleGroups.map((item) => item.group.id),
        ]);
        if (!groupFilter.some((id) => held.has(id))) return false;
      }
      return true;
    });
  }, [groupFilter, jobRoleFilter, query, rows]);

  return {
    isLoading: memberIds === null,
    rows,
    filteredRows,
    query,
    setQuery,
    jobRoleFilter,
    setJobRoleFilter,
    groupFilter,
    setGroupFilter,
  };
};
