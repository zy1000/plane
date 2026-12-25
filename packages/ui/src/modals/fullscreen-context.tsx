/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import React, { createContext, useContext, useEffect } from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import { Tooltip } from "@plane/propel/tooltip";
import { cn } from "../utils";

export type TModalFullscreenContext = {
  isFullScreen: boolean;
  setIsFullScreen: React.Dispatch<React.SetStateAction<boolean>>;
  toggleFullScreen: () => void;
  registerCustomButton: () => () => void;
};

export const ModalFullscreenContext = createContext<TModalFullscreenContext | null>(null);

export const useModalFullscreen = () => useContext(ModalFullscreenContext);

export const getModalFullscreenLabels = () => {
  const isEnglish =
    typeof document !== "undefined" &&
    typeof document.documentElement?.lang === "string" &&
    document.documentElement.lang.toLowerCase().startsWith("en");
  return isEnglish
    ? { enter: "Full screen", exit: "Exit full screen" }
    : { enter: "全屏", exit: "退出全屏" };
};

export type TModalFullscreenButtonProps = {
  className?: string;
  iconClassName?: string;
  enterLabel?: string;
  exitLabel?: string;
  /** 受控模式（非 ModalCore 场景如 antd Modal 复用同一外观） */
  isFullScreen?: boolean;
  onToggle?: () => void;
  /** ModalCore 内部兜底按钮专用：不向 Context 注册自定义按钮 */
  internal?: boolean;
  style?: React.CSSProperties;
};

export function ModalFullscreenButton(props: TModalFullscreenButtonProps) {
  const {
    className,
    iconClassName,
    enterLabel,
    exitLabel,
    isFullScreen: controlledFullScreen,
    onToggle,
    internal = false,
    style,
  } = props;

  const ctx = useModalFullscreen();
  const registerCustomButton = ctx?.registerCustomButton;

  useEffect(() => {
    if (internal || !registerCustomButton) return;
    return registerCustomButton();
  }, [internal, registerCustomButton]);

  const isFullScreen = controlledFullScreen ?? ctx?.isFullScreen ?? false;
  const handleToggle = onToggle ?? ctx?.toggleFullScreen;

  if (!handleToggle) return null;

  const defaults = getModalFullscreenLabels();
  const label = isFullScreen ? (exitLabel ?? defaults.exit) : (enterLabel ?? defaults.enter);

  return (
    <Tooltip tooltipContent={label} position="bottom" className="z-[1500]!">
      <button
        type="button"
        data-modal-fullscreen-toggle="true"
        onClick={handleToggle}
        aria-label={label}
        aria-pressed={isFullScreen}
        style={style}
        className={cn(
          "grid size-8 shrink-0 cursor-pointer place-items-center rounded-md text-tertiary outline-none transition-colors hover:bg-layer-transparent-hover hover:text-primary focus:outline-none focus-visible:ring-1 focus-visible:ring-accent-strong",
          className
        )}
      >
        {isFullScreen ? (
          <Minimize2 className={cn("size-[15px]", iconClassName)} strokeWidth={1.75} />
        ) : (
          <Maximize2 className={cn("size-[15px]", iconClassName)} strokeWidth={1.75} />
        )}
      </button>
    </Tooltip>
  );
}
