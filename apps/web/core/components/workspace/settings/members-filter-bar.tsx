/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
import { observer } from "mobx-react";
import { BriefcaseBusiness, ChevronDown, Search, ShieldCheck, X } from "lucide-react";
import type { TDepartmentLeaderOption, TDepartmentLoginFilter } from "@plane/types";
import { CustomSearchSelect, CustomSelect, ToggleSwitch } from "@plane/ui";
import { MultiSelectFilterChip } from "@/components/common/multi-select-filter-chip";
import type { TMembersViewMode } from "@/components/workspace/settings/members-node-header";
import {
  PERMISSION_GROUP_KIND_LABELS,
  splitAssignablePermissionGroups,
} from "@/components/workspace/settings/permission-group-kind";
import { useJobRoles } from "@/hooks/store/use-job-roles";
import { filterCustomSearchSelectOptions } from "@/helpers/member-search.helper";
import { useMember } from "@/hooks/store/use-member";
import { useWorkspaceRoles } from "@/hooks/store/use-workspace-roles";

export type TMemberStatusFilter = "all" | "active" | "suspended";

type Props = {
  workspaceSlug: string;
  viewMode: TMembersViewMode;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  /** 授权信息视角：活跃 / 已停用筛选 */
  statusFilter: TMemberStatusFilter;
  onStatusFilterChange: (value: TMemberStatusFilter) => void;
  /** 组织信息视角：上级 / 最近登录筛选 */
  leaders: TDepartmentLeaderOption[];
  leaderFilter: string | null;
  onLeaderFilterChange: (value: string | null) => void;
  loginFilter: TDepartmentLoginFilter | null;
  onLoginFilterChange: (value: TDepartmentLoginFilter | null) => void;
  /** 仅选中带子部门的三级中心时显示「包含子部门」开关 */
  showIncludeChildren: boolean;
  includeChildren: boolean;
  onIncludeChildrenChange: (value: boolean) => void;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  /** 搜索 + 筛选之后剩几个人 */
  resultCount: number | null;
};

const ALL = "__all__";
const FILTER_BUTTON =
  "flex h-8 items-center gap-1.5 rounded-md border border-subtle bg-surface-1 px-2.5 text-13 text-secondary transition-colors hover:bg-layer-1 hover:text-primary";
const FILTER_BUTTON_ACTIVE =
  "flex h-8 items-center gap-1.5 rounded-md border border-accent-subtle bg-accent-subtle px-2.5 text-13 text-accent-primary";

const STATUS_LABELS: Record<TMemberStatusFilter, string> = {
  all: "全部状态",
  active: "活跃",
  suspended: "已停用",
};

const LOGIN_LABELS: Record<string, string> = {
  [ALL]: "全部",
  ever: "登录过",
  never: "从未登录",
};

