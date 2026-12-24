/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type { TCustomComponentsMetaData } from "@plane/utils";
// constants
import { COLORS_LIST } from "@/constants/common";
// extensions
import { getImageBlockId } from "@/extensions/custom-image/utils";

const EDITOR_COLOR_FALLBACKS: Record<string, string> = {
  "--editor-colors-gray-text": "#5c5e63",
  "--editor-colors-peach-text": "#ff5b59",
  "--editor-colors-pink-text": "#f65385",
  "--editor-colors-orange-text": "#fd9038",
  "--editor-colors-green-text": "#0fc27b",
  "--editor-colors-light-blue-text": "#17bee9",
  "--editor-colors-dark-blue-text": "#266df0",
  "--editor-colors-purple-text": "#9162f9",
  "--editor-colors-gray-background": "#d6d6d8",
  "--editor-colors-peach-background": "#ffd5d7",
  "--editor-colors-pink-background": "#fdd4e3",
  "--editor-colors-orange-background": "#ffe3cd",
  "--editor-colors-green-background": "#c3f0de",
  "--editor-colors-light-blue-background": "#c5eff9",
  "--editor-colors-dark-blue-background": "#c9dafb",
  "--editor-colors-purple-background": "#e3d8fd",
};

const HEADING_STYLES: Record<string, { fontSize: string; lineHeight: string; margin: string }> = {
  H1: { fontSize: "24px", lineHeight: "1.35", margin: "16px 0 6px 0" },
  H2: { fontSize: "20px", lineHeight: "1.4", margin: "14px 0 6px 0" },
  H3: { fontSize: "18px", lineHeight: "1.4", margin: "12px 0 4px 0" },
  H4: { fontSize: "16px", lineHeight: "1.45", margin: "10px 0 4px 0" },
  H5: { fontSize: "15px", lineHeight: "1.5", margin: "8px 0 4px 0" },
  H6: { fontSize: "14px", lineHeight: "1.5", margin: "8px 0 4px 0" },
};

const ENTITY_CHIP_COLORS: Record<string, { bg: string; color: string; border: string; label: string }> = {
  issue: { bg: "#ebf2ff", color: "#245bdb", border: "#c7dbff", label: "工作项" },
  requirement: { bg: "#f4ecff", color: "#6222bd", border: "#dcc8ff", label: "研发需求" },
  customer_requirement: { bg: "#fff3e6", color: "#b85600", border: "#ffd9b3", label: "客户需求" },
  cycle: { bg: "#e6f7f1", color: "#007a52", border: "#b3e6d5", label: "迭代" },
  release: { bg: "#e6f6fe", color: "#0369a1", border: "#bae6fd", label: "发布" },
};

const EDITOR_COLOR_VAR_RE = /var\(\s*(--editor-colors-[a-z0-9-]+)\s*\)/g;
const COLOR_KEYS = new Set(COLORS_LIST.map((c) => c.key));

const MAX_INLINE_IMAGE_DIMENSION = 1600;
const MAX_SINGLE_IMAGE_DATA_URL_LEN = 2 * 1024 * 1024;
const MAX_TOTAL_IMAGE_DATA_URL_LEN = 6 * 1024 * 1024;

export type TExternalClipboardOptions = {
  referenceElement?: HTMLElement | null;
  metaData?: TCustomComponentsMetaData;
};

const isDarkTheme = (referenceElement?: HTMLElement | null): boolean => {
  if (referenceElement?.closest('[data-theme*="dark"]')) return true;
  if (typeof document !== "undefined") {
    const theme = document.documentElement.getAttribute("data-theme") || "";
    if (theme.includes("dark")) return true;
  }
  return false;
};

const resolveCssVar = (
  varName: string,
  computedStyle: CSSStyleDeclaration | null,
  preferLightBackground: boolean
): string => {
  // 外部剪贴板 HTML 整体按浅色白底文档输出，暗黑主题下背景高亮改用浅色表，避免出现深底配黑字
  if (preferLightBackground && varName.endsWith("-background") && EDITOR_COLOR_FALLBACKS[varName]) {
    return EDITOR_COLOR_FALLBACKS[varName];
  }
  const fromComputed = computedStyle?.getPropertyValue(varName).trim();
  if (fromComputed) return fromComputed;
  return EDITOR_COLOR_FALLBACKS[varName] ?? "";
};

