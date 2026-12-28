/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  IWorkspaceMember,
  TDataDictionaryItem,
  TMemberBulkProjectAccessMode,
  TMemberBulkProjectAccessTarget,
  TMemberProjectAccessRow,
  TMemberSingleProjectAccessPayload,
} from "@plane/types";
import { Avatar, Checkbox, EModalPosition, EModalWidth, Loader, ModalCore } from "@plane/ui";
import { cn, getFileURL } from "@plane/utils";
import { BulkOperationsBar } from "@/components/common/bulk-operations-bar";
import { PaginationBar } from "@/components/common/pagination-bar";
import { JobRoleTags } from "@/components/workspace/settings/permission-groups/job-role-tags";
import { useMemberProjectAccess } from "@/hooks/store/use-member-project-access";
import { BulkProjectAccessModal } from "./bulk-project-access-modal";
import { computeInheritedProjectGroups, projectDisplayCode } from "./helpers";
import { SingleProjectEditModal } from "./single-project-edit-modal";
import type { TSyncWorkspaceRoleMode } from "./sync-workspace-roles-modal";
import { SyncWorkspaceRolesModal } from "./sync-workspace-roles-modal";

type Props = {
  workspaceSlug: string;
  member: IWorkspaceMember | null;
  jobRoles: TDataDictionaryItem[];
  jobRoleMap: Map<string, TDataDictionaryItem>;
  isColored: boolean;
  onClose: () => void;
};

const DEFAULT_PAGE_SIZE = 10;
const CHIP_BASE = "inline-flex h-5 max-w-44 items-center truncate rounded border px-1.5 text-12";
const STD_CHIP = "border-accent-primary/30 bg-accent-primary/10 text-accent-primary";
const CUSTOM_CHIP = "border-label-indigo-border/30 bg-label-indigo-bg text-label-indigo-text";
const INHERITED_CHIP = "border-dashed border-subtle-1 bg-surface-2 text-tertiary";

/**
 * 工作区成员「项目权限」管理弹窗：
 * 展示该成员在各活跃可见项目中的角色与权限组，支持单项目编辑以及跨项目批量修改角色、标准权限组、同步工作区角色。
 */
