import type { IIssueFilters, IPartialProject, TDevModeFeatureKey, TIssueGroupByOptions } from "@plane/types";
import { isProjectFeatureEnabled } from "@plane/utils";
import { DEFECT_RAIL_GROUP_KEY } from "@/components/issues/defects/defect-rail-group";
import type { TDefectDisplayFilters } from "@/components/issues/defects/defect-rail-group";

/** 这几种分组各自依赖的项目功能 */
const GROUP_BY_FEATURE: Partial<Record<NonNullable<TIssueGroupByOptions>, TDevModeFeatureKey>> = {
  cycle: "cycle_view",
  module: "module_view",
  release: "release_view",
};

/**
 * 同一份已存设置回落出来的结果按「来源对象 + 开关状态 + 内容」缓存，都没变就还给同一个引用。
 * 布局组件把 displayFilters 放进 effect 依赖里，每次读都换新对象会反复触发。
 */
const fallbackCache = new WeakMap<object, { signature: string; result: TDefectDisplayFilters }>();

/**
 * 项目关了迭代 / 模块 / 发布功能（模式位 AND 项目位）时，已存的「按它分组」读出来回落：
 * 看板必须有分组，回落到按状态；其余布局回落为不分组；缺陷页左栏的分组回到「快捷筛选」。
 * 只改读出来的值，不改写已存的设置，功能重新打开后照旧。项目信息没到时原样返回。
 */
export const applyDisabledGroupByFallback = (
  filters: IIssueFilters | undefined,
  project: IPartialProject | undefined | null
): IIssueFilters | undefined => {
  // 缺陷页左栏的分组也存在 displayFilters 里（rail_group_by），一并回落
  const displayFilters: TDefectDisplayFilters | undefined = filters?.displayFilters;
  if (!filters || !displayFilters || !project) return filters;

  const isOff = (groupBy: TIssueGroupByOptions | undefined) => {
    const feature = groupBy ? GROUP_BY_FEATURE[groupBy] : undefined;
    return !!feature && !isProjectFeatureEnabled(project, feature);
  };
  const isGroupByOff = isOff(displayFilters.group_by);
  const isSubGroupByOff = isOff(displayFilters.sub_group_by);
  const isRailGroupByOff = isOff(displayFilters[DEFECT_RAIL_GROUP_KEY]);
  if (!isGroupByOff && !isSubGroupByOff && !isRailGroupByOff) return filters;

  // 结果跟着这几个开关走，开关状态也算进缓存的键：同一份设置先后关两个功能，不能还给前一次的结果
  const signature = `${isGroupByOff}|${isSubGroupByOff}|${isRailGroupByOff}|${JSON.stringify(displayFilters)}`;
  const cached = fallbackCache.get(displayFilters);
  if (cached?.signature === signature) return { ...filters, displayFilters: cached.result };

  const groupBy = isGroupByOff ? (displayFilters.layout === "kanban" ? "state" : null) : displayFilters.group_by;
  // 子分组关了，或回落后的分组与它撞了，都清掉
  const subGroupBy =
    isSubGroupByOff || (isGroupByOff && displayFilters.sub_group_by === groupBy) ? null : displayFilters.sub_group_by;
  const result: TDefectDisplayFilters = { ...displayFilters, group_by: groupBy, sub_group_by: subGroupBy };
  if (isRailGroupByOff) result[DEFECT_RAIL_GROUP_KEY] = null;
  fallbackCache.set(displayFilters, { signature, result });
  return { ...filters, displayFilters: result };
};
