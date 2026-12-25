/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

export type TAnimateModalResizeOptions = {
  duration?: number;
  easing?: string;
  onStart?: () => void;
  onFinish?: () => void;
};

/**
 * 基于 Web Animations API 的真实几何盒过渡：
 * 在不拉伸变形文字与圆角的前提下，将弹窗四边从切换前的 firstRect 平滑插值到目标 lastRect。
 */
export const animateModalResize = (
  el: HTMLElement,
  firstRect: DOMRect,
  options?: TAnimateModalResizeOptions
): Animation | null => {
  if (typeof window === "undefined" || typeof el.animate !== "function") return null;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return null;

  const lastRect = el.getBoundingClientRect();
  if (
    lastRect.width <= 0 ||
    lastRect.height <= 0 ||
    (Math.abs(firstRect.width - lastRect.width) < 2 &&
      Math.abs(firstRect.height - lastRect.height) < 2 &&
      Math.abs(firstRect.left - lastRect.left) < 2 &&
      Math.abs(firstRect.top - lastRect.top) < 2)
  ) {
    return null;
  }

  // 在 useLayoutEffect 绘制前临时设为起始尺寸，反推外层对齐变化带来的精确位移补偿
  const prevWidth = el.style.width;
  const prevHeight = el.style.height;
  const prevMaxWidth = el.style.maxWidth;
  const prevMaxHeight = el.style.maxHeight;
  const prevTransition = el.style.transition;

  el.style.transition = "none";
  el.style.width = `${firstRect.width}px`;
  el.style.height = `${firstRect.height}px`;
  el.style.maxWidth = `${firstRect.width}px`;
  el.style.maxHeight = `${firstRect.height}px`;

  const anchorRect = el.getBoundingClientRect();
  const dx = firstRect.left - anchorRect.left;
  const dy = firstRect.top - anchorRect.top;

  el.style.width = prevWidth;
  el.style.height = prevHeight;
  el.style.maxWidth = prevMaxWidth;
  el.style.maxHeight = prevMaxHeight;
  el.style.transition = prevTransition;

  el.dataset.modalAnimating = "true";
  options?.onStart?.();

  const animation = el.animate(
    [
      {
        width: `${firstRect.width}px`,
        height: `${firstRect.height}px`,
        maxWidth: `${firstRect.width}px`,
        maxHeight: `${firstRect.height}px`,
        transform: `translate3d(${dx}px, ${dy}px, 0)`,
      },
      {
        width: `${lastRect.width}px`,
        height: `${lastRect.height}px`,
        maxWidth: `${lastRect.width}px`,
        maxHeight: `${lastRect.height}px`,
        transform: "translate3d(0px, 0px, 0)",
      },
    ],
    {
      duration: options?.duration ?? 280,
      easing: options?.easing ?? "cubic-bezier(0.22, 1, 0.36, 1)",
    }
  );

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    delete el.dataset.modalAnimating;
    options?.onFinish?.();
  };

  animation.onfinish = cleanup;
  animation.oncancel = cleanup;

  return animation;
};
