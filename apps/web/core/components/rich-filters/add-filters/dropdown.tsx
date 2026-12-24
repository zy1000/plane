/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import React from "react";
import { observer } from "mobx-react";
// plane imports
import { setToast, TOAST_TYPE } from "@plane/propel/toast";
import type { IFilterInstance } from "@plane/shared-state";
import type { TExternalFilter, TFilterProperty, TSupportedOperators } from "@plane/types";
import { CustomSearchSelect } from "@plane/ui";
import { getOperatorForPayload } from "@plane/utils";
// helpers
import { getAdaptiveFilterWidthClass } from "@/helpers/filter-dropdown.helper";

export type TAddFilterDropdownProps<P extends TFilterProperty, E extends TExternalFilter> = {
  customButton: React.ReactNode;
  buttonConfig?: {
    className?: string;
    defaultOpen?: boolean;
    isDisabled?: boolean;
  };
  filter: IFilterInstance<P, E>;
  handleFilterSelect: (property: P, operator: TSupportedOperators, isNegation: boolean) => void;
};

export const AddFilterDropdown = observer(function AddFilterDropdown<
  P extends TFilterProperty,
  E extends TExternalFilter,
>(props: TAddFilterDropdownProps<P, E>) {
  const { filter, customButton, buttonConfig } = props;
  const { className, defaultOpen = false, isDisabled = false } = buttonConfig || {};

  const availableConfigs = filter.configManager.allAvailableConfigs;
  const hasRightContent = availableConfigs.some((config) => Boolean(config.rightContent));
  const optionsClassName = getAdaptiveFilterWidthClass(
    availableConfigs.map((config) => config.label),
    { extraWeight: hasRightContent ? 8 : 0 }
  );

  // Transform available filter configs to CustomSearchSelect options format
  const filterOptions = availableConfigs.map((config) => ({
    value: config.id,
    content: (
      <div className="flex min-w-0 items-center justify-between gap-2 text-secondary transition-all duration-200 ease-in-out">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {config.icon && (
            <config.icon className="size-4 shrink-0 text-tertiary transition-transform duration-200 ease-in-out" />
          )}
          <span className="min-w-0 truncate">{config.label}</span>
        </div>
        {config.rightContent && <span className="shrink-0">{config.rightContent}</span>}
      </div>
    ),
    query: config.label.toLowerCase(),
    rowTooltip: config.tooltipContent ?? config.label,
    rowTooltipMode: config.tooltipContent ? ("always" as const) : ("truncated" as const),
  }));
  // If all filters are applied, show disabled options
  const allFiltersApplied = filterOptions.length === 0;
  const displayOptions = allFiltersApplied
    ? [
        {
          value: "all_filters_applied",
          content: <div className="text-placeholder italic">已添加全部筛选条件</div>,
          query: "all filters applied",
          disabled: true,
        },
      ]
    : filterOptions;

  const handleFilterSelect = (property: P) => {
    const config = filter.configManager.getConfigByProperty(property);
    if (config?.firstOperator) {
      const { operator, isNegation } = getOperatorForPayload(config.firstOperator);
      props.handleFilterSelect(property, operator, isNegation);
    } else {
      setToast({
        title: "Filter configuration error",
        message: "This filter is not properly configured and cannot be applied",
        type: TOAST_TYPE.ERROR,
      });
    }
  };

  return (
    <div className="relative transition-all duration-200 ease-in-out">
      <CustomSearchSelect
        defaultOpen={defaultOpen}
        value={""}
        onChange={handleFilterSelect}
        options={displayOptions}
        optionsClassName={optionsClassName}
        maxHeight="2xl"
        placement="bottom-start"
        disabled={isDisabled}
        customButtonClassName={className}
        customButton={customButton}
        searchPlaceholder="搜索"
        noResultsMessage="没有匹配项"
      />
    </div>
  );
});
