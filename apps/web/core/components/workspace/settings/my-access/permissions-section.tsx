/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Fragment, useState } from "react";
import type { ReactNode } from "react";
import type { TPermissionScope } from "@plane/constants";
import type { IMyAccessProjectPermissions, IWorkspaceMyAccess } from "@plane/types";
import { cn } from "@plane/utils";
import { useWorkspaceMyProjectAccess } from "@/hooks/store/use-workspace-my-access";
import { PROJECT_KEY_TOTAL, WORKSPACE_KEY_TOTAL } from "../permission-groups/helpers";
import { PermissionGroupSearch } from "../permission-groups/ui";
import { Chip } from "./chips";
import { getPassthroughLabels, getWorkspaceGroupsInGrants } from "./helpers";
import { PermissionGroupsReadonly } from "./permission-groups-readonly";
import { MyAccessProjectPicker } from "./project-picker";

type Props = {
  workspaceSlug: string;
  data: IWorkspaceMyAccess;
};

const SEGMENT_TRACK = "inline-flex shrink-0 items-center gap-0.5 rounded-[9px] bg-layer-3 p-0.5";
const SEGMENT_ACTIVE = "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle";
const SEGMENT_IDLE = "font-medium text-secondary hover:text-primary";

/** 「项目权限」吸顶栏下的授权来源条：工作区组、选定项目叠加的标准权限组与本项目组 */
function ProjectSummary(props: { permissions: IMyAccessProjectPermissions; visibleProjectCount: number }) {
  const { permissions, visibleProjectCount } = props;
  const { project, grants, summary, bound_groups } = permissions;

  const passthrough = getPassthroughLabels(grants);
  if (passthrough.length > 0) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg bg-layer-1 px-3.5 py-2.5 text-13 text-secondary">
        <span className="font-medium text-tertiary">授权来源</span>
        <span>
          {passthrough.join(" / ")} · 全部 {grants.length} 项
        </span>
      </div>
    );
  }

  const groups = getWorkspaceGroupsInGrants(grants);
  const parts: ReactNode[] = [];
  if (groups.length > 0) {
    parts.push(
      <span key="workspace" className="inline-flex flex-wrap items-center gap-1.5">
        {groups.map((group) => (
          <Chip key={group.id} className="border border-subtle bg-surface-1 text-primary">
            {group.name}
          </Chip>
        ))}
        <span className="tabular-nums">{summary.workspace_group} 项</span>
      </span>
    );
  }
  if (!project) {
    parts.push(
      <span key="all" className="text-tertiary">
        {groups.length > 0
          ? `覆盖 ${visibleProjectCount} 个可见项目；切换具体项目可叠加查看项目级授权`
          : "当前无工作区权限组授予的项目权限；切换具体项目可查看项目级授权"}
      </span>
    );
  } else {
    const templates = bound_groups.filter((group) => group.source === "template");
    const projectGroups = bound_groups.filter((group) => group.source === "project");
    if (templates.length > 0) {
      parts.push(
        <span key="template" className="inline-flex flex-wrap items-center gap-1.5">
          <span className="text-tertiary">标准权限组</span>
          {templates.map((group) => (
            <Chip key={group.id} tone="green">
              {group.name}
            </Chip>
          ))}
          {summary.template > 0 && <span className="tabular-nums">+{summary.template} 项</span>}
        </span>
      );
    }
    if (projectGroups.length > 0) {
      parts.push(
        <span key="project" className="inline-flex flex-wrap items-center gap-1.5">
          <span className="text-tertiary">本项目权限组</span>
          {projectGroups.map((group) => (
            <Chip key={group.id} className="border border-subtle bg-surface-1 text-primary">
              {group.name}
            </Chip>
          ))}
          {summary.project_role > 0 && <span className="tabular-nums">+{summary.project_role} 项</span>}
        </span>
      );
    }
    if (parts.length === 0) parts.push(<span key="none" className="text-tertiary">当前项目下未授予项目权限</span>);
  }

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-lg bg-layer-1 px-3.5 py-2.5 text-13 text-secondary">
      <span className="font-medium text-tertiary">授权来源</span>
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index > 0 && <span className="text-placeholder">·</span>}
          {part}
        </Fragment>
      ))}
    </div>
  );
}

