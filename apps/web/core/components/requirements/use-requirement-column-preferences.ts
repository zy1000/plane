import { useCallback, useEffect, useRef, useState } from "react";
import useSWR from "swr";
import type { TRequirementColumnPreferences } from "@plane/types";
import { WORKSPACE_PROJECT_NAVIGATION_PREFERENCES } from "@/constants/fetch-keys";
import { useUser } from "@/hooks/store/user";
import { useWorkspace } from "@/hooks/store/use-workspace";

type TColumnPrefsState = {
  hiddenIds: string[];
  pinnedIds: string[];
};

type TUseRequirementColumnPreferencesParams = {
  workspaceSlug?: string;
  /** 同一工作区内同一用户的偏好桶键（如 product:type:<typeId> / product:default / project:default） */
  scopeKey: string | null;
  /** 从未保存过偏好时的默认隐藏列 */
  defaultHiddenIds?: string[];
  /** 兼容迁移旧版 localStorage 隐藏列 key（仅在服务端与新版缓存都无记录时兜底读一次） */
  legacyHiddenStorageKey?: string | null;
};

const EMPTY_IDS: string[] = [];

const buildLocalStorageKey = (userId: string | undefined, workspaceSlug: string | undefined, scopeKey: string | null) =>
  workspaceSlug && scopeKey ? `requirement:col-prefs:v2:${userId ?? "anon"}:${workspaceSlug}:${scopeKey}` : null;

const parseStringArray = (value: unknown, fallback: string[]): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : fallback;

const readLocalPrefs = (
  localKey: string | null,
  legacyHiddenKey: string | null | undefined,
  defaultHiddenIds: string[]
): TColumnPrefsState => {
  if (typeof window === "undefined") return { hiddenIds: defaultHiddenIds, pinnedIds: EMPTY_IDS };
  if (localKey) {
    try {
      const raw = window.localStorage.getItem(localKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<TRequirementColumnPreferences> | null;
        if (parsed && typeof parsed === "object") {
          return {
            hiddenIds: parseStringArray(parsed.hidden_ids, defaultHiddenIds),
            pinnedIds: parseStringArray(parsed.pinned_ids, EMPTY_IDS),
          };
        }
      }
    } catch {
      // 忽略损坏的本地缓存
    }
  }
  if (legacyHiddenKey) {
    try {
      const raw = window.localStorage.getItem(legacyHiddenKey);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          return {
            hiddenIds: parseStringArray(parsed, defaultHiddenIds),
            pinnedIds: EMPTY_IDS,
          };
        }
      }
    } catch {
      // 忽略损坏的旧缓存
    }
  }
  return { hiddenIds: defaultHiddenIds, pinnedIds: EMPTY_IDS };
};

const writeLocalPrefs = (localKey: string | null, state: TColumnPrefsState) => {
  if (!localKey || typeof window === "undefined") return;
  try {
    const payload: TRequirementColumnPreferences = {
      hidden_ids: state.hiddenIds,
      pinned_ids: state.pinnedIds,
    };
    window.localStorage.setItem(localKey, JSON.stringify(payload));
  } catch {
    // 隐私模式或配额满时不阻断交互
  }
};

const sameStringArray = (a: string[], b: string[]) => a.length === b.length && a.every((item, index) => item === b[index]);

/**
 * 需求表格「列显隐 + 独立固定列」的用户级持久记忆：
 * - 主存落在工作区用户属性 `WorkspaceUserProperties.preferences.requirement_columns[scopeKey]`，
 *   同一账号跨浏览器/换电脑打开仍沿用同一套习惯；
 * - 本地镜像写入带 userId 的 localStorage，保证刷新首帧零闪烁且换号不串偏好；
 * - 固定列默认恒为空数组 `[]`（不固定），按用户主动选择记忆。
 */
