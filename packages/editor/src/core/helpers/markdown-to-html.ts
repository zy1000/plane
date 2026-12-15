/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Editor } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { Underline } from "@tiptap/extension-underline";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "tiptap-markdown";
// extensions
import { CustomLinkExtension } from "@/extensions/custom-link";
import { Table, TableCell, TableHeader, TableRow } from "@/extensions/table";

const HeadlessLink = CustomLinkExtension.extend({
  addProseMirrorPlugins() {
    return [];
  },
});

const HeadlessTable = Table.extend({
  addNodeView: null,
  addProseMirrorPlugins() {
    return [];
  },
});

const UNSAFE_HTML_TAG_RE = /<(script|style|iframe|object|embed|form|input|button|textarea|select)\b[^>]*>[\s\S]*?<\/\1>|<(script|style|iframe|object|embed|meta|link|base)\b[^>]*\/?>/gi;

function sanitizeRawMarkdownHtml(raw: string): string {
  return raw
    .replace(UNSAFE_HTML_TAG_RE, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1=$2#$2');
}

/**
 * 复用 tiptap-markdown（底层 markdown-it + task-lists）与无 DOM/无副作用的纯 Schema 扩展集，
 * 将 Markdown（含常见嵌入式 HTML，如 README 图片/链接/表格）解析为与文档编辑器完全兼容的语义化 HTML。
 */
export function parseMarkdownToTipTapHtml(markdown: string): string {
  const trimmed = (markdown || "").trim();
  if (!trimmed) return "<p></p>";

  const safeMarkdown = sanitizeRawMarkdownHtml(trimmed);
  const editor = new Editor({
    extensions: [
      StarterKit,
      HeadlessLink,
      Image,
      Underline,
      TaskList,
      TaskItem.configure({ nested: true }),
      HeadlessTable,
      TableRow,
      TableHeader,
      TableCell,
      Markdown.configure({
        html: true,
        linkify: true,
        breaks: false,
      }),
    ],
    content: safeMarkdown,
  });

  try {
    return editor.getHTML() || "<p></p>";
  } finally {
    editor.destroy();
  }
}