export function MemberProjectAccessModal(props: Props) {
  const { workspaceSlug, member, jobRoles, jobRoleMap, isColored, onClose } = props;
  const memberId = member?.id ?? null;

  const { data, isLoading, error, refetch, updateSingleProject, bulkUpdateProjects } = useMemberProjectAccess(
    workspaceSlug,
    memberId
  );

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [skipBanner, setSkipBanner] = useState<string | null>(null);

  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [bulkTarget, setBulkTarget] = useState<TMemberBulkProjectAccessTarget | null>(null);
  const [isSyncOpen, setIsSyncOpen] = useState(false);

  // 切换成员或重新打开时重置搜索、分页、勾选和提示
  useEffect(() => {
    setSearchQuery("");
    setSelectedProjectIds([]);
    setPage(1);
    setSkipBanner(null);
    setEditingProjectId(null);
    setBulkTarget(null);
    setIsSyncOpen(false);
  }, [memberId]);

  const projects = useMemo(() => data?.projects ?? [], [data?.projects]);
  const standardGroups = useMemo(() => data?.standard_groups ?? [], [data?.standard_groups]);
  const stdGroupMap = useMemo(() => new Map(standardGroups.map((g) => [g.id, g])), [standardGroups]);
  const workspaceJobRoleIds = useMemo(
    () => data?.workspace_job_role_ids ?? member?.job_role_ids ?? [],
    [data?.workspace_job_role_ids, member?.job_role_ids]
  );
  const workspaceProjectGroups = useMemo(() => data?.workspace_project_groups ?? [], [data?.workspace_project_groups]);

  const filteredProjects = useMemo(() => {
    const keyword = searchQuery.trim().toLowerCase();
    if (!keyword) return projects;
    return projects.filter((item) => {
      const code = projectDisplayCode(item).toLowerCase();
      return (
        item.name.toLowerCase().includes(keyword) ||
        code.includes(keyword) ||
        item.identifier.toLowerCase().includes(keyword)
      );
    });
  }, [projects, searchQuery]);

  const editableFiltered = useMemo(() => filteredProjects.filter((item) => item.can_manage), [filteredProjects]);
  const readonlyCount = filteredProjects.length - editableFiltered.length;

  // 若数据变化导致部分已勾选项目不再可编辑，自动清理
  useEffect(() => {
    const editableIds = new Set(projects.filter((item) => item.can_manage).map((item) => item.project_id));
    setSelectedProjectIds((current) => {
      const next = current.filter((id) => editableIds.has(id));
      return next.length === current.length ? current : next;
    });
  }, [projects]);

  const totalPages = Math.max(1, Math.ceil(filteredProjects.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageItems = useMemo(
    () => filteredProjects.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filteredProjects, safePage, pageSize]
  );

  const selectedSet = useMemo(() => new Set(selectedProjectIds), [selectedProjectIds]);
  const selectedProjects = useMemo(
    () => projects.filter((item) => selectedSet.has(item.project_id) && item.can_manage),
    [projects, selectedSet]
  );

  const selectedInFilteredCount = useMemo(
    () => editableFiltered.filter((item) => selectedSet.has(item.project_id)).length,
    [editableFiltered, selectedSet]
  );
  const allFilteredSelected = editableFiltered.length > 0 && selectedInFilteredCount === editableFiltered.length;
  const someFilteredSelected = selectedInFilteredCount > 0 && selectedInFilteredCount < editableFiltered.length;

  const editingRow = useMemo(
    () => (editingProjectId ? projects.find((item) => item.project_id === editingProjectId) ?? null : null),
    [editingProjectId, projects]
  );

  const memberName = member?.member.display_name || member?.member.first_name || member?.member.email || "";

  const toggleProject = (projectId: string) => {
    setSelectedProjectIds((current) =>
      current.includes(projectId) ? current.filter((id) => id !== projectId) : [...current, projectId]
    );
  };

  const toggleSelectAllFiltered = (checked: boolean) => {
    const ids = editableFiltered.map((item) => item.project_id);
    if (checked) {
      setSelectedProjectIds((current) => [...new Set([...current, ...ids])]);
    } else {
      const removeSet = new Set(ids);
      setSelectedProjectIds((current) => current.filter((id) => !removeSet.has(id)));
    }
  };

  const handleSingleEditSubmit = async (projectId: string, payload: TMemberSingleProjectAccessPayload) => {
    const updated = await updateSingleProject(projectId, payload);
    setEditingProjectId(null);
    setToast({
      type: TOAST_TYPE.SUCCESS,
      title: "已保存项目权限",
      message: `${memberName} 在「${updated.name}」的角色与权限组已更新`,
    });
  };

  const handleBulkSubmit = async (payload: {
    target: TMemberBulkProjectAccessTarget;
    mode: TMemberBulkProjectAccessMode;
    ids: string[];
  }) => {
    const response = await bulkUpdateProjects({
      project_ids: selectedProjects.map((item) => item.project_id),
      ...payload,
    });
    setBulkTarget(null);
    setSelectedProjectIds([]);

    const modeLabel = payload.mode === "append" ? "追加" : payload.mode === "remove" ? "移除" : "替换";
    const targetLabel = payload.target === "job_role" ? "项目角色" : "项目标准权限组";

    if (response.skipped.length > 0) {
      const detail = response.skipped
        .map((item) => `「${item.project_name}」已排除 ${item.excluded_group_names.join("、")}`)
        .join("；");
      setSkipBanner(`已对 ${response.updated_count} 个项目执行${modeLabel}${targetLabel}；其中自动跳过已排除项：${detail}。`);
      setToast({
        type: TOAST_TYPE.WARNING,
        title: `已更新 ${response.updated_count} 个项目（含部分跳过）`,
        message: detail,
      });
    } else {
      setSkipBanner(null);
      setToast({
        type: TOAST_TYPE.SUCCESS,
        title: `已为 ${response.updated_count} 个项目${modeLabel}${targetLabel}`,
      });
    }
  };

  const handleSyncConfirm = async (mode: TSyncWorkspaceRoleMode) => {
    const response = await bulkUpdateProjects({
      project_ids: selectedProjects.map((item) => item.project_id),
      target: "job_role",
      mode,
      ids: workspaceJobRoleIds,
    });
    setIsSyncOpen(false);
    setSelectedProjectIds([]);
    setSkipBanner(null);
    setToast({
      type: TOAST_TYPE.SUCCESS,
      title: `已同步 ${response.updated_count} 个项目的角色`,
      message: mode === "append" ? "已追加工作区缺失角色并保留项目原有角色" : "已覆盖为当前工作区角色",
    });
  };

  const renderGroupChips = (row: TMemberProjectAccessRow) => {
    const directSet = new Set([...row.direct_standard_group_ids, ...row.direct_custom_group_ids]);
    const customMap = new Map(row.custom_groups.map((item) => [item.id, item]));
    const inherited = computeInheritedProjectGroups(row, standardGroups, row.job_role_ids, directSet, jobRoleMap);

    const directStd = row.direct_standard_group_ids
      .map((id) => stdGroupMap.get(id))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
    const directCustom = row.direct_custom_group_ids
      .map((id) => customMap.get(id))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));

    if (directStd.length === 0 && directCustom.length === 0 && inherited.length === 0) {
      return <span className="text-13 text-placeholder">—</span>;
    }

    return (
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {directStd.map((group) => (
          <span key={group.id} className={cn(CHIP_BASE, STD_CHIP)} title="直接分配 · 项目标准权限组">
            {group.name}
          </span>
        ))}
        {directCustom.map((group) => (
          <span key={group.id} className={cn(CHIP_BASE, CUSTOM_CHIP)} title="直接分配 · 本项目自定义权限组">
            {group.name}
          </span>
        ))}
        {inherited.map((entry) => (
          <span key={entry.id} className={cn(CHIP_BASE, INHERITED_CHIP)} title={entry.sources.join("；")}>
            {entry.name}
          </span>
        ))}
      </div>
    );
  };

  return (
    <ModalCore
      isOpen={Boolean(member)}
      position={EModalPosition.TOP}
      width={EModalWidth.VXL}
      className="h-[min(80vh,760px)]"
    >
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
          {/* 顶栏：项目权限 | 头像 + 姓名 */}
          <div className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-subtle px-5">
            <div className="flex min-w-0 items-center gap-3">
              <h2 className="shrink-0 text-14 font-semibold text-primary">项目权限</h2>
              <span className="h-4 shrink-0 border-l border-subtle-1" aria-hidden />
              {member && (
                <div className="flex min-w-0 items-center gap-2">
                  <Avatar
                    name={memberName}
                    src={member.member.avatar_url ? getFileURL(member.member.avatar_url) : undefined}
                    size={24}
                    showTooltip={false}
                  />
                  <span className="truncate text-13 font-medium text-primary">{memberName}</span>
                </div>
              )}
            </div>
            <button
              type="button"
              className="grid size-8 shrink-0 place-items-center rounded-md text-secondary transition-colors hover:bg-layer-transparent-hover"
              onClick={onClose}
              aria-label="关闭"
            >
              <X className="size-4" />
            </button>
          </div>

          {/* 工作区基线对照条：当前工作区角色 + 生效的工作区权限组 */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-5 gap-y-2 border-b border-subtle bg-surface-2 px-5 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-12 font-medium text-tertiary">当前工作区角色</span>
              <JobRoleTags
                jobRoleIds={workspaceJobRoleIds}
                jobRoleMap={jobRoleMap}
                isColored={isColored}
                max={10}
              />
            </div>
            {workspaceProjectGroups.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-12 font-medium text-tertiary">工作区权限组生效</span>
                {workspaceProjectGroups.map((group) => (
                  <span
                    key={group.id}
                    className={cn(CHIP_BASE, INHERITED_CHIP)}
                    title="工作区权限组包含项目权限，对所有可见项目生效"
                  >
                    {group.name}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* 工具栏：仅项目搜索框 + 右侧统计 */}
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-subtle bg-surface-1 px-5 py-3">
            <label className="flex h-8 w-64 items-center gap-2 rounded-md border border-subtle-1 bg-surface-1 px-2.5 focus-within:border-accent-strong">
              <Search className="size-3.5 shrink-0 text-placeholder" />
              <input
                type="text"
                className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
                placeholder="搜索项目名称或编号"
                value={searchQuery}
                onChange={(event) => {
                  setSearchQuery(event.target.value);
                  setPage(1);
                }}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setPage(1);
                  }}
                  aria-label="清除搜索"
                  className="text-placeholder hover:text-primary"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </label>

            {!isLoading && !error && (
              <span className="text-12 tabular-nums text-tertiary">
                {readonlyCount > 0
                  ? `共 ${filteredProjects.length} 个项目（可编辑 ${editableFiltered.length} · 只读 ${readonlyCount}）`
                  : `共 ${filteredProjects.length} 个项目`}
              </span>
            )}
          </div>

          {/* 批量操作含排除项跳过时的提示条 */}
          {skipBanner && (
            <div className="mx-5 mt-2.5 flex shrink-0 items-center justify-between gap-3 rounded-md border border-warning-subtle bg-warning-subtle px-3 py-2 text-12 text-warning-primary">
              <span>{skipBanner}</span>
              <button
                type="button"
                className="shrink-0 text-12 text-warning-primary/80 hover:text-warning-primary"
                onClick={() => setSkipBanner(null)}
              >
                关闭
              </button>
            </div>
          )}

          {/* 项目权限表格 */}
          <div
            className={cn(
              "vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-y-auto",
              selectedProjects.length > 0 && "pb-14"
            )}
          >
            {isLoading ? (
              <div className="p-5">
                <Loader className="flex flex-col gap-3">
                  <Loader.Item height="36px" width="100%" />
                  <Loader.Item height="44px" width="100%" />
                  <Loader.Item height="44px" width="100%" />
                  <Loader.Item height="44px" width="100%" />
                </Loader>
              </div>
            ) : error ? (
              <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
                <p className="text-13 text-danger-primary">{error}</p>
                <Button variant="secondary" size="lg" onClick={() => void refetch()}>
                  重试
                </Button>
              </div>
            ) : pageItems.length === 0 ? (
              <div className="py-16 text-center">
                <p className="text-14 font-medium text-primary">
                  {searchQuery.trim() ? "暂无符合条件的项目" : "暂未加入任何活跃项目"}
                </p>
                {searchQuery.trim() && <p className="mt-1 text-12 text-tertiary">可调整搜索关键词后查看</p>}
              </div>
            ) : (
              <table className="w-full table-fixed border-collapse">
                <colgroup>
                  <col style={{ width: 44 }} />
                  <col style={{ width: "31%" }} />
                  <col style={{ width: "25%" }} />
                  <col />
                  <col style={{ width: 72 }} />
                </colgroup>
                <thead className="sticky top-0 z-[2]">
                  <tr className="bg-surface-2">
                    <th className="h-9 border-b border-subtle pl-5 pr-1 text-left">
                      <div className="flex items-center">
                        <Checkbox
                          checked={allFilteredSelected}
                          indeterminate={someFilteredSelected}
                          disabled={editableFiltered.length === 0}
                          onChange={(event) => toggleSelectAllFiltered(event.target.checked)}
                          aria-label="全选当前筛选下可编辑的项目"
                        />
                      </div>
                    </th>
                    <th className="h-9 border-b border-subtle px-3 text-left text-12 font-medium text-tertiary">项目</th>
                    <th className="h-9 border-b border-subtle px-3 text-left text-12 font-medium text-tertiary">
                      项目角色
                    </th>
                    <th className="h-9 border-b border-subtle px-3 text-left text-12 font-medium text-tertiary">
                      项目权限组
                    </th>
                    <th className="h-9 border-b border-subtle pl-3 pr-5 text-right text-12 font-medium text-tertiary">
                      操作
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map((row) => {
                    const checked = selectedSet.has(row.project_id) && row.can_manage;
                    const displayCode = projectDisplayCode(row);
                    return (
                      <tr
                        key={row.project_id}
                        className={cn(
                          "border-b border-subtle last:border-b-0 transition-colors",
                          checked
                            ? "bg-accent-subtle/40 hover:bg-accent-subtle/60"
                            : !row.can_manage
                              ? "bg-surface-2/50 hover:bg-surface-2"
                              : "hover:bg-layer-transparent-hover"
                        )}
                      >
                        <td
                          className="py-2.5 pl-5 pr-1 align-middle"
                          title={!row.can_manage ? row.readonly_reason : undefined}
                        >
                          <div className="flex items-center">
                            <Checkbox
                              checked={checked}
                              disabled={!row.can_manage}
                              onChange={() => toggleProject(row.project_id)}
                              aria-label={`选择项目 ${row.name}`}
                            />
                          </div>
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-13 font-medium text-primary" title={row.name}>
                              {row.name}
                            </span>
                            {displayCode && (
                              <span className="shrink-0 font-mono text-11 text-tertiary">{displayCode}</span>
                            )}
                            {row.is_lead && (
                              <span className="inline-flex h-[18px] shrink-0 items-center rounded border border-accent-primary/25 bg-accent-primary/10 px-1.5 text-11 font-medium text-accent-primary">
                                负责人
                              </span>
                            )}
                            {!row.can_manage && !row.is_lead && (
                              <span
                                className="inline-flex h-[18px] shrink-0 items-center rounded border border-subtle bg-layer-1 px-1.5 text-11 font-medium text-tertiary"
                                title={row.readonly_reason}
                              >
                                只读
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          {row.job_role_ids.length > 0 ? (
                            <JobRoleTags
                              jobRoleIds={row.job_role_ids}
                              jobRoleMap={jobRoleMap}
                              isColored={isColored}
                              max={3}
                            />
                          ) : (
                            <span className="text-13 text-placeholder">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-middle">{renderGroupChips(row)}</td>
                        <td className="py-2.5 pl-3 pr-5 text-right align-middle">
                          <button
                            type="button"
                            className="text-13 font-medium text-accent-primary hover:underline disabled:cursor-not-allowed disabled:text-placeholder disabled:no-underline"
                            disabled={!row.can_manage}
                            title={!row.can_manage ? row.readonly_reason : undefined}
                            onClick={() => setEditingProjectId(row.project_id)}
                          >
                            编辑
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* 底部图例 + 全站统一分页栏 + 居中悬浮批量操作栏 */}
          <PaginationBar
            className="px-5 py-2.5"
            current={safePage}
            pageSize={pageSize}
            total={filteredProjects.length}
            onPageChange={setPage}
            onPageSizeChange={(nextSize) => {
              setPageSize(nextSize);
              setPage(1);
            }}
            summary={null}
            leftExtra={
              <div className="flex flex-wrap items-center gap-3.5 text-12 text-tertiary">
                <span className="inline-flex items-center gap-1.5">
                  <span className={cn("inline-block h-2.5 w-3.5 rounded-[2px] border", STD_CHIP)} />
                  项目标准权限组
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className={cn("inline-block h-2.5 w-3.5 rounded-[2px] border", CUSTOM_CHIP)} />
                  项目自定义权限组
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className={cn("inline-block h-2.5 w-3.5 rounded-[2px] border", INHERITED_CHIP)} />
                  经角色或团队获得
                </span>
              </div>
            }
            floatingContent={
              <BulkOperationsBar
                selectedCount={selectedProjects.length}
                selectedLabel={`已选择 ${selectedProjects.length} 个项目`}
                onClearSelection={() => setSelectedProjectIds([])}
              >
                <Button variant="ghost" size="lg" onClick={() => setBulkTarget("job_role")}>
                  设置角色
                </Button>
                <Button variant="ghost" size="lg" onClick={() => setBulkTarget("standard_group")}>
                  设置标准权限组
                </Button>
                <Button variant="ghost" size="lg" onClick={() => setIsSyncOpen(true)}>
                  同步工作区角色
                </Button>
                <span className="mx-0.5 h-4 border-l border-subtle" aria-hidden />
                <Button variant="ghost" size="lg" onClick={() => setSelectedProjectIds([])}>
                  取消选择
                </Button>
              </BulkOperationsBar>
            }
          />
        </div>
        {/* 二级弹窗嵌套在主 ModalCore 内部，确保 Headless UI 正确管理嵌套 Dialog 栈与外部点击 */}
        <SingleProjectEditModal
          row={editingRow}
          workspaceJobRoleIds={workspaceJobRoleIds}
          jobRoles={jobRoles}
          jobRoleMap={jobRoleMap}
          isColored={isColored}
          standardGroups={standardGroups}
          onClose={() => setEditingProjectId(null)}
          onSubmit={handleSingleEditSubmit}
        />

        <BulkProjectAccessModal
          target={bulkTarget}
          selectedProjects={selectedProjects}
          workspaceJobRoleIds={workspaceJobRoleIds}
          jobRoles={jobRoles}
          jobRoleMap={jobRoleMap}
          isColored={isColored}
          standardGroups={standardGroups}
          onClose={() => setBulkTarget(null)}
          onSubmit={handleBulkSubmit}
        />

        <SyncWorkspaceRolesModal
          isOpen={isSyncOpen}
          projectCount={selectedProjects.length}
          workspaceJobRoleIds={workspaceJobRoleIds}
          jobRoleMap={jobRoleMap}
          isColored={isColored}
          onClose={() => setIsSyncOpen(false)}
          onConfirm={handleSyncConfirm}
        />
      </ModalCore>
  );
}
