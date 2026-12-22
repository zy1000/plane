/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { IUserLite } from "@plane/types";
import {
  findFirstMatchedTermIndex,
  matchPinyinIndices,
  matchesAnySearchTerm,
  parseMemberSearchTerms,
} from "@/helpers/member-search.helper";

/** 部门路径的层级分隔符，与后端 Department.path 一致 */
const DEPARTMENT_PATH_SEPARATOR = " / ";

/** 部门名按拼音排序；复用一个 Collator，每次 localeCompare 带 locale 会重新建一个，几百次就要几十毫秒 */
const departmentCollator = new Intl.Collator("zh-CN");

export type TMemberOptionMemberRow = {
  type: "member";
  key: string;
  userId: string;
  /** 部门全路径，悬停提示用 */
  department: string | null;
  /** 行内展示的部门末级名称；在部门分组里为 null（组标题已经写了） */
  departmentLabel: string | null;
  /** 只在重名或按工号搜中时展示 */
  employeeId: string | null;
};

export type TMemberOptionHeaderRow = {
  type: "header";
  key: string;
  /** 部门全路径；null 表示未分配部门 */
  department: string | null;
  /** 浏览时当前用户所在的部门，标题写成「同部门 · 部门名」 */
  isSameDepartment: boolean;
  count: number;
};

export type TMemberOptionRow = TMemberOptionMemberRow | TMemberOptionHeaderRow;

type TBuildMemberOptionRowsArgs = {
  memberIds: string[];
  getUserDetails: (userId: string) => IUserLite | undefined;
  query: string;
  selectedIds: string[];
  currentUserId: string | undefined;
  groupByDepartment: boolean;
};

export const getDepartmentLeafName = (department: string) =>
  department.split(DEPARTMENT_PATH_SEPARATOR).pop() ?? department;

/**
 * 把候选人排成选择器的行。
 * 平铺：你 → 已选 → 其余（保持传入顺序）；搜索时姓名/工号命中在前、部门命中在后。
 * 按部门分组：浏览时你和已选的人平铺在最前，其余按部门成组（本人部门最前、未分配部门最后）；
 * 搜索时姓名/工号命中的平铺在前，部门命中的整组列在后面。
 */
