/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { EProjectFeatureKey } from "@plane/constants";
import { CycleIcon, IntakeIcon, ModuleIcon, PageIcon, ViewsIcon, WorkItemsIcon } from "@plane/propel/icons";
import type { IPartialProject } from "@plane/types";
import { Rocket } from "lucide-react";
// components
import { isProjectFeatureEnabled } from "@plane/utils";
import type { TNavigationItem } from "@/components/workspace/sidebar/project-navigation";

export const getProjectFeatureNavigation = (
  workspaceSlug: string,
  projectId: string,
  project: IPartialProject
): TNavigationItem[] => [
  {
    i18n_key: "sidebar.work_items",
    key: EProjectFeatureKey.WORK_ITEMS,
    name: "Work items",
    href: `/${workspaceSlug}/projects/${projectId}/issues`,
    icon: WorkItemsIcon,
    shouldRender: true,
    sortOrder: 1,
  },
  {
    i18n_key: "sidebar.cycles",
    key: EProjectFeatureKey.CYCLES,
    name: "Sprints",
    href: `/${workspaceSlug}/projects/${projectId}/cycles`,
    icon: CycleIcon,
    shouldRender: isProjectFeatureEnabled(project, "cycle_view"),
    sortOrder: 3,
  },
  {
    i18n_key: "sidebar.modules",
    key: EProjectFeatureKey.MODULES,
    name: "Modules",
    href: `/${workspaceSlug}/projects/${projectId}/modules`,
    icon: ModuleIcon,
    shouldRender: isProjectFeatureEnabled(project, "module_view"),
    sortOrder: 2,
  },
  {
    i18n_key: "sidebar.releases",
    key: "releases" as EProjectFeatureKey,
    name: "Releases",
    href: `/${workspaceSlug}/projects/${projectId}/releases`,
    icon: Rocket,
    shouldRender: isProjectFeatureEnabled(project, "release_view"),
    sortOrder: 3.5,
  },
  {
    i18n_key: "sidebar.views",
    key: EProjectFeatureKey.VIEWS,
    name: "Views",
    href: `/${workspaceSlug}/projects/${projectId}/views`,
    icon: ViewsIcon,
    shouldRender: isProjectFeatureEnabled(project, "issue_views_view"),
    sortOrder: 4,
  },
  {
    i18n_key: "sidebar.pages",
    key: EProjectFeatureKey.PAGES,
    name: "Pages",
    href: `/${workspaceSlug}/projects/${projectId}/pages`,
    icon: PageIcon,
    shouldRender: isProjectFeatureEnabled(project, "page_view"),
    sortOrder: 5,
  },
  {
    i18n_key: "sidebar.intake",
    key: EProjectFeatureKey.INTAKE,
    name: "Intake",
    href: `/${workspaceSlug}/projects/${projectId}/intake`,
    icon: IntakeIcon,
    shouldRender: isProjectFeatureEnabled(project, "intake_view"),
    sortOrder: 6,
  },
];
