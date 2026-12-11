import { useCallback, useEffect, useMemo, useState } from "react";
import { observer } from "mobx-react";
import { useParams } from "next/navigation";
import { PERMISSION_KEYS } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { EIssueLayoutTypes, EIssuesStoreType } from "@plane/types";
import { HeaderFilters } from "@/components/issues/filters";
import { HeaderMoreMenu } from "@/components/issues/header-more-menu";
import { IssueExportModal } from "@/components/issues/export/export-modal";
import { stringifyAppliedFilters } from "@/components/issues/export/utils";
import { BugIssueModal } from "@/components/issues/issue-modal/bug-modal";
import { WorkflowApprovalModal } from "@/components/issues/workflow-approval-modal";
import { WorkflowFlowchartModal } from "@/components/issues/workflow-flowchart-modal";
import { PROJECT_DEFECTS_REFRESH_EVENT, useProjectDefects } from "@/hooks/store/use-project-defects";
import { useIssues } from "@/hooks/store/use-issues";
import { useProject } from "@/hooks/store/use-project";
import { useProjectWorkflowFlowchart } from "@/hooks/store/use-project-workflow-flowchart";
import { useUserPermissions } from "@/hooks/store/user";
import { useWorkflowApprovals } from "@/hooks/store/use-workflow-approvals";
import { useMultipleSelectStore } from "@/hooks/store/use-multiple-select-store";
import { DefectAnalysisModal } from "./defect-analysis-modal";
import { PROJECT_DEFECT_FILTER_TOGGLE_EVENT } from "./defect-filter-events";
import { DefectRailGroupByOption } from "./defect-rail-group-by-option";

/**
 * 缺陷页的工具栏：搜索 / 布局 / 筛选 / 显示 · 审批 · 新增缺陷 · ⋯。
 * 渲染在视图页签栏右侧（ViewTabsRoot 的 trailing），页头不再单独占一行。
 */
