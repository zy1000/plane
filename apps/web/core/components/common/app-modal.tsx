"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Modal as AntdModal } from "antd";
import type { ModalProps as AntdModalProps } from "antd";
import {
  ModalFullscreenButton,
  ModalFullscreenContext,
  animateModalResize,
  computeModalFullscreenButtonPos,
} from "@plane/ui";
import { cn } from "@plane/utils";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export type TAppModalProps = AntdModalProps & {
  /** 是否允许全屏切换（默认开启；本就固定全屏预览的弹窗可传 false） */
  fullscreenable?: boolean;
  /** 默认是否全屏打开 */
  defaultFullScreen?: boolean;
};

type TButtonPos = { top: number; right: number };

const DEFAULT_ANTD_BUTTON_POS: TButtonPos = { top: 12, right: 52 };
const FULLSCREEN_BTN_SIZE = 32;
const FULLSCREEN_BTN_GAP = 4;

const computeAntdModalButtonPos = (shellEl: HTMLElement): TButtonPos => {
  const shellRect = shellEl.getBoundingClientRect();
  if (shellRect.width <= 0 || shellRect.height <= 0) return DEFAULT_ANTD_BUTTON_POS;

  // 消除 antd antZoomIn 入场缩放（scale 0.2 -> 1）带来的坐标畸变
  const scaleX = shellEl.offsetWidth > 0 ? shellRect.width / shellEl.offsetWidth : 1;
  const scaleY = shellEl.offsetHeight > 0 ? shellRect.height / shellEl.offsetHeight : 1;
  if (scaleX < 0.05 || scaleY < 0.05) return DEFAULT_ANTD_BUTTON_POS;

  const antCloseBtn = shellEl.querySelector<HTMLElement>(".ant-modal-close");
  if (antCloseBtn) {
    const closeRect = antCloseBtn.getBoundingClientRect();
    const closeW = closeRect.width / scaleX;
    const closeH = closeRect.height / scaleY;
    if (closeW > 0 && closeH > 0) {
      const top = Math.max(
        4,
        Math.round((closeRect.top - shellRect.top) / scaleY + (closeH - FULLSCREEN_BTN_SIZE) / 2)
      );
      const right = Math.max(4, Math.round((shellRect.right - closeRect.left) / scaleX + FULLSCREEN_BTN_GAP));
      return { top, right };
    }
  }

  return computeModalFullscreenButtonPos(shellEl);
};

