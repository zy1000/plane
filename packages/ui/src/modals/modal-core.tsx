/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Dialog, Transition } from "@headlessui/react";
import React, { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
// constants
import { cn } from "../utils";
import { animateModalResize } from "./animate-resize";
import { EModalPosition, EModalWidth } from "./constants";
import { ModalFullscreenButton, ModalFullscreenContext } from "./fullscreen-context";
// helpers

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

type Props = {
  children: React.ReactNode;
  handleClose?: () => void;
  isOpen: boolean;
  position?: EModalPosition;
  width?: EModalWidth;
  className?: string;
  /**
   * 打开时聚焦的元素。不传时 Headless UI 聚焦面板内第一个可聚焦元素——
   * 若首个元素是关闭按钮，回车会直接关掉弹窗，此时必须显式指定。
   */
  initialFocus?: React.MutableRefObject<HTMLElement | null>;
  /** 是否允许全屏切换（默认开启；二次确认类小弹窗如 AlertModalCore 显式关闭） */
  fullscreenable?: boolean;
  /** 默认是否全屏打开 */
  defaultFullScreen?: boolean;
  /** 自定义 Dialog 层级等外层类（默认 z-30） */
  dialogClassName?: string;
  /** 标记 data-prevent-outside-click，避免从详情抽屉内打开时触发底层抽屉关闭 */
  preventOutsideClick?: boolean;
};

type TButtonPos = { top: number; right: number };

const DEFAULT_BUTTON_POS: TButtonPos = { top: 12, right: 16 };
const FULLSCREEN_BTN_SIZE = 32;
const FULLSCREEN_BTN_GAP = 4;

/**
 * 扫描弹窗右上角是否已有图标关闭按钮（X），若有则对齐到其左侧 4px 并垂直居中；
 * 若左侧紧邻其他交互元素则顺次避让，避免与标题栏控件重叠。
 */
export const computeModalFullscreenButtonPos = (panelEl: HTMLElement): TButtonPos => {
  const panelRect = panelEl.getBoundingClientRect();
  if (panelRect.width <= 0 || panelRect.height <= 0) return DEFAULT_BUTTON_POS;

  // 入场动画（如 antd scale(0.2)->1 或 HeadlessUI scale-95->100）期间需按缩放比还原未缩放 CSS 坐标
  const scaleX = panelEl.offsetWidth > 0 ? panelRect.width / panelEl.offsetWidth : 1;
  const scaleY = panelEl.offsetHeight > 0 ? panelRect.height / panelEl.offsetHeight : 1;
  if (scaleX < 0.05 || scaleY < 0.05) return DEFAULT_BUTTON_POS;
  const panelWidth = panelEl.offsetWidth || panelRect.width;

  const buttons = Array.from(panelEl.querySelectorAll<HTMLButtonElement>("button"));
  let closeBtn: HTMLButtonElement | null = null;
  let closeRect: DOMRect | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const btn of buttons) {
    if (btn.dataset.modalFullscreenToggle === "true") continue;
    const rect = btn.getBoundingClientRect();
    const btnW = rect.width / scaleX;
    const btnH = rect.height / scaleY;
    if (btnW <= 0 || btnH <= 0) continue;
    if (btnW > 44 || btnH > 44) continue;
    // 仅识别纯图标按钮（无文字且含 svg）
    if ((btn.textContent ?? "").trim().length > 0) continue;
    if (!btn.querySelector("svg")) continue;

    const topOffset = (rect.top - panelRect.top) / scaleY;
    const rightOffset = (panelRect.right - rect.right) / scaleX;
    if (topOffset < -2 || topOffset > 56 || rightOffset < -2 || rightOffset > 56) continue;

    const score = rightOffset * 2 + topOffset;
    if (score < bestScore) {
      bestScore = score;
      closeBtn = btn;
      closeRect = rect;
    }
  }

  if (!closeBtn || !closeRect) return DEFAULT_BUTTON_POS;

  const closeTop = (closeRect.top - panelRect.top) / scaleY;
  const closeBottom = (closeRect.bottom - panelRect.top) / scaleY;
  const closeLeft = (closeRect.left - panelRect.left) / scaleX;
  const closeH = closeRect.height / scaleY;

  const top = Math.max(4, Math.round(closeTop + (closeH - FULLSCREEN_BTN_SIZE) / 2));
  let targetLeft = closeLeft - FULLSCREEN_BTN_GAP - FULLSCREEN_BTN_SIZE;

  // 若关闭按钮同一父容器内左侧紧挨着其他可见控件（如 badge / 附加操作按钮），向左避让
  const parent = closeBtn.parentElement;
  if (parent) {
    const siblings = Array.from(parent.children).filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement && el !== closeBtn && el.dataset.modalFullscreenToggle !== "true"
    );
    // 最多避让两次，防止越界压到左侧标题
    for (let pass = 0; pass < 2; pass++) {
      let shifted = false;
      for (const sib of siblings) {
        const sRect = sib.getBoundingClientRect();
        const sW = sRect.width / scaleX;
        const sH = sRect.height / scaleY;
        if (sW <= 0 || sH <= 0) continue;
        const sTop = (sRect.top - panelRect.top) / scaleY;
        const sBottom = (sRect.bottom - panelRect.top) / scaleY;
        const verticalOverlap = sBottom > closeTop - 4 && sTop < closeBottom + 4;
        if (!verticalOverlap) continue;
        // 跳过占满左侧的标题区（宽度超过面板 40%）
        if (sW > panelWidth * 0.4) continue;
        const sLeft = (sRect.left - panelRect.left) / scaleX;
        const sRight = (sRect.right - panelRect.left) / scaleX;
        const horizontalOverlap = sRight > targetLeft - 2 && sLeft < targetLeft + FULLSCREEN_BTN_SIZE + 2;
        if (horizontalOverlap) {
          targetLeft = sLeft - FULLSCREEN_BTN_GAP - FULLSCREEN_BTN_SIZE;
          shifted = true;
        }
      }
      if (!shifted) break;
    }
  }

  const right = Math.max(4, Math.round(panelWidth - (targetLeft + FULLSCREEN_BTN_SIZE)));
  return { top, right };
};

