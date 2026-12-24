/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useLayoutEffect, useRef, useState } from "react";
import { CheckIcon } from "@plane/propel/icons";
import { Tooltip } from "@plane/propel/tooltip";
import { isElementTruncated } from "@/helpers/filter-dropdown.helper";

type Props = {
  icon?: React.ReactNode;
  isChecked: boolean;
  title: React.ReactNode;
  onClick?: () => void;
  multiple?: boolean;
  activePulse?: boolean;
};

export function FilterOption(props: Props) {
  const { icon, isChecked, multiple = true, onClick, title, activePulse = false } = props;
  const titleRef = useRef<HTMLDivElement | null>(null);
  const [isTruncated, setIsTruncated] = useState(false);
  const [fallbackText, setFallbackText] = useState("");

  useLayoutEffect(() => {
    const el = titleRef.current;
    setIsTruncated(isElementTruncated(el));
    if (typeof title !== "string") {
      setFallbackText(el?.textContent?.trim() ?? "");
    }
  }, [title, activePulse]);

  const tooltipText = typeof title === "string" ? title : fallbackText;

  return (
    <Tooltip
      tooltipContent={tooltipText}
      position="right"
      sideOffset={10}
      openDelay={250}
      disabled={!isTruncated || !tooltipText}
      className="pointer-events-none z-[1300] max-w-sm"
    >
      <button
        type="button"
        className="flex w-full items-center gap-2 rounded-sm p-1.5 hover:bg-layer-transparent-hover"
        onMouseEnter={() => {
          const el = titleRef.current;
          const truncated = isElementTruncated(el);
          if (truncated !== isTruncated) setIsTruncated(truncated);
          if (typeof title !== "string") {
            const text = el?.textContent?.trim() ?? "";
            if (text !== fallbackText) setFallbackText(text);
          }
        }}
        onClick={onClick}
      >
        <div
          className={`grid h-3 w-3 flex-shrink-0 place-items-center border ${
            isChecked ? "border-accent-strong bg-accent-primary text-on-color" : "border-strong"
          } ${multiple ? "rounded-xs" : "rounded-full"}`}
        >
          {isChecked && <CheckIcon width={10} height={10} strokeWidth={3} />}
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {icon && <div className="grid w-5 flex-shrink-0 place-items-center">{icon}</div>}
          <div ref={titleRef} className="min-w-0 flex-1 truncate text-left text-caption-sm-regular text-secondary">
            {title}
          </div>
        </div>
        {activePulse && (
          <div className="ml-auto h-2 w-2 flex-shrink-0 animate-pulse rounded-full bg-accent-primary text-caption-sm-regular" />
        )}
      </button>
    </Tooltip>
  );
}