function AppModalBase(props: TAppModalProps) {
  const {
    fullscreenable = true,
    defaultFullScreen = false,
    open,
    width,
    centered,
    style,
    className,
    wrapClassName,
    modalRender: userModalRender,
    afterClose: userAfterClose,
    afterOpenChange: userAfterOpenChange,
    children,
    ...restProps
  } = props;

  const [isFullScreen, setIsFullScreenState] = useState(defaultFullScreen);
  const [customButtonCount, setCustomButtonCount] = useState(0);
  const [buttonPos, setButtonPos] = useState<TButtonPos>(DEFAULT_ANTD_BUTTON_POS);

  const openRef = useRef(Boolean(open));
  openRef.current = Boolean(open);
  const isFullScreenRef = useRef(isFullScreen);
  isFullScreenRef.current = isFullScreen;

  const shellNodeRef = useRef<HTMLDivElement | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const pendingFirstRectRef = useRef<DOMRect | null>(null);
  const animationRef = useRef<Animation | null>(null);
  const isAnimatingRef = useRef(false);

  const hasCustomButton = customButtonCount > 0;
  const showFallbackButton = fullscreenable && !hasCustomButton;
  const showFallbackButtonRef = useRef(showFallbackButton);
  showFallbackButtonRef.current = showFallbackButton;

  const captureFirstRect = useCallback(() => {
    const modalEl = shellNodeRef.current?.closest<HTMLElement>(".ant-modal");
    if (!modalEl) return;
    pendingFirstRectRef.current = modalEl.getBoundingClientRect();
    if (animationRef.current) {
      animationRef.current.cancel();
      animationRef.current = null;
    }
  }, []);

  const setIsFullScreen: React.Dispatch<React.SetStateAction<boolean>> = useCallback(
    (value) => {
      const prev = isFullScreenRef.current;
      const next = typeof value === "function" ? value(prev) : value;
      if (next === prev) return;
      captureFirstRect();
      isFullScreenRef.current = next;
      setIsFullScreenState(next);
    },
    [captureFirstRect]
  );

  const toggleFullScreen = useCallback(() => {
    setIsFullScreen((prev) => !prev);
  }, [setIsFullScreen]);

  const resetFullScreen = useCallback(() => {
    pendingFirstRectRef.current = null;
    if (animationRef.current) {
      animationRef.current.cancel();
      animationRef.current = null;
    }
    isFullScreenRef.current = defaultFullScreen;
    setIsFullScreenState(defaultFullScreen);
  }, [defaultFullScreen]);

  useEffect(() => {
    if (open) resetFullScreen();
  }, [open, resetFullScreen]);

  const registerCustomButton = useCallback(() => {
    setCustomButtonCount((count) => count + 1);
    return () => {
      setCustomButtonCount((count) => Math.max(0, count - 1));
    };
  }, []);

  const contextValue = useMemo(
    () =>
      fullscreenable
        ? {
            isFullScreen,
            setIsFullScreen,
            toggleFullScreen,
            registerCustomButton,
          }
        : null,
    [fullscreenable, isFullScreen, setIsFullScreen, toggleFullScreen, registerCustomButton]
  );

  const measureButtonPos = useCallback(() => {
    const node = shellNodeRef.current;
    if (!node || !openRef.current || !showFallbackButtonRef.current || isAnimatingRef.current) return;
    const next = computeAntdModalButtonPos(node);
    setButtonPos((prev) =>
      Math.abs(prev.top - next.top) <= 1 && Math.abs(prev.right - next.right) <= 1 ? prev : next
    );
  }, []);

  useIsomorphicLayoutEffect(() => {
    const firstRect = pendingFirstRectRef.current;
    pendingFirstRectRef.current = null;
    const modalEl = shellNodeRef.current?.closest<HTMLElement>(".ant-modal");
    if (!firstRect || !modalEl || !open) return;

    const anim = animateModalResize(modalEl, firstRect, {
      duration: isFullScreen ? 280 : 250,
      onStart: () => {
        isAnimatingRef.current = true;
      },
      onFinish: () => {
        if (animationRef.current === anim) animationRef.current = null;
        isAnimatingRef.current = false;
        measureButtonPos();
      },
    });
    animationRef.current = anim;
  }, [isFullScreen, open, measureButtonPos]);

  useEffect(
    () => () => {
      animationRef.current?.cancel();
      animationRef.current = null;
    },
    []
  );

  const shellRef = useCallback(
    (node: HTMLDivElement | null) => {
      cleanupRef.current?.();
      cleanupRef.current = null;
      shellNodeRef.current = node;
      if (!node || !openRef.current || !fullscreenable) return;

      let rafId = requestAnimationFrame(measureButtonPos);
      const timerId = window.setTimeout(measureButtonPos, 120);
      let debounceTimer: number | null = null;
      const scheduleMeasure = () => {
        if (!showFallbackButtonRef.current || isAnimatingRef.current) return;
        if (debounceTimer !== null) return;
        debounceTimer = window.setTimeout(() => {
          debounceTimer = null;
          cancelAnimationFrame(rafId);
          rafId = requestAnimationFrame(measureButtonPos);
        }, 120);
      };
      const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(scheduleMeasure) : null;
      ro?.observe(node);
      const mo = typeof MutationObserver !== "undefined" ? new MutationObserver(scheduleMeasure) : null;
      mo?.observe(node, { childList: true, subtree: true });

      cleanupRef.current = () => {
        cancelAnimationFrame(rafId);
        window.clearTimeout(timerId);
        if (debounceTimer !== null) window.clearTimeout(debounceTimer);
        ro?.disconnect();
        mo?.disconnect();
      };
    },
    [fullscreenable, measureButtonPos]
  );

  return (
    <ModalFullscreenContext.Provider value={contextValue}>
      <AntdModal
        {...restProps}
        open={open}
        width={isFullScreen ? "100%" : width}
        centered={isFullScreen ? false : centered}
        style={isFullScreen ? { ...style, top: 0, margin: 0, paddingBottom: 0, maxWidth: "none" } : style}
        className={cn(
          className,
          fullscreenable && "pms-ant-modal-fullscreenable",
          isFullScreen && "pms-ant-modal-fullscreen"
        )}
        wrapClassName={cn(wrapClassName, isFullScreen && "pms-ant-modal-fullscreen-wrap")}
        afterClose={() => {
          resetFullScreen();
          userAfterClose?.();
        }}
        afterOpenChange={(visible) => {
          if (visible) measureButtonPos();
          userAfterOpenChange?.(visible);
        }}
        modalRender={(modalNode) => {
          const content = (
            <div ref={shellRef} data-ant-modal-shell="" className="pointer-events-auto relative">
              {modalNode}
              {showFallbackButton && (
                <ModalFullscreenButton
                  internal
                  isFullScreen={isFullScreen}
                  onToggle={toggleFullScreen}
                  className="absolute z-[1011]"
                  style={buttonPos}
                />
              )}
            </div>
          );
          return userModalRender ? userModalRender(content) : content;
        }}
      >
        {children}
      </AntdModal>
    </ModalFullscreenContext.Provider>
  );
}

export const AppModal = Object.assign(AppModalBase, {
  confirm: AntdModal.confirm,
  info: AntdModal.info,
  success: AntdModal.success,
  error: AntdModal.error,
  warning: AntdModal.warning,
  warn: AntdModal.warn,
  useModal: AntdModal.useModal,
  destroyAll: AntdModal.destroyAll,
});
