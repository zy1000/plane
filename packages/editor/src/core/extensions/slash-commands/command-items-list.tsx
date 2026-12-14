/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import {
  ALargeSmall,
  CaseSensitive,
  Code2,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  ImageIcon,
  List,
  ListOrdered,
  ListTodo,
  MessageSquareText,
  MinusSquare,
  Smile,
  Table,
  TextQuote,
} from "lucide-react";
// constants
import { COLORS_LIST } from "@/constants/common";
// helpers
import {
  insertTableCommand,
  toggleBlockquote,
  toggleBulletList,
  toggleOrderedList,
  toggleTaskList,
  toggleHeading,
  toggleTextColor,
  toggleBackgroundColor,
  insertImage,
  insertCallout,
  setText,
  openEmojiPicker,
} from "@/helpers/editor-commands";
// plane editor extensions
import { coreEditorAdditionalSlashCommandOptions } from "@/plane-editor/extensions";
// types
import type { CommandProps, ISlashCommandItem, TSlashCommandSectionKeys } from "@/types";
// local types
import type { TExtensionProps, TSlashCommandAdditionalOption } from "./root";

export type TSlashCommandSection = {
  key: TSlashCommandSectionKeys;
  title?: string;
  items: ISlashCommandItem[];
};

const COLOR_LABEL_ZH: Record<string, string> = {
  Gray: "灰色",
  Peach: "橙粉",
  Pink: "粉色",
  Orange: "橙色",
  Green: "绿色",
  LightBlue: "浅蓝",
  DarkBlue: "深蓝",
  Purple: "紫色",
};

