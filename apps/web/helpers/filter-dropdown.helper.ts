/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

const WIDE_CHAR_REGEX = /[\u2E80-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]/;

/** 估算字符串视觉宽度权重（全角/汉字记 2，半角记 1.1），用于为虚拟列表下拉选择合适档位宽度 */
export const getVisualTextLength = (text: string): number => {
  let weight = 0;
  for (const ch of text) {
    weight += WIDE_CHAR_REGEX.test(ch) ? 2 : 1.1;
  }
  return weight;
};

/**
 * 按候选项最大文本宽度返回下拉浮层档位宽度类名：
 * - 短项（状态/优先级/常规人名）保持原紧凑宽度，避免浮层过大；
 * - 长项（产品/模块路径/长项目名）自动加宽至最多约 424px（受视口宽度约束）。
 */
export const getAdaptiveFilterWidthClass = (
  labels: readonly string[],
  options?: { minTier?: "sm" | "md"; extraWeight?: number }
): string => {
  const { minTier = "sm", extraWeight = 0 } = options ?? {};
  let maxWeight = 0;
  for (const label of labels) {
    if (!label) continue;
    const weight = getVisualTextLength(label);
    if (weight > maxWeight) maxWeight = weight;
  }
  const totalWeight = maxWeight + extraWeight;

  if (minTier === "md") {
    if (totalWeight <= 28) return "w-72 max-w-[calc(100vw-2rem)]";
    if (totalWeight <= 38) return "w-[22rem] max-w-[calc(100vw-2rem)]";
    return "w-[26.5rem] max-w-[calc(100vw-2rem)]";
  }

  if (totalWeight <= 20) return "w-56";
  if (totalWeight <= 34) return "w-80 max-w-[calc(100vw-2rem)]";
  return "w-[26.5rem] max-w-[calc(100vw-2rem)]";
};

/** 按候选项最大文本宽度计算像素宽（供 AntD Select 等需要数值宽度的浮层使用） */
export const getAdaptiveFilterWidthPx = (labels: readonly string[], minPx = 280, maxPx = 424): number => {
  let maxWeight = 0;
  for (const label of labels) {
    if (!label) continue;
    const weight = getVisualTextLength(label);
    if (weight > maxWeight) maxWeight = weight;
  }
  const estimated = Math.round(maxWeight * 7.5 + 110);
  return Math.min(maxPx, Math.max(minPx, estimated));
};

/** 检查节点或其内部 .truncate 文本是否发生水平截断（1px 容差避开非整数缩放误差） */
export const isElementTruncated = (root: HTMLElement | null): boolean => {
  if (!root) return false;
  if (root.scrollWidth - root.clientWidth > 1) return true;
  const truncatedNodes = root.querySelectorAll<HTMLElement>(".truncate");
  for (const node of truncatedNodes) {
    if (node.scrollWidth - node.clientWidth > 1) return true;
  }
  return false;
};