export const useRequirementColumnPreferences = ({
  workspaceSlug,
  scopeKey,
  defaultHiddenIds = EMPTY_IDS,
  legacyHiddenStorageKey,
}: TUseRequirementColumnPreferencesParams) => {
  const { data: currentUser } = useUser();
  const { getProjectNavigationPreferences, fetchProjectNavigationPreferences, updateProjectNavigationPreferences } =
    useWorkspace();

  const { data: fetchedWorkspaceProps } = useSWR(
    workspaceSlug ? WORKSPACE_PROJECT_NAVIGATION_PREFERENCES(workspaceSlug) : null,
    async () => {
      if (!workspaceSlug) return undefined;
      await fetchProjectNavigationPreferences(workspaceSlug);
      return getProjectNavigationPreferences(workspaceSlug);
    },
    { revalidateIfStale: false, revalidateOnFocus: false }
  );

  const userId = currentUser?.id;
  const localKey = buildLocalStorageKey(userId, workspaceSlug, scopeKey);

  // 同时读 store 与 SWR 返回值：无论消费组件是否包了 observer，拿到服务端偏好后都能触发同步
  const workspaceProps = (workspaceSlug ? getProjectNavigationPreferences(workspaceSlug) : undefined) ?? fetchedWorkspaceProps;
  const serverEntry: TRequirementColumnPreferences | undefined =
    scopeKey ? workspaceProps?.preferences?.requirement_columns?.[scopeKey] : undefined;

  const resolveInitial = useCallback((): TColumnPrefsState => {
    if (serverEntry) {
      return {
        hiddenIds: parseStringArray(serverEntry.hidden_ids, defaultHiddenIds),
        pinnedIds: parseStringArray(serverEntry.pinned_ids, EMPTY_IDS),
      };
    }
    return readLocalPrefs(localKey, legacyHiddenStorageKey, defaultHiddenIds);
  }, [defaultHiddenIds, legacyHiddenStorageKey, localKey, serverEntry]);

  const [state, setState] = useState<{ scopeKey: string | null; userId: string | undefined; value: TColumnPrefsState }>(() => ({
    scopeKey,
    userId,
    value: resolveInitial(),
  }));

  // 切换需求类型 / 登录用户时同步在渲染期换到对应桶，避免多画一帧旧类型的列配置
  const activeState =
    state.scopeKey === scopeKey && state.userId === userId
      ? state.value
      : resolveInitial();
  if (state.scopeKey !== scopeKey || state.userId !== userId) {
    setState({ scopeKey, userId, value: activeState });
  }

  const latestRef = useRef(activeState);
  latestRef.current = activeState;
  const inflightCountRef = useRef(0);

  // 服务端偏好异步回来后对齐（若当前没有本地未落库写入）
  useEffect(() => {
    if (!serverEntry || inflightCountRef.current > 0) return;
    const nextHidden = parseStringArray(serverEntry.hidden_ids, defaultHiddenIds);
    const nextPinned = parseStringArray(serverEntry.pinned_ids, EMPTY_IDS);
    const current = latestRef.current;
    if (sameStringArray(current.hiddenIds, nextHidden) && sameStringArray(current.pinnedIds, nextPinned)) return;
    const next = { hiddenIds: nextHidden, pinnedIds: nextPinned };
    latestRef.current = next;
    setState({ scopeKey, userId, value: next });
    writeLocalPrefs(localKey, next);
  }, [defaultHiddenIds, localKey, scopeKey, serverEntry, userId]);

  const persistToServer = useCallback(
    async (targetScopeKey: string, nextValue: TColumnPrefsState) => {
      if (!workspaceSlug) return;
      inflightCountRef.current += 1;
      try {
        let latestProps = getProjectNavigationPreferences(workspaceSlug);
        if (!latestProps) {
          await fetchProjectNavigationPreferences(workspaceSlug);
          latestProps = getProjectNavigationPreferences(workspaceSlug);
        }
        const currentPrefs = latestProps?.preferences ?? {};
        const currentColumns = currentPrefs.requirement_columns ?? {};
        await updateProjectNavigationPreferences(workspaceSlug, {
          preferences: {
            ...currentPrefs,
            requirement_columns: {
              ...currentColumns,
              [targetScopeKey]: {
                hidden_ids: nextValue.hiddenIds,
                pinned_ids: nextValue.pinnedIds,
              },
            },
          },
        });
      } catch {
        // 服务端保存失败时保留本地缓存，避免打断用户当前表格操作
      } finally {
        inflightCountRef.current = Math.max(0, inflightCountRef.current - 1);
      }
    },
    [fetchProjectNavigationPreferences, getProjectNavigationPreferences, updateProjectNavigationPreferences, workspaceSlug]
  );

  const commit = useCallback(
    (updater: (prev: TColumnPrefsState) => TColumnPrefsState, options?: { skipServer?: boolean }) => {
      const next = updater(latestRef.current);
      if (sameStringArray(next.hiddenIds, latestRef.current.hiddenIds) && sameStringArray(next.pinnedIds, latestRef.current.pinnedIds)) {
        return;
      }
      latestRef.current = next;
      setState({ scopeKey, userId, value: next });
      writeLocalPrefs(localKey, next);
      if (!options?.skipServer && scopeKey) {
        void persistToServer(scopeKey, next);
      }
    },
    [localKey, persistToServer, scopeKey, userId]
  );

  const setHiddenIds = useCallback(
    (nextOrUpdater: string[] | ((current: string[]) => string[]), options?: { skipServer?: boolean }) => {
      commit(
        (prev) => ({
          ...prev,
          hiddenIds: typeof nextOrUpdater === "function" ? nextOrUpdater(prev.hiddenIds) : nextOrUpdater,
        }),
        options
      );
    },
    [commit]
  );

  const setPinnedIds = useCallback(
    (nextOrUpdater: string[] | ((current: string[]) => string[]), options?: { skipServer?: boolean }) => {
      commit(
        (prev) => ({
          ...prev,
          pinnedIds: typeof nextOrUpdater === "function" ? nextOrUpdater(prev.pinnedIds) : nextOrUpdater,
        }),
        options
      );
    },
    [commit]
  );

  return {
    hiddenIds: activeState.hiddenIds,
    pinnedIds: activeState.pinnedIds,
    setHiddenIds,
    setPinnedIds,
  };
};
