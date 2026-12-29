import type { ReactNode } from "react";
import { observer } from "mobx-react";
import useSWR from "swr";
import { ProjectTopNavigation } from "@/components/navigation/project-top-navigation";
import { ProjectFeatureGate } from "@/components/project/feature-gate";
import { WORKSPACE_PROJECTS_ROLES_INFORMATION } from "@/constants/fetch-keys";
import { useUserPermissions } from "@/hooks/store/user";
import { ProjectAuthWrapper } from "@/layouts/auth-layout/project-wrapper";

/**
 * 阶段评审 / 评审裁剪独立详情页的条件外壳：
 * - 当前用户有权访问该项目（项目成员 / 白名单访客 / 直通管理员）：原样渲染完整项目顶栏、
 *   ProjectAuthWrapper 与 ProjectFeatureGate；
 * - 否则（非项目成员且不在项目白名单内的审核人 / 签批人直达）：跳过项目外壳与预热请求，
 *   由后端对象级鉴权控制单条评审 / 裁剪表的查看与审签权限，严守项目数据隔离。
 */
export const ReviewDirectAccessShell = observer(function ReviewDirectAccessShell({
  workspaceSlug,
  projectId,
  children,
}: {
  workspaceSlug: string;
  projectId: string;
  children: ReactNode;
}) {
  const { workspaceProjectsPermissions, isProjectMember, fetchUserProjectPermissions } = useUserPermissions();

  const projectPermissionsLoaded = Boolean(workspaceSlug && workspaceProjectsPermissions[workspaceSlug] !== undefined);

  // 与 WorkspaceAuthWrapper 共用同一 SWR key 去重；无 workspace.project.view 权限的真项目成员
  // 在 WorkspaceAuthWrapper 中不会预拉该表，此处补拉一次以准确识别项目访问权与管理权限
  const { error: projectPermissionsError } = useSWR(
    workspaceSlug && !projectPermissionsLoaded ? WORKSPACE_PROJECTS_ROLES_INFORMATION(workspaceSlug) : null,
    workspaceSlug ? () => fetchUserProjectPermissions(workspaceSlug) : null,
    { revalidateIfStale: false, revalidateOnFocus: false, shouldRetryOnError: false }
  );

  if (workspaceSlug && !projectPermissionsLoaded && !projectPermissionsError) {
    return null;
  }

  const hasProjectAccess = Boolean(isProjectMember(workspaceSlug, projectId));
  if (hasProjectAccess) {
    return (
      <>
        <ProjectTopNavigation workspaceSlug={workspaceSlug} projectId={projectId} />
        <ProjectAuthWrapper workspaceSlug={workspaceSlug} projectId={projectId}>
          <ProjectFeatureGate featureKey="review_view">{children}</ProjectFeatureGate>
        </ProjectAuthWrapper>
      </>
    );
  }

  return <>{children}</>;
});
