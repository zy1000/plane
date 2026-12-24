/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { CircleDashed } from "lucide-react";
import type { TSupportedFilterFieldConfigs, IFilterOption, TFilterValue } from "@plane/types";
import { cn } from "@plane/utils";
// local imports
import { COMMON_FILTER_ITEM_BORDER_CLASSNAME } from "../../shared";

type TLoadOptionsProps<V extends TFilterValue> = {
  config: TSupportedFilterFieldConfigs<V>;
  setOptions: (options: IFilterOption<V>[]) => void;
  setLoading?: (loading: boolean) => void;
};

export const loadOptions = async <V extends TFilterValue>(props: TLoadOptionsProps<V>) => {
  const { config, setOptions, setLoading } = props;

  // if the config has a getOptions function, load the options
  if ("getOptions" in config && typeof config.getOptions === "function") {
    setLoading?.(true);
    try {
      const result = await config.getOptions();
      setOptions(result);
    } catch (error) {
      console.error("Failed to load options:", error);
    } finally {
      setLoading?.(false);
    }
  }
};

export const getFormattedOptions = <V extends TFilterValue>(options: IFilterOption<V>[]) =>
  options.map((option) => {
    const icon = option.icon ?? (option.isEmptyOption ? <CircleDashed className="size-3.5 text-tertiary" /> : null);
    const labelText = option.label.toString();
    const extraSearch = option.searchText?.trim();
    const baseQuery = extraSearch ? `${labelText} ${extraSearch}`.toLowerCase() : labelText.toLowerCase();
    return {
      value: option.value,
      content: (
        <div className="flex min-w-0 items-center gap-2 transition-all duration-200 ease-in-out">
          {icon && (
            <span className={cn("shrink-0 transition-transform duration-200", option.iconClassName)}>{icon}</span>
          )}
          <span className={cn("min-w-0 flex-1 truncate", option.isEmptyOption && "text-primary")}>{option.label}</span>
        </div>
      ),
      query: option.isEmptyOption ? `${baseQuery} 空值 为空 未分配 empty null` : baseQuery,
      disabled: option.disabled,
      tooltip: option.description,
      rowTooltip: option.tooltipContent ?? labelText,
      rowTooltipMode: option.tooltipContent ? ("always" as const) : ("truncated" as const),
      rowTooltipClassName: option.tooltipClassName,
      dividerAfter: option.dividerAfter,
    };
  });

export const getCommonCustomSearchSelectProps = (isDisabled?: boolean, optionsClassName = "w-56") => ({
  customButtonClassName: cn(
    "h-full w-full px-2 text-13 font-regular transition-all duration-300 ease-in-out",
    !isDisabled && COMMON_FILTER_ITEM_BORDER_CLASSNAME,
    isDisabled && "hover:bg-surface-1"
  ),
  optionsClassName,
  maxHeight: "md" as const,
  searchPlaceholder: "搜索",
  noResultsMessage: "没有匹配项",
});