/** 「我能做什么」：分段 Tab（项目权限 / 工作区权限）+ 吸顶筛选栏（选项目 / 仅已授予 / 搜索）+ 左目录右卡片 */
export function PermissionsSection({ workspaceSlug, data }: Props) {
  const [activeScope, setActiveScope] = useState<TPermissionScope>("project");
  const [onlyGranted, setOnlyGranted] = useState(false);
  const [query, setQuery] = useState("");
  const [projectId, setProjectId] = useState<string | null>(null);
  const { data: projectAccess, error } = useWorkspaceMyProjectAccess(workspaceSlug, projectId);

  // 选了项目但还没回来（或读失败）时先按「全部可见项目」口径画；切项目期间 SWR 保留上一份，整块淡化而不是闪骨架
  const projectPermissions = projectId && projectAccess && !error ? projectAccess : data.project_permissions;
  const isSwitching = activeScope === "project" && Boolean(projectId) && !error && projectPermissions.project?.id !== projectId;

  const isProjectScope = activeScope === "project";
  const activeGrants = isProjectScope ? projectPermissions.grants : data.workspace_permissions;
  const readonlyKey = isProjectScope ? `project:${projectPermissions.project?.id ?? "all"}` : "workspace";

  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-[17px] font-semibold text-primary">我能做什么</h2>

      <div className="sticky top-0 z-20 -mt-1 flex flex-wrap items-center justify-between gap-3 border-b border-subtle bg-surface-1/95 py-3 backdrop-blur-sm">
        <div className={SEGMENT_TRACK} role="tablist" aria-label="权限作用域">
          <button
            type="button"
            role="tab"
            aria-selected={isProjectScope}
            onClick={() => setActiveScope("project")}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-[7px] px-3.5 text-14 whitespace-nowrap transition-colors",
              isProjectScope ? SEGMENT_ACTIVE : SEGMENT_IDLE
            )}
          >
            <span>项目权限</span>
            <span className={cn("text-12 tabular-nums", isProjectScope ? "text-accent-primary/80" : "text-tertiary")}>
              {projectPermissions.grants.length} / {PROJECT_KEY_TOTAL}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={!isProjectScope}
            onClick={() => setActiveScope("workspace")}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-[7px] px-3.5 text-14 whitespace-nowrap transition-colors",
              !isProjectScope ? SEGMENT_ACTIVE : SEGMENT_IDLE
            )}
          >
            <span>工作区权限</span>
            <span className={cn("text-12 tabular-nums", !isProjectScope ? "text-accent-primary/80" : "text-tertiary")}>
              {data.workspace_permissions.length} / {WORKSPACE_KEY_TOTAL}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isProjectScope && (
            <MyAccessProjectPicker projects={data.visibility.projects.items} value={projectId} onChange={setProjectId} />
          )}

          <div className={SEGMENT_TRACK} role="tablist" aria-label="权限显示范围">
            <button
              type="button"
              role="tab"
              aria-selected={!onlyGranted}
              onClick={() => setOnlyGranted(false)}
              className={cn(
                "inline-flex h-8 items-center rounded-[7px] px-3 text-13 whitespace-nowrap transition-colors",
                !onlyGranted ? SEGMENT_ACTIVE : SEGMENT_IDLE
              )}
            >
              全部
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={onlyGranted}
              onClick={() => setOnlyGranted(true)}
              className={cn(
                "inline-flex h-8 items-center rounded-[7px] px-3 text-13 whitespace-nowrap transition-colors",
                onlyGranted ? SEGMENT_ACTIVE : SEGMENT_IDLE
              )}
            >
              仅已授予
            </button>
          </div>

          <PermissionGroupSearch value={query} onChange={setQuery} placeholder="搜索模块或动作" className="w-56" />
        </div>
      </div>

      {isProjectScope &&
        (projectId && error ? (
          <p className="rounded-lg bg-danger-subtle px-3.5 py-2.5 text-13 text-danger-primary">
            读取这个项目的权限失败，下面仍按「全部可见项目」口径显示
          </p>
        ) : (
          <ProjectSummary permissions={projectPermissions} visibleProjectCount={data.visibility.projects.total} />
        ))}

      <div className={cn("transition-opacity duration-200", isSwitching && "pointer-events-none opacity-50")}>
        <PermissionGroupsReadonly
          key={readonlyKey}
          scope={activeScope}
          grants={activeGrants}
          query={query}
          onlyGranted={onlyGranted}
          showGrantTags={isProjectScope && Boolean(projectPermissions.project)}
        />
      </div>
    </section>
  );
}
