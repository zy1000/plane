import { useEffect, useMemo } from "react";
import { FilterInstance } from "@plane/shared-state";
import type { TFilterConfig } from "@plane/types";
import { clarificationFiltersAdapter } from "./adapter";
import type { TClarificationFilterExpression, TClarificationFilterProperty } from "./types";

export const useClarificationFilter = ({
  configs,
  scopeKey,
}: {
  configs: TFilterConfig<TClarificationFilterProperty>[];
  scopeKey: string;
}) => {
  const filter = useMemo(
    () =>
      new FilterInstance<TClarificationFilterProperty, TClarificationFilterExpression>({
        adapter: clarificationFiltersAdapter,
        initialExpression: {},
        options: {
          expression: {
            clearFilterOptions: { label: "清除筛选", onFilterClear: () => undefined },
          },
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scopeKey]
  );

  useEffect(() => {
    filter.configManager.registerAll(configs);
    filter.configManager.setAreConfigsReady(true);
  }, [configs, filter]);

  return filter;
};
