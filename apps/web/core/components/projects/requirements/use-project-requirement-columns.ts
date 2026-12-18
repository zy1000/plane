import { useCallback, useMemo } from "react";
import { useRequirementColumnPreferences } from "@/components/requirements/use-requirement-column-preferences";
import { defaultHiddenColumns, getColumnStorageKey } from "./project-requirements-columns";
import type { TProjectRequirementColumnKey } from "./project-requirements-columns";

/**
 * 项目需求网格「全部」视图的列显隐与左侧固定偏好：
 * 按工作区用户属性持久记忆（换浏览器/换电脑同一人保持习惯），同时兼容视图页签切换。
 */
export const useProjectRequirementColumns = (workspaceSlug: string | undefined, projectId: string | undefined) => {
  const defaults = useMemo(() => defaultHiddenColumns(), []);
  const { hiddenIds, pinnedIds, setHiddenIds, setPinnedIds } = useRequirementColumnPreferences({
    workspaceSlug,
    scopeKey: "project:default",
    defaultHiddenIds: defaults,
    legacyHiddenStorageKey: projectId ? getColumnStorageKey(projectId) : null,
  });

  const hiddenColumns = hiddenIds as TProjectRequirementColumnKey[];

  const setHiddenColumns = useCallback(
    (next: TProjectRequirementColumnKey[] | ((current: TProjectRequirementColumnKey[]) => TProjectRequirementColumnKey[])) => {
      if (typeof next === "function") {
        setHiddenIds((current) => next(current as TProjectRequirementColumnKey[]));
      } else {
        setHiddenIds(next);
      }
    },
    [setHiddenIds]
  );

  const toggleColumn = useCallback(
    (key: TProjectRequirementColumnKey) =>
      setHiddenIds((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key])),
    [setHiddenIds]
  );

  return { hiddenColumns, setHiddenColumns, toggleColumn, pinnedIds, setPinnedIds };
};
