/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useMemo, useState } from "react";
import { Search, UsersRound, X } from "lucide-react";
import type { IProjectGroup, IProjectGroupMember } from "@plane/types";
import { Button } from "@plane/propel/button";
import { Avatar, Checkbox } from "@plane/ui";
import { cn, getFileURL } from "@plane/utils";

type TMemberState = {
  data: IProjectGroupMember[];
  isLoading: boolean;
  loaded: boolean;
  error: string | null;
};

type Props = {
  groups: IProjectGroup[];
  isGroupsLoading: boolean;
  groupsError: string | null;
  excludedMemberIds: Set<string>;
  getGroupMembers: (groupId: string) => TMemberState;
  loadGroupMembers: (groupId: string, force?: boolean) => Promise<void>;
  onCancel: () => void;
  onConfirm: (memberIds: string[]) => void;
};

export function TeamMemberPicker({
  groups,
  isGroupsLoading,
  groupsError,
  excludedMemberIds,
  getGroupMembers,
  loadGroupMembers,
  onCancel,
  onConfirm,
}: Props) {
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [selectedMemberIds, setSelectedMemberIds] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!selectedGroupId && groups.length > 0) setSelectedGroupId(groups[0].id);
  }, [groups, selectedGroupId]);

  useEffect(() => {
    if (selectedGroupId) void loadGroupMembers(selectedGroupId);
  }, [loadGroupMembers, selectedGroupId]);

  const selectedGroup = groups.find((group) => group.id === selectedGroupId) ?? null;
  const memberState = selectedGroupId ? getGroupMembers(selectedGroupId) : null;
  const visibleMembers = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    const members = memberState?.data ?? [];
    if (!normalizedQuery) return members;
    return members.filter(
      (item) =>
        item.member.display_name.toLocaleLowerCase().includes(normalizedQuery) ||
        (item.member.employee_id ?? "").toLocaleLowerCase().includes(normalizedQuery) ||
        (item.member.email ?? "").toLocaleLowerCase().includes(normalizedQuery)
    );
  }, [memberState?.data, query]);
  const selectableMembers = visibleMembers.filter(
    (item) => !item.is_project_member && !excludedMemberIds.has(item.member.id)
  );
  const allVisibleSelected =
    selectableMembers.length > 0 && selectableMembers.every((item) => selectedMemberIds.has(item.member.id));

  const toggleMember = (memberId: string) => {
    setSelectedMemberIds((current) => {
      const next = new Set(current);
      if (next.has(memberId)) next.delete(memberId);
      else next.add(memberId);
      return next;
    });
  };

  const toggleAllVisible = () => {
    setSelectedMemberIds((current) => {
      const next = new Set(current);
      selectableMembers.forEach((item) => {
        if (allVisibleSelected) next.delete(item.member.id);
        else next.add(item.member.id);
      });
      return next;
    });
  };

  return (
    <div className="flex flex-col">
      <div className="grid h-[520px] min-h-0 grid-cols-[256px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] overflow-hidden">
        <aside className="vertical-scrollbar scrollbar-sm min-h-0 overflow-y-auto border-r border-subtle bg-surface-2 px-2.5 py-3">
          <p className="px-2.5 pt-1 pb-2 text-11 font-semibold text-tertiary">工作区团队</p>
          {isGroupsLoading && groups.length === 0 ? (
            <div className="space-y-1.5">
              {[1, 2, 3, 4].map((item) => (
                <div key={item} className="h-9 animate-pulse rounded-lg bg-layer-transparent-hover" />
              ))}
            </div>
          ) : groupsError && groups.length === 0 ? (
            <p className="px-2.5 py-4 text-13 leading-5 text-danger-primary">{groupsError}</p>
          ) : groups.length === 0 ? (
            <div className="px-2.5 py-10 text-center">
              <UsersRound className="mx-auto size-5 text-placeholder" />
              <p className="mt-2 text-13 text-secondary">工作区暂无团队</p>
            </div>
          ) : (
            <ul className="space-y-1">
              {groups.map((group) => {
                const isActive = selectedGroupId === group.id;
                return (
                  <li key={group.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedGroupId(group.id);
                        setQuery("");
                      }}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors",
                        isActive
                          ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                          : "font-medium text-primary hover:bg-layer-1-hover"
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate text-13">{group.name}</span>
                      <span className="shrink-0 text-12 font-normal text-tertiary tabular-nums">
                        {group.member_count}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>

        <div className="flex min-h-0 min-w-0 flex-col overflow-hidden bg-surface-1">
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-subtle px-5 py-3">
            <div className="min-w-0">
              <p className="truncate text-14 font-semibold text-primary">{selectedGroup?.name ?? "选择团队"}</p>
              {selectedGroup && selectedGroup.grants.length > 0 && (
                <p className="mt-0.5 truncate text-11 text-tertiary">
                  项目权限组：{selectedGroup.grants.map((grant) => grant.role_detail.name).join("、")}
                </p>
              )}
            </div>
            <div className="flex h-8 w-56 shrink-0 items-center gap-2 rounded-md border border-subtle bg-surface-2 px-2.5 focus-within:border-accent-strong">
              <Search className="size-3.5 shrink-0 text-placeholder" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索成员"
                className="min-w-0 flex-1 border-0 bg-transparent text-12 text-primary outline-none placeholder:text-placeholder"
              />
              {query && (
                <button type="button" onClick={() => setQuery("")} className="text-placeholder hover:text-primary">
                  <X className="size-3" />
                </button>
              )}
            </div>
          </div>

          {memberState?.isLoading && !memberState.loaded ? (
            <div className="divide-y divide-subtle px-5">
              {[1, 2, 3, 4, 5].map((item) => (
                <div key={item} className="h-14 animate-pulse bg-layer-transparent-hover" />
              ))}
            </div>
          ) : memberState?.error ? (
            <div className="flex flex-1 flex-col items-center justify-center px-5 text-center">
              <p className="text-13 font-medium text-primary">团队成员加载失败</p>
              <p className="mt-1 text-13 text-secondary">{memberState.error}</p>
              {selectedGroupId && (
                <Button
                  variant="secondary"
                  size="xl"
                  className="mt-4 px-3.5"
                  onClick={() => void loadGroupMembers(selectedGroupId, true)}
                >
                  重新加载
                </Button>
              )}
            </div>
          ) : !selectedGroup ? (
            <div className="flex flex-1 items-center justify-center text-13 text-secondary">请先选择左侧团队</div>
          ) : visibleMembers.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center text-center">
              <UsersRound className="size-6 text-placeholder" />
              <p className="mt-2 text-13 text-secondary">{query ? "没有匹配的团队成员" : "该团队暂无成员"}</p>
            </div>
          ) : (
            <>
              <label className="flex shrink-0 cursor-pointer items-center gap-2.5 border-b border-subtle bg-surface-2 px-5 py-2">
                <Checkbox
                  checked={allVisibleSelected}
                  onChange={toggleAllVisible}
                  disabled={selectableMembers.length === 0}
                />
                <span className="text-12 font-medium text-secondary">全选当前列表</span>
                <span className="ml-auto text-12 text-tertiary tabular-nums">可选 {selectableMembers.length} 人</span>
              </label>

              <div className="vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-y-auto px-5">
                <ul className="divide-y divide-subtle">
                  {visibleMembers.map((item) => {
                    const isExisting = item.is_project_member;
                    const isStaged = !isExisting && excludedMemberIds.has(item.member.id);
                    const disabled = isExisting || isStaged;
                    const selected = !disabled && selectedMemberIds.has(item.member.id);
                    const leafDept = item.member.department ? item.member.department.split("/").pop() : null;
                    const metaText =
                      [item.member.employee_id, leafDept].filter(Boolean).join(" · ") || item.member.email;
                    return (
                      <li key={item.id}>
                        <label
                          className={cn(
                            "flex items-center gap-3 py-2.5",
                            disabled ? "cursor-not-allowed opacity-55" : "cursor-pointer"
                          )}
                        >
                          <Checkbox
                            checked={selected}
                            onChange={() => toggleMember(item.member.id)}
                            disabled={disabled}
                          />
                          <Avatar
                            name={item.member.display_name}
                            src={getFileURL(item.member.avatar_url ?? "")}
                            size="md"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-13 font-medium text-primary">
                              {item.member.display_name}
                            </span>
                            {metaText && (
                              <span className="block truncate text-11 text-tertiary tabular-nums">{metaText}</span>
                            )}
                          </span>
                          {disabled && (
                            <span className="shrink-0 rounded bg-layer-1 px-2 py-0.5 text-11 text-tertiary">
                              {isExisting ? "已在项目内" : "已加入待选"}
                            </span>
                          )}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="flex h-[60px] shrink-0 items-center justify-between gap-3 border-t border-subtle px-6">
        <div className="text-13 text-secondary tabular-nums">
          {selectedMemberIds.size > 0 && (
            <>
              已勾选 <strong className="font-semibold text-primary">{selectedMemberIds.size}</strong> 名团队成员
            </>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="xl" className="px-3.5" onClick={onCancel}>
            取消
          </Button>
          <Button
            variant="primary"
            size="xl"
            className="px-3.5"
            onClick={() => onConfirm([...selectedMemberIds])}
            disabled={selectedMemberIds.size === 0}
          >
            {selectedMemberIds.size > 0 ? `加入待选（${selectedMemberIds.size} 人）` : "加入待选"}
          </Button>
        </div>
      </div>
    </div>
  );
}
