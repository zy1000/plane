/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import React from "react";
import { PlusIcon } from "@plane/propel/icons";
import { cn } from "@plane/utils";

type Props = {
  customButton?: React.ReactNode;
  className?: string;
  disabled?: boolean;
  onClick?: () => void;
};

export const IssueAttachmentActionButton = function IssueAttachmentActionButton(props: Props) {
  const { customButton, className, disabled = false, onClick } = props;

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick?.();
      }}
      className={cn(
        "inline-flex min-w-0 items-center justify-center gap-1 outline-none focus-visible:ring-0 disabled:cursor-not-allowed",
        className
      )}
    >
      {customButton ? customButton : <PlusIcon className="h-4 w-4" />}
    </button>
  );
};