export const getSlashCommandFilteredSections =
  (args: TExtensionProps) =>
  ({ query }: { query: string }): TSlashCommandSection[] => {
    const { additionalOptions: externalAdditionalOptions, disabledExtensions, flaggedExtensions } = args;
    const SLASH_COMMAND_SECTIONS: TSlashCommandSection[] = [
      {
        key: "general",
        title: "基础排版与内容块",
        items: [
          {
            commandKey: "text",
            key: "text",
            title: "正文段落",
            description: "普通正文段落排版",
            searchTerms: ["p", "paragraph", "text", "正文", "段落"],
            icon: <CaseSensitive className="size-3.5" />,
            command: ({ editor, range }) => setText(editor, range),
          },
          {
            commandKey: "h1",
            key: "h1",
            title: "一级标题",
            description: "文档主章节标题",
            searchTerms: ["h1", "heading1", "title", "big", "一级标题", "标题"],
            icon: <Heading1 className="size-3.5" />,
            command: ({ editor, range }) => toggleHeading(editor, 1, range),
          },
          {
            commandKey: "h2",
            key: "h2",
            title: "二级标题",
            description: "次级章节标题",
            searchTerms: ["h2", "heading2", "subtitle", "medium", "二级标题", "标题"],
            icon: <Heading2 className="size-3.5" />,
            command: ({ editor, range }) => toggleHeading(editor, 2, range),
          },
          {
            commandKey: "h3",
            key: "h3",
            title: "三级标题",
            description: "小节标题",
            searchTerms: ["h3", "heading3", "subtitle", "small", "三级标题", "标题"],
            icon: <Heading3 className="size-3.5" />,
            command: ({ editor, range }) => toggleHeading(editor, 3, range),
          },
          {
            commandKey: "h4",
            key: "h4",
            title: "四级标题",
            description: "细分条目小标题",
            searchTerms: ["h4", "heading4", "四级标题", "标题"],
            icon: <Heading4 className="size-3.5" />,
            command: ({ editor, range }) => toggleHeading(editor, 4, range),
          },
          {
            commandKey: "h5",
            key: "h5",
            title: "五级标题",
            description: "五级小标题",
            searchTerms: ["h5", "heading5", "五级标题"],
            icon: <Heading5 className="size-3.5" />,
            command: ({ editor, range }) => toggleHeading(editor, 5, range),
          },
          {
            commandKey: "h6",
            key: "h6",
            title: "六级标题",
            description: "六级小标题",
            searchTerms: ["h6", "heading6", "六级标题"],
            icon: <Heading6 className="size-3.5" />,
            command: ({ editor, range }) => toggleHeading(editor, 6, range),
          },
          {
            commandKey: "numbered-list",
            key: "numbered-list",
            title: "有序列表",
            description: "插入带序号列表",
            searchTerms: ["ordered", "number", "list", "有序列表", "列表", "编号"],
            icon: <ListOrdered className="size-3.5" />,
            command: ({ editor, range }) => toggleOrderedList(editor, range),
          },
          {
            commandKey: "bulleted-list",
            key: "bulleted-list",
            title: "无序列表",
            description: "插入项目符号列表",
            searchTerms: ["unordered", "point", "bullet", "无序列表", "列表"],
            icon: <List className="size-3.5" />,
            command: ({ editor, range }) => toggleBulletList(editor, range),
          },
          {
            commandKey: "to-do-list",
            key: "to-do-list",
            title: "待办清单",
            description: "插入可勾选任务项",
            searchTerms: ["todo", "task", "list", "check", "checkbox", "待办", "清单", "任务"],
            icon: <ListTodo className="size-3.5" />,
            command: ({ editor, range }) => toggleTaskList(editor, range),
          },
          {
            commandKey: "table",
            key: "table",
            title: "表格",
            description: "插入支持合并单元格的表格",
            searchTerms: ["table", "cell", "db", "data", "tabular", "表格"],
            icon: <Table className="size-3.5" />,
            command: ({ editor, range }) => insertTableCommand(editor, range),
          },
          {
            commandKey: "quote",
            key: "quote",
            title: "引用段落",
            description: "插入引用文本块",
            searchTerms: ["blockquote", "quote", "引用"],
            icon: <TextQuote className="size-3.5" />,
            command: ({ editor, range }) => toggleBlockquote(editor, range),
          },
          {
            commandKey: "code",
            key: "code",
            title: "代码块",
            description: "插入带语法高亮与语言选择的代码块",
            searchTerms: ["code", "codeblock", "代码", "代码块"],
            icon: <Code2 className="size-3.5" />,
            command: ({ editor, range }) => editor.chain().focus().deleteRange(range).toggleCodeBlock().run(),
          },
          {
            commandKey: "callout",
            key: "callout",
            title: "高亮提示框",
            icon: <MessageSquareText className="size-3.5" />,
            description: "插入重点注意事项提示框",
            searchTerms: ["callout", "comment", "message", "info", "alert", "提示", "高亮", "注意"],
            command: ({ editor, range }: CommandProps) => insertCallout(editor, range),
          },
          {
            commandKey: "divider",
            key: "divider",
            title: "分割线",
            description: "插入水平分割线",
            searchTerms: ["line", "divider", "horizontal", "rule", "separate", "分割线"],
            icon: <MinusSquare className="size-3.5" />,
            command: ({ editor, range }) => editor.chain().focus().deleteRange(range).setHorizontalRule().run(),
          },
          {
            commandKey: "emoji",
            key: "emoji",
            title: "表情符号",
            description: "选择并插入表情符号",
            searchTerms: ["emoji", "icons", "reaction", "表情"],
            icon: <Smile className="size-3.5" />,
            command: ({ editor, range }) => {
              openEmojiPicker(editor, range);
            },
          },
        ],
      },
      {
        key: "text-colors",
        title: "文字颜色",
        items: [
          {
            commandKey: "text-color",
            key: "text-color-default",
            title: "默认文字色",
            description: "恢复默认文字颜色",
            searchTerms: ["color", "text", "default", "文字颜色", "默认"],
            icon: <ALargeSmall className="size-3.5 text-primary" />,
            command: ({ editor, range }) => toggleTextColor(undefined, editor, range),
          },
          ...COLORS_LIST.map(
            (color) =>
              ({
                commandKey: "text-color",
                key: `text-color-${color.key}`,
                title: COLOR_LABEL_ZH[color.label] || color.label,
                description: "设置文字颜色",
                searchTerms: ["color", "text", color.label.toLowerCase(), COLOR_LABEL_ZH[color.label] || ""],
                icon: (
                  <ALargeSmall
                    className="size-3.5"
                    style={{
                      color: color.textColor,
                    }}
                  />
                ),
                command: ({ editor, range }) => toggleTextColor(color.key, editor, range),
              }) as ISlashCommandItem
          ),
        ],
      },
      {
        key: "background-colors",
        title: "背景高亮色",
        items: [
          {
            commandKey: "background-color",
            key: "background-color-default",
            title: "无背景色",
            description: "清除文字背景高亮",
            searchTerms: ["color", "bg", "background", "default", "背景色", "无背景"],
            icon: <ALargeSmall className="size-3.5" />,
            iconContainerStyle: {
              borderRadius: "4px",
              backgroundColor: "var(--background-color-surface-1)",
              border: "1px solid var(--border-color-strong)",
            },
            command: ({ editor, range }) => toggleBackgroundColor(undefined, editor, range),
          },
          ...COLORS_LIST.map(
            (color) =>
              ({
                commandKey: "background-color",
                key: `background-color-${color.key}`,
                title: `${COLOR_LABEL_ZH[color.label] || color.label}背景`,
                description: "设置文字背景高亮",
                searchTerms: ["color", "bg", "background", color.label.toLowerCase(), COLOR_LABEL_ZH[color.label] || ""],
                icon: <ALargeSmall className="size-3.5" />,
                iconContainerStyle: {
                  borderRadius: "4px",
                  backgroundColor: color.backgroundColor,
                },
                command: ({ editor, range }) => toggleBackgroundColor(color.key, editor, range),
              }) as ISlashCommandItem
          ),
        ],
      },
    ];

    const internalAdditionalOptions: TSlashCommandAdditionalOption[] = [];
    if (!disabledExtensions?.includes("image")) {
      internalAdditionalOptions.push({
        commandKey: "image",
        key: "image",
        title: "图片",
        icon: <ImageIcon className="size-3.5" />,
        description: "上传并在正文插入图片",
        searchTerms: ["img", "image", "photo", "picture", "media", "upload", "图片", "插图"],
        command: ({ editor, range }: CommandProps) => insertImage({ editor, event: "insert", range }),
        section: "general",
        pushAfter: "code",
      });
    }

    [
      ...internalAdditionalOptions,
      ...(externalAdditionalOptions ?? []),
      ...coreEditorAdditionalSlashCommandOptions({
        disabledExtensions,
        flaggedExtensions,
      }),
    ]?.forEach((item) => {
      const sectionToPushTo = SLASH_COMMAND_SECTIONS.find((s) => s.key === item.section) ?? SLASH_COMMAND_SECTIONS[0];
      const itemIndexToPushAfter = sectionToPushTo.items.findIndex((i) => i.commandKey === item.pushAfter);
      if (itemIndexToPushAfter !== -1) {
        sectionToPushTo.items.splice(itemIndexToPushAfter + 1, 0, item);
      } else {
        sectionToPushTo.items.push(item);
      }
    });

    const filteredSlashSections = SLASH_COMMAND_SECTIONS.map((section) => ({
      ...section,
      items: section.items.filter((item) => {
        if (typeof query !== "string") return;

        const lowercaseQuery = query.toLowerCase();
        return (
          item.title.toLowerCase().includes(lowercaseQuery) ||
          item.description.toLowerCase().includes(lowercaseQuery) ||
          item.searchTerms.some((t) => t.toLowerCase().includes(lowercaseQuery))
        );
      }),
    }));

    return filteredSlashSections.filter((s) => s.items.length !== 0);
  };
