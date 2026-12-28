/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@plane/propel/button";
import type {
  TDataDictionaryItem,
  TMemberProjectAccessRow,
  TMemberProjectStandardGroup,
  TMemberSingleProjectAccessPayload,
} from "@plane/types";
import { Checkbox, EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import {
  DictionaryColorDot,
  DictionaryValueTag,
  resolveDictionaryItemColor,
} from "@/components/data-dictionaries";
import { computeInheritedProjectGroups, extractErrorMessage } from "./helpers";

type Props = {
  row: TMemberProjectAccessRow | null;
  workspaceJobRoleIds: string[];
  jobRoles: TDataDictionaryItem[];
  jobRoleMap: Map<string, TDataDictionaryItem>;
  isColored: boolean;
  standardGroups: TMemberProjectStandardGroup[];
  onClose: () => void;
  onSubmit: (projectId: string, payload: TMemberSingleProjectAccessPayload) => Promise<void>;
};

const STD_CHIP = "border-accent-primary/30 bg-accent-primary/10 text-accent-primary";
const CUSTOM_CHIP = "border-label-indigo-border/30 bg-label-indigo-bg text-label-indigo-text";
const INHERITED_CHIP = "border-dashed border-subtle-1 bg-surface-2 text-tertiary";

/** 单项目双栏编辑弹窗：左侧调整项目角色，右侧调整项目权限组并实时联动经角色获得的虚线权限组 */
export function SingleProjectEditModal(props: Props) {
  const {
    row,
    workspaceJobRoleIds,
    jobRoles,
    jobRoleMap,
    isColored,
    standardGroups,
    onClose,
    onSubmit,
  } = props;

  const [draftRoles, setDraftRoles] = useState<string[]>([]);
  const [draftStdGroups, setDraftStdGroups] = useState<string[]>([]);
  const [draftCustomGroups, setDraftCustomGroups] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!row) return;
    setDraftRoles(row.job_role_ids);
    setDraftStdGroups(row.direct_standard_group_ids);
    setDraftCustomGroups(row.direct_custom_group_ids);
    setError(null);
  }, [row]);

  const wsRoleSet = useMemo(() => new Set(workspaceJobRoleIds), [workspaceJobRoleIds]);
  const stdGroupMap = useMemo(() => new Map(standardGroups.map((g) => [g.id, g])), [standardGroups]);
  const customGroupMap = useMemo(
    () => new Map((row?.custom_groups ?? []).map((g) => [g.id, g])),
    [row?.custom_groups]
  );

  const availableStdGroups = useMemo(() => {
    if (!row) return [];
    const excluded = new Set(row.excluded_standard_group_ids);
    return standardGroups.filter((g) => !excluded.has(g.id));
  }, [row, standardGroups]);

  const directGroupSet = useMemo(
    () => new Set([...draftStdGroups, ...draftCustomGroups]),
    [draftStdGroups, draftCustomGroups]
  );

  const inheritedGroups = useMemo(() => {
    if (!row) return [];
    return computeInheritedProjectGroups(row, standardGroups, draftRoles, directGroupSet, jobRoleMap);
  }, [row, standardGroups, draftRoles, directGroupSet, jobRoleMap]);

  const inheritedMap = useMemo(() => new Map(inheritedGroups.map((item) => [item.id, item])), [inheritedGroups]);

  const toggleRole = (roleId: string) => {
    setError(null);
    setDraftRoles((current) =>
      current.includes(roleId) ? current.filter((id) => id !== roleId) : [...current, roleId]
    );
  };

  const toggleStdGroup = (groupId: string) => {
    setError(null);
    setDraftStdGroups((current) =>
      current.includes(groupId) ? current.filter((id) => id !== groupId) : [...current, groupId]
    );
  };

  const toggleCustomGroup = (groupId: string) => {
    setError(null);
    setDraftCustomGroups((current) =>
      current.includes(groupId) ? current.filter((id) => id !== groupId) : [...current, groupId]
    );
  };

  const handleSubmit = async () => {
    if (!row) return;
    setIsSubmitting(true);
    setError(null);
    try {
      await onSubmit(row.project_id, {
        job_role_ids: draftRoles,
        standard_group_ids: draftStdGroups,
        custom_group_ids: draftCustomGroups,
      });
    } catch (submitError) {
      setError(extractErrorMessage(submitError, "保存失败，请重试"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const teamNoteText =
    row && row.team_inherited_groups.length > 0
      ? row.team_inherited_groups.map((item) => `${item.group_name}（${item.team_name}）`).join("、")
      : "";

  return (
    <ModalCore
      isOpen={Boolean(row)}
      position={EModalPosition.TOP}
      width={EModalWidth.VIXL}
      className="h-[min(76vh,680px)]"
      dialogClassName="z-50"
    >
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-subtle px-5 py-3.5">
          <h3 className="text-14 font-medium text-primary">编辑项目权限</h3>
          <button
            type="button"
            className="grid size-8 shrink-0 place-items-center rounded-md text-secondary transition-colors hover:bg-layer-transparent-hover disabled:opacity-50"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="关闭"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 px-5 py-5">
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-5 sm:grid-cols-[1fr_1.25fr]">
            {/* 左栏：项目角色 */}
            <div className="flex min-h-0 min-w-0 flex-col gap-2">
              <div className="flex shrink-0 items-center justify-between gap-2">
                <span className="text-12 font-medium text-secondary">项目角色</span>
                {workspaceJobRoleIds.length > 0 && (
                  <button
                    type="button"
                    className="text-12 font-medium text-accent-primary hover:underline"
                    onClick={() => {
                      setDraftRoles([...workspaceJobRoleIds]);
                      setError(null);
                    }}
                  >
                    填入工作区角色
                  </button>
                )}
              </div>

              <div className="flex max-h-24 min-h-9 shrink-0 flex-wrap items-center gap-1.5 overflow-y-auto rounded-md border border-subtle-1 bg-surface-2 px-2 py-1.5">
                {draftRoles.length === 0 ? (
                  <span className="text-12 text-placeholder">未选择角色</span>
                ) : (
                  draftRoles.map((roleId) => {
                    const item = jobRoleMap.get(roleId);
                    if (!item) return null;
                    return (
                      <span
                        key={roleId}
                        className="inline-flex items-center gap-0.5"
                      >
                        {isColored ? (
                          <span className="inline-flex items-center gap-0.5 rounded border border-subtle-1/50 bg-surface-1 pr-0.5">
                            <DictionaryValueTag
                              label={item.label}
                              color={resolveDictionaryItemColor(item, { is_colored: true })}
                            />
                            <button
                              type="button"
                              onClick={() => toggleRole(roleId)}
                              className="grid size-4 place-items-center rounded text-tertiary hover:bg-layer-1 hover:text-primary"
                              aria-label={`移除 ${item.label}`}
                            >
                              <X className="size-2.5" />
                            </button>
                          </span>
                        ) : (
                          <span className="inline-flex h-5 items-center gap-1 rounded border border-subtle bg-layer-1 px-1.5 text-12 text-secondary">
                            <span>{item.label}</span>
                            <button
                              type="button"
                              onClick={() => toggleRole(roleId)}
                              className="grid size-3.5 place-items-center rounded text-tertiary hover:text-primary"
                              aria-label={`移除 ${item.label}`}
                            >
                              <X className="size-2.5" />
                            </button>
                          </span>
                        )}
                      </span>
                    );
                  })
                )}
              </div>

              <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-subtle-1 bg-surface-1">
                <div className="vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-y-auto py-1">
                  {jobRoles.length === 0 ? (
                    <p className="px-3 py-3 text-center text-12 text-placeholder">工作区暂无角色</p>
                  ) : (
                    jobRoles.map((role) => {
                      const checked = draftRoles.includes(role.id);
                      const isWs = wsRoleSet.has(role.id);
                      return (
                        <label
                          key={role.id}
                          className="flex cursor-pointer items-center gap-2.5 px-3 py-1.5 text-13 text-primary hover:bg-layer-1-hover"
                        >
                          <Checkbox checked={checked} onChange={() => toggleRole(role.id)} />
                          {isColored && (
                            <DictionaryColorDot
                              color={resolveDictionaryItemColor(role, { is_colored: true })}
                              size="sm"
                            />
                          )}
                          <span className="min-w-0 flex-1 truncate">{role.label}</span>
                          {isWs && <span className="shrink-0 text-11 text-tertiary">工作区角色</span>}
                        </label>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            {/* 右栏：项目权限组 */}
            <div className="flex min-h-0 min-w-0 flex-col gap-2">
              <div className="flex shrink-0 items-center justify-between gap-2">
                <span className="text-12 font-medium text-secondary">项目权限组</span>
              </div>

              <div className="flex max-h-24 min-h-9 shrink-0 flex-wrap items-center gap-1.5 overflow-y-auto rounded-md border border-subtle-1 bg-surface-2 px-2 py-1.5">
                {draftStdGroups.length === 0 && draftCustomGroups.length === 0 && inheritedGroups.length === 0 ? (
                  <span className="text-12 text-placeholder">未分配权限组</span>
                ) : (
                  <>
                    {draftStdGroups.map((gid) => {
                      const group = stdGroupMap.get(gid);
                      if (!group) return null;
                      return (
                        <span
                          key={gid}
                          className={cn(
                            "inline-flex h-5 items-center gap-1 rounded border px-1.5 text-12",
                            STD_CHIP
                          )}
                        >
                          <span className="max-w-36 truncate">{group.name}</span>
                          <button
                            type="button"
                            onClick={() => toggleStdGroup(gid)}
                            className="grid size-3.5 place-items-center rounded opacity-75 hover:opacity-100"
                            aria-label={`移除 ${group.name}`}
                          >
                            <X className="size-2.5" />
                          </button>
                        </span>
                      );
                    })}
                    {draftCustomGroups.map((gid) => {
                      const group = customGroupMap.get(gid);
                      if (!group) return null;
                      return (
                        <span
                          key={gid}
                          className={cn(
                            "inline-flex h-5 items-center gap-1 rounded border px-1.5 text-12",
                            CUSTOM_CHIP
                          )}
                        >
                          <span className="max-w-36 truncate">{group.name}</span>
                          <button
                            type="button"
                            onClick={() => toggleCustomGroup(gid)}
                            className="grid size-3.5 place-items-center rounded opacity-75 hover:opacity-100"
                            aria-label={`移除 ${group.name}`}
                          >
                            <X className="size-2.5" />
                          </button>
                        </span>
                      );
                    })}
                    {inheritedGroups.map((entry) => (
                      <span
                        key={entry.id}
                        className={cn(
                          "inline-flex h-5 max-w-44 items-center truncate rounded border px-1.5 text-12",
                          INHERITED_CHIP
                        )}
                        title={entry.sources.join("；")}
                      >
                        {entry.name}
                      </span>
                    ))}
                  </>
                )}
              </div>

              <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-subtle-1 bg-surface-1">
                <div className="vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-y-auto py-1">
                  {availableStdGroups.length === 0 && (row?.custom_groups.length ?? 0) === 0 ? (
                    <p className="px-3 py-3 text-center text-12 text-placeholder">该项目暂无可分配权限组</p>
                  ) : (
                    <>
                      {availableStdGroups.length > 0 && (
                        <>
                          <div className="px-3 pt-1.5 pb-1 text-11 font-semibold text-placeholder">项目标准权限组</div>
                          {availableStdGroups.map((group) => {
                            const isDirect = draftStdGroups.includes(group.id);
                            const inherited = !isDirect ? inheritedMap.get(group.id) : undefined;
                            const locked = Boolean(inherited);
                            const hint = inherited ? inherited.sources.join("、") : "标准权限组";
                            return (
                              <label
                                key={group.id}
                                className={cn(
                                  "flex items-center gap-2.5 px-3 py-1.5 text-13",
                                  locked
                                    ? "cursor-default text-tertiary"
                                    : "cursor-pointer text-primary hover:bg-layer-1-hover"
                                )}
                              >
                                <Checkbox
                                  checked={isDirect || locked}
                                  disabled={locked}
                                  onChange={() => toggleStdGroup(group.id)}
                                />
                                <span className="min-w-0 shrink truncate">{group.name}</span>
                                <span
                                  className="min-w-[3em] flex-1 truncate text-right text-11 text-tertiary"
                                  title={hint}
                                >
                                  {hint}
                                </span>
                              </label>
                            );
                          })}
                        </>
                      )}

                      {row && row.custom_groups.length > 0 && (
                        <>
                          <div className="px-3 pt-2 pb-1 text-11 font-semibold text-placeholder">本项目自定义权限组</div>
                          {row.custom_groups.map((group) => {
                            const isDirect = draftCustomGroups.includes(group.id);
                            const inherited = !isDirect ? inheritedMap.get(group.id) : undefined;
                            const locked = Boolean(inherited);
                            const hint = inherited ? inherited.sources.join("、") : "本项目自定义";
                            return (
                              <label
                                key={group.id}
                                className={cn(
                                  "flex items-center gap-2.5 px-3 py-1.5 text-13",
                                  locked
                                    ? "cursor-default text-tertiary"
                                    : "cursor-pointer text-primary hover:bg-layer-1-hover"
                                )}
                              >
                                <Checkbox
                                  checked={isDirect || locked}
                                  disabled={locked}
                                  onChange={() => toggleCustomGroup(group.id)}
                                />
                                <span className="min-w-0 shrink truncate">{group.name}</span>
                                <span
                                  className="min-w-[3em] flex-1 truncate text-right text-11 text-tertiary"
                                  title={hint}
                                >
                                  {hint}
                                </span>
                              </label>
                            );
                          })}
                        </>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>

          {teamNoteText && <p className="text-12 text-tertiary">经团队继承：{teamNoteText}</p>}
          {error && <p className="text-12 text-danger-primary">{error}</p>}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-subtle px-5 py-3.5">
          <Button variant="secondary" size="lg" type="button" onClick={onClose} disabled={isSubmitting}>
            取消
          </Button>
          <Button variant="primary" size="lg" type="button" loading={isSubmitting} onClick={() => void handleSubmit()}>
            保存
          </Button>
        </div>
      </div>
    </ModalCore>
  );
}