/** 合并后的成员页筛选工具栏：部门由左栏树承担；根据「授权信息 / 组织信息」视角切换对应筛选 */
export const WorkspaceMembersFilterBar = observer(function WorkspaceMembersFilterBar(props: Props) {
  const {
    workspaceSlug,
    viewMode,
    searchQuery,
    onSearchChange,
    statusFilter,
    onStatusFilterChange,
    leaders,
    leaderFilter,
    onLeaderFilterChange,
    loginFilter,
    onLoginFilterChange,
    showIncludeChildren,
    includeChildren,
    onIncludeChildrenChange,
    hasActiveFilters,
    onResetFilters,
    resultCount,
  } = props;
  const {
    workspace: { filtersStore },
  } = useMember();
  const { jobRoles } = useJobRoles(workspaceSlug);
  const { roles } = useWorkspaceRoles(workspaceSlug);
  const filters = filtersStore.filters;

  const jobRoleOptions = useMemo(() => jobRoles.map((item) => ({ id: item.id, label: item.label })), [jobRoles]);
  // 权限组筛选按「工作区权限组 / 数据权限」两组列，项目权限模板不绑人、不出现
  const groupOptions = useMemo(() => {
    const byKind = splitAssignablePermissionGroups(roles);
    return [
      ...byKind.workspace.map((role) => ({
        id: role.id,
        label: role.name,
        group: PERMISSION_GROUP_KIND_LABELS.workspace,
      })),
      ...byKind.data.map((role) => ({ id: role.id, label: role.name, group: PERMISSION_GROUP_KIND_LABELS.data })),
    ];
  }, [roles]);

  const leaderName = leaders.find((item) => item.id === leaderFilter)?.display_name;
  const leaderOptions = useMemo(
    () => [
      { value: ALL, query: "全部上级", content: <span className="text-13">全部上级</span> },
      ...leaders.map((item) => ({
        value: item.id,
        query: item.display_name,
        content: (
          <span className="flex w-full items-center justify-between gap-3 text-13">
            <span className="truncate">{item.display_name}</span>
            <span className="shrink-0 text-12 tabular-nums text-tertiary">{item.count}</span>
          </span>
        ),
      })),
    ],
    [leaders]
  );

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 px-5 pb-3">
      <div className="flex h-8 w-64 max-w-full items-center gap-1.5 rounded-md border border-subtle bg-surface-1 px-2.5 focus-within:border-accent-strong">
        <Search className="size-3.5 shrink-0 text-placeholder" />
        <input
          className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
          placeholder="搜索姓名、工号、邮箱、域账号"
          value={searchQuery}
          onChange={(event) => onSearchChange(event.target.value)}
        />
        {searchQuery && (
          <button type="button" aria-label="清除搜索" onClick={() => onSearchChange("")}>
            <X className="size-3 text-placeholder hover:text-primary" />
          </button>
        )}
      </div>

      {viewMode === "access" ? (
        <>
          <MultiSelectFilterChip
            icon={BriefcaseBusiness}
            label="角色"
            options={jobRoleOptions}
            value={filters?.job_role_ids ?? []}
            onChange={(value) => filtersStore.updateFilters({ job_role_ids: value.length ? value : undefined })}
          />
          <MultiSelectFilterChip
            icon={ShieldCheck}
            label="权限组"
            options={groupOptions}
            value={filters?.permission_group_ids ?? []}
            onChange={(value) => filtersStore.updateFilters({ permission_group_ids: value.length ? value : undefined })}
            searchable={groupOptions.length > 8}
          />
          <CustomSelect
            value={statusFilter}
            onChange={(value: TMemberStatusFilter) => onStatusFilterChange(value)}
            customButton={
              <span className={statusFilter !== "all" ? FILTER_BUTTON_ACTIVE : FILTER_BUTTON}>
                <span>状态</span>
                {statusFilter !== "all" && <span className="font-medium">：{STATUS_LABELS[statusFilter]}</span>}
                <ChevronDown className="size-3.5 shrink-0 opacity-60" />
              </span>
            }
            customButtonClassName="rounded-md"
            placement="bottom-start"
          >
            {(["all", "active", "suspended"] as const).map((value) => (
              <CustomSelect.Option key={value} value={value}>
                <span className="text-13">{STATUS_LABELS[value]}</span>
              </CustomSelect.Option>
            ))}
          </CustomSelect>
        </>
      ) : (
        <>
          <CustomSearchSelect
            value={leaderFilter ?? ALL}
            onChange={(value: string) => onLeaderFilterChange(value === ALL ? null : value)}
            options={leaderOptions}
            filterOptions={filterCustomSearchSelectOptions}
            customButton={
              <span className={leaderFilter ? FILTER_BUTTON_ACTIVE : FILTER_BUTTON}>
                <span>上级</span>
                {leaderName && <span className="max-w-28 truncate font-medium">：{leaderName}</span>}
                <ChevronDown className="size-3.5 shrink-0 opacity-60" />
              </span>
            }
            customButtonClassName="rounded-md"
            maxHeight="md"
            placement="bottom-start"
            disabled={leaders.length === 0}
          />
          <CustomSelect
            value={loginFilter ?? ALL}
            onChange={(value: string) =>
              onLoginFilterChange(value === ALL ? null : (value as TDepartmentLoginFilter))
            }
            customButton={
              <span className={loginFilter ? FILTER_BUTTON_ACTIVE : FILTER_BUTTON}>
                <span>最近登录</span>
                {loginFilter && <span className="font-medium">：{LOGIN_LABELS[loginFilter]}</span>}
                <ChevronDown className="size-3.5 shrink-0 opacity-60" />
              </span>
            }
            customButtonClassName="rounded-md"
            placement="bottom-start"
          >
            {[ALL, "ever", "never"].map((value) => (
              <CustomSelect.Option key={value} value={value}>
                <span className="text-13">{LOGIN_LABELS[value]}</span>
              </CustomSelect.Option>
            ))}
          </CustomSelect>
        </>
      )}

      {hasActiveFilters && (
        <button
          type="button"
          onClick={onResetFilters}
          className="rounded px-2 py-1 text-12 text-tertiary transition-colors hover:bg-layer-transparent-hover hover:text-primary"
        >
          重置
        </button>
      )}

      <div className="ml-auto flex items-center gap-3.5">
        {showIncludeChildren && (
          <label className="flex cursor-pointer items-center gap-2 text-13 text-secondary select-none">
            <ToggleSwitch value={includeChildren} onChange={onIncludeChildrenChange} label="包含子部门" />
            <span>包含子部门</span>
          </label>
        )}
        {hasActiveFilters && resultCount !== null && (
          <span className="text-12 tabular-nums text-tertiary">匹配 {resultCount} 人</span>
        )}
      </div>
    </div>
  );
});
