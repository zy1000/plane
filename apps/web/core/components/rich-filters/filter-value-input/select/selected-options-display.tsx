/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Transition } from "@headlessui/react";
// plane imports
import { Tooltip } from "@plane/propel/tooltip";
import type { SingleOrArray, IFilterOption, TFilterValue } from "@plane/types";
import { cn, toFilterArray } from "@plane/utils";
// helpers
import { isElementTruncated } from "@/helpers/filter-dropdown.helper";
import { EMPTY_FILTER_PLACEHOLDER_TEXT } from "../../shared";

const MAX_RICH_TOOLTIP_ITEMS = 6;
const MAX_TEXT_TOOLTIP_ITEMS = 12;

type TSelectedOptionsDisplayProps<V extends TFilterValue> = {
  selectedValue: SingleOrArray<V>;
  options: IFilterOption<V>[];
  displayCount?: number;
  emptyValue?: string;
  fallbackText?: string;
};

export function SelectedOptionsDisplay<V extends TFilterValue>(props: TSelectedOptionsDisplayProps<V>) {
  const { selectedValue, options, displayCount = 2, emptyValue = EMPTY_FILTER_PLACEHOLDER_TEXT, fallbackText } = props;
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const [isTruncated, setIsTruncated] = useState(false);

  // derived values
  const selectedArray = toFilterArray(selectedValue);
  const remainingCount = selectedArray.length - displayCount;
  const selectedOptions = useMemo(
    () =>
      selectedArray
        .map((value) => options.find((opt) => opt.value === value))
        .filter(Boolean) as IFilterOption<V>[],
    [selectedArray, options]
  );

  const hasCustomTooltip = selectedOptions.some((option) => option.tooltipContent != null);
  const customTooltipClassName = selectedOptions.find((option) => option.tooltipClassName)?.tooltipClassName;
  const needsTruncateCheck = selectedOptions.length > 0 && !hasCustomTooltip && remainingCount <= 0;
  const displayedSignature = selectedOptions
    .slice(0, displayCount)
    .map((option) => `${option.id}:${option.chipLabel ?? option.label}`)
    .join("|");

  useLayoutEffect(() => {
    if (!needsTruncateCheck) {
      setIsTruncated(false);
      return;
    }
    setIsTruncated(isElementTruncated(containerRef.current));
  }, [needsTruncateCheck, displayedSignature]);

  // When no value is selected, display the empty value
  if (selectedArray.length === 0) {
    return <span className="text-placeholder">{emptyValue}</span>;
  }

  // When no options are found but we have a fallback text
  if (options.length === 0) {
    return <span className="text-placeholder">{fallbackText ?? `${selectedArray.length} option(s) selected`}</span>;
  }

  const shouldShowTooltip = hasCustomTooltip || remainingCount > 0 || isTruncated;

  const tooltipContent = hasCustomTooltip ? (
    <span className="flex flex-col text-left whitespace-normal">
      {selectedOptions.slice(0, MAX_RICH_TOOLTIP_ITEMS).map((option, idx) => (
        <span key={option.id} className={cn("block", idx > 0 && "mt-2 border-t border-subtle pt-2")}>
          {option.tooltipContent ?? option.label}
        </span>
      ))}
      {selectedOptions.length > MAX_RICH_TOOLTIP_ITEMS && (
        <span className="mt-2 block border-t border-subtle pt-1.5 text-11 text-tertiary">
          等共 {selectedOptions.length} 项
        </span>
      )}
    </span>
  ) : selectedOptions.length === 1 ? (
    selectedOptions[0].label
  ) : (
    <span className="flex flex-col gap-1 text-left whitespace-normal">
      {selectedOptions.slice(0, MAX_TEXT_TOOLTIP_ITEMS).map((option) => (
        <span key={option.id} className="block break-words">
          {option.label}
        </span>
      ))}
      {selectedOptions.length > MAX_TEXT_TOOLTIP_ITEMS && (
        <span className="mt-0.5 block border-t border-subtle pt-1 text-11 text-tertiary">
          等共 {selectedOptions.length} 项
        </span>
      )}
    </span>
  );

  const handleMouseEnter = () => {
    if (!needsTruncateCheck) return;
    const truncated = isElementTruncated(containerRef.current);
    if (truncated !== isTruncated) setIsTruncated(truncated);
  };

  return (
    <Tooltip
      tooltipContent={tooltipContent}
      position="top"
      openDelay={250}
      disabled={!shouldShowTooltip || selectedOptions.length === 0}
      className={cn("pointer-events-none z-[1300] max-w-sm", customTooltipClassName)}
    >
      <span className="flex h-full min-w-0 items-center" onMouseEnter={handleMouseEnter}>
        <span ref={containerRef} className="flex h-full items-center overflow-hidden">
          {selectedOptions.slice(0, displayCount).map((option, index) => (
            <React.Fragment key={option.id ?? index}>
              <span className="flex items-center whitespace-nowrap">
                {option?.icon && !option.isEmptyOption && (
                  <span className={cn("mr-1 shrink-0", option.iconClassName)}>{option.icon}</span>
                )}
                <span className={cn("max-w-24 truncate", option.isEmptyOption && "font-medium text-accent-primary")}>
                  {option?.chipLabel ?? option?.label}
                </span>
              </span>
              {index < Math.min(displayCount, selectedOptions.length) - 1 && (
                <span className="mx-1 text-tertiary">,</span>
              )}
            </React.Fragment>
          ))}
          {remainingCount > 0 && (
            <Transition
              show
              appear
              enter="transition-opacity duration-300"
              enterFrom="opacity-0"
              enterTo="opacity-100"
              className="ml-1 whitespace-nowrap text-tertiary"
            >
              +{remainingCount}
            </Transition>
          )}
        </span>
      </span>
    </Tooltip>
  );
}