export const buildMemberOptionRows = (args: TBuildMemberOptionRowsArgs): TMemberOptionRow[] => {
  const { memberIds, getUserDetails, query, selectedIds, currentUserId, groupByDepartment } = args;
  const terms = parseMemberSearchTerms(query);
  const hasQuery = terms.length > 0;
  const normalizedPhrase = terms.length > 1 ? terms.join(" ") : "";
  const compactPhrase = terms.length > 1 ? terms.join("") : "";
  const selectedSet = new Set(selectedIds);
  const departmentOf = (userId: string) => getUserDetails(userId)?.department || null;
  const currentDepartment = currentUserId ? departmentOf(currentUserId) : null;
  const isOwnDepartment = (department: string | null) => department !== null && department === currentDepartment;

  const nameCount = new Map<string, number>();
  for (const userId of memberIds) {
    const name = getUserDetails(userId)?.display_name;
    if (name) nameCount.set(name, (nameCount.get(name) ?? 0) + 1);
  }

  const pinRank = (userId: string) => (userId === currentUserId ? 0 : selectedSet.has(userId) ? 1 : 2);
  const sortPinned = (userIds: string[]) => [...userIds].sort((a, b) => pinRank(a) - pinRank(b));

  const toMemberRow = (userId: string, inGroup: boolean): TMemberOptionMemberRow => {
    const user = getUserDetails(userId);
    const department = user?.department || null;
    const employeeId = user?.employee_id || null;
    const isDuplicateName = !!user?.display_name && (nameCount.get(user.display_name) ?? 0) > 1;
    const matchesEmployeeId = hasQuery && !!employeeId && matchesAnySearchTerm(employeeId, terms);
    return {
      type: "member",
      key: `member:${userId}`,
      userId,
      department,
      departmentLabel: inGroup || !department ? null : getDepartmentLeafName(department),
      employeeId: isDuplicateName || matchesEmployeeId ? employeeId : null,
    };
  };

  const toGroupedRows = (userIds: string[]): TMemberOptionRow[] => {
    const groups = new Map<string | null, string[]>();
    for (const userId of userIds) {
      const department = departmentOf(userId);
      const group = groups.get(department);
      if (group) group.push(userId);
      else groups.set(department, [userId]);
    }
    // 整个名单都没有部门数据（如还没同步人员信息）时，只剩一个「未分配部门」标题没有意义，直接平铺
    if (groups.size === 1 && groups.has(null)) return sortPinned(userIds).map((userId) => toMemberRow(userId, false));
    const departments = [...groups.keys()].sort((a, b) => {
      if (isOwnDepartment(a)) return -1;
      if (isOwnDepartment(b)) return 1;
      if (a === null) return 1;
      if (b === null) return -1;
      return departmentCollator.compare(a, b);
    });
    return departments.flatMap((department) => {
      const members = sortPinned(groups.get(department) ?? []);
      const header: TMemberOptionHeaderRow = {
        type: "header",
        key: `header:${department ?? ""}`,
        department,
        isSameDepartment: !hasQuery && isOwnDepartment(department),
        count: members.length,
      };
      return [header, ...members.map((userId) => toMemberRow(userId, true))];
    });
  };

  if (!hasQuery) {
    const ordered = sortPinned(memberIds);
    if (!groupByDepartment) return ordered.map((userId) => toMemberRow(userId, false));
    const pinned = ordered.filter((userId) => pinRank(userId) < 2);
    const rest = ordered.filter((userId) => pinRank(userId) === 2);
    return [...pinned.map((userId) => toMemberRow(userId, false)), ...toGroupedRows(rest)];
  }

  const personMatched: {
    userId: string;
    firstMatchIndex: number;
    fullPhraseMatch: boolean;
    exactMatch: boolean;
  }[] = [];
  const personMatchedSet = new Set<string>();
  for (const userId of memberIds) {
    const user = getUserDetails(userId);
    const fields = [user?.display_name, user?.first_name, user?.last_name, user?.employee_id, user?.ad_account];
    const firstMatchIndex = findFirstMatchedTermIndex(fields, terms);
    if (firstMatchIndex === -1) continue;
    personMatchedSet.add(userId);
    const rawDisplayName = user?.display_name ?? "";
    const displayName = rawDisplayName.toLowerCase();
    const fullName = `${user?.first_name ?? ""} ${user?.last_name ?? ""}`.trim().toLowerCase().replace(/\s+/g, " ");
    const employeeId = user?.employee_id?.toLowerCase() ?? "";
    const adAccount = user?.ad_account?.toLowerCase() ?? "";
    const fullPhraseMatch =
      !!normalizedPhrase &&
      (displayName.includes(normalizedPhrase) ||
        fullName.includes(normalizedPhrase) ||
        (!!rawDisplayName && !!matchPinyinIndices(rawDisplayName, compactPhrase)));
    const exactMatch = terms.some(
      (term) =>
        term === displayName ||
        (!!employeeId && term === employeeId) ||
        (!!adAccount && term === adAccount) ||
        (!!rawDisplayName && matchPinyinIndices(rawDisplayName, term)?.length === rawDisplayName.length)
    );
    personMatched.push({
      userId,
      firstMatchIndex,
      fullPhraseMatch,
      exactMatch,
    });
  }
  personMatched.sort((a, b) => {
    const pinDiff = pinRank(a.userId) - pinRank(b.userId);
    if (pinDiff !== 0) return pinDiff;
    if (a.fullPhraseMatch !== b.fullPhraseMatch) return a.fullPhraseMatch ? -1 : 1;
    if (a.firstMatchIndex !== b.firstMatchIndex) return a.firstMatchIndex - b.firstMatchIndex;
    if (a.exactMatch !== b.exactMatch) return a.exactMatch ? -1 : 1;
    return 0;
  });

  const departmentMatched: { userId: string; firstMatchIndex: number }[] = [];
  for (const userId of memberIds) {
    if (personMatchedSet.has(userId)) continue;
    const department = departmentOf(userId);
    if (!department) continue;
    const firstMatchIndex = findFirstMatchedTermIndex(department, terms);
    if (firstMatchIndex !== -1) departmentMatched.push({ userId, firstMatchIndex });
  }

  const personRows = personMatched.map(({ userId }) => toMemberRow(userId, false));
  if (!groupByDepartment) {
    departmentMatched.sort((a, b) => {
      const pinDiff = pinRank(a.userId) - pinRank(b.userId);
      if (pinDiff !== 0) return pinDiff;
      return a.firstMatchIndex - b.firstMatchIndex;
    });
    return [...personRows, ...departmentMatched.map(({ userId }) => toMemberRow(userId, false))];
  }
  return [...personRows, ...toGroupedRows(departmentMatched.map(({ userId }) => userId))];
};
