/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useLayoutEffect, useRef, useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Tooltip } from "@plane/propel/tooltip";
import { cn } from "@plane/propel/utils";
import type { IFilterInstance } from "@plane/shared-state";
import type { TExternalFilter, TFilterProperty, TSupportedOperators } from "@plane/types";
// helpers
import { isElementTruncated } from "@/helpers/filter-dropdown.helper";
// local imports
import { AddFilterDropdown } from "../add-filters/dropdown";
import { COMMON_FILTER_ITEM_BORDER_CLASSNAME } from "../shared";

interface IFilterItemPropertyProps<P extends TFilterProperty, E extends TExternalFilter> {
  conditionId: string;
  icon: React.FC<React.SVGAttributes<SVGElement>> | undefined;
  isDisabled?: boolean;
  filter: IFilterInstance<P, E>;
  label: string;
  tooltipContent?: React.ReactNode | undefined;
}

export const FilterItemProperty = observer(function FilterItemProperty<
  P extends TFilterProperty,
  E extends TExternalFilter,
>(props: IFilterItemPropertyProps<P, E>) {
  const { conditionId, filter, isDisabled } = props;

  if (isDisabled) {
    return <PropertyButton {...props} />;
  }

  const handleFilterSelect = (property: P, operator: TSupportedOperators, isNegation: boolean) => {
    filter.updateConditionProperty(conditionId, property, operator, isNegation);
  };

  return (
    <AddFilterDropdown
      {...props}
      handleFilterSelect={handleFilterSelect}
      customButton={<PropertyButton {...props} />}
    />
  );
});

type TPropertyButtonProps<P extends TFilterProperty, E extends TExternalFilter> = IFilterItemPropertyProps<P, E> & {
  className?: string;
};

function PropertyButton<P extends TFilterProperty, E extends TExternalFilter>(props: TPropertyButtonProps<P, E>) {
  const { icon: Icon, label, tooltipContent, className } = props;
  const labelRef = useRef<HTMLSpanElement | null>(null);
  const [isTruncated, setIsTruncated] = useState(false);

  const needsTruncateCheck = !tooltipContent;
  useLayoutEffect(() => {
    if (!needsTruncateCheck) {
      setIsTruncated(false);
      return;
    }
    setIsTruncated(isElementTruncated(labelRef.current));
  }, [needsTruncateCheck, label]);

  const effectiveTooltip = tooltipContent ?? (isTruncated ? label : undefined);

  return (
    <Tooltip
      tooltipContent={effectiveTooltip}
      position="bottom-start"
      disabled={!effectiveTooltip}
      className="pointer-events-none z-[1300] max-w-sm"
    >
      <div
        className={cn(
          "flex h-full min-w-0 items-center gap-1 px-2 py-[5px] text-11 text-tertiary",
          COMMON_FILTER_ITEM_BORDER_CLASSNAME,
          className
        )}
        onMouseEnter={() => {
          if (!needsTruncateCheck) return;
          const truncated = isElementTruncated(labelRef.current);
          if (truncated !== isTruncated) setIsTruncated(truncated);
        }}
      >
        {Icon && (
          <div className="flex-shrink-0 transition-transform duration-200 ease-in-out">
            <Icon className="size-3.5" />
          </div>
        )}
        <span ref={labelRef} className="truncate">
          {label}
        </span>
      </div>
    </Tooltip>
  );
}
