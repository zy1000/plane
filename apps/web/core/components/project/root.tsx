/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
import { observer } from "mobx-react";
import { useParams, usePathname } from "next/navigation";
// plane imports
import { PROJECT_TRACKER_ELEMENTS, WORKSPACE_PROJECT_CREATE_PERMISSION_KEY } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { Tooltip } from "@plane/propel/tooltip";
// components
import { PageHead } from "@/components/core/page-title";
import { FiltersRow } from "@/components/rich-filters/filters-row";
import { ViewTabsRoot } from "@/components/views/in-page";
// hooks
import { useCommandPalette } from "@/hooks/store/use-command-palette";
import { useProject } from "@/hooks/store/use-project";
import { useProjectFilter } from "@/hooks/store/use-project-filter";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserPermissions } from "@/hooks/store/user";
// local imports
import { ProjectCardList } from "./card-list";
import { useProjectListFiltering } from "./filters/use-project-list-filtering";
import { ProjectListHeaderActions } from "./header-actions";
import { ProjectSearch } from "./search-projects";
import { ProjectTableList } from "./table-list";
import { useProjectListViews } from "./views/use-project-list-views";

const ProjectListToolbar = observer(function ProjectListToolbar() {
  const { t } = useTranslation();
  const { toggleCreateProjectModal } = useCommandPalette();
  const { allowWorkspacePermissionKeys } = useUserPermissions();
  const isAuthorizedUser = allowWorkspacePermissionKeys([WORKSPACE_PROJECT_CREATE_PERMISSION_KEY]);

  return (
    <div className="flex items-center gap-2">
      <ProjectSearch />
      <div className="hidden items-center gap-2 md:flex">
        <ProjectListHeaderActions />
      </div>
      <Tooltip
        disabled={isAuthorizedUser}
        tooltipContent={!isAuthorizedUser ? t("workspace_projects.error.permission") : null}
        position="bottom"
      >
        <span className="inline-flex" tabIndex={isAuthorizedUser ? undefined : 0}>
          <Button
            variant="primary"
            size="lg"
            onClick={() => toggleCreateProjectModal(true)}
            disabled={!isAuthorizedUser}
            data-ph-element={PROJECT_TRACKER_ELEMENTS.CREATE_HEADER_BUTTON}
          >
            <span className="hidden sm:inline-block">{t("workspace_projects.create.label")}</span>
            <span className="inline-block sm:hidden">{t("workspace_projects.label", { count: 1 })}</span>
          </Button>
        </span>
      </Tooltip>
    </div>
  );
});

export const ProjectRoot = observer(function ProjectRoot() {
  const { currentWorkspace } = useWorkspace();
  const { workspaceSlug } = useParams();
  const pathname = usePathname();
  const { t } = useTranslation();
  const workspaceSlugString = workspaceSlug?.toString();
  // store
  const { totalProjectIds, workspaceProjectIds, filteredProjectIds } = useProject();
  const { updateDisplayFilters, viewMode } = useProjectFilter();
  const { lookups, filter } = useProjectListFiltering(workspaceSlugString);
  const { currentViewSnapshot, applyViewSnapshot, getProjectViewSummary } = useProjectListViews(
    workspaceSlugString,
    filter
  );
  // derived values
  const pageTitle = currentWorkspace?.name
    ? `${currentWorkspace?.name} - ${t("workspace_projects.label", { count: 2 })}`
    : undefined;

  const isArchived = pathname.includes("/archives");

  useEffect(() => {
    if (!workspaceSlug) return;
    if (isArchived) {
      updateDisplayFilters(workspaceSlug.toString(), { archived_projects: true, show_archived_projects: false });
    } else {
      updateDisplayFilters(workspaceSlug.toString(), { archived_projects: false });
    }
  }, [isArchived, updateDisplayFilters, workspaceSlug]);

  const [renderedViewMode, setRenderedViewMode] = useState(viewMode);
  const [viewOpacity, setViewOpacity] = useState<0 | 100>(100);

  useEffect(() => {
    if (viewMode === renderedViewMode) return;
    setViewOpacity(0);
    const timeoutId = window.setTimeout(() => {
      setRenderedViewMode(viewMode);
      window.setTimeout(() => setViewOpacity(100), 20);
    }, 150);
    return () => window.clearTimeout(timeoutId);
  }, [renderedViewMode, viewMode]);

  return (
    <>
      <PageHead title={pageTitle} />
      <div className="flex h-full w-full flex-col">
        {!isArchived && workspaceSlugString && (
          <ViewTabsRoot
            workspaceSlug={workspaceSlugString}
            scope="projects"
            allLabel={t("workspace_projects.nav.all")}
            allCount={workspaceProjectIds?.length}
            current={currentViewSnapshot}
            apply={applyViewSnapshot}
            applyOnMount
            ready={!!filter}
            getSummary={getProjectViewSummary}
            trailing={<ProjectListToolbar />}
          />
        )}
        {filter && (
          <FiltersRow
            filter={filter}
            summary={t("workspace_projects.filters.summary", {
              filtered: filteredProjectIds?.length ?? 0,
              total: totalProjectIds?.length ?? 0,
            })}
          />
        )}
        <div
          className={`flex-1 min-h-0 overflow-hidden transition-opacity duration-150 ease-linear ${
            viewOpacity === 0 ? "opacity-0" : "opacity-100"
          }`}
        >
          {renderedViewMode === "list" ? <ProjectTableList lookups={lookups} /> : <ProjectCardList />}
        </div>
      </div>
    </>
  );
});