export function ModalCore(props: Props) {
  const {
    children,
    handleClose,
    isOpen,
    position = EModalPosition.CENTER,
    width = EModalWidth.XXL,
    className = "",
    initialFocus,
    fullscreenable = true,
    defaultFullScreen = false,
    dialogClassName,
    preventOutsideClick = false,
  } = props;

  const [isFullScreen, setIsFullScreenState] = useState(defaultFullScreen);
  const [customButtonCount, setCustomButtonCount] = useState(0);
  const [fallbackButtonPos, setFallbackButtonPos] = useState<TButtonPos>(DEFAULT_BUTTON_POS);

  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const isFullScreenRef = useRef(isFullScreen);
  isFullScreenRef.current = isFullScreen;

  const panelRef = useRef<HTMLDivElement | null>(null);
  const panelInnerNodeRef = useRef<HTMLDivElement | null>(null);
  const wheelCleanupRef = useRef<(() => void) | null>(null);
  const posCleanupRef = useRef<(() => void) | null>(null);
  const pendingFirstRectRef = useRef<DOMRect | null>(null);
  const animationRef = useRef<Animation | null>(null);
  const isAnimatingRef = useRef(false);

  const hasCustomButton = customButtonCount > 0;
  const showFallbackButton = fullscreenable && !hasCustomButton;
  const showFallbackButtonRef = useRef(showFallbackButton);
  showFallbackButtonRef.current = showFallbackButton;

  const captureFirstRect = useCallback(() => {
    const panelEl = panelRef.current;
    if (!panelEl) return;
    // 若动画播放中途再次切换，先抓取当前实时盒再取消旧动画，实现无缝折返
    pendingFirstRectRef.current = panelEl.getBoundingClientRect();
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

  // 每次重新打开时确保回到默认尺寸（退场动画结束时也会经 afterLeave 预先重置）
  useEffect(() => {
    if (isOpen) resetFullScreen();
  }, [isOpen, resetFullScreen]);

  // 未传 handleClose（禁用 Esc 关窗）时，全屏态下按 Esc 仅退出全屏
  useEffect(() => {
    if (!fullscreenable || handleClose || !isOpen || !isFullScreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        setIsFullScreen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreenable, handleClose, isOpen, isFullScreen, setIsFullScreen]);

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

  const measureFallbackButtonPos = useCallback(() => {
    const node = panelInnerNodeRef.current;
    if (!node || !isOpenRef.current || !showFallbackButtonRef.current || isAnimatingRef.current) return;
    const next = computeModalFullscreenButtonPos(node);
    setFallbackButtonPos((prev) =>
      Math.abs(prev.top - next.top) <= 1 && Math.abs(prev.right - next.right) <= 1 ? prev : next
    );
  }, []);

  // 全屏状态变化后在绘制前启动 60fps 真实几何盒过渡动画
  useIsomorphicLayoutEffect(() => {
    const firstRect = pendingFirstRectRef.current;
    pendingFirstRectRef.current = null;
    const panelEl = panelRef.current;
    if (!firstRect || !panelEl || !isOpen) return;

    const anim = animateModalResize(panelEl, firstRect, {
      duration: isFullScreen ? 280 : 250,
      onStart: () => {
        isAnimatingRef.current = true;
      },
      onFinish: () => {
        if (animationRef.current === anim) animationRef.current = null;
        isAnimatingRef.current = false;
        measureFallbackButtonPos();
      },
    });
    animationRef.current = anim;
  }, [isFullScreen, isOpen, measureFallbackButtonPos]);

  useEffect(
    () => () => {
      animationRef.current?.cancel();
      animationRef.current = null;
    },
    []
  );

  const panelInnerRef = useCallback(
    (node: HTMLDivElement | null) => {
      wheelCleanupRef.current?.();
      wheelCleanupRef.current = null;
      posCleanupRef.current?.();
      posCleanupRef.current = null;
      panelInnerNodeRef.current = node;
      if (!node || !isOpenRef.current) return;

      const onWheelCapture = (e: WheelEvent) => {
        if (!node.querySelector("[data-modal-wheel-scroll]")) return;
        const target = e.target;
        if (!(target instanceof Element)) return;
        if (!node.contains(target)) return;
        if (target.closest("[data-modal-wheel-scroll]")) return;
        e.preventDefault();
      };

      node.addEventListener("wheel", onWheelCapture, { passive: false, capture: true });
      wheelCleanupRef.current = () => {
        node.removeEventListener("wheel", onWheelCapture, { capture: true });
      };

      if (fullscreenable) {
        let rafId = requestAnimationFrame(measureFallbackButtonPos);
        const timerId = window.setTimeout(measureFallbackButtonPos, 120);
        let debounceTimer: number | null = null;
        const scheduleMeasure = () => {
          if (!showFallbackButtonRef.current || isAnimatingRef.current) return;
          if (debounceTimer !== null) return;
          debounceTimer = window.setTimeout(() => {
            debounceTimer = null;
            cancelAnimationFrame(rafId);
            rafId = requestAnimationFrame(measureFallbackButtonPos);
          }, 120);
        };
        const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(scheduleMeasure) : null;
        ro?.observe(node);
        const mo = typeof MutationObserver !== "undefined" ? new MutationObserver(scheduleMeasure) : null;
        mo?.observe(node, { childList: true, subtree: true });

        posCleanupRef.current = () => {
          cancelAnimationFrame(rafId);
          window.clearTimeout(timerId);
          if (debounceTimer !== null) window.clearTimeout(debounceTimer);
          ro?.disconnect();
          mo?.disconnect();
        };
      }
    },
    [fullscreenable, measureFallbackButtonPos]
  );

  return (
    <Transition.Root
      show={isOpen}
      as={Fragment}
      afterEnter={measureFallbackButtonPos}
      afterLeave={resetFullScreen}
    >
      <Dialog
        as="div"
        className={cn("relative z-30", dialogClassName)}
        onClose={() => handleClose && handleClose()}
        initialFocus={initialFocus}
        data-prevent-outside-click={preventOutsideClick ? "" : undefined}
      >
        <Transition.Child
          as={Fragment}
          enter="ease-out duration-300"
          enterFrom="opacity-0"
          enterTo="opacity-100"
          leave="ease-in duration-200"
          leaveFrom="opacity-100"
          leaveTo="opacity-0"
        >
          <div className="fixed inset-0 bg-backdrop transition-opacity" />
        </Transition.Child>

        <div className={cn("fixed inset-0 z-30 overflow-y-auto", dialogClassName)}>
          <div className={isFullScreen ? "flex h-full min-h-full items-center justify-center p-4" : position}>
            <Transition.Child
              as={Fragment}
              enter="ease-out duration-300"
              enterFrom="opacity-0 translate-y-4 sm:translate-y-0 sm:scale-95"
              enterTo="opacity-100 translate-y-0 sm:scale-100"
              leave="ease-in duration-200"
              leaveFrom="opacity-100 translate-y-0 sm:scale-100"
              leaveTo="opacity-0 translate-y-4 sm:translate-y-0 sm:scale-95"
            >
              <Dialog.Panel
                ref={panelRef}
                data-modal-fullscreen={isFullScreen ? "true" : undefined}
                data-modal-transparent={className.includes("bg-transparent") ? "true" : undefined}
                className={cn(
                  "relative w-full transform rounded-lg bg-surface-1 text-left shadow-raised-200 transition-all",
                  width,
                  className,
                  isFullScreen && "h-[calc(100vh-2rem)] max-h-[calc(100vh-2rem)] w-full max-w-none sm:max-w-none"
                )}
              >
                <ModalFullscreenContext.Provider value={contextValue}>
                  <div
                    ref={panelInnerRef}
                    data-modal-inner=""
                    className={cn("h-full min-h-0 w-full", isFullScreen && "overflow-y-auto")}
                  >
                    {children}
                  </div>
                  {showFallbackButton && (
                    <ModalFullscreenButton internal className="absolute z-20" style={fallbackButtonPos} />
                  )}
                </ModalFullscreenContext.Provider>
              </Dialog.Panel>
            </Transition.Child>
          </div>
        </div>
      </Dialog>
    </Transition.Root>
  );
}
