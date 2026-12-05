import type { ReactNode } from "react";
import { observer } from "mobx-react";
import { useParams, usePathname, useSearchParams } from "next/navigation";
import { PROJECT_SETTINGS_EDIT_PERMISSION_KEY } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TDevModeFeatureKey } from "@plane/types";
import { isProjectFeatureEnabled } from "@plane/utils";
import { DetailedEmptyState } from "@/components/empty-state/detailed-empty-state-root";
import { buildProjectSettingsPath, getPathWithSearch } from "@/components/settings/project/navigation";
import { useProject } from "@/hooks/store/use-project";
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";

type TGatedFeature = Extract<
  TDevModeFeatureKey,
  "cycle_view" | "release_view" | "issue_views_view" | "page_view" | "review_view"
>;

/** 未启用时的说明与「管理功能」要去的设置页；迭代、视图、笔记沿用列表页已有的文案 */
const FEATURE_COPY: Record<TGatedFeature, { i18nKey?: string; title?: string; description?: string; settingsPath: string }> =
  {
    cycle_view: { i18nKey: "disabled_project.empty_state.cycle", settingsPath: "/features/cycles" },
    issue_views_view: { i18nKey: "disabled_project.empty_state.view", settingsPath: "/features/views" },
    page_view: { i18nKey: "disabled_project.empty_state.page", settingsPath: "/features/pages" },
    release_view: {
      title: "此项目未启用发布功能。",
      description: "从项目设置启用发布功能后即可使用。",
      settingsPath: "/features/releases",
    },
    review_view: {
      title: "此项目未启用评审功能。",
      description: "从项目设置启用评审功能后即可使用。",
      settingsPath: "/features/reviews",
    },
  };

type Props = {
  featureKey: TGatedFeature;
  children: ReactNode;
};

/**
 * 功能页的路由拦截：项目没启用这个功能（模式位 AND 项目位）时不渲染页面内容，改出「未启用」说明。
 * 子菜单已经不给入口，这里兜的是直接输网址、旧链接、通知跳转。项目信息没到之前照常渲染，免得先闪一下说明。
 */
export const ProjectFeatureGate = observer(function ProjectFeatureGate({ featureKey, children }: Props) {
  const { workspaceSlug, projectId } = useParams();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useAppRouter();
  const { t } = useTranslation();
  const { getProjectById } = useProject();
  const { allowProjectPermissionKeys } = useUserPermissions();

  const project = getProjectById(projectId?.toString());
  if (!workspaceSlug || !projectId || !project || isProjectFeatureEnabled(project, featureKey)) return <>{children}</>;

  const copy = FEATURE_COPY[featureKey];
  const canManageFeatures = allowProjectPermissionKeys(
    [PROJECT_SETTINGS_EDIT_PERMISSION_KEY],
    workspaceSlug.toString(),
    projectId.toString()
  );

  return (
    <div className="flex h-full w-full items-center justify-center">
      <DetailedEmptyState
        title={copy.i18nKey ? t(`${copy.i18nKey}.title`) : (copy.title ?? "")}
        description={copy.i18nKey ? t(`${copy.i18nKey}.description`) : copy.description}
        primaryButton={{
          text: t("disabled_project.empty_state.cycle.primary_button.text"),
          onClick: () => {
            router.push(
              buildProjectSettingsPath({
                workspaceSlug: workspaceSlug.toString(),
                projectId: projectId.toString(),
                settingsPath: copy.settingsPath,
                currentPath: getPathWithSearch(pathname, searchParams),
              })
            );
          },
          disabled: !canManageFeatures,
        }}
      />
    </div>
  );
});
