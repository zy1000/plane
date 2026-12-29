/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import React from "react";
// helpers
import { cn } from "@plane/utils";

type Props = {
  children: React.ReactNode;
  elementRef: React.RefObject<HTMLDivElement>;
  isMenuActive?: boolean;
  isDragging?: boolean;
};

export function FavoriteItemWrapper(props: Props) {
  const { children, elementRef, isMenuActive = false, isDragging = false } = props;
  return (
    <>
      <div
        ref={elementRef}
        className={cn(
          "group/project-item relative flex w-full items-center rounded-md px-2 py-1.5 text-primary select-none hover:bg-layer-transparent-hover",
          {
            "bg-surface-2": isMenuActive,
            "bg-layer-1 opacity-60": isDragging,
          }
        )}
      >
        {children}
      </div>
    </>
  );
}
