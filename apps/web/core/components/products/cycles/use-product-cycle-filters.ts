import { useMemo, useState } from "react";
import type { TCycleGroups, TProductCycle } from "@plane/types";
import { normalizeCycleStatus } from "@/store/cycle.store";

export type TProductCycleStatusFilter = "all" | TCycleGroups;

/** 后端给的是状态原值（中文），统一转成前端的 TCycleGroups */
export const getProductCycleStatus = (cycle: TProductCycle): TCycleGroups =>
  normalizeCycleStatus(cycle.status) ?? "not_started";

/**
 * 产品迭代列表的客户端筛选，与 useProductReleaseFilters 对称。
 *
 * 列表是全量返回（无后端分页），三个维度全部在客户端过滤。状态分组的计数基于
 * 「除状态外其他筛选已生效」的集合——点某个分组只切换列表内容，不会让分组自己的数字坍缩成 0。
 */
export const useProductCycleFilters = (cycles: TProductCycle[]) => {
  const [statusFilter, setStatusFilter] = useState<TProductCycleStatusFilter>("all");
  const [projectFilter, setProjectFilter] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  // 只筛「有迭代的项目」：从数据本身派生，免掉一次项目列表请求
  const projectOptions = useMemo(() => {
    const seen = new Map<string, { id: string; name: string }>();
    for (const cycle of cycles) {
      if (!seen.has(cycle.project_id)) {
        seen.set(cycle.project_id, {
          id: cycle.project_id,
          name: cycle.project_detail?.name ?? cycle.project_id,
        });
      }
    }
    return [...seen.values()];
  }, [cycles]);

  const baseFiltered = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return cycles.filter((cycle) => {
      if (projectFilter && cycle.project_id !== projectFilter) return false;
      if (query && !cycle.name.toLowerCase().includes(query)) return false;
      return true;
    });
  }, [cycles, projectFilter, searchQuery]);

  const statusCounts = useMemo(() => {
    const counts: Partial<Record<TProductCycleStatusFilter, number>> = { all: baseFiltered.length };
    for (const cycle of baseFiltered) {
      const status = getProductCycleStatus(cycle);
      counts[status] = (counts[status] ?? 0) + 1;
    }
    return counts;
  }, [baseFiltered]);

  const filteredCycles = useMemo(() => {
    if (statusFilter === "all") return baseFiltered;
    return baseFiltered.filter((cycle) => getProductCycleStatus(cycle) === statusFilter);
  }, [baseFiltered, statusFilter]);

  return {
    statusFilter,
    setStatusFilter,
    projectFilter,
    setProjectFilter,
    searchQuery,
    setSearchQuery,
    projectOptions,
    statusCounts,
    filteredCycles,
  };
};
