/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import React from "react";
// ui
import { Tooltip } from "@plane/propel/tooltip";
import { Row } from "@plane/ui";
// helpers
import { cn } from "@plane/utils";
import { handleTableRowClick } from "@/helpers/table-interaction";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";

interface IListItemProps {
  id?: string;
  title: string;
  itemLink: string;
  onItemClick?: (e: React.MouseEvent<any>) => void;
  prependTitleElement?: React.ReactNode;
  appendTitleElement?: React.ReactNode;
  actionableItems?: React.ReactNode;
  isMobile?: boolean;
  parentRef: React.RefObject<HTMLDivElement>;
  disableLink?: boolean;
  className?: string;
  itemClassName?: string;
  titleClassName?: string;
  actionItemContainerClassName?: string;
  isSidebarOpen?: boolean;
  quickActionElement?: React.ReactNode;
  preventDefaultProgress?: boolean;
  leftElementClassName?: string;
  rightElementClassName?: string;
}

export function ListItem(props: IListItemProps) {
  const {
    id,
    title,
    prependTitleElement,
    appendTitleElement,
    actionableItems,
    itemLink,
    onItemClick,
    isMobile = false,
    parentRef,
    disableLink = false,
    className = "",
    actionItemContainerClassName = "",
    isSidebarOpen = false,
    quickActionElement,
    itemClassName = "",
    titleClassName = "",
    preventDefaultProgress = false,
    leftElementClassName = "",
    rightElementClassName = "",
  } = props;

  // router
  const router = useAppRouter();

  // handlers
  const handleRowClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (disableLink) return;
    handleTableRowClick(
      e,
      () => {
        if (onItemClick) onItemClick(e);
        else router.push(itemLink);
      },
      { href: itemLink }
    );
  };

  return (
    <div ref={parentRef} className="relative">
      <Row
        onClick={handleRowClick}
        className={cn(
          "group flex min-h-[52px] w-full flex-col items-center justify-between gap-3 border-b border-subtle bg-layer-transparent py-4 text-13 hover:bg-layer-transparent-hover",
          !disableLink && "cursor-pointer",
          { "xl:flex-row xl:gap-5 xl:py-0": isSidebarOpen, "lg:flex-row lg:gap-5 lg:py-0": !isSidebarOpen },
          className
        )}
      >
        <div className={cn("relative flex w-full items-center justify-between gap-3 truncate", itemClassName)}>
          <div
            id={id}
            className="relative flex w-full min-w-0 items-center gap-3 overflow-hidden"
            data-prevent-progress={preventDefaultProgress}
          >
            <div className={cn("flex items-center gap-4 min-w-0 truncate", leftElementClassName)}>
              {prependTitleElement && <span className="flex items-center flex-shrink-0">{prependTitleElement}</span>}
              <Tooltip tooltipContent={title} position="top" isMobile={isMobile}>
                <span
                  className={cn(
                    "truncate text-sm max-w-full md:max-w-[30rem] lg:max-w-[42rem]",
                    titleClassName
                  )}
                >
                  {title}
                </span>
              </Tooltip>
            </div>
            {appendTitleElement && (
              <span className={cn("flex flex-shrink-0 items-center", rightElementClassName)}>{appendTitleElement}</span>
            )}
          </div>
          {quickActionElement && (
            <div data-row-click-ignore="true" onClick={(e) => e.stopPropagation()} className="flex shrink-0 items-center">
              {quickActionElement}
            </div>
          )}
        </div>
        {actionableItems && (
          <div
            data-row-click-ignore="true"
            onClick={(e) => e.stopPropagation()}
            className={cn(
              "relative flex w-full flex-shrink-0 flex-wrap items-center justify-start gap-4 cursor-default",
              {
                "xl:w-auto xl:flex-shrink-0 xl:flex-nowrap": isSidebarOpen,
                "lg:w-auto lg:flex-shrink-0 lg:flex-nowrap": !isSidebarOpen,
              },
              actionItemContainerClassName
            )}
          >
            {actionableItems}
          </div>
        )}
      </Row>
    </div>
  );
}
