/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { HocuspocusProvider } from "@hocuspocus/provider";
import type { AnyExtension } from "@tiptap/core";
import { CollaborationCursorExtension, SlashCommands } from "@/extensions";
import { Paperclip } from "lucide-react";
// types
import type { IEditorProps, TExtensions, TUserDetails } from "@/types";

export type TDocumentEditorAdditionalExtensionsProps = Pick<
  IEditorProps,
  "disabledExtensions" | "flaggedExtensions" | "fileHandler" | "extendedEditorProps"
> & {
  isEditable: boolean;
  provider?: HocuspocusProvider;
  userDetails: TUserDetails;
};

export type TDocumentEditorAdditionalExtensionsRegistry = {
  isEnabled: (disabledExtensions: TExtensions[], flaggedExtensions: TExtensions[]) => boolean;
  getExtension: (props: TDocumentEditorAdditionalExtensionsProps) => AnyExtension;
};

const extensionRegistry: TDocumentEditorAdditionalExtensionsRegistry[] = [
  {
    isEnabled: (disabledExtensions) => !disabledExtensions.includes("slash-commands"),
    getExtension: ({ disabledExtensions, flaggedExtensions, fileHandler }) =>
      SlashCommands({
        disabledExtensions,
        flaggedExtensions,
        additionalOptions: fileHandler?.uploadAttachment
          ? [
              {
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
              },
            ]
          : [],
      }),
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
    .filter((config) => config.isEnabled(disabledExtensions, flaggedExtensions))
    .map((config) => config.getExtension(props));

  return documentExtensions;
}
