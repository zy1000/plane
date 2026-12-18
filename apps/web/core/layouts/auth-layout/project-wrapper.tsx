/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { useEffect } from "react";
import { observer } from "mobx-react";
import useSWR from "swr";
// plane imports
import { GANTT_TIMELINE_TYPE } from "@plane/types";
// components
import { ProjectAccessRestriction } from "@/components/auth-screens/project/project-access-restriction";
import {
  PROJECT_DETAILS,
  PROJECT_ME_INFORMATION,
  PROJECT_LABELS,
  PROJECT_MEMBERS,
  PROJECT_MEMBER_PREFERENCES,
  PROJECT_STATES,
  PROJECT_ESTIMATES,
  PROJECT_ALL_CYCLES,
  PROJECT_MODULES,
  PROJECT_RELEASES,
  PROJECT_VIEWS,
  PROJECT_INTAKE_STATE,
} from "@/constants/fetch-keys";
// hooks
import { useProjectEstimates } from "@/hooks/store/estimates";
import { useCycle } from "@/hooks/store/use-cycle";
import { useLabel } from "@/hooks/store/use-label";
import { useMember } from "@/hooks/store/use-member";
import { useModule } from "@/hooks/store/use-module";
import { useProject } from "@/hooks/store/use-project";
import { useRelease } from "@/hooks/store/use-release";
import { useProjectProduct } from "@/hooks/store/use-project-product";
import { useProjectStage } from "@/hooks/store/use-project-stage";
import { useProjectState } from "@/hooks/store/use-project-state";
import { useProjectView } from "@/hooks/store/use-project-view";
import { useUser, useUserPermissions } from "@/hooks/store/user";
import { useTimeLineChart } from "@/hooks/use-timeline-chart";

interface IProjectAuthWrapper {
  workspaceSlug: string;
  projectId: string;
  children: ReactNode;
  isLoading?: boolean;
}

