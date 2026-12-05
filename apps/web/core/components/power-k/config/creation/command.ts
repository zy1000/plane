/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { FileText, FolderPlus, Layers, SquarePlus } from "lucide-react";
// plane imports
import {
  PROJECT_MEMBER_ACCESS,
  PROJECT_MODULES_CREATE_PERMISSION_KEY,
  PROJECT_NOTES_CREATE_PERMISSION_KEY,
  PROJECT_SPRINTS_CREATE_PERMISSION_KEY,
  WORKSPACE_PROJECT_CREATE_PERMISSION_KEY,
} from "@plane/constants";
import { ContrastIcon, DiceIcon, LayersIcon } from "@plane/propel/icons";
// components
import { isProjectFeatureEnabled } from "@plane/utils";
import type { TPowerKCommandConfig, TPowerKContext } from "@/components/power-k/core/types";
// hooks
import { useCommandPalette } from "@/hooks/store/use-command-palette";
import { useProject } from "@/hooks/store/use-project";
import { useUser } from "@/hooks/store/user";
import { useInstance } from "@/hooks/store/use-instance";

export type TPowerKCreationCommandKeys =
  | "create_work_item"
  | "create_page"
  | "create_view"
  | "create_cycle"
  | "create_module"
  | "create_project"
  | "create_workspace";

/**
 * Creation commands - Create any entity in the app
 */
export const usePowerKCreationCommandsRecord = (): Record<TPowerKCreationCommandKeys, TPowerKCommandConfig> => {
  // store
  const { config } = useInstance();
  const {
    canPerformAnyCreateAction,
    permission: { allowProjectPermissionKeys, allowWorkspacePermissionKeys },
  } = useUser();
  const { workspaceProjectIds, getPartialProjectById } = useProject();
  const {
    toggleCreateIssueModal,
    toggleCreateProjectModal,
    toggleCreateCycleModal,
    toggleCreateModuleModal,
    toggleCreateViewModal,
    toggleCreatePageModal,
  } = useCommandPalette();
  // derived values
  const canCreateWorkItem = canPerformAnyCreateAction && workspaceProjectIds && workspaceProjectIds.length > 0;
  const canCreateProject = allowWorkspacePermissionKeys([WORKSPACE_PROJECT_CREATE_PERMISSION_KEY]);
  const hasProjectPermission = (ctx: TPowerKContext, permissionKey: string) =>
    allowProjectPermissionKeys([permissionKey], ctx.params.workspaceSlug?.toString(), ctx.params.projectId?.toString());
  const canCreatePage = (ctx: TPowerKContext) => hasProjectPermission(ctx, PROJECT_NOTES_CREATE_PERMISSION_KEY);
  // 新建的是个人视图，项目成员就行（公开要 project.view.manage，在弹窗里再选）
  const canCreateView = (ctx: TPowerKContext) => hasProjectPermission(ctx, PROJECT_MEMBER_ACCESS);
  const canCreateCycle = (ctx: TPowerKContext) => hasProjectPermission(ctx, PROJECT_SPRINTS_CREATE_PERMISSION_KEY);
  const canCreateModule = (ctx: TPowerKContext) => hasProjectPermission(ctx, PROJECT_MODULES_CREATE_PERMISSION_KEY);
  const isWorkspaceCreationDisabled = config?.is_workspace_creation_disabled ?? false;

  const getProjectDetails = (ctx: TPowerKContext) =>
    ctx.params.projectId ? getPartialProjectById(ctx.params.projectId.toString()) : undefined;

  return {
    create_work_item: {
      id: "create_work_item",
      type: "action",
      group: "create",
      i18n_title: "power_k.creation_actions.create_work_item",
      icon: LayersIcon,
      keySequence: "ni",
      action: () => toggleCreateIssueModal(true),
      isEnabled: () => Boolean(canCreateWorkItem),
      isVisible: () => Boolean(canCreateWorkItem),
      closeOnSelect: true,
    },
    create_page: {
      id: "create_page",
      type: "action",
      group: "create",
      i18n_title: "power_k.creation_actions.create_page",
      icon: FileText,
      keySequence: "nd",
      action: () => toggleCreatePageModal({ isOpen: true }),
      isEnabled: (ctx) => Boolean(isProjectFeatureEnabled(getProjectDetails(ctx), "page_view") && canCreatePage(ctx)),
      isVisible: (ctx) => Boolean(ctx.params.projectId && isProjectFeatureEnabled(getProjectDetails(ctx), "page_view") && canCreatePage(ctx)),
      closeOnSelect: true,
    },
    create_view: {
      id: "create_view",
      type: "action",
      group: "create",
      i18n_title: "power_k.creation_actions.create_view",
      icon: Layers,
      keySequence: "nv",
      action: () => toggleCreateViewModal(true),
      isEnabled: (ctx) => Boolean(isProjectFeatureEnabled(getProjectDetails(ctx), "issue_views_view") && canCreateView(ctx)),
      isVisible: (ctx) => Boolean(ctx.params.projectId && isProjectFeatureEnabled(getProjectDetails(ctx), "issue_views_view") && canCreateView(ctx)),
      closeOnSelect: true,
    },
    create_cycle: {
      id: "create_cycle",
      type: "action",
      group: "create",
      i18n_title: "power_k.creation_actions.create_cycle",
      icon: ContrastIcon,
      keySequence: "nc",
      action: () => toggleCreateCycleModal(true),
      isEnabled: (ctx) => Boolean(isProjectFeatureEnabled(getProjectDetails(ctx), "cycle_view") && canCreateCycle(ctx)),
      isVisible: (ctx) => Boolean(ctx.params.projectId && isProjectFeatureEnabled(getProjectDetails(ctx), "cycle_view") && canCreateCycle(ctx)),
      closeOnSelect: true,
    },
    create_module: {
      id: "create_module",
      type: "action",
      group: "create",
      i18n_title: "power_k.creation_actions.create_module",
      icon: DiceIcon,
      keySequence: "nm",
      action: () => toggleCreateModuleModal(true),
      isEnabled: (ctx) => Boolean(isProjectFeatureEnabled(getProjectDetails(ctx), "module_view") && canCreateModule(ctx)),
      isVisible: (ctx) => Boolean(ctx.params.projectId && isProjectFeatureEnabled(getProjectDetails(ctx), "module_view") && canCreateModule(ctx)),
      closeOnSelect: true,
    },
    create_project: {
      id: "create_project",
      type: "action",
      group: "create",
      i18n_title: "power_k.creation_actions.create_project",
      icon: FolderPlus,
      keySequence: "np",
      action: () => toggleCreateProjectModal(true),
      isEnabled: () => Boolean(canCreateProject),
      isVisible: () => Boolean(canCreateProject),
      closeOnSelect: true,
    },
    create_workspace: {
      id: "create_workspace",
      type: "action",
      group: "create",
      i18n_title: "power_k.creation_actions.create_workspace",
      icon: SquarePlus,
      action: (ctx) => ctx.router.push("/create-workspace"),
      isEnabled: () => Boolean(!isWorkspaceCreationDisabled),
      isVisible: () => Boolean(!isWorkspaceCreationDisabled),
      closeOnSelect: true,
    },
  };
};