const resolveEditorColorVars = (
  value: string,
  computedStyle: CSSStyleDeclaration | null,
  preferLightBackground: boolean
): string =>
  value.replace(
    EDITOR_COLOR_VAR_RE,
    (match, varName: string) => resolveCssVar(varName, computedStyle, preferLightBackground) || match
  );

const resolveEditorColorKey = (
  key: string,
  kind: "text" | "background",
  computedStyle: CSSStyleDeclaration | null,
  preferLightBackground: boolean
): string => {
  if (!key || key === "none") return "";
  if (COLOR_KEYS.has(key)) {
    return resolveCssVar(`--editor-colors-${key}-${kind}`, computedStyle, preferLightBackground);
  }
  return resolveEditorColorVars(key, computedStyle, preferLightBackground);
};

const toAbsoluteUrl = (rawUrl: string): string => {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  if (/^(https?:|data:|mailto:|tel:)/i.test(trimmed)) return trimmed;
  if (typeof window !== "undefined" && trimmed.startsWith("/")) {
    return `${window.location.origin}${trimmed}`;
  }
  return trimmed;
};

const decodeCalloutEmoji = (rawUnicode: string | null): string => {
  if (!rawUnicode) return "";
  const trimmed = rawUnicode.trim();
  if (!trimmed) return "";
  const parts = trimmed.split(/[,-]/).map((part) => part.trim());
  if (parts.every((part) => /^\d+$/.test(part))) {
    try {
      return parts.map((part) => String.fromCodePoint(Number(part))).join("");
    } catch {
      return "";
    }
  }
  return trimmed;
};

