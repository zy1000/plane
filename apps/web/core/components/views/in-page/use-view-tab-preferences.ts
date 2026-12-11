import { useCallback } from "react";
import useSWR from "swr";
import type { TViewScope, TViewTabPreferences } from "@plane/types";
import { WORKSPACE_PROJECT_NAVIGATION_PREFERENCES } from "@/constants/fetch-keys";
import { useMember } from "@/hooks/store/use-member";
import { useWorkspace } from "@/hooks/store/use-workspace";

const EMPTY_IDS: string[] = [];

/** default_view_id 的哨兵值：把「全部」设成默认页签；null / 没有则是没设过默认，进页沿用上次停留的页签 */
export const DEFAULT_VIEW_ALL = "all";

/**
 * 每人每页面的视图页签偏好（默认页签 / 收进「更多」的页签 / 顺序）：
 * - 项目级（传了 projectId）：存在项目用户属性 ProjectUserProperty.preferences.views[scope]
 * - 工作区级（未传 projectId）：存在工作区用户属性 WorkspaceUserProperties.preferences.views[scope]
 */
export const useViewTabPreferences = (workspaceSlug: string, projectId: string | undefined, scope: TViewScope) => {
  const {
    project: { getProjectUserProperties, updateProjectUserProperties },
  } = useMember();
  const {
    getProjectNavigationPreferences,
    fetchProjectNavigationPreferences,
    updateProjectNavigationPreferences,
  } = useWorkspace();

  const isWorkspaceLevel = !projectId;

  useSWR(
    isWorkspaceLevel && workspaceSlug ? WORKSPACE_PROJECT_NAVIGATION_PREFERENCES(workspaceSlug) : null,
    () => fetchProjectNavigationPreferences(workspaceSlug),
    { revalidateIfStale: false, revalidateOnFocus: false }
  );

  const projectUserProperties = projectId ? getProjectUserProperties(projectId) : undefined;
  const workspaceUserProperties = isWorkspaceLevel ? getProjectNavigationPreferences(workspaceSlug) : undefined;

  const preferences = isWorkspaceLevel
    ? workspaceUserProperties?.preferences?.views?.[scope]
    : projectUserProperties?.preferences?.views?.[scope];

  const update = useCallback(
    async (patch: Partial<TViewTabPreferences>) => {
      if (isWorkspaceLevel) {
        const latest = getProjectNavigationPreferences(workspaceSlug);
        if (!latest) return;
        const currentPrefs = latest.preferences ?? {};
        const views = currentPrefs.views ?? {};
        await updateProjectNavigationPreferences(workspaceSlug, {
          preferences: {
            ...currentPrefs,
            views: { ...views, [scope]: { ...(views[scope] ?? {}), ...patch } },
          },
        });
        return;
      }
      const latest = getProjectUserProperties(projectId);
      // preferences 是整体替换；没拉到之前写会把导航偏好冲掉
      if (!latest?.preferences) return;
      const views = latest.preferences.views ?? {};
      await updateProjectUserProperties(workspaceSlug, projectId, {
        preferences: {
          ...latest.preferences,
          views: { ...views, [scope]: { ...(views[scope] ?? {}), ...patch } },
        },
      });
    },
    [
      getProjectNavigationPreferences,
      getProjectUserProperties,
      isWorkspaceLevel,
      projectId,
      scope,
      updateProjectNavigationPreferences,
      updateProjectUserProperties,
      workspaceSlug,
    ]
  );

  const setDefaultViewId = useCallback((viewId: string | null) => update({ default_view_id: viewId }), [update]);

  /**
   * 视图在不在页签栏：自己的视图默认在栏里，收起记 hidden；别人的公共视图默认收在「更多」，拉出来记 pinned。
   * 两张表互斥，改一张时顺手把另一张里的同一条清掉。
   */
  const setViewInBar = useCallback(
    (viewId: string, inBar: boolean, isMine: boolean) => {
      const latest = isWorkspaceLevel
        ? getProjectNavigationPreferences(workspaceSlug)?.preferences?.views?.[scope]
        : getProjectUserProperties(projectId!)?.preferences?.views?.[scope];
      const hidden = new Set(latest?.hidden_view_ids ?? []);
      const pinned = new Set(latest?.pinned_view_ids ?? []);
      if (isMine) {
        if (inBar) hidden.delete(viewId);
        else hidden.add(viewId);
        pinned.delete(viewId);
      } else {
        if (inBar) pinned.add(viewId);
        else pinned.delete(viewId);
        hidden.delete(viewId);
      }
      return update({ hidden_view_ids: Array.from(hidden), pinned_view_ids: Array.from(pinned) });
    },
    [getProjectNavigationPreferences, getProjectUserProperties, isWorkspaceLevel, projectId, scope, update, workspaceSlug]
  );

  const setOrder = useCallback((viewIds: string[]) => update({ order: viewIds }), [update]);

  return {
    isLoaded: isWorkspaceLevel ? !!workspaceUserProperties : !!projectUserProperties,
    defaultViewId: preferences?.default_view_id ?? null,
    hiddenViewIds: preferences?.hidden_view_ids ?? EMPTY_IDS,
    pinnedViewIds: preferences?.pinned_view_ids ?? EMPTY_IDS,
    order: preferences?.order ?? EMPTY_IDS,
    setDefaultViewId,
    setViewInBar,
    setOrder,
  };
};
