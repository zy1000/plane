/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo, useState } from "react";
import { observer } from "mobx-react";
import { Search } from "lucide-react";
import { Button } from "@plane/propel/button";
import type { TIssue } from "@plane/types";
import { EIssuesStoreType } from "@plane/types";
import { cn } from "@plane/utils";
import { CreateUpdateIssueModal } from "@/components/issues/issue-modal/modal";
import { WorkItemTypeIcon } from "@/components/issues/work-item-type-icon";
import { useProject } from "@/hooks/store/use-project";
import { useProjectIssueTypes } from "@/hooks/store/use-project-issue-types";
import { type TTimesheetPickerIssueScope, useTimesheetPickerIssues } from "@/hooks/store/use-timesheet-picker-issues";
import type { TTimesheetRow } from "@/hooks/store/use-timesheet-page";
import type { TTimesheetCategory } from "@/services/issue/timesheet-category.service";
import { isNearListBottom, PickerCheck, PickerFilterPill, PickerListState, PickerLoadingMore } from "./picker-parts";

type TIssueLike = { id: string; name: string; sequence_id: number; type_id: string | null };

type Props = {
  workspaceSlug: string;
  projectId: string;
  category: TTimesheetCategory;
  selectedIds: Set<string>;
  onToggle: (row: TTimesheetRow) => void;
  onSelect: (row: TTimesheetRow) => void;
};

const SCOPE_OPTIONS: { key: TTimesheetPickerIssueScope; label: string }[] = [
  { key: "mine", label: "与我相关" },
  { key: "all", label: "全部" },
];

/**
 * 「工作项」类别的右侧面板：搜索 + 与我相关/全部 + 创建工作项，类型胶囊取项目实际启用的类型。
 * 父组件按项目 key 重挂载，切项目时筛选状态自然清空。
 */
