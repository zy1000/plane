/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { observer } from "mobx-react";
import { PanelLeft } from "lucide-react";
// plane imports
import { WORKSPACE_SETTINGS } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { Breadcrumbs } from "@plane/ui";
import { cn } from "@plane/utils";
// components
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { SettingsPageHeader } from "@/components/settings/page-header";
import { WORKSPACE_SETTINGS_ICONS } from "@/components/settings/workspace/sidebar/item-icon";

export const MembersWorkspaceSettingsHeader = observer(function MembersWorkspaceSettingsHeader(props: {
  /** 左侧部门树收起状态与切换回调 */
  isTreeCollapsed?: boolean;
  onToggleTree?: () => void;
  /** 页头右侧：同步状态、立即同步、添加成员 */
  actions?: ReactNode;
}) {
  const { isTreeCollapsed = false, onToggleTree, actions } = props;
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const settingsDetails = WORKSPACE_SETTINGS.members;
  const Icon = WORKSPACE_SETTINGS_ICONS.members;

  return (
    <SettingsPageHeader
      leftItem={
        <div className="flex items-center gap-2">
          {onToggleTree && (
            <>
              <button
                type="button"
                onClick={onToggleTree}
                title={isTreeCollapsed ? "展开部门树" : "收起部门树"}
                aria-label={isTreeCollapsed ? "展开部门树" : "收起部门树"}
                aria-pressed={!isTreeCollapsed}
                className={cn(
                  "grid size-7 place-items-center rounded-md transition-colors",
                  !isTreeCollapsed
                    ? "bg-layer-1 text-primary hover:bg-layer-1-hover"
                    : "text-secondary hover:bg-layer-transparent-hover hover:text-primary"
                )}
              >
                <PanelLeft className="size-4" />
              </button>
              <span className="h-3.5 border-l border-subtle" aria-hidden />
            </>
          )}
          <Breadcrumbs>
            <Breadcrumbs.Item
              component={
                <BreadcrumbLink
                  label={t(settingsDetails.i18n_label)}
                  icon={<Icon className="size-4 text-tertiary" />}
                />
              }
            />
          </Breadcrumbs>
        </div>
      }
      rightItem={actions ? <div className="flex items-center gap-2.5">{actions}</div> : undefined}
    />
  );
});
