"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
import { useParams, usePathname, useSearchParams } from "next/navigation";
import { Pagination } from "antd";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import {
  PERMISSION_KEYS,
  PROJECT_PUBLISH_CREATE_PERMISSION_KEY,
  PROJECT_PUBLISH_VIEW_PERMISSION_KEY,
  PROJECT_TRACKER_ELEMENTS,
  WORKSPACE_PROJECT_CREATE_PERMISSION_KEY,
} from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { EmptyStateDetailed } from "@plane/propel/empty-state";
import { Logo } from "@plane/propel/emoji-icon-picker";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TProject, TProjectDisplayPropertyKey, TProjectOrderByOptions } from "@plane/types";
import { ContentWrapper, ERowVariant } from "@plane/ui";
import { cn, copyUrlToClipboard, renderFormattedPayloadDate } from "@plane/utils";
import { ColumnResizeHandle, useColumnWidths } from "@/components/common/resizable-table-head";
import { ProjectsLoader } from "@/components/ui/loader/projects-loader";
import { captureClick } from "@/helpers/event-tracker.helper";
import { useCommandPalette } from "@/hooks/store/use-command-palette";
import { useMember } from "@/hooks/store/use-member";
import { useProject } from "@/hooks/store/use-project";
import { useProjectFilter } from "@/hooks/store/use-project-filter";
import { useUserPermissions } from "@/hooks/store/user";
import { PublishProjectModal } from "@/components/project/publish-project/modal";
import { ArchiveRestoreProjectModal } from "@/components/project/archive-restore-modal";
import { CloseProjectModal, ReopenProjectModal } from "@/components/project/close-project-modal";
import { buildProjectSettingsPath, getPathWithSearch } from "@/components/settings/project/navigation";
import { parseOrderBy, toOrderBy } from "./display/display-dropdown";
import { projectConditionsNeedDetails } from "./filters/match-project";
import type { TProjectListLookups } from "./filters/use-project-list-lookups";
import { useProjectListLookups } from "./filters/use-project-list-lookups";
import type { TProjectTableContext } from "./table/columns";
import {
  ACTIONS_COLUMN_WIDTH,
  NAME_COLUMN_MIN_WIDTH,
  PROJECT_COLUMN_MIN_WIDTH,
  PROJECT_DEFAULT_WIDTHS,
  PROJECT_NAME_KEY,
  TABLE_HEADER_CELL_CLASS,
  isProjectClosed,
  renderProjectCell,
  splitVisibleProjectColumns,
} from "./table/columns";
import { ProjectRowActions } from "./table/row-actions";

type Props = {
  totalProjectIds?: string[];
  filteredProjectIds?: string[];
  /** 页面根已经拉过字典时传进来，省一次请求；不传就自己拉 */
  lookups?: TProjectListLookups;
};

type TSortKey = "name" | "created_at" | "start_date" | "end_date" | "members_length";

/** 表头点一个新列时的默认方向；再点一次翻转 */
const DEFAULT_SORT_DIRECTION: Record<TSortKey, "asc" | "desc"> = {
  name: "asc",
  created_at: "desc",
  start_date: "asc",
  end_date: "asc",
  members_length: "desc",
};

const HEADER_CELL_CLASS = TABLE_HEADER_CELL_CLASS;
/** 列之间的竖线（表头 + 表体，同产品列表），操作列在最右不画 */
const COL_DIVIDER = "border-r border-subtle";
/** 左固定列：横向滚动时 border 不跟着 sticky 走，改用内阴影画在单元格自身（窄屏未 sticky 时同样生效） */
const STICKY_COL_DIVIDER = "shadow-[inset_-1px_0_0_var(--border-subtle)]";
/** 桌面宽屏下将研发项目编号、项目代号与项目名称列一并左固定；relative 兜底窄屏非 sticky 时的拖宽热区定位 */
const STICKY_LEFT_CELL_CLASS = "relative xl:sticky z-[1]";
/** 非固定列的可拖宽表头格 */
const RESIZABLE_TH_CLASS = `${HEADER_CELL_CLASS} ${COL_DIVIDER} group/header relative truncate`;
/** 研发项目编号、项目代号与固定项目名称列一并支持整格点击进入项目概览 */
const NAVIGABLE_PROJECT_COLUMN_KEYS = new Set<TProjectDisplayPropertyKey>(["rd_project_no", "code"]);

