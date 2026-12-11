import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cloneDeep, isEqual } from "lodash-es";
import useSWR from "swr";
import { PERMISSION_KEYS, PROJECT_VIEWS_CREATE_PERMISSION_KEY } from "@plane/constants";
import { setToast, TOAST_TYPE } from "@plane/propel/toast";
import { EViewAccess } from "@plane/types";
import { isProjectFeatureEnabled } from "@plane/utils";
import { useGlobalView } from "@/hooks/store/use-global-view";
import { useProject } from "@/hooks/store/use-project";
import { useProjectView } from "@/hooks/store/use-project-view";
import { useUser, useUserPermissions } from "@/hooks/store/user";
import { isModeView, useModeViewContext } from "./mode-view";
import type { TInPageView, TSaveViewInput, TViewKind, TViewSnapshot, TViewSnapshotKey, TViewTabsParams } from "./types";
import { useViewTabPreferences } from "./use-view-tab-preferences";

const ACTIVE_ALL = "all";
/** 分了类的页面里，第一类之外的固定页签在偏好 / 本地存储里的值：kind:<key> */
const KIND_PREFIX = "kind:";
const DEFAULT_COMPARE_KEYS: TViewSnapshotKey[] = ["rich_filters", "display_filters", "display_properties"];
const NO_VIEWS: TInPageView[] = [];

const getStorageKey = (scopeOwnerKey: string, scope: string) => `plane:view-tabs:${scopeOwnerKey}:${scope}:active`;

const readStoredActive = (scopeOwnerKey: string, scope: string): string | null => {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(getStorageKey(scopeOwnerKey, scope));
  } catch {
    return null;
  }
};

/** `tabId`：视图 id，或固定页签的存储值（"all" / kind:<key>） */
const writeStoredActive = (scopeOwnerKey: string, scope: string, tabId: string) => {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(getStorageKey(scopeOwnerKey, scope), tabId);
  } catch {
    // 隐私模式等场景写不进去就算了，只影响下次进页停在哪个页签
  }
};

/**
 * 固定页签在偏好（default_view_id）和本地存储里的值。没分类的页面只有「全部」一个，值是 "all"；
 * 分了类的页面第一类沿用 "all"（老数据不用迁），其余是 kind:<key>。
 */
export const builtinTabId = (kinds: TViewKind[] | undefined, key: string | undefined) =>
  !kinds || !key || kinds[0]?.key === key ? ACTIVE_ALL : `${KIND_PREFIX}${key}`;

/**
 * 换分类时页面会把内容整块换掉（页签栏跟着重挂）。要应用哪个页签及是否需要触发 apply 先记在这里，
 * 换上来的页签栏初始化时取走：否则它会按「默认视图 > 上次停留」重新算，不一定是用户刚点的那个。
 */
const pendingHandoffs = new Map<string, { tabId: string; shouldApply: boolean }>();

/** 浅去掉 null / undefined，group_by: null 与缺省视为同一回事 */
const normalizePart = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object") return {};
  const result: Record<string, unknown> = {};
  Object.entries(value as Record<string, unknown>).forEach(([key, item]) => {
    if (item !== null && item !== undefined) result[key] = item;
  });
  return result;
};

export const snapshotOfView = (view: TInPageView): TViewSnapshot => ({
  rich_filters: view.rich_filters ?? ({} as TInPageView["rich_filters"]),
  display_filters: view.display_filters,
  display_properties: view.display_properties,
});

const toastError = (message: string) => setToast({ type: TOAST_TYPE.ERROR, title: "操作失败", message });

/** 接口报错优先用后端给的说明（如「迭代、标签是本项目自己的…」） */
const getErrorMessage = (error: unknown, fallback: string) =>
  (error as { error?: string } | undefined)?.error ?? fallback;

/** 模板中心「在项目中打开」带过来的 ?view=，进页时直接停在这个视图 */
const readRequestedViewId = (): string | null => {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("view");
};