export const TimesheetPickerIssuePanel = observer(function TimesheetPickerIssuePanel({
  workspaceSlug,
  projectId,
  category,
  selectedIds,
  onToggle,
  onSelect,
}: Props) {
  const { getProjectById } = useProject();
  const project = getProjectById(projectId);
  const { issueTypes } = useProjectIssueTypes(workspaceSlug, projectId);

  const [scope, setScope] = useState<TTimesheetPickerIssueScope>("mine");
  const [typeId, setTypeId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [createdIds, setCreatedIds] = useState<Set<string>>(() => new Set());

  const { items, typeCounts, isLoading, isLoadingMore, error, hasMore, loadMore, reload } = useTimesheetPickerIssues({
    workspaceSlug,
    projectId,
    scope,
    typeId,
    query,
    enabled: true,
  });

  const typeById = useMemo(() => new Map((issueTypes ?? []).map((type) => [type.id, type])), [issueTypes]);
  const activeTypes = useMemo(() => (issueTypes ?? []).filter((type) => type.is_active !== false), [issueTypes]);
  const allCount = useMemo(() => Object.values(typeCounts).reduce((sum, n) => sum + n, 0), [typeCounts]);

  const buildRow = (issue: TIssueLike): TTimesheetRow => ({
    id: `issue-${issue.id}`,
    type: "issue",
    projectId,
    projectName: project?.name,
    categoryId: category.id,
    categoryKey: category.key,
    categoryName: category.name,
    categorySortOrder: category.sort_order,
    issueId: issue.id,
    issueName: issue.name,
    issueSequenceId: issue.sequence_id,
    issueTypeId: issue.type_id,
    issueTypeName: issue.type_id ? (typeById.get(issue.type_id)?.name ?? null) : null,
    displayName: `#${issue.sequence_id} ${issue.name}`,
  });

  // 新建的工作项：加进列表首行（按创建时间排）并自动勾选；类型筛选不是它的类型时切过去，免得看不到
  const handleCreated = async (issue: TIssue) => {
    setCreatedIds((prev) => new Set(prev).add(issue.id));
    onSelect(buildRow({ id: issue.id, name: issue.name, sequence_id: issue.sequence_id, type_id: issue.type_id ?? null }));
    if (typeId && issue.type_id !== typeId) setTypeId(issue.type_id ?? null);
    setQuery("");
    reload();
  };

  const createData = useMemo(
    () => ({ project_id: projectId, ...(typeId ? { type_id: typeId } : {}) }),
    [projectId, typeId]
  );

  return (
    <>
      <div className="flex shrink-0 flex-col gap-2 border-b border-subtle px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <div className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md border border-subtle bg-layer-1/70 px-2.5 focus-within:border-accent-strong">
            <Search className="size-3.5 shrink-0 text-tertiary" />
            <input
              type="text"
              placeholder="搜索工作项编号或标题…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
              autoFocus
            />
          </div>
          <div className="flex shrink-0 items-center gap-0.5 rounded-md bg-layer-3 p-0.5">
            {SCOPE_OPTIONS.map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => setScope(option.key)}
                className={cn(
                  "h-6 rounded-sm px-2.5 text-12 whitespace-nowrap transition-colors",
                  scope === option.key
                    ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                    : "text-secondary hover:text-primary"
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
          <Button variant="secondary" size="lg" className="shrink-0" onClick={() => setIsCreateOpen(true)}>
            创建工作项
          </Button>
        </div>
        {activeTypes.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <PickerFilterPill active={typeId === null} label="全部" count={allCount} onClick={() => setTypeId(null)} />
            {activeTypes.map((type) => (
              <PickerFilterPill
                key={type.id}
                active={typeId === type.id}
                label={type.name}
                count={typeCounts[type.id] ?? 0}
                icon={<WorkItemTypeIcon typeName={type.name} projectId={projectId} typeId={type.id} />}
                onClick={() => setTypeId(type.id)}
              />
            ))}
          </div>
        )}
      </div>

      <div
        className="vertical-scrollbar scrollbar-sm relative flex-1 overflow-y-auto px-2 py-1.5"
        onScroll={(e) => {
          if (hasMore && isNearListBottom(e.currentTarget)) void loadMore();
        }}
      >
        <PickerListState
          isLoading={isLoading}
          error={error}
          isEmpty={items.length === 0}
          emptyText={scope === "mine" ? "暂无与我相关的工作项" : "暂无匹配的工作项"}
        />
        {!error && items.length > 0 && (
          <div className={cn("space-y-0.5", isLoading && "opacity-60")}>
            {items.map((issue) => {
              const row = buildRow(issue);
              const checked = selectedIds.has(row.id);
              return (
                <button
                  key={issue.id}
                  type="button"
                  onClick={() => onToggle(row)}
                  className={cn(
                    "flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left transition-colors",
                    checked ? "bg-accent-subtle ring-1 ring-accent-subtle ring-inset" : "hover:bg-layer-1"
                  )}
                >
                  <PickerCheck checked={checked} />
                  <WorkItemTypeIcon typeName={row.issueTypeName} projectId={projectId} typeId={issue.type_id} />
                  <span className="shrink-0 text-12 text-tertiary tabular-nums">#{issue.sequence_id}</span>
                  <span className="min-w-0 flex-1 truncate text-13 text-primary" title={issue.name}>
                    {issue.name}
                  </span>
                  {createdIds.has(issue.id) && (
                    <span className="shrink-0 rounded-sm bg-success-subtle px-1.5 py-0.5 text-11 font-medium text-success-primary">
                      新建
                    </span>
                  )}
                  {row.issueTypeName && (
                    <span className="shrink-0 rounded-sm bg-layer-1 px-1.5 py-0.5 text-11 text-secondary">
                      {row.issueTypeName}
                    </span>
                  )}
                  <span className="flex w-16 shrink-0 items-center justify-end gap-1.5 text-12 text-tertiary">
                    <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: issue.state__color }} />
                    <span className="truncate">{issue.state__name}</span>
                  </span>
                </button>
              );
            })}
            {isLoadingMore && <PickerLoadingMore />}
          </div>
        )}
      </div>

      <CreateUpdateIssueModal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        data={createData}
        storeType={EIssuesStoreType.PROJECT}
        isProjectSelectionDisabled
        onSubmit={handleCreated}
      />
    </>
  );
});
