/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type {
  TDataDictionaryItem,
  TMemberProjectAccessRow,
  TMemberProjectStandardGroup,
} from "@plane/types";
import { jobRoleSourceText } from "@/components/project/settings/members/helpers";

export type TInheritedGroupEntry = {
  id: string;
  name: string;
  sources: string[];
};

/** 展示用项目代号：优先项目代号 code，其次研发项目编号，最后项目标识 */
export const projectDisplayCode = (row: Pick<TMemberProjectAccessRow, "code" | "rd_project_no" | "identifier">) =>
  row.code || row.rd_project_no || row.identifier || "";

/**
 * 计算成员在某项目里「非直接分配、但经角色或经团队自动获得」的项目权限组。
 * 与单项目编辑里的实时预览、列表页虚线标签共用同一份口径。
 */
export function computeInheritedProjectGroups(
  row: TMemberProjectAccessRow,
  standardGroups: TMemberProjectStandardGroup[],
  jobRoleIds: string[],
  directGroupIds: Set<string>,
  jobRoleMap: Map<string, Pick<TDataDictionaryItem, "label">>
): TInheritedGroupEntry[] {
  const heldRoles = new Set(jobRoleIds);
  const excludedStd = new Set(row.excluded_standard_group_ids);
  const map = new Map<string, TInheritedGroupEntry>();

  const appendSource = (id: string, name: string, source: string) => {
    if (directGroupIds.has(id)) return;
    const existing = map.get(id);
    if (existing) {
      if (!existing.sources.includes(source)) existing.sources.push(source);
    } else {
      map.set(id, { id, name, sources: [source] });
    }
  };

  for (const tpl of standardGroups) {
    if (excludedStd.has(tpl.id)) continue;
    const matched = tpl.job_role_ids.filter((rid) => heldRoles.has(rid));
    if (matched.length > 0) {
      appendSource(tpl.id, tpl.name, jobRoleSourceText(matched, jobRoleMap));
    }
  }

  for (const cg of row.custom_groups) {
    const matched = cg.job_role_ids.filter((rid) => heldRoles.has(rid));
    if (matched.length > 0) {
      appendSource(cg.id, cg.name, jobRoleSourceText(matched, jobRoleMap));
    }
  }

  for (const teamGroup of row.team_inherited_groups) {
    appendSource(teamGroup.group_id, teamGroup.group_name, `经团队「${teamGroup.team_name}」继承`);
  }

  return [...map.values()];
}

export const extractErrorMessage = (error: unknown, fallback = "操作失败，请稍后重试"): string => {
  if (!error || typeof error !== "object") return fallback;
  const payload = error as { error?: string; detail?: string; message?: string };
  return payload.error || payload.detail || payload.message || fallback;
};