const formatFileSize = (rawSize: string | null): string => {
  const bytes = Number(rawSize ?? 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const normalizeDimension = (value: string | null): string => {
  if (!value) return "";
  const trimmed = value.trim();
  if (!trimmed || trimmed === "auto") return "";
  return /^\d+(?:\.\d+)?$/.test(trimmed) ? `${trimmed}px` : trimmed;
};

const findLiveImageElement = (
  id: string | null,
  rawSrc: string,
  referenceElement?: HTMLElement | null
): HTMLImageElement | null => {
  if (typeof document === "undefined") return null;
  if (id) {
    const blockEl = document.getElementById(getImageBlockId(id));
    const img = blockEl?.querySelector("img");
    if (img) return img;
  }
  if (!rawSrc || !referenceElement) return null;
  const imgs = referenceElement.querySelectorAll<HTMLImageElement>("img");
  for (const img of imgs) {
    const previewSrc = img.getAttribute("data-image-preview-src") || "";
    const curSrc = img.getAttribute("src") || "";
    if (previewSrc.includes(rawSrc) || curSrc.includes(rawSrc)) {
      return img;
    }
  }
  return null;
};

const tryConvertLiveImageToDataUrl = (
  liveImg: HTMLImageElement,
  budget: { remaining: number }
): string | null => {
  if (typeof document === "undefined" || !liveImg.complete || liveImg.naturalWidth <= 0 || liveImg.naturalHeight <= 0) {
    return null;
  }
  if (budget.remaining <= 0) return null;

  try {
    let width = liveImg.naturalWidth;
    let height = liveImg.naturalHeight;
    if (width > MAX_INLINE_IMAGE_DIMENSION || height > MAX_INLINE_IMAGE_DIMENSION) {
      const ratio = Math.min(MAX_INLINE_IMAGE_DIMENSION / width, MAX_INLINE_IMAGE_DIMENSION / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(liveImg, 0, 0, width, height);

    let dataUrl = canvas.toDataURL("image/png");
    if (dataUrl.length > MAX_SINGLE_IMAGE_DATA_URL_LEN) {
      dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    }
    if (dataUrl.length > MAX_SINGLE_IMAGE_DATA_URL_LEN || dataUrl.length > budget.remaining) {
      return null;
    }
    budget.remaining -= dataUrl.length;
    return dataUrl;
  } catch {
    // 跨域图片会触发 canvas SecurityError，安全降级到 URL
    return null;
  }
};

const replaceImageComponents = (
  doc: Document,
  fragment: DocumentFragment,
  options?: TExternalClipboardOptions
): void => {
  const { referenceElement, metaData } = options ?? {};
  const budget = { remaining: MAX_TOTAL_IMAGE_DATA_URL_LEN };

  // 先处理原本就存在的普通 <img>，避免后续重复扫描由 <image-component> 替换出的 <img>
  fragment.querySelectorAll<HTMLImageElement>("img").forEach((img) => {
    const rawSrc = img.getAttribute("src") || "";
    if (!rawSrc || rawSrc.startsWith("data:")) return;
    const liveImg = findLiveImageElement(null, rawSrc, referenceElement);
    const dataUrl = liveImg ? tryConvertLiveImageToDataUrl(liveImg, budget) : null;
    img.src = dataUrl || toAbsoluteUrl(rawSrc);
    if (!img.style.maxWidth) img.style.maxWidth = "100%";
    if (!img.style.height) img.style.height = "auto";
  });

  fragment.querySelectorAll<HTMLElement>("image-component").forEach((el) => {
    const id = el.getAttribute("id");
    const rawSrc = el.getAttribute("src") || "";
    const liveImg = findLiveImageElement(id, rawSrc, referenceElement);
    const assetMeta = metaData?.file_assets.find((item) => item.id === rawSrc);

    const dataUrl = liveImg ? tryConvertLiveImageToDataUrl(liveImg, budget) : null;
    const rawSrcFallback = /^(https?:|data:|\/)/i.test(rawSrc.trim()) ? toAbsoluteUrl(rawSrc) : "";
    const fallbackUrl =
      toAbsoluteUrl(assetMeta?.url || "") ||
      toAbsoluteUrl(liveImg?.getAttribute("data-image-preview-src") || "") ||
      toAbsoluteUrl(liveImg?.currentSrc || liveImg?.getAttribute("src") || "") ||
      rawSrcFallback;

    const finalSrc = dataUrl || fallbackUrl;
    if (!finalSrc) {
      el.remove();
      return;
    }

    const img = doc.createElement("img");
    img.src = finalSrc;
    img.alt = assetMeta?.name || "图片";
    img.style.maxWidth = "100%";
    img.style.height = "auto";
    img.style.display = "block";
    img.style.borderRadius = "4px";

    const width = normalizeDimension(el.getAttribute("width"));
    if (width) img.style.width = width;

    const alignment = el.getAttribute("alignment");
    if (alignment === "center") {
      img.style.margin = "8px auto";
    } else if (alignment === "right") {
      img.style.margin = "8px 0 8px auto";
    } else {
      img.style.margin = "8px 0";
    }

    el.replaceWith(img);
  });
};

const replaceMentionComponents = (
  doc: Document,
  fragment: DocumentFragment,
  metaData?: TCustomComponentsMetaData
): void => {
  fragment.querySelectorAll<HTMLElement>("mention-component").forEach((el) => {
    const entityId = el.getAttribute("entity_identifier") || "";
    const entityType = el.getAttribute("entity_name") || "user_mention";

    if (entityType === "user_mention") {
      const user = metaData?.user_mentions.find((item) => item.id === entityId);
      const displayName = user?.display_name || el.getAttribute("entity_title") || "成员";
      const url = toAbsoluteUrl(user?.url || "");
      const node = doc.createElement(url ? "a" : "span");
      if (url) {
        node.setAttribute("href", url);
        node.setAttribute("target", "_blank");
      }
      node.textContent = `@${displayName}`;
      node.setAttribute("data-clipboard-chip", "true");
      node.style.cssText =
        "display: inline-block; background-color: #eef4ff; color: #245bdb; border: 1px solid #c7dbff; border-radius: 4px; padding: 0 5px; font-size: 0.92em; font-weight: 500; text-decoration: none;";
      el.replaceWith(node);
      return;
    }

    const matched = metaData?.entity_mentions?.find(
      (item) => item.id === entityId && item.entity_type === entityType
    );
    const code = matched?.code || el.getAttribute("entity_code") || "";
    const title = matched?.title || el.getAttribute("entity_title") || "";
    const chipTheme = ENTITY_CHIP_COLORS[entityType] ?? ENTITY_CHIP_COLORS.issue;
    const label = [code, title].filter(Boolean).join(" ").trim() || chipTheme.label;
    const url = toAbsoluteUrl(matched?.url || "");

    const node = doc.createElement(url ? "a" : "span");
    if (url) {
      node.setAttribute("href", url);
      node.setAttribute("target", "_blank");
    }
    node.textContent = label;
    node.setAttribute("data-clipboard-chip", "true");
    node.style.cssText = `display: inline-block; background-color: ${chipTheme.bg}; color: ${chipTheme.color}; border: 1px solid ${chipTheme.border}; border-radius: 4px; padding: 0 6px; font-size: 0.92em; font-weight: 500; text-decoration: none;`;
    el.replaceWith(node);
  });
};

const replaceEmbedAndAttachmentComponents = (
  doc: Document,
  fragment: DocumentFragment,
  metaData?: TCustomComponentsMetaData
): void => {
  fragment.querySelectorAll<HTMLElement>("issue-embed-component").forEach((el) => {
    const entityId = el.getAttribute("entity_identifier") || "";
    const entityType = el.getAttribute("entity_name") || "issue";
    const matched = metaData?.entity_mentions?.find(
      (item) => item.id === entityId && item.entity_type === entityType
    );
    const chipTheme = ENTITY_CHIP_COLORS[entityType] ?? {
      bg: "#f3f4f6",
      color: "#374151",
      border: "#d1d5db",
      label: "关联项",
    };
    const code = matched?.code || el.getAttribute("entity_code") || "";
    const title = matched?.title || el.getAttribute("entity_title") || entityId;
    const label = [code, title].filter(Boolean).join(" ").trim();
    const url = toAbsoluteUrl(matched?.url || "");

    const card = doc.createElement("div");
    card.style.cssText = `border: 1px solid #e5e7eb; border-left: 3px solid ${chipTheme.color}; border-radius: 6px; padding: 8px 12px; margin: 8px 0; background-color: #f9fafb; line-height: 1.5;`;

    const badge = doc.createElement("span");
    badge.textContent = `[${chipTheme.label}] `;
    badge.style.cssText = `color: ${chipTheme.color}; font-weight: 600;`;
    card.appendChild(badge);

    if (url) {
      const link = doc.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.textContent = label;
      link.setAttribute("data-clipboard-chip", "true");
      link.style.cssText = "color: #1f2937; font-weight: 500; text-decoration: underline;";
      card.appendChild(link);
    } else {
      const text = doc.createElement("span");
      text.textContent = label;
      text.style.cssText = "color: #1f2937; font-weight: 500;";
      card.appendChild(text);
    }

    el.replaceWith(card);
  });

  fragment.querySelectorAll<HTMLElement>("file-attachment-component").forEach((el) => {
    const assetId = el.getAttribute("asset-id") || el.getAttribute("asset_id") || "";
    const assetMeta = assetId ? metaData?.file_assets.find((item) => item.id === assetId) : undefined;
    const fileName = el.getAttribute("name")?.trim() || assetMeta?.name || "附件";
    const sizeText = formatFileSize(el.getAttribute("size"));
    const url = toAbsoluteUrl(assetMeta?.url || "");

    const card = doc.createElement("div");
    card.style.cssText =
      "border: 1px solid #e5e7eb; border-radius: 6px; padding: 6px 10px; margin: 6px 0; background-color: #f9fafb; line-height: 1.5; color: #374151;";

    const prefix = doc.createElement("span");
    prefix.textContent = "📎 ";
    card.appendChild(prefix);

    if (url) {
      const link = doc.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.textContent = fileName;
      link.setAttribute("data-clipboard-chip", "true");
      link.style.cssText = "color: #2563eb; text-decoration: underline;";
      card.appendChild(link);
    } else {
      const nameEl = doc.createElement("span");
      nameEl.textContent = fileName;
      card.appendChild(nameEl);
    }

    if (sizeText) {
      const sizeEl = doc.createElement("span");
      sizeEl.textContent = ` (${sizeText})`;
      sizeEl.style.cssText = "color: #6b7280; font-size: 0.9em;";
      card.appendChild(sizeEl);
    }

    el.replaceWith(card);
  });
};

const transformTaskLists = (doc: Document, fragment: DocumentFragment): void => {
  fragment.querySelectorAll<HTMLElement>('ul[data-type="taskList"]').forEach((ul) => {
    const isNested = Boolean(ul.parentElement?.closest('ul[data-type="taskList"], ol, ul'));
    ul.style.listStyle = "none";
    ul.style.paddingLeft = isNested ? "20px" : "0";
    ul.style.margin = isNested ? "4px 0" : "6px 0";
  });

  fragment.querySelectorAll<HTMLElement>('li[data-type="taskItem"]').forEach((li) => {
    const checkbox = li.querySelector<HTMLInputElement>(":scope > label input[type='checkbox']");
    const isChecked =
      li.getAttribute("data-checked") === "true" ||
      checkbox?.hasAttribute("checked") === true ||
      checkbox?.checked === true;

    li.querySelector(":scope > label")?.remove();

    const contentDiv = li.querySelector<HTMLElement>(":scope > div");
    const marker = doc.createElement("span");
    marker.textContent = isChecked ? "☑ " : "☐ ";
    marker.style.cssText = isChecked ? "color: #2563eb; margin-right: 4px;" : "color: #6b7280; margin-right: 4px;";

    li.style.listStyle = "none";
    li.style.margin = "4px 0";
    li.style.lineHeight = "1.6";

    if (contentDiv) {
      const firstChild = contentDiv.firstElementChild as HTMLElement | null;
      if (firstChild && firstChild.tagName === "P") {
        firstChild.style.margin = "0";
        if (isChecked && !firstChild.style.color) {
          firstChild.style.color = "#6b7280";
        }
        firstChild.insertBefore(marker, firstChild.firstChild);
      } else {
        contentDiv.insertBefore(marker, contentDiv.firstChild);
      }
      // 展平包裹 div，避免部分邮件客户端在 li > div 处多出换行
      while (contentDiv.firstChild) {
        li.insertBefore(contentDiv.firstChild, contentDiv);
      }
      contentDiv.remove();
    } else {
      li.insertBefore(marker, li.firstChild);
    }
  });
};

const styleCallouts = (
  doc: Document,
  fragment: DocumentFragment,
  computedStyle: CSSStyleDeclaration | null,
  preferLightBackground: boolean
): void => {
  fragment.querySelectorAll<HTMLElement>('div[data-block-type="callout-component"]').forEach((el) => {
    const bgKey = el.getAttribute("data-background");
    if (!el.style.backgroundColor) {
      const resolved = bgKey ? resolveEditorColorKey(bgKey, "background", computedStyle, preferLightBackground) : "";
      el.style.backgroundColor = resolved || "#f3f4f6";
    }
    if (!el.style.padding) el.style.padding = "12px 16px";
    if (!el.style.borderRadius) el.style.borderRadius = "8px";
    if (!el.style.margin) el.style.margin = "8px 0";
    if (!el.style.border) el.style.border = "1px solid rgba(0, 0, 0, 0.06)";

    const logoInUse = el.getAttribute("data-logo-in-use");
    const emojiChar = logoInUse === "emoji" ? decodeCalloutEmoji(el.getAttribute("data-emoji-unicode")) : "";
    if (emojiChar) {
      const prefix = doc.createElement("span");
      prefix.textContent = `${emojiChar} `;
      prefix.style.marginRight = "6px";
      const firstBlock = el.firstElementChild as HTMLElement | null;
      if (firstBlock && /^(P|H[1-6])$/.test(firstBlock.tagName)) {
        firstBlock.insertBefore(prefix, firstBlock.firstChild);
      } else {
        el.insertBefore(prefix, el.firstChild);
      }
    }
  });
};

const styleBlocksAndTypography = (doc: Document, fragment: DocumentFragment): void => {
  // 分割线：div[data-type="horizontalRule"] -> 标准 <hr>
  fragment.querySelectorAll<HTMLElement>('div[data-type="horizontalRule"]').forEach((el) => {
    const hr = doc.createElement("hr");
    hr.style.cssText = "border: none; border-top: 1px solid #d9d9d9; margin: 12px 0;";
    el.replaceWith(hr);
  });

  // 引用块
  fragment.querySelectorAll<HTMLElement>("blockquote").forEach((el) => {
    if (!el.style.borderLeft) el.style.borderLeft = "3px solid #d0d7de";
    if (!el.style.paddingLeft) el.style.paddingLeft = "12px";
    if (!el.style.margin) el.style.margin = "8px 0";
    if (!el.style.color) el.style.color = "#57606a";
  });

  // 代码块 <pre> 与行内 <code>
  fragment.querySelectorAll<HTMLElement>("pre").forEach((pre) => {
    if (!pre.style.backgroundColor) pre.style.backgroundColor = "#f6f8fa";
    if (!pre.style.border) pre.style.border = "1px solid #e5e7eb";
    if (!pre.style.borderRadius) pre.style.borderRadius = "6px";
    if (!pre.style.padding) pre.style.padding = "12px 14px";
    if (!pre.style.margin) pre.style.margin = "8px 0";
    if (!pre.style.fontFamily) pre.style.fontFamily = "Consolas, Monaco, Menlo, monospace";
    if (!pre.style.fontSize) pre.style.fontSize = "13px";
    if (!pre.style.lineHeight) pre.style.lineHeight = "1.5";
    if (!pre.style.whiteSpace) pre.style.whiteSpace = "pre-wrap";
    if (!pre.style.wordBreak) pre.style.wordBreak = "break-word";
    if (!pre.style.color) pre.style.color = "#24292f";

    pre.querySelectorAll<HTMLElement>("code").forEach((code) => {
      code.style.background = "none";
      code.style.border = "none";
      code.style.padding = "0";
      code.style.fontFamily = "inherit";
      code.style.fontSize = "inherit";
      code.style.color = "inherit";
    });
  });

  fragment.querySelectorAll<HTMLElement>("code").forEach((code) => {
    if (code.closest("pre")) return;
    if (!code.style.backgroundColor) code.style.backgroundColor = "#f3f4f6";
    if (!code.style.color) code.style.color = "#ea580c";
    if (!code.style.border) code.style.border = "1px solid #e5e7eb";
    if (!code.style.borderRadius) code.style.borderRadius = "4px";
    if (!code.style.padding) code.style.padding = "1px 5px";
    if (!code.style.fontFamily) code.style.fontFamily = "Consolas, Monaco, Menlo, monospace";
    if (!code.style.fontSize) code.style.fontSize = "0.9em";
  });

  // 标题 H1~H6
  fragment.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6").forEach((heading) => {
    const preset = HEADING_STYLES[heading.tagName];
    if (!preset) return;
    if (!heading.style.fontSize) heading.style.fontSize = preset.fontSize;
    if (!heading.style.lineHeight) heading.style.lineHeight = preset.lineHeight;
    if (!heading.style.fontWeight) heading.style.fontWeight = "600";
    if (!heading.style.margin) heading.style.margin = preset.margin;
  });

  // 普通列表
  fragment.querySelectorAll<HTMLElement>('ul:not([data-type="taskList"])').forEach((ul) => {
    if (!ul.style.listStyleType) ul.style.listStyleType = "disc";
    if (!ul.style.paddingLeft) ul.style.paddingLeft = "24px";
    if (!ul.style.margin) ul.style.margin = "6px 0";
  });
  fragment.querySelectorAll<HTMLElement>("ol").forEach((ol) => {
    if (!ol.style.listStyleType) ol.style.listStyleType = "decimal";
    if (!ol.style.paddingLeft) ol.style.paddingLeft = "24px";
    if (!ol.style.margin) ol.style.margin = "6px 0";
  });
  fragment.querySelectorAll<HTMLElement>('li:not([data-type="taskItem"])').forEach((li) => {
    if (!li.style.margin) li.style.margin = "3px 0";
    if (!li.style.lineHeight) li.style.lineHeight = "1.6";
  });

  // 段落间距与空行保护
  fragment.querySelectorAll<HTMLElement>("p").forEach((p) => {
    const inCompactContainer = Boolean(p.closest("td, th, li"));
    if (!p.style.margin) p.style.margin = inCompactContainer ? "0" : "4px 0";
    if (!p.style.lineHeight) p.style.lineHeight = inCompactContainer ? "1.5" : "1.6";
    // 邮件客户端常折叠空 <p></p>，补 <br> 以保留空行
    if (p.childNodes.length === 0) {
      p.appendChild(doc.createElement("br"));
    }
  });

  // 普通超链接
  fragment.querySelectorAll<HTMLElement>("a:not([data-clipboard-chip])").forEach((a) => {
    if (!a.style.color) a.style.color = "#2563eb";
    if (!a.style.textDecoration) a.style.textDecoration = "underline";
  });

  // 表格基础边框、列宽与单元格内边距（不覆盖已有样式）
  fragment.querySelectorAll<HTMLElement>("table").forEach((table) => {
    if (!table.style.borderCollapse) table.style.borderCollapse = "collapse";
    if (!table.style.margin) table.style.margin = "8px 0";
  });
  fragment.querySelectorAll<HTMLElement>("td, th").forEach((cell) => {
    if (!cell.style.border) cell.style.border = "1px solid #d9d9d9";
    if (!cell.style.padding) cell.style.padding = "6px 10px";
    if (!cell.style.verticalAlign) cell.style.verticalAlign = "top";
    const colspan = Number(cell.getAttribute("colspan") || "1");
    const colwidth = cell.getAttribute("colwidth");
    if (colspan === 1 && colwidth && /^\d+$/.test(colwidth.trim()) && !cell.style.width) {
      cell.style.width = `${colwidth.trim()}px`;
    }
    if (cell.tagName === "TH") {
      if (!cell.style.backgroundColor) cell.style.backgroundColor = "#f5f5f5";
      if (!cell.style.fontWeight) cell.style.fontWeight = "600";
      if (!cell.style.textAlign) cell.style.textAlign = "left";
    }
  });
};

/**
 * 为外部富文本应用（如企业微信邮件、Word、WPS、飞书等）准备剪贴板 HTML，尽量还原页面排版与格式：
 * 1. 展开内联 style 中的 var(--editor-colors-*)，并将 data-text-color / data-background-color 转为内联 style
 * 2. 将编辑器私有标签（图片、@提及、嵌入卡片、附件卡片、分割线）转为标准 HTML
 * 3. 将待办清单、Callout、引用、代码块/行内代码、标题、段落空行、列表、表格等样式内联化
 */
export const inlineStylesForExternalClipboard = (html: string, options?: TExternalClipboardOptions): string => {
  if (!html || typeof document === "undefined") return html;

  const { referenceElement, metaData } = options ?? {};
  const preferLightBackground = isDarkTheme(referenceElement);
  const computedStyle =
    typeof window !== "undefined" ? window.getComputedStyle(referenceElement ?? document.documentElement) : null;

  const doc = document.implementation.createHTMLDocument("");
  const template = doc.createElement("template");
  template.innerHTML = html;
  const fragment = template.content;

  // 1. 解析已有内联 style 中的 var(--editor-colors-*)
  fragment.querySelectorAll<HTMLElement>("[style]").forEach((el) => {
    const rawStyle = el.getAttribute("style");
    if (!rawStyle || !rawStyle.includes("--editor-colors-")) return;
    el.setAttribute("style", resolveEditorColorVars(rawStyle, computedStyle, preferLightBackground));
  });

  // 2. 文本颜色与背景高亮（CustomColorExtension）
  fragment.querySelectorAll<HTMLElement>("[data-text-color], [data-background-color]").forEach((el) => {
    const textColorKey = el.getAttribute("data-text-color");
    if (textColorKey && !el.style.color) {
      const resolved = resolveEditorColorKey(textColorKey, "text", computedStyle, preferLightBackground);
      if (resolved) el.style.color = resolved;
    }

    const bgColorKey = el.getAttribute("data-background-color");
    if (bgColorKey && !el.style.backgroundColor) {
      const resolved = resolveEditorColorKey(bgColorKey, "background", computedStyle, preferLightBackground);
      if (resolved) el.style.backgroundColor = resolved;
    }
  });

  // 3. 私有节点转标准 HTML（图片、@提及、嵌入卡片、附件卡片）
  replaceImageComponents(doc, fragment, options);
  replaceMentionComponents(doc, fragment, metaData);
  replaceEmbedAndAttachmentComponents(doc, fragment, metaData);

  // 4. 待办清单、Callout 与其他块级/行内排版样式内联化
  transformTaskLists(doc, fragment);
  styleCallouts(doc, fragment, computedStyle, preferLightBackground);
  styleBlocksAndTypography(doc, fragment);

  return template.innerHTML;
};
