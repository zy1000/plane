import { useEffect, useMemo } from "react";
import { FilterInstance } from "@plane/shared-state";
import type { TFilterConfig } from "@plane/types";
import { customerRequirementFiltersAdapter } from "./adapter";
import type { TCustomerRequirementFilterExpression, TCustomerRequirementFilterProperty } from "./types";

/**
 * 筛选行的实例。筛选全在前端做（列表是一次全量拉的）；条件不单独记，
 * 要留住就存成视图 —— 进页时页签栏会把记住的视图应用回来。
 */
export const useCustomerRequirementFilter = ({
  configs,
  projectId,
}: {
  configs: TFilterConfig<TCustomerRequirementFilterProperty>[];
  projectId: string;
}) => {
  const filter = useMemo(
    () =>
      new FilterInstance<TCustomerRequirementFilterProperty, TCustomerRequirementFilterExpression>({
        adapter: customerRequirementFiltersAdapter,
        initialExpression: {},
        options: {
          expression: {
            clearFilterOptions: { label: "清除筛选", onFilterClear: () => undefined },
          },
        },
      }),
    // 实例只跟着项目换
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projectId]
  );

  useEffect(() => {
    filter.configManager.registerAll(configs);
    filter.configManager.setAreConfigsReady(true);
  }, [configs, filter]);

  return filter;
};
