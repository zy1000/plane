/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { MouseEvent } from "react";
import { useRef } from "react";
import { observer } from "mobx-react";
import { useParams, usePathname, useSearchParams } from "next/navigation";
import { CheckIcon } from "@plane/propel/icons";
import { Tooltip } from "@plane/propel/tooltip";
// plane imports
import { CircularProgressIndicator, ControlLink, Row } from "@plane/ui";
import { calculateCycleProgress, cn, generateQueryParams } from "@plane/utils";
// hooks
import { useCycle } from "@/hooks/store/use-cycle";
import { useCycleFilter } from "@/hooks/store/use-cycle-filter";
import { useAppRouter } from "@/hooks/use-app-router";
import { usePlatformOS } from "@/hooks/use-platform-os";
// local imports
import { CycleOverdueTag } from "../cycle-overdue-tag";
import { getCycleOverdueToneTextClass, getCycleRowTone } from "../cycle-overdue-utils";
import { CycleListItemAction, getCycleRowLayoutFlags } from "./cycle-list-item-action";

type TCyclesListItem = {
  cycleId: string;
  handleEditCycle?: () => void;
  handleDeleteCycle?: () => void;
  handleAddToFavorites?: () => void;
  handleRemoveFromFavorites?: () => void;
  workspaceSlug: string;
  projectId: string;
  className?: string;
};

const INTERACTIVE_ROW_TARGET_SELECTOR =
  'button, a, input, select, textarea, [role="button"], [role="menuitem"], [role="option"], [role="listbox"]';

export const CyclesListItem = observer(function CyclesListItem(props: TCyclesListItem) {
  const { cycleId, workspaceSlug, projectId, className = "" } = props;
  // refs
  const parentRef = useRef<HTMLDivElement>(null);
  // router
  const router = useAppRouter();
  const { projectId: routerProjectId } = useParams();
  const searchParams = useSearchParams();
  const pathname = usePathname();
  // hooks
  const { isMobile } = usePlatformOS();
  // store hooks
  const { getCycleById } = useCycle();
  const { currentProjectDisplayFilters } = useCycleFilter();

  // derived values
  const cycleDetails = getCycleById(cycleId);

  if (!cycleDetails) return null;

  const layoutFlags = getCycleRowLayoutFlags(cycleDetails, currentProjectDisplayFilters, Boolean(routerProjectId));

  // computed
  const cycleStatus = cycleDetails.status ?? "not_started";
  const isActive = cycleStatus === "in_progress";
  const overdueTone = getCycleRowTone(cycleDetails);
  const progress = calculateCycleProgress(cycleDetails);
  const isPeeked = searchParams.get("peekCycle") === cycleId;
  const itemLink = `/${workspaceSlug}/projects/${projectId}/cycles/${cycleDetails.id}/overview`;
  const titleText = cycleDetails.name ?? "";

  const toggleCycleOverview = () => {
    const query = generateQueryParams(searchParams, ["peekCycle"]);
    if (isPeeked) {
      router.push(`${pathname}?${query}`);
    } else {
      router.push(`${pathname}?${query && `${query}&`}peekCycle=${cycleId}`);
    }
  };

  const handleTitleLinkClick = (e: MouseEvent<HTMLAnchorElement>) => {
    e.stopPropagation();
    if (cycleDetails.archived_at) {
      e.preventDefault();
      toggleCycleOverview();
      return;
    }
    router.push(itemLink);
  };

  const handleRowClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.defaultPrevented) return;
    // 拦截通过 Portal 渲染的浮层（日历、下拉菜单、弹窗、右键菜单）在 React 树上的合成冒泡事件
    if (parentRef.current && !parentRef.current.contains(e.target as Node)) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(INTERACTIVE_ROW_TARGET_SELECTOR)) return;

    if (cycleDetails.archived_at) {
      toggleCycleOverview();
      return;
    }

    if (e.metaKey || e.ctrlKey) {
      window.open(itemLink, "_blank");
      return;
    }

    router.push(itemLink);
  };

  const { hasVisibleProperties, useWideContainerBreakpoint } = layoutFlags;

  return (
    <div ref={parentRef} className="@container relative">
      <Row
        onClick={handleRowClick}
        className={cn(
          "group/cycle-row grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-1.5 border-b border-subtle bg-layer-transparent py-2.5 text-13 transition-colors hover:bg-layer-transparent-hover",
          hasVisibleProperties
            ? useWideContainerBreakpoint
              ? "@7xl:min-h-[52px] @7xl:grid-cols-[minmax(320px,1fr)_auto_auto] @7xl:gap-x-4 @7xl:gap-y-0 @7xl:py-2"
              : "@5xl:min-h-[52px] @5xl:grid-cols-[minmax(280px,1fr)_auto_auto] @5xl:gap-x-4 @5xl:gap-y-0 @5xl:py-2"
            : "min-h-[52px] py-2",
          isPeeked && "bg-accent-primary/5 hover:bg-accent-primary/10",
          className
        )}
      >
        <div className="col-start-1 row-start-1 flex min-w-0 items-center gap-2.5">
          <ControlLink
            className="flex min-w-0 items-center gap-3 overflow-hidden"
            href={itemLink}
            target="_self"
            onClick={handleTitleLinkClick}
          >
            <span className="flex flex-shrink-0 items-center">
              <CircularProgressIndicator size={32} percentage={progress} strokeWidth={3.5}>
                {progress === 100 ? (
                  <CheckIcon className="h-3.5 w-3.5 stroke-2 text-primary" />
                ) : (
                  <span className="text-[9.5px] font-medium tabular-nums leading-none text-primary">{`${progress}%`}</span>
                )}
              </CircularProgressIndicator>
            </span>
            <Tooltip tooltipContent={titleText} position="top" isMobile={isMobile}>
              <span
                className={cn(
                  "min-w-0 truncate text-sm font-medium transition-colors",
                  overdueTone === "default"
                    ? "text-primary group-hover/cycle-row:text-accent-primary"
                    : getCycleOverdueToneTextClass(overdueTone)
                )}
              >
                {titleText}
              </span>
            </Tooltip>
          </ControlLink>
          <CycleOverdueTag
            cycleDetails={cycleDetails}
            workspaceSlug={workspaceSlug}
            projectId={projectId}
            cycleId={cycleDetails.id}
          />
        </div>

        <CycleListItemAction
          workspaceSlug={workspaceSlug}
          projectId={projectId}
          cycleId={cycleId}
          cycleDetails={cycleDetails}
          parentRef={parentRef}
          isActive={isActive}
        />
      </Row>
    </div>
  );
});
