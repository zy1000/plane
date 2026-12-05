/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useLayoutEffect } from "react";

export const useAutoResizeTextArea = (
  textAreaRef: React.RefObject<HTMLTextAreaElement>,
  value: string | number | readonly string[]
) => {
  useLayoutEffect(() => {
    const textArea = textAreaRef.current;
    if (!textArea) return;

    const resize = () => {
      // We need to reset the height momentarily to get the correct scrollHeight for the textarea
      textArea.style.height = "0px";
      const scrollHeight = textArea.scrollHeight;
      textArea.style.height = scrollHeight + "px";
    };

    if (textArea.isConnected) {
      resize();
      return;
    }
    // 弹窗里首次挂载时，Headless UI 的 Portal 容器要到它自己的 layout effect 才挂进文档，
    // 晚于这里；此刻 scrollHeight 是 0，高度会被写死成 0px。开发环境靠 StrictMode
    // 重跑一遍 effect 才量对，生产环境没有这次重跑，所以等挂进文档后再量。
    const frame = requestAnimationFrame(resize);
    return () => cancelAnimationFrame(frame);
  }, [textAreaRef, value]);
};