export const ProjectAuthWrapper = observer(function ProjectAuthWrapper(props: IProjectAuthWrapper) {
  const { workspaceSlug, projectId, children, isLoading: isParentLoading = false } = props;
  // store hooks
  const { fetchUserProjectInfo, isProjectMember } = useUserPermissions();
  const { fetchProjectDetails } = useProject();
  const { fetchAllCycles } = useCycle();
  const { fetchModulesSlim, fetchModules } = useModule();
  const { fetchReleases } = useRelease();
  const { fetchProjectProductModules } = useProjectProduct();
  const { fetchStages: fetchProjectStages } = useProjectStage();
  const { initGantt } = useTimeLineChart(GANTT_TIMELINE_TYPE.MODULE);
  const { fetchViews } = useProjectView();
  const {
    project: { fetchProjectMembers, fetchProjectUserProperties },
  } = useMember();
  const { fetchProjectStates, fetchProjectIntakeState } = useProjectState();
  const { data: currentUserData } = useUser();
  const { fetchProjectLabels } = useLabel();
  const { getProjectEstimates } = useProjectEstimates();
  // derived values
  // 能进 = 成员 / 负责人 / 直通 / 白名单访客（与后端 utils/visibility.py 同口径）
  const hasPermissionToCurrentProject = isProjectMember(workspaceSlug, projectId);
  // 只用来拼 SWR key：能进与否变了就重新拉一遍项目数据
  const currentProjectRole = hasPermissionToCurrentProject;
  // Initialize module timeline chart
  useEffect(() => {
    initGantt();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // fetching project details
  const { isLoading: isProjectDetailsLoading, error: projectDetailsError } = useSWR(
    PROJECT_DETAILS(workspaceSlug, projectId),
    () => fetchProjectDetails(workspaceSlug, projectId)
  );
  // fetching user project member information
  useSWR(PROJECT_ME_INFORMATION(workspaceSlug, projectId), () => fetchUserProjectInfo(workspaceSlug, projectId));
  // fetching project member preferences（确认有项目访问权限后再发，避免冷启动权限未返回时按 false/true 双发整批 11 个请求）
  useSWR(
    hasPermissionToCurrentProject && currentUserData?.id
      ? PROJECT_MEMBER_PREFERENCES(projectId, currentProjectRole)
      : null,
    hasPermissionToCurrentProject && currentUserData?.id
      ? () => fetchProjectUserProperties(workspaceSlug, projectId)
      : null,
    { revalidateIfStale: false, revalidateOnFocus: false }
  );
  // fetching project labels
  useSWR(
    hasPermissionToCurrentProject ? PROJECT_LABELS(projectId, currentProjectRole) : null,
    () => fetchProjectLabels(workspaceSlug, projectId),
    {
      revalidateIfStale: false,
      revalidateOnFocus: false,
    }
  );
  // fetching project members
  useSWR(
    hasPermissionToCurrentProject ? PROJECT_MEMBERS(projectId, currentProjectRole) : null,
    () => fetchProjectMembers(workspaceSlug, projectId),
    {
      revalidateIfStale: false,
      revalidateOnFocus: false,
    }
  );
  // fetching project states
  useSWR(
    hasPermissionToCurrentProject ? PROJECT_STATES(projectId, currentProjectRole) : null,
    () => fetchProjectStates(workspaceSlug, projectId),
    {
      revalidateIfStale: false,
      revalidateOnFocus: false,
    }
  );
  // fetching project intake state
  useSWR(
    hasPermissionToCurrentProject ? PROJECT_INTAKE_STATE(projectId, currentProjectRole) : null,
    () => fetchProjectIntakeState(workspaceSlug, projectId),
    {
      revalidateIfStale: false,
      revalidateOnFocus: false,
    }
  );
  // fetching project estimates
  useSWR(
    hasPermissionToCurrentProject ? PROJECT_ESTIMATES(projectId, currentProjectRole) : null,
    () => getProjectEstimates(workspaceSlug, projectId),
    {
      revalidateIfStale: false,
      revalidateOnFocus: false,
    }
  );
  // fetching project cycles
  useSWR(
    hasPermissionToCurrentProject ? PROJECT_ALL_CYCLES(projectId, currentProjectRole) : null,
    () => fetchAllCycles(workspaceSlug, projectId),
    {
      revalidateIfStale: false,
      revalidateOnFocus: false,
    }
  );
  // fetching project modules
  useSWR(
    hasPermissionToCurrentProject ? PROJECT_MODULES(projectId, currentProjectRole) : null,
    async () => {
      await Promise.all([fetchModulesSlim(workspaceSlug, projectId), fetchModules(workspaceSlug, projectId)]);
    },
    { revalidateIfStale: false, revalidateOnFocus: false }
  );
  // fetching project releases
  useSWR(
    hasPermissionToCurrentProject ? PROJECT_RELEASES(projectId, currentProjectRole) : null,
    async () => {
      await fetchReleases(workspaceSlug, projectId);
    },
    { revalidateIfStale: false, revalidateOnFocus: false }
  );
  // 工作项「产品 / 产品模块」的候选池：分组列 / 筛选项在非 hook 环境读 store，这里预热
  useSWR(
    hasPermissionToCurrentProject && workspaceSlug && projectId
      ? `PROJECT_PRODUCT_POOL_${workspaceSlug}_${projectId}`
      : null,
    async () => {
      await fetchProjectProductModules(workspaceSlug, projectId);
    },
    { revalidateIfStale: false, revalidateOnFocus: false }
  );
  // 迭代 / 工作项「阶段」的候选池：分组列 / 筛选项在非 hook 环境读 store，这里预热
  useSWR(
    hasPermissionToCurrentProject && workspaceSlug && projectId
      ? `PROJECT_STAGE_POOL_${workspaceSlug}_${projectId}`
      : null,
    async () => {
      await fetchProjectStages(workspaceSlug, projectId);
    },
    { revalidateIfStale: false, revalidateOnFocus: false }
  );
  // fetching project views
  useSWR(
    hasPermissionToCurrentProject ? PROJECT_VIEWS(projectId, currentProjectRole) : null,
    () => fetchViews(workspaceSlug, projectId),
    {
      revalidateIfStale: false,
      revalidateOnFocus: false,
    }
  );

  const isProjectLoading = (isParentLoading || isProjectDetailsLoading) && !projectDetailsError;

  if (isProjectLoading) return null;

  if (!isProjectLoading && hasPermissionToCurrentProject === false) {
    return (
      <ProjectAccessRestriction errorStatusCode={projectDetailsError?.status} />
    );
  }

  return <>{children}</>;
});