export const useViewTabs = (params: TViewTabsParams) => {
  const {
    workspaceSlug,
    projectId,
    scope,
    current,
    apply,
    compareKeys = DEFAULT_COMPARE_KEYS,
    applyOnMount = false,
    ready = true,
    kinds: kindsParams,
  } = params;
  const isWorkspaceLevel = !projectId;
  const scopeOwnerKey = projectId ?? `ws:${workspaceSlug}`;
  // store hooks
  const { getScopedProjectViews, fetchViews, createView, updateView, deleteView } = useProjectView();
  const {
    getScopedWorkspaceViews,
    fetchScopedGlobalViews,
    createGlobalView,
    updateGlobalView,
    deleteGlobalView,
  } = useGlobalView();
  const { getPartialProjectById } = useProject();
  const { data: currentUser } = useUser();
  const { allowProjectPermissionKeys, allowWorkspacePermissionKeys } = useUserPermissions();
  const preferences = useViewTabPreferences(workspaceSlug, projectId, scope);
  const mode = useModeViewContext(workspaceSlug, projectId);
  // state
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const initializedKeyRef = useRef<string>();
  const pendingApplyRef = useRef<string | null>(null);
  const applyRef = useRef(apply);
  applyRef.current = apply;

  // 项目「视图」功能关着（模式位 AND 项目位）：页签栏只剩固定页签，不拉视图、不套用默认视图、不给保存 / 新建 / 管理。
  // 工作区级页面（项目列表 / 产品列表）没有项目开关，默认启用。
  const project = projectId ? getPartialProjectById(projectId) : undefined;
  const isViewsFeatureOff = !isWorkspaceLevel && !!project && !isProjectFeatureEnabled(project, "issue_views_view");

  useSWR(
    workspaceSlug && (isWorkspaceLevel || (projectId && !isViewsFeatureOff))
      ? `VIEW_TABS_${scopeOwnerKey}_${scope}`
      : null,
    () => (isWorkspaceLevel ? fetchScopedGlobalViews(workspaceSlug, scope) : fetchViews(workspaceSlug, projectId, scope)),
    { revalidateIfStale: false, revalidateOnFocus: false }
  );

  const views: TInPageView[] | undefined = isWorkspaceLevel
    ? getScopedWorkspaceViews(workspaceSlug, scope)
    : !project
      ? undefined
      : isViewsFeatureOff
        ? NO_VIEWS
        : getScopedProjectViews(projectId, scope);
  const isReady = !!views && preferences.isLoaded;

  const kindsRef = useRef(kindsParams);
  kindsRef.current = kindsParams;
  /** 这个页面实例自己的固定页签（没分类的页面就是「全部」）在存储里的值 */
  const ownBuiltinId = builtinTabId(kindsParams?.kinds, kindsParams?.current);
  const instanceKey = `${scopeOwnerKey}__${scope}`;

  /** 页签（视图 id 或固定页签的存储值）属于哪一类；没分类的页面、认不出来的页签返回 null */
  const kindOfTab = useCallback(
    (tabId: string): string | null => {
      const config = kindsRef.current;
      if (!config) return null;
      if (tabId === ACTIVE_ALL) return config.kinds[0]?.key ?? null;
      if (tabId.startsWith(KIND_PREFIX)) {
        const key = tabId.slice(KIND_PREFIX.length);
        return config.kinds.some((kind) => kind.key === key) ? key : null;
      }
      const view = views?.find((item) => item.id === tabId);
      return view ? config.kindOf(view) : null;
    },
    [views]
  );

  /** 去另一类：记下要停靠的页签及是否触发 apply，让页面把内容换过去（换上来的页签栏接着接管） */
  const switchKind = useCallback(
    (kind: string, tabId: string, shouldApply = true) => {
      pendingHandoffs.set(instanceKey, { tabId, shouldApply });
      writeStoredActive(scopeOwnerKey, scope, tabId);
      kindsRef.current?.onSwitch(kind);
    },
    [instanceKey, scope, scopeOwnerKey]
  );

  // 进页：换分类时交接过来的页签 > URL 指定的视图 > 自己设的默认视图（设了就每次都开它）> 上次停留的页签 > 固定页签
  useEffect(() => {
    if (!views || !preferences.isLoaded || initializedKeyRef.current === instanceKey) return;
    initializedKeyRef.current = instanceKey;

    const config = kindsRef.current;
    const isView = (id: string | null | undefined): id is string => !!id && views.some((view) => view.id === id);
    const isBuiltin = (id: string | null | undefined): id is string =>
      !!id && (id === ACTIVE_ALL || (!!config && kindOfTab(id) !== null && id.startsWith(KIND_PREFIX)));
    const isTab = (id: string | null | undefined): id is string => isView(id) || isBuiltin(id);

    const stored = readStoredActive(scopeOwnerKey, scope);
    const handoff = pendingHandoffs.get(instanceKey);
    pendingHandoffs.delete(instanceKey);
    const requested = readRequestedViewId();
    const defaultId = preferences.defaultViewId;

    /** 候选页签，靠前的优先：[页签, 进页要不要把它应用到页面] */
    const candidates: [string, boolean][] = [];
    if (handoff && isTab(handoff.tabId)) candidates.push([handoff.tabId, handoff.shouldApply]);
    if (isView(requested)) candidates.push([requested, true]);
    if (isTab(defaultId)) {
      // 默认是固定页签：上次停在别的页签，它的筛选还留在页面上，清掉才真是固定页签；本来就在它上面则保留手动筛的条件
      candidates.push([defaultId, isView(defaultId) || (!!stored && stored !== defaultId)]);
    }
    if (isTab(stored)) candidates.push([stored, isView(stored) && applyOnMount]);

    // 地址里指定了分类：只认本类的页签，别的类的默认视图 / 上次停留不算
    const chosen = candidates.find(([id]) => !config?.locked || kindOfTab(id) === config.current) ?? [
      ownBuiltinId,
      false,
    ];
    const [tabId, shouldApply] = chosen;
    const targetKind = kindOfTab(tabId);
    if (config && targetKind && targetKind !== config.current) {
      // 要停的页签属于另一类：先把页面换过去，由那边的页签栏接管（保留原 shouldApply，避免误清手动筛选）
      initializedKeyRef.current = undefined;
      switchKind(targetKind, tabId, shouldApply);
      return;
    }
    if (tabId === requested) writeStoredActive(scopeOwnerKey, scope, tabId);
    setActiveViewId(isView(tabId) ? tabId : null);
    pendingApplyRef.current = shouldApply ? (isView(tabId) ? tabId : ACTIVE_ALL) : null;
  }, [
    views,
    preferences.isLoaded,
    preferences.defaultViewId,
    scopeOwnerKey,
    scope,
    applyOnMount,
    instanceKey,
    kindOfTab,
    ownBuiltinId,
    switchKind,
  ]);

  useEffect(() => {
    if (!ready || !views || !pendingApplyRef.current) return;
    const pending = pendingApplyRef.current;
    pendingApplyRef.current = null;
    if (pending === ACTIVE_ALL) {
      applyRef.current(null);
      return;
    }
    const view = views.find((item) => item.id === pending);
    if (view) applyRef.current(snapshotOfView(view));
  }, [ready, isReady, instanceKey, views, activeViewId]);

  // derived
  const activeView = useMemo(() => views?.find((view) => view.id === activeViewId) ?? null, [views, activeViewId]);

  // 不做 useMemo：current 里的 display_filters 是 MobX 对象，按 key 改时引用不变，缓存会算旧值
  /** 当前视图哪几部分被改过（「更新到研发模式」确认里列出来） */
  const changedParts: TViewSnapshotKey[] =
    current && activeView
      ? compareKeys.filter((key) => !isEqual(normalizePart(current[key]), normalizePart(activeView[key])))
      : [];
  const isDirty = (() => {
    if (!current || isViewsFeatureOff) return false;
    if (!activeView) return Object.keys(normalizePart(current.rich_filters)).length > 0;
    return changedParts.length > 0;
  })();

  const orderedViews = useMemo(() => {
    if (!views) return [];
    const orderIndex = new Map(preferences.order.map((id, index) => [id, index]));
    return [...views].sort((a, b) => {
      const indexA = orderIndex.get(a.id);
      const indexB = orderIndex.get(b.id);
      if (indexA !== undefined && indexB !== undefined) return indexA - indexB;
      if (indexA !== undefined) return -1;
      if (indexB !== undefined) return 1;
      return 0;
    });
  }, [views, preferences.order]);

  /** 默认就在页签栏的：自己的视图、研发模式视图；别人建的公共视图默认收在「更多」 */
  const isInBarByDefault = useCallback(
    (view: TInPageView) => view.owned_by === currentUser?.id || isModeView(view),
    [currentUser?.id]
  );

  const isViewInBar = useCallback(
    (view: TInPageView) =>
      isInBarByDefault(view)
        ? !preferences.hiddenViewIds.includes(view.id)
        : preferences.pinnedViewIds.includes(view.id),
    [isInBarByDefault, preferences.hiddenViewIds, preferences.pinnedViewIds]
  );

  const { visibleViews, hiddenViews } = useMemo(
    () => ({
      visibleViews: orderedViews.filter((view) => isViewInBar(view)),
      hiddenViews: orderedViews.filter((view) => !isViewInBar(view)),
    }),
    [orderedViews, isViewInBar]
  );

  const setViewInBar = useCallback(
    (view: TInPageView, inBar: boolean) => preferences.setViewInBar(view.id, inBar, isInBarByDefault(view)),
    [isInBarByDefault, preferences]
  );

  // permissions
  // 项目级公共视图管理：project.view.manage；工作区级公共视图管理：workspace.view.manage
  const canManagePublic = isWorkspaceLevel
    ? allowWorkspacePermissionKeys([PERMISSION_KEYS.WORKSPACE_VIEW_MANAGE], workspaceSlug)
    : allowProjectPermissionKeys([PERMISSION_KEYS.PROJECT_VIEW_MANAGE], workspaceSlug, projectId);
  const canCreate = isWorkspaceLevel
    ? true
    : !isViewsFeatureOff && allowProjectPermissionKeys([PROJECT_VIEWS_CREATE_PERMISSION_KEY], workspaceSlug, projectId);
  // 研发模式视图在项目里不能改名、改可见范围、删除（去模板中心），只有研发模式维护人能把改动更新上去
  const canEditView = useCallback(
    (view: TInPageView) =>
      !isModeView(view) &&
      (view.owned_by === currentUser?.id || (view.access === EViewAccess.PUBLIC && canManagePublic)),
    [currentUser?.id, canManagePublic]
  );
  const canDeleteView = useCallback(
    (view: TInPageView) =>
      !isModeView(view) &&
      (view.owned_by === currentUser?.id ||
        (isWorkspaceLevel ? view.access === EViewAccess.PUBLIC && canManagePublic : canManagePublic)),
    [currentUser?.id, canManagePublic, isWorkspaceLevel]
  );
  const canUpdateModeView = useCallback(
    (view: TInPageView) => !isWorkspaceLevel && isModeView(view) && mode.isFollowing && mode.canManage,
    [isWorkspaceLevel, mode.canManage, mode.isFollowing]
  );
  /** 「谁能看到」里出现「研发模式全部项目」（仅项目级） */
  const canShareToMode = !isWorkspaceLevel && canCreate && mode.isFollowing && mode.canManage;

  // actions
  const selectView = useCallback(
    (viewId: string | null) => {
      const view = viewId ? views?.find((item) => item.id === viewId) : null;
      const config = kindsRef.current;
      if (config && view && config.kindOf(view) !== config.current) {
        switchKind(config.kindOf(view), view.id);
        return;
      }
      setActiveViewId(viewId);
      writeStoredActive(scopeOwnerKey, scope, viewId ?? ownBuiltinId);
      apply(view ? snapshotOfView(view) : null);
    },
    [apply, ownBuiltinId, scopeOwnerKey, scope, switchKind, views]
  );

  /** 点某一类的固定页签：本类的就回到固定页签，别的类的换过去 */
  const selectKind = useCallback(
    (kind: string) => {
      const config = kindsRef.current;
      if (!config || kind === config.current) selectView(null);
      else switchKind(kind, builtinTabId(config.kinds, kind));
    },
    [selectView, switchKind]
  );

  const buildPayload = useCallback((): Partial<TInPageView> => {
    const snapshot = current ?? { rich_filters: {} as TInPageView["rich_filters"] };
    return {
      rich_filters: cloneDeep(snapshot.rich_filters ?? ({} as TInPageView["rich_filters"])),
      display_filters: snapshot.display_filters ? cloneDeep(snapshot.display_filters) : undefined,
      display_properties: snapshot.display_properties ? cloneDeep(snapshot.display_properties) : undefined,
    };
  }, [current]);

  const persistUpdate = useCallback(
    async (viewId: string, patch: Partial<TInPageView>) => {
      if (isWorkspaceLevel) return await updateGlobalView(workspaceSlug, viewId, patch, false);
      return await updateView(workspaceSlug, projectId, viewId, patch);
    },
    [isWorkspaceLevel, projectId, updateGlobalView, updateView, workspaceSlug]
  );

  const persistCreate = useCallback(
    async (payload: Partial<TInPageView> & { share_to_mode?: boolean }): Promise<TInPageView> => {
      if (isWorkspaceLevel) return await createGlobalView(workspaceSlug, payload);
      return await createView(workspaceSlug, projectId, payload);
    },
    [createGlobalView, createView, isWorkspaceLevel, projectId, workspaceSlug]
  );

  const persistDelete = useCallback(
    async (viewId: string) => {
      if (isWorkspaceLevel) return await deleteGlobalView(workspaceSlug, viewId);
      return await deleteView(workspaceSlug, projectId, viewId);
    },
    [deleteGlobalView, deleteView, isWorkspaceLevel, projectId, workspaceSlug]
  );

  const saveActiveView = useCallback(async () => {
    if (!activeView) return;
    const toMode = isModeView(activeView);
    try {
      await persistUpdate(activeView.id, buildPayload());
      setToast({
        type: TOAST_TYPE.SUCCESS,
        title: "已保存",
        message: toMode
          ? `研发模式视图「${activeView.name}」已更新，跟随${mode.modeName}的项目一起生效`
          : `视图「${activeView.name}」已更新`,
      });
    } catch (error) {
      toastError(getErrorMessage(error, "视图没有保存成功，请重试"));
    }
  }, [activeView, buildPayload, mode.modeName, persistUpdate]);

  const discardChanges = useCallback(() => {
    apply(activeView ? snapshotOfView(activeView) : null);
  }, [activeView, apply]);

  const createViewFromCurrent = useCallback(
    async (input: TSaveViewInput) => {
      try {
        const created = await persistCreate({
          name: input.name.trim(),
          description: "",
          access: input.shareToMode ? EViewAccess.PUBLIC : input.access,
          scope,
          ...buildPayload(),
          ...(input.shareToMode && !isWorkspaceLevel ? { share_to_mode: true } : {}),
        });
        setActiveViewId(created.id);
        writeStoredActive(scopeOwnerKey, scope, created.id);
        if (input.isDefault) await preferences.setDefaultViewId(created.id);
        setToast({
          type: TOAST_TYPE.SUCCESS,
          title: "已保存",
          message: input.shareToMode
            ? `视图「${created.name}」已存到${mode.modeName}，跟随的项目都能看到`
            : `视图「${created.name}」已创建`,
        });
        return created;
      } catch (error) {
        toastError(getErrorMessage(error, "视图没有创建成功，请重试"));
        return undefined;
      }
    },
    [buildPayload, isWorkspaceLevel, mode.modeName, persistCreate, preferences, scope, scopeOwnerKey]
  );

  const updateViewMeta = useCallback(
    async (view: TInPageView, input: TSaveViewInput) => {
      try {
        const patch: Partial<TInPageView> = {};
        if (input.name.trim() && input.name.trim() !== view.name) patch.name = input.name.trim();
        if (input.access !== view.access) patch.access = input.access;
        if (Object.keys(patch).length > 0) await persistUpdate(view.id, patch);
        const isDefaultNow = preferences.defaultViewId === view.id;
        if (input.isDefault !== isDefaultNow) await preferences.setDefaultViewId(input.isDefault ? view.id : null);
      } catch {
        toastError("视图没有更新成功，请重试");
      }
    },
    [persistUpdate, preferences]
  );

  const duplicateView = useCallback(
    async (view: TInPageView) => {
      try {
        const created = await persistCreate({
          name: `${view.name} 副本`,
          description: view.description ?? "",
          access: EViewAccess.PRIVATE,
          scope,
          rich_filters: cloneDeep(view.rich_filters),
          display_filters: cloneDeep(view.display_filters),
          display_properties: cloneDeep(view.display_properties),
        });
        const config = kindsRef.current;
        if (config && config.kindOf(created) !== config.current) {
          switchKind(config.kindOf(created), created.id);
          return;
        }
        setActiveViewId(created.id);
        writeStoredActive(scopeOwnerKey, scope, created.id);
        apply(snapshotOfView(created));
      } catch {
        toastError("视图没有复制成功，请重试");
      }
    },
    [apply, persistCreate, scope, scopeOwnerKey, switchKind]
  );

  const toggleViewAccess = useCallback(
    async (view: TInPageView) => {
      try {
        await persistUpdate(view.id, {
          access: view.access === EViewAccess.PUBLIC ? EViewAccess.PRIVATE : EViewAccess.PUBLIC,
        });
      } catch (error) {
        toastError(getErrorMessage(error, "可见范围没有改成功，请重试"));
      }
    },
    [persistUpdate]
  );

  const removeView = useCallback(
    async (view: TInPageView) => {
      try {
        await persistDelete(view.id);
        if (preferences.defaultViewId === view.id) await preferences.setDefaultViewId(null);
        if (activeViewId === view.id) selectView(null);
      } catch {
        toastError("视图没有删除成功，请重试");
      }
    },
    [activeViewId, persistDelete, preferences, selectView]
  );

  return {
    isReady,
    isWorkspaceLevel,
    isViewsFeatureOff,
    views: orderedViews,
    visibleViews,
    hiddenViews,
    activeViewId,
    activeView,
    isDirty,
    changedParts,
    canCreate,
    /** 建公共视图 / 把个人视图改成公开需要公共视图管理权限，口径同后端 */
    canPublish: canManagePublic,
    canEditView,
    canDeleteView,
    canUpdateModeView,
    canShareToMode,
    mode,
    defaultViewId: preferences.defaultViewId,
    isViewInBar,
    selectView,
    selectKind,
    saveActiveView,
    discardChanges,
    createViewFromCurrent,
    updateViewMeta,
    duplicateView,
    toggleViewAccess,
    removeView,
    setDefaultViewId: preferences.setDefaultViewId,
    setViewInBar,
    setOrder: preferences.setOrder,
  };
};

export type TViewTabsState = ReturnType<typeof useViewTabs>;
