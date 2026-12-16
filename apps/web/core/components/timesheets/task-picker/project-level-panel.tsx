/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
import { FolderOpen } from "lucide-react";
import { Logo } from "@plane/propel/emoji-icon-picker";
import { cn } from "@plane/utils";
import { useProject } from "@/hooks/store/use-project";
import type { TTimesheetRow } from "@/hooks/store/use-timesheet-page";
import type { TTimesheetCategory } from "@/services/issue/timesheet-category.service";
import { PickerCheck } from "./picker-parts";

type Props = {
  projectId: string;
  category: TTimesheetCategory;
  selectedIds: Set<string>;
  onToggle: (row: TTimesheetRow) => void;
};

/** 纯项目级类别（项目 / 送样）的右侧面板：只登记到项目 + 类别，不挂具体工作项或用例 */
export const TimesheetPickerProjectLevelPanel = observer(function TimesheetPickerProjectLevelPanel({
  projectId,
  category,
  selectedIds,
  onToggle,
}: Props) {
  const { getProjectById } = useProject();
  const project = getProjectById(projectId);
  if (!project) return null;

  const projectLabel = project.name || "项目";
  const row: TTimesheetRow = {
    id: `project-${projectId}-${category.key}`,
    type: "project",
    projectId,
    projectName: project.name,
    categoryId: category.id,
    categoryKey: category.key,
    categoryName: category.name,
    categorySortOrder: category.sort_order,
    displayName: category.name ? `${projectLabel} · ${category.name}` : projectLabel,
  };
  const checked = selectedIds.has(row.id);

  return (
    <div className="p-4">
      <button
        type="button"
        onClick={() => onToggle(row)}
        className={cn(
          "flex h-14 w-full items-center gap-3 rounded-lg border px-3.5 text-left transition-colors",
          checked ? "border-accent-subtle bg-accent-subtle" : "border-subtle hover:bg-layer-1"
        )}
      >
        <PickerCheck checked={checked} />
        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-surface-2">
          {project.logo_props ? (
            <Logo logo={project.logo_props} size={14} />
          ) : (
            <FolderOpen className="size-3.5 text-tertiary" />
          )}
        </span>
        <span className="min-w-0 flex-1 truncate text-13 font-medium text-primary">
          {projectLabel} · {category.name}工时
        </span>
        <span className="shrink-0 text-12 text-tertiary">{project.identifier} · 不绑定具体单据</span>
      </button>
    </div>
  );
});
