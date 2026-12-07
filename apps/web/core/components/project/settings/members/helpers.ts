/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TJobRoleOption, TProjectPermissionGroup } from "@plane/types";
import type { TChipOption } from "@/components/permission-groups";

const SOURCE_HINT: Record<TProjectPermissionGroup["source"], string> = {
  template: "标准权限组",
  project: "本项目",
};

/** 可分配给成员的权限组（id 可能是模板 id，后端会自动建引用行） */
export const buildGroupOptions = (groups: TProjectPermissionGroup[]): TChipOption[] =>
  groups.map((group) => ({ id: group.id, label: group.name, hint: SOURCE_HINT[group.source] }));

/** 经角色获得的一个权限组，以及是他的哪几个角色带来的 */
export type TJobRoleGroup = { group: TProjectPermissionGroup; jobRoleIds: string[] };

/**
 * 他在本项目挂的角色带来的权限组：组绑定的角色里有他的角色就生效（标准权限组看模板上绑的，自定义组看本项目绑的）。
 * ``excludeIds`` 是已经直接分配 / 经团队拿到的组，不重复列。
 */
export const getJobRoleGroups = (
  groups: TProjectPermissionGroup[],
  jobRoleIds: string[],
  excludeIds: Iterable<string> = []
): TJobRoleGroup[] => {
  if (jobRoleIds.length === 0) return [];
  const held = new Set(jobRoleIds);
  const excluded = new Set(excludeIds);
  return groups.flatMap((group) => {
    if (excluded.has(group.id)) return [];
    const matched = (group.job_role_ids ?? []).filter((id) => held.has(id));
    return matched.length > 0 ? [{ group, jobRoleIds: matched }] : [];
  });
};

/** 「经角色「研发」」：说明这个组是哪几个角色带来的 */
export const jobRoleSourceText = (jobRoleIds: string[], jobRoleMap: Map<string, { label: string }>): string => {
  const names = jobRoleIds.map((id) => jobRoleMap.get(id)?.label).filter(Boolean);
  return names.length > 0 ? `经角色「${names.join("、")}」` : "经角色";
};

export const buildJobRoleOptions = (jobRoles: TJobRoleOption[], countById?: Map<string, number>): TChipOption[] =>
  jobRoles.map((role) => ({
    id: role.id,
    label: role.label,
    hint: countById ? `${countById.get(role.id) ?? 0} 人` : undefined,
  }));