export const ProjectTableList = observer(function ProjectTableList(props: Props) {
  const { totalProjectIds: totalProjectIdsProps, filteredProjectIds: filteredProjectIdsProps, lookups: lookupsProps } = props;
  const { workspaceSlug } = useParams();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const workspaceSlugString = workspaceSlug?.toString();
  const { t } = useTranslation();

  const { toggleCreateProjectModal } = useCommandPalette();
  const {
    loader,
    fetchStatus,
    totalProjectIds: storeTotalProjectIds,
    filteredProjectIds: storeFilteredProjectIds,
    getProjectById,
    addProjectToFavorites,
    removeProjectFromFavorites,
  } = useProject();
  const { currentWorkspaceDisplayFilters, currentWorkspaceDisplayProperties, updateDisplayFilters, getRichFilter } =
    useProjectFilter();
  const { allowWorkspacePermissionKeys, allowProjectPermissionKeys } = useUserPermissions();
  const { getUserDetails } = useMember();
  const ownLookups = useProjectListLookups(lookupsProps ? undefined : workspaceSlugString);
  const lookups = lookupsProps ?? ownLookups;

  const totalProjectIds = totalProjectIdsProps ?? storeTotalProjectIds;
  const filteredProjectIds = filteredProjectIdsProps ?? storeFilteredProjectIds;
  const richFilter = workspaceSlugString ? getRichFilter(workspaceSlugString) : undefined;
  const hasActiveFilters = richFilter?.hasActiveFilters ?? false;

  const canPerformEmptyStateActions = allowWorkspacePermissionKeys(
    [WORKSPACE_PROJECT_CREATE_PERMISSION_KEY],
    workspaceSlugString
  );
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [publishProjectId, setPublishProjectId] = useState<string | null>(null);
  const [archiveProjectId, setArchiveProjectId] = useState<string | null>(null);
  const [restoreProjectId, setRestoreProjectId] = useState<string | null>(null);
  const [closeProjectId, setCloseProjectId] = useState<string | null>(null);
  const [reopenProjectId, setReopenProjectId] = useState<string | null>(null);

  const { key: sortKey, direction: sortDirection } = parseOrderBy(currentWorkspaceDisplayFilters?.order_by);

  useEffect(() => {
    setCurrentPage(1);
  }, [filteredProjectIds?.length, sortKey, sortDirection]);

  // 排序已由 store 的 orderProjects 做完，这里只按 id 取出来
  const projects = useMemo(() => {
    if (!filteredProjectIds) return [];
    return filteredProjectIds.map((id) => getProjectById(id)).filter((p): p is TProject => !!p);
  }, [filteredProjectIds, getProjectById]);

  const { visibleColumns, leadingColumns, trailingColumns } = useMemo(
    () => splitVisibleProjectColumns(currentWorkspaceDisplayProperties),
    [currentWorkspaceDisplayProperties]
  );
  const { widthOf, setWidth } = useColumnWidths(
    PROJECT_DEFAULT_WIDTHS,
    workspaceSlugString ? `projects-column-widths:v1:${workspaceSlugString}` : undefined
  );
  const { leadingStickyLefts, nameStickyLeft } = useMemo(() => {
    let offset = 0;
    const lefts = leadingColumns.map((column) => {
      const current = offset;
      offset += widthOf(column.key);
      return current;
    });
    return { leadingStickyLefts: lefts, nameStickyLeft: offset };
  }, [leadingColumns, widthOf]);
  const tableMinWidth =
    widthOf(PROJECT_NAME_KEY) +
    visibleColumns.reduce((sum, column) => sum + widthOf(column.key), 0) +
    ACTIONS_COLUMN_WIDTH;

  const cellContext = useMemo<TProjectTableContext>(
    () => ({ lookups, getUserDetails, today: renderFormattedPayloadDate(new Date()) ?? "", t }),
    // t 每次渲染都是新引用（见 use-translation.ts），不放依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lookups, getUserDetails]
  );

  const total = projects.length;
  const currentPath = getPathWithSearch(pathname, searchParams);
  const startIndex = (currentPage - 1) * pageSize;
  const endIndex = Math.min(currentPage * pageSize, total);
  const currentPageProjects = useMemo(
    () => projects.slice(startIndex, startIndex + pageSize),
    [projects, startIndex, pageSize]
  );
  const handlePaginationChange = useCallback((page: number, size: number) => {
    setCurrentPage(page);
    setPageSize(size);
  }, []);

  const handleCopyProjectLink = useCallback(
    async (e: React.MouseEvent<HTMLButtonElement>, projectId: string) => {
      e.preventDefault();
      e.stopPropagation();
      if (!workspaceSlugString) return;

      try {
        await copyUrlToClipboard(`${workspaceSlugString}/projects/${projectId}/issues`);
        setToast({ type: TOAST_TYPE.SUCCESS, title: "链接已复制", message: "项目链接已复制到剪贴板" });
      } catch {
        setToast({ type: TOAST_TYPE.ERROR, title: "复制失败", message: "未能复制链接，请重试" });
      }
    },
    [workspaceSlugString]
  );

  const handleToggleProjectFavorite = useCallback(
    async (e: React.MouseEvent<HTMLButtonElement>, projectId: string) => {
      e.preventDefault();
      e.stopPropagation();
      if (!workspaceSlugString) return;

      const projectDetails = getProjectById(projectId);
      if (!projectDetails) return;

      try {
        if (projectDetails.is_favorite) {
          await removeProjectFromFavorites(workspaceSlugString, projectId);
          setToast({ type: TOAST_TYPE.INFO, title: "已取消收藏" });
        } else {
          await addProjectToFavorites(workspaceSlugString, projectId);
          setToast({ type: TOAST_TYPE.SUCCESS, title: "已收藏" });
        }
      } catch {
        setToast({ type: TOAST_TYPE.ERROR, title: "操作失败", message: "请稍后重试" });
      }
    },
    [addProjectToFavorites, getProjectById, removeProjectFromFavorites, workspaceSlugString]
  );

  const openModal = useCallback(
    (setter: (id: string | null) => void) => (e: React.MouseEvent<HTMLButtonElement>, projectId: string) => {
      e.preventDefault();
      e.stopPropagation();
      setter(projectId);
    },
    []
  );
  const handleOpenPublishModal = useMemo(() => openModal(setPublishProjectId), [openModal]);
  const handleOpenArchiveModal = useMemo(() => openModal(setArchiveProjectId), [openModal]);
  const handleOpenRestoreModal = useMemo(() => openModal(setRestoreProjectId), [openModal]);
  const handleOpenCloseModal = useMemo(() => openModal(setCloseProjectId), [openModal]);
  const handleOpenReopenModal = useMemo(() => openModal(setReopenProjectId), [openModal]);

  const handleSort = useCallback(
    (key: TSortKey) => {
      if (!workspaceSlugString) return;
      const nextDirection = key === sortKey ? (sortDirection === "asc" ? "desc" : "asc") : DEFAULT_SORT_DIRECTION[key];
      updateDisplayFilters(workspaceSlugString, { order_by: toOrderBy(key, nextDirection) as TProjectOrderByOptions });
    },
    [sortDirection, sortKey, updateDisplayFilters, workspaceSlugString]
  );

  const renderSortIcon = useCallback(
    (key: TSortKey) => {
      if (sortKey !== key) return <ArrowUpDown className="h-3 w-3 shrink-0 text-placeholder" />;
      if (sortDirection === "asc") return <ArrowUp className="h-3 w-3 shrink-0 text-primary" />;
      return <ArrowDown className="h-3 w-3 shrink-0 text-primary" />;
    },
    [sortDirection, sortKey]
  );

  const renderSortableHeader = (label: string, key: TSortKey) => (
    <button
      type="button"
      className="inline-flex max-w-full items-center gap-1 transition-colors hover:text-primary"
      onClick={() => handleSort(key)}
    >
      <span className="truncate">{label}</span>
      {renderSortIcon(key)}
    </button>
  );

  // 轻量的 projects 接口就够渲染表格，不必死等更重的 projects/details。
  // 例外：按成员筛选依赖 project.members，只有 details 才返回，否则会先闪一下「无结果」。
  const isMembersFilterApplied = projectConditionsNeedDetails(richFilter?.allConditionsForDisplay ?? []);
  const isProjectDataReady =
    fetchStatus === "complete" || (fetchStatus === "partial" && !isMembersFilterApplied);

  if (!filteredProjectIds || !totalProjectIds || loader === "init-loader" || !isProjectDataReady)
    return <ProjectsLoader />;

  if (totalProjectIds?.length === 0 && !currentWorkspaceDisplayFilters?.archived_projects)
    return (
      <EmptyStateDetailed
        title={t("workspace_projects.empty_state.general.title")}
        description={t("workspace_projects.empty_state.general.description")}
        assetKey="project"
        assetClassName="size-40"
        actions={
          canPerformEmptyStateActions
            ? [
                {
                  label: t("workspace_projects.empty_state.general.primary_button.text"),
                  onClick: () => {
                    toggleCreateProjectModal(true);
                    captureClick({ elementName: PROJECT_TRACKER_ELEMENTS.EMPTY_STATE_CREATE_PROJECT_BUTTON });
                  },
                  variant: "primary",
                },
              ]
            : []
        }
      />
    );

  if (filteredProjectIds.length === 0) {
    const isArchivedEmpty = currentWorkspaceDisplayFilters?.archived_projects && !hasActiveFilters;
    return (
      <EmptyStateDetailed
        title={isArchivedEmpty ? t("workspace_empty_state.projects_archived.title") : t("common_empty_state.search.title")}
        description={
          isArchivedEmpty
            ? t("workspace_empty_state.projects_archived.description")
            : t("common_empty_state.search.description")
        }
        assetKey={isArchivedEmpty ? "archived-work-item" : "search"}
        assetClassName="size-40"
      />
    );
  }

  return (
    <>
      {publishProjectId && (
        <PublishProjectModal isOpen={!!publishProjectId} projectId={publishProjectId} onClose={() => setPublishProjectId(null)} />
      )}
      {archiveProjectId && workspaceSlugString && (
        <ArchiveRestoreProjectModal
          isOpen={!!archiveProjectId}
          projectId={archiveProjectId}
          onClose={() => setArchiveProjectId(null)}
          workspaceSlug={workspaceSlugString}
          archive
        />
      )}
      {restoreProjectId && workspaceSlugString && (
        <ArchiveRestoreProjectModal
          isOpen={!!restoreProjectId}
          projectId={restoreProjectId}
          onClose={() => setRestoreProjectId(null)}
          workspaceSlug={workspaceSlugString}
          archive={false}
        />
      )}
      {closeProjectId && workspaceSlugString && (
        <CloseProjectModal
          isOpen={!!closeProjectId}
          projectId={closeProjectId}
          workspaceSlug={workspaceSlugString}
          lookups={lookups}
          onClose={() => setCloseProjectId(null)}
        />
      )}
      {reopenProjectId && workspaceSlugString && (
        <ReopenProjectModal
          isOpen={!!reopenProjectId}
          projectId={reopenProjectId}
          workspaceSlug={workspaceSlugString}
          onClose={() => setReopenProjectId(null)}
        />
      )}
      <ContentWrapper variant={ERowVariant.HUGGING} className="overflow-hidden">
        <div className="m-0 flex h-full w-full flex-col overflow-hidden rounded border border-subtle bg-surface-1">
          <div className="min-h-0 flex-1 overflow-auto vertical-scrollbar horizontal-scrollbar scrollbar-lg">
            <table className="w-full table-fixed text-13" style={{ minWidth: tableMinWidth }}>
              <colgroup>
                {leadingColumns.map((column) => (
                  <col key={column.key} style={{ width: widthOf(column.key) }} />
                ))}
                <col style={{ width: widthOf(PROJECT_NAME_KEY) }} />
                {trailingColumns.map((column) => (
                  <col key={column.key} style={{ width: widthOf(column.key) }} />
                ))}
                {/* 操作列不定宽：吃掉剩余宽度，拖动左侧任一列边缘才跟手 */}
                <col />
              </colgroup>
              <thead className="sticky top-0 z-[2] border-b border-subtle bg-layer-1">
                <tr>
                  {leadingColumns.map((column, index) => (
                    <th
                      key={column.key}
                      className={cn(
                        HEADER_CELL_CLASS,
                        STICKY_LEFT_CELL_CLASS,
                        STICKY_COL_DIVIDER,
                        "group/header truncate bg-layer-1"
                      )}
                      style={{ left: leadingStickyLefts[index] }}
                    >
                      {column.orderByKey ? renderSortableHeader(t(column.i18n_label), column.orderByKey) : t(column.i18n_label)}
                      <ColumnResizeHandle
                        minWidth={PROJECT_COLUMN_MIN_WIDTH}
                        onResize={(width) => setWidth(column.key, width)}
                      />
                    </th>
                  ))}
                  <th
                    className={cn(
                      HEADER_CELL_CLASS,
                      STICKY_LEFT_CELL_CLASS,
                      STICKY_COL_DIVIDER,
                      "group/header truncate bg-layer-1"
                    )}
                    style={{ left: nameStickyLeft }}
                  >
                    {renderSortableHeader(t("workspace_projects.fields.name"), "name")}
                    <ColumnResizeHandle
                      minWidth={NAME_COLUMN_MIN_WIDTH}
                      onResize={(width) => setWidth(PROJECT_NAME_KEY, width)}
                    />
                  </th>
                  {trailingColumns.map((column) => (
                    <th key={column.key} className={RESIZABLE_TH_CLASS}>
                      {column.orderByKey ? renderSortableHeader(t(column.i18n_label), column.orderByKey) : t(column.i18n_label)}
                      <ColumnResizeHandle
                        minWidth={PROJECT_COLUMN_MIN_WIDTH}
                        onResize={(width) => setWidth(column.key, width)}
                      />
                    </th>
                  ))}
                  <th className={HEADER_CELL_CLASS}>{t("workspace_projects.fields.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {currentPageProjects.map((project) => {
                  const isArchived = !!project.archived_at;
                  // 归档 / 恢复：与后端 ProjectArchiveUnarchiveEndpoint 同一把 key（列表接口带这把 key）
                  const canManageProject = allowProjectPermissionKeys(
                    [PERMISSION_KEYS.PROJECT_SETTINGS_ARCHIVE],
                    workspaceSlugString,
                    project.id
                  );
                  const canPublishProject =
                    allowProjectPermissionKeys(
                      [PROJECT_PUBLISH_VIEW_PERMISSION_KEY, PROJECT_PUBLISH_CREATE_PERMISSION_KEY],
                      workspaceSlugString,
                      project.id
                    ) ||
                    (project.permission_keys ?? []).some(
                      (k) => k === PROJECT_PUBLISH_VIEW_PERMISSION_KEY || k === PROJECT_PUBLISH_CREATE_PERMISSION_KEY
                    );
                  // 关闭 / 重新开启与后端 ProjectCloseReopenEndpoint 同一把 key（项目设置编辑）；
                  // 没进过的项目由 store 退回列表接口带的 key
                  const canCloseProject = allowProjectPermissionKeys(
                    [PERMISSION_KEYS.PROJECT_SETTINGS_ARCHIVE],
                    workspaceSlugString,
                    project.id
                  );
                  const projectSettingsPath = workspaceSlugString
                    ? buildProjectSettingsPath({ workspaceSlug: workspaceSlugString, projectId: project.id, currentPath })
                    : "#";
                  const projectHref = workspaceSlugString ? `/${workspaceSlugString}/projects/${project.id}/overview` : "#";
                  const canNavigateProject = Boolean(workspaceSlugString) && !isArchived;
                  const projectNameContent = (
                    <>
                      {!currentWorkspaceDisplayProperties.rd_project_no && (
                        <div className="grid size-4 flex-shrink-0 place-items-center">
                          <Logo logo={project.logo_props} size={14} />
                        </div>
                      )}
                      <p className="min-w-0 flex-1 truncate text-13 text-primary">{project.name}</p>
                    </>
                  );

                  return (
                    <tr
                      key={project.id}
                      className={cn("group border-b border-subtle hover:bg-layer-1-hover", {
                        "bg-layer-1 opacity-70": isArchived,
                      })}
                    >
                      {leadingColumns.map((column, index) => {
                        const isNavigable = canNavigateProject && NAVIGABLE_PROJECT_COLUMN_KEYS.has(column.key);
                        const cellContent = renderProjectCell(column.key, project, cellContext);
                        return (
                          <td
                            key={column.key}
                            className={cn(
                              STICKY_LEFT_CELL_CLASS,
                              STICKY_COL_DIVIDER,
                              isNavigable ? "h-px p-0" : "truncate px-4 py-3",
                              "group-hover:bg-layer-1-hover",
                              isArchived ? "bg-layer-1" : "bg-surface-1"
                            )}
                            style={{ left: leadingStickyLefts[index] }}
                          >
                            {isNavigable ? (
                              <Link
                                href={projectHref}
                                className="flex h-full w-full min-w-0 items-center overflow-hidden px-4 py-3 text-primary"
                              >
                                <div className="min-w-0 flex-1">{cellContent}</div>
                              </Link>
                            ) : (
                              cellContent
                            )}
                          </td>
                        );
                      })}
                      <td
                        className={cn(
                          STICKY_LEFT_CELL_CLASS,
                          STICKY_COL_DIVIDER,
                          canNavigateProject ? "h-px p-0" : "truncate px-4 py-3",
                          "group-hover:bg-layer-1-hover",
                          isArchived ? "bg-layer-1" : "bg-surface-1"
                        )}
                        style={{ left: nameStickyLeft }}
                      >
                        {canNavigateProject ? (
                          <Link
                            href={projectHref}
                            className="flex h-full w-full min-w-0 select-none items-center gap-1.5 overflow-hidden px-4 py-3 text-left text-primary"
                          >
                            {projectNameContent}
                          </Link>
                        ) : (
                          <div className="flex min-w-0 select-none items-center gap-1.5 text-left text-primary">
                            {projectNameContent}
                          </div>
                        )}
                      </td>
                      {trailingColumns.map((column) => (
                        <td key={column.key} className={cn("truncate px-4 py-3", COL_DIVIDER)}>
                          {renderProjectCell(column.key, project, cellContext)}
                        </td>
                      ))}
                      <td className="px-4 py-3">
                        <ProjectRowActions
                          project={project}
                          isClosed={isProjectClosed(project, cellContext)}
                          canManageProject={canManageProject}
                          canCloseProject={canCloseProject}
                          canPublishProject={canPublishProject}
                          settingsPath={projectSettingsPath}
                          onCopyLink={handleCopyProjectLink}
                          onToggleFavorite={handleToggleProjectFavorite}
                          onPublish={handleOpenPublishModal}
                          onCloseProject={handleOpenCloseModal}
                          onReopenProject={handleOpenReopenModal}
                          onArchive={handleOpenArchiveModal}
                          onRestore={handleOpenRestoreModal}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-shrink-0 items-center justify-between border-t border-subtle bg-surface-1 px-4 py-3">
            <div className="flex items-center gap-4 text-13">
              <span className="text-secondary">{total > 0 ? `第 ${startIndex + 1}-${endIndex} 条，共 ${total} 条` : ""}</span>
            </div>
            <Pagination
              simple
              current={currentPage}
              pageSize={pageSize}
              total={total}
              showSizeChanger
              pageSizeOptions={["10", "20", "50", "100"]}
              onChange={handlePaginationChange}
              onShowSizeChange={handlePaginationChange}
              size="small"
            />
          </div>
        </div>
      </ContentWrapper>
    </>
  );
});
