/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Node, mergeAttributes } from "@tiptap/core";
import { CORE_EXTENSIONS } from "@/constants/extension";

export type TInsertFileAttachmentProps = {
  file?: File;
  pos?: number;
};

export type TUploadedAttachmentAttrs = {
  assetId: string;
  name: string;
  size: number;
  mimeType: string;
};

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    [CORE_EXTENSIONS.FILE_ATTACHMENT]: {
      insertFileAttachment: (props?: TInsertFileAttachmentProps) => ReturnType;
      insertUploadedAttachmentCard: (attrs: TUploadedAttachmentAttrs) => ReturnType;
    };
  }
}

export const FileAttachmentExtensionConfig = Node.create({
  name: CORE_EXTENSIONS.FILE_ATTACHMENT,
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      id: {
        default: null,
      },
      assetId: {
        default: "",
        parseHTML: (el) => el.getAttribute("asset-id") || "",
        renderHTML: (attrs) => ({ "asset-id": attrs.assetId || "" }),
      },
      name: {
        default: "附件",
        parseHTML: (el) => el.getAttribute("name") || "附件",
        renderHTML: (attrs) => ({ name: attrs.name || "附件" }),
      },
      size: {
        default: 0,
        parseHTML: (el) => Number(el.getAttribute("size") || 0),
        renderHTML: (attrs) => ({ size: String(attrs.size ?? 0) }),
      },
      mimeType: {
        default: "application/octet-stream",
        parseHTML: (el) => el.getAttribute("mime-type") || "application/octet-stream",
        renderHTML: (attrs) => ({ "mime-type": attrs.mimeType || "application/octet-stream" }),
      },
      status: {
        default: "uploaded",
        rendered: false,
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: "file-attachment-component",
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["file-attachment-component", mergeAttributes(HTMLAttributes)];
  },
});
