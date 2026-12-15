/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { HocuspocusProvider } from "@hocuspocus/provider";
import type { AnyExtension } from "@tiptap/core";
import { CollaborationCursorExtension, SlashCommands, WorkItemEmbedExtension } from "@/extensions";
import type { TSlashCommandAdditionalOption } from "@/extensions/slash-commands/root";
import { CORE_EXTENSIONS } from "@/constants/extension";
import { CheckSquare, FileText, Paperclip, RefreshCw, Rocket } from "lucide-react";
import { v4 as uuidv4 } from "uuid";
// types
import type { IEditorProps, TEntityEmbedInsertPayload, TExtensions, TUserDetails } from "@/types";

export type TDocumentEditorAdditionalExtensionsProps = Pick<
  IEditorProps,
  "disabledExtensions" | "flaggedExtensions" | "fileHandler" | "extendedEditorProps" | "entityEmbedHandler"
> & {
  isEditable: boolean;
  provider?: HocuspocusProvider;
  userDetails: TUserDetails;
};

export type TDocumentEditorAdditionalExtensionsRegistry = {
  isEnabled: (
    disabledExtensions: TExtensions[],
    flaggedExtensions: TExtensions[],
    props: TDocumentEditorAdditionalExtensionsProps
  ) => boolean;
  getExtension: (props: TDocumentEditorAdditionalExtensionsProps) => AnyExtension;
};

const insertEmbedNodes = (
  editor: Parameters<TSlashCommandAdditionalOption["command"]>[0]["editor"],
  items: TEntityEmbedInsertPayload[]
) => {
  if (!items.length) return;
  const content = items.map((item) => ({
    type: CORE_EXTENSIONS.WORK_ITEM_EMBED,
    attrs: {
      id: uuidv4(),
      entity_identifier: item.entity_identifier,
      entity_name: item.entity_name,
      project_identifier: item.project_identifier,
      workspace_identifier: item.workspace_identifier,
      entity_code: item.entity_code,
      entity_title: item.entity_title,
    },
  }));
  editor.chain().focus().insertContent(content).run();
};

const extensionRegistry: TDocumentEditorAdditionalExtensionsRegistry[] = [
  {
    isEnabled: (disabledExtensions, _flagged, props) =>
      !disabledExtensions.includes("issue-embed") && Boolean(props.entityEmbedHandler),
    getExtension: ({ entityEmbedHandler }) =>
      WorkItemEmbedExtension({
        entityEmbedHandler: entityEmbedHandler!,
      }),
  },
  {
    isEnabled: (disabledExtensions) => !disabledExtensions.includes("slash-commands"),
    getExtension: ({ disabledExtensions, flaggedExtensions, fileHandler, entityEmbedHandler }) => {
      const additionalOptions: TSlashCommandAdditionalOption[] = [];
      if (fileHandler?.uploadAttachment) {
        additionalOptions.push({
          commandKey: "attachment",
          key: "attachment",
          title: "文件附件",
          description: "上传文件并在正文插入可预览附件卡片",
          searchTerms: ["file", "attachment", "upload", "pdf", "doc", "xlsx", "附件", "文件", "上传"],
          icon: <Paperclip className="size-3.5" />,
          command: ({ editor, range }) => {
            if (range) editor.chain().focus().deleteRange(range).run();
            editor.commands.insertFileAttachment?.();
          },
          section: "general",
          pushAfter: "image",
        });
      }
      if (entityEmbedHandler?.onOpenPicker) {
        const pushAnchor = fileHandler?.uploadAttachment ? "attachment" : "image";
        additionalOptions.push(
          {
            commandKey: "entity-embed-issue",
            key: "entity-embed-issue",
            title: "工作项卡片",
            description: "在正文插入工作项或缺陷引用卡片",
            searchTerms: ["issue", "work item", "bug", "defect", "task", "工作项", "缺陷", "任务", "卡片"],
            icon: <CheckSquare className="size-3.5" />,
            command: ({ editor, range }) => {
              if (range) editor.chain().focus().deleteRange(range).run();
              entityEmbedHandler.onOpenPicker?.("issue", (items) => insertEmbedNodes(editor, items));
            },
            section: "general",
            pushAfter: pushAnchor,
          },
          {
            commandKey: "entity-embed-requirement",
            key: "entity-embed-requirement",
            title: "需求卡片",
            description: "在正文插入研发需求或客户需求卡片",
            searchTerms: ["requirement", "req", "customer", "需求", "研发需求", "客户需求", "卡片"],
            icon: <FileText className="size-3.5" />,
            command: ({ editor, range }) => {
              if (range) editor.chain().focus().deleteRange(range).run();
              entityEmbedHandler.onOpenPicker?.("requirement", (items) => insertEmbedNodes(editor, items));
            },
            section: "general",
            pushAfter: "entity-embed-issue",
          },
          {
            commandKey: "entity-embed-cycle",
            key: "entity-embed-cycle",
            title: "迭代卡片",
            description: "在正文插入项目迭代引用卡片",
            searchTerms: ["cycle", "sprint", "iteration", "迭代", "卡片"],
            icon: <RefreshCw className="size-3.5" />,
            command: ({ editor, range }) => {
              if (range) editor.chain().focus().deleteRange(range).run();
              entityEmbedHandler.onOpenPicker?.("cycle", (items) => insertEmbedNodes(editor, items));
            },
            section: "general",
            pushAfter: "entity-embed-requirement",
          },
          {
            commandKey: "entity-embed-release",
            key: "entity-embed-release",
            title: "发布卡片",
            description: "在正文插入项目发布引用卡片",
            searchTerms: ["release", "version", "deploy", "发布", "版本", "卡片"],
            icon: <Rocket className="size-3.5" />,
            command: ({ editor, range }) => {
              if (range) editor.chain().focus().deleteRange(range).run();
              entityEmbedHandler.onOpenPicker?.("release", (items) => insertEmbedNodes(editor, items));
            },
            section: "general",
            pushAfter: "entity-embed-cycle",
          }
        );
      }
      return SlashCommands({
        disabledExtensions,
        flaggedExtensions,
        additionalOptions,
      });
    },
  },
  {
    isEnabled: (disabledExtensions) => !disabledExtensions.includes("collaboration-cursor"),
    getExtension: ({ provider, userDetails }) =>
      CollaborationCursorExtension.configure({
        provider,
        user: userDetails,
      }),
  },
];

export function DocumentEditorAdditionalExtensions(props: TDocumentEditorAdditionalExtensionsProps) {
  const { disabledExtensions, flaggedExtensions } = props;

  const documentExtensions = extensionRegistry
    .filter((config) => config.isEnabled(disabledExtensions, flaggedExtensions, props))
    .map((config) => config.getExtension(props));

  return documentExtensions;
}