export const ProjectDefectsToolbar = observer(function ProjectDefectsToolbar() {
  const { workspaceSlug, projectId } = useParams();
  const workspaceSlugValue = workspaceSlug?.toString();
  const projectIdValue = projectId?.toString();
  const { t } = useTranslation();
  const { currentProjectDetails } = useProject();
  const { allowProjectPermissionKeys, isProjectMember } = useUserPermissions();
  const { issues, issuesFilter } = useIssues(EIssuesStoreType.PROJECT);
  const { selectedEntityIds } = useMultipleSelectStore();
  const [isAnalyticsModalOpen, setIsAnalyticsModalOpen] = useState(false);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isFlowchartModalOpen, setIsFlowchartModalOpen] = useState(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [isApprovalModalOpen, setIsApprovalModalOpen] = useState(false);
  const defects = useProjectDefects(workspaceSlugValue, projectIdValue, { includeList: false });
  const { pendingCount, fetchPendingCount } = useWorkflowApprovals(workspaceSlugValue, projectIdValue);
  const {
    flowcharts,
    hasActiveWorkflow,
    isLoading: isFlowchartLoading,
    fetchFlowchart,
  } = useProjectWorkflowFlowchart(workspaceSlugValue, projectIdValue);

  useEffect(() => {
    if (workspaceSlugValue && projectIdValue) {
      fetchFlowchart();
      fetchPendingCount();
    }
  }, [workspaceSlugValue, projectIdValue, fetchFlowchart, fetchPendingCount]);

  const filteredQueryString = useMemo(() => {
    if (!projectIdValue) return "";
    const applied = issuesFilter?.appliedFilters;
    const base = stringifyAppliedFilters(applied as Record<string, unknown> | undefined);
    return base ? `${base}&scope=defects` : "scope=defects";
  }, [issuesFilter, projectIdValue, issuesFilter?.appliedFilters]);

  const canCreateDefect = allowProjectPermissionKeys(
    [PERMISSION_KEYS.PROJECT_DEFECT_CREATE],
    workspaceSlugValue,
    projectIdValue
  );
  const isMemberOfProject = isProjectMember(workspaceSlugValue, projectIdValue);
  const activeLayout = projectIdValue
    ? issuesFilter?.getIssueFilters(projectIdValue, "defects")?.displayFilters?.layout
    : undefined;
  // 缺陷独立导出权限（project.defect.export）
  const canExportDefects = allowProjectPermissionKeys(
    [PERMISSION_KEYS.PROJECT_DEFECT_EXPORT],
    workspaceSlugValue,
    projectIdValue
  );
  const handleFilterToggle = useCallback(() => {
    if (!projectIdValue) return;
    window.dispatchEvent(
      new CustomEvent(PROJECT_DEFECT_FILTER_TOGGLE_EVENT, {
        detail: { entityId: `${projectIdValue}_defects` },
      })
    );
  }, [projectIdValue]);

  if (!workspaceSlugValue || !projectIdValue) return null;

  return (
    <>
      <div className="hidden items-center gap-2 md:flex">
        <HeaderFilters
          key={`${projectIdValue}_defects`}
          projectId={projectIdValue}
          workspaceSlug={workspaceSlugValue}
          currentProjectDetails={currentProjectDetails}
          scope="defects"
          onFilterToggle={handleFilterToggle}
          displayGroupBySection={
            // 看板的分组方式决定列，保留原样；其余布局的分组方式改为切换左栏
            activeLayout === EIssueLayoutTypes.KANBAN ? undefined : (
              <DefectRailGroupByOption workspaceSlug={workspaceSlugValue} projectId={projectIdValue} />
            )
          }
        />
      </div>
      {isMemberOfProject ? (
        /* 审批常显：有待办时按钮本身就是红字计数，收进菜单就看不见了 */
        <Button variant="secondary" size="lg" className="hidden md:flex" onClick={() => setIsApprovalModalOpen(true)}>
          {pendingCount > 0 ? (
            <span style={{ color: "#f87171" }}>待审批·{pendingCount > 99 ? "99+" : pendingCount}</span>
          ) : (
            "审批"
          )}
        </Button>
      ) : null}
      {canCreateDefect ? (
        <Button variant="primary" size="lg" onClick={() => setIsCreateModalOpen(true)}>
          <span className="hidden sm:inline">新增缺陷</span>
          <span className="sm:hidden">新增</span>
        </Button>
      ) : null}
      <HeaderMoreMenu
        items={[
          {
            key: "analytics",
            label: t("common.analytics"),
            onClick: () => setIsAnalyticsModalOpen(true),
            shouldRender: isMemberOfProject,
          },
          { key: "workflow", label: "工作流", onClick: () => setIsFlowchartModalOpen(true), shouldRender: hasActiveWorkflow },
          { key: "export", label: "导出", onClick: () => setIsExportModalOpen(true), shouldRender: canExportDefects },
        ]}
      />
      <DefectAnalysisModal
        isOpen={isAnalyticsModalOpen}
        onClose={() => setIsAnalyticsModalOpen(false)}
        workspaceSlug={workspaceSlugValue}
        projectId={projectIdValue}
        projectDetails={currentProjectDetails ?? undefined}
      />
      <BugIssueModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        modalTitle="新增缺陷"
        data={{ project_id: projectIdValue }}
        isProjectSelectionDisabled
        allowedProjectIds={[projectIdValue]}
        onSubmit={async () => {
          setIsCreateModalOpen(false);
          // 刷新缺陷列表（MobX defects scope）与顶部指标条统计
          await issues.fetchIssuesWithExistingPagination(workspaceSlugValue, projectIdValue, "mutation", "defects");
          defects.refetch();
          window.dispatchEvent(new Event(PROJECT_DEFECTS_REFRESH_EVENT));
        }}
      />
      {isFlowchartModalOpen ? (
        <WorkflowFlowchartModal
          isOpen={isFlowchartModalOpen}
          onClose={() => setIsFlowchartModalOpen(false)}
          flowcharts={flowcharts}
          isLoading={isFlowchartLoading}
        />
      ) : null}
      {isApprovalModalOpen ? (
        <WorkflowApprovalModal
          isOpen={isApprovalModalOpen}
          onClose={() => {
            setIsApprovalModalOpen(false);
            fetchPendingCount();
          }}
          workspaceSlug={workspaceSlugValue}
          projectId={projectIdValue}
        />
      ) : null}
      <IssueExportModal
        open={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        workspaceSlug={workspaceSlugValue}
        projectId={projectIdValue}
        selectedIds={selectedEntityIds}
        filteredQueryString={filteredQueryString}
      />
    </>
  );
});
