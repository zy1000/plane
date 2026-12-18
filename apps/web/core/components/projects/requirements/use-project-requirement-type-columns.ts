import { useCallback } from "react";
import { useRequirementColumnPreferences } from "@/components/requirements/use-requirement-column-preferences";

/** 描述是富文本，挤在格子里看不全，默认收起（与「全部」视图一致），要看再从「显示」勾回 */
const DEFAULT_HIDDEN_IDS = ["description_html"];

const getLegacyStorageKey = (projectId: string, requirementTypeId: string) =>
  `project-requirements-type-columns__${projectId}__${requirementTypeId}`;

/**
 * 项目需求类型视图的列显隐与左侧固定偏好：
 * 按工作区用户 × 需求类型持久化记忆（同一用户在不同项目打开同类型需求沿用同一习惯）。
 */
export const useProjectRequirementTypeColumns = (
  workspaceSlug: string | undefined,
  projectId: string,
  requirementTypeId: string | null
) => {
  const { hiddenIds, pinnedIds, setHiddenIds, setPinnedIds } = useRequirementColumnPreferences({
    workspaceSlug,
    scopeKey: requirementTypeId ? `project:type:${requirementTypeId}` : null,
    defaultHiddenIds: DEFAULT_HIDDEN_IDS,
    legacyHiddenStorageKey: requirementTypeId ? getLegacyStorageKey(projectId, requirementTypeId) : null,
  });

  const toggleColumn = useCallback(
    (id: string) =>
      setHiddenIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id])),
    [setHiddenIds]
  );

  const togglePinColumn = useCallback(
    (id: string) =>
      setPinnedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id])),
    [setPinnedIds]
  );

  const clearPinnedColumns = useCallback(() => setPinnedIds([]), [setPinnedIds]);

  return { hiddenIds, toggleColumn, pinnedIds, setPinnedIds, togglePinColumn, clearPinnedColumns };
};
