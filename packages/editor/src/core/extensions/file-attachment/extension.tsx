/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { ReactNodeViewRenderer } from "@tiptap/react";
import { v4 as uuidv4 } from "uuid";
import type { TFileHandler } from "@/types";
import type { TInsertFileAttachmentProps, TUploadedAttachmentAttrs } from "./extension-config";
import { FileAttachmentExtensionConfig } from "./extension-config";
import { FileAttachmentNodeView } from "./node-view";

type TArgs = {
  fileHandler: TFileHandler;
};

export const CustomFileAttachmentExtension = ({ fileHandler }: TArgs) =>
  FileAttachmentExtensionConfig.extend({
    addOptions() {
      return {
        fileHandler,
      };
    },

    addCommands() {
      const uploadAndReplaceNode = async (editor: any, file: File, insertPos?: number) => {
        if (!fileHandler?.uploadAttachment || !editor.isEditable || editor.isDestroyed) return;
        const tempId = uuidv4();
        const nodePayload = {
          type: this.name,
          attrs: {
            id: tempId,
            assetId: "",
            name: file.name,
            size: file.size,
            mimeType: file.type || "application/octet-stream",
            status: "uploading",
          },
        };

        if (typeof insertPos === "number") {
          const safePos = Math.min(Math.max(0, insertPos), editor.state.doc.content.size);
          editor.chain().focus().insertContentAt(safePos, nodePayload).run();
        } else {
          editor.chain().focus().insertContent(nodePayload).run();
        }

        try {
          const uploaded = await fileHandler.uploadAttachment(file);
          if (editor.isDestroyed || !editor.view) return;
          let targetPos: number | null = null;
          editor.state.doc.descendants((node: any, pos: number) => {
            if (node.type.name === this.name && node.attrs.id === tempId) {
              targetPos = pos;
              return false;
            }
            return true;
          });

          if (targetPos !== null) {
            const tr = editor.state.tr.setNodeMarkup(targetPos, undefined, {
              id: tempId,
              assetId: uploaded.assetId,
              name: uploaded.name,
              size: uploaded.size,
              mimeType: uploaded.mimeType,
              status: "uploaded",
            });
            editor.view.dispatch(tr);
          }
        } catch (error) {
          console.error("上传文档附件失败:", error);
          if (editor.isDestroyed || !editor.view) return;
          let targetPos: number | null = null;
          let targetSize = 0;
          editor.state.doc.descendants((node: any, pos: number) => {
            if (node.type.name === this.name && node.attrs.id === tempId) {
              targetPos = pos;
              targetSize = node.nodeSize;
              return false;
            }
            return true;
          });
          if (targetPos !== null) {
            const tr = editor.state.tr.delete(targetPos, targetPos + targetSize);
            editor.view.dispatch(tr);
          }
        }
      };

      return {
        insertFileAttachment:
          (props?: TInsertFileAttachmentProps) =>
          ({ editor }) => {
            if (!fileHandler?.uploadAttachment || !editor.isEditable) return false;
            if (props?.file) {
              void uploadAndReplaceNode(editor, props.file, props.pos);
              return true;
            }
            if (typeof document !== "undefined") {
              const input = document.createElement("input");
              input.type = "file";
              input.multiple = true;
              input.onchange = () => {
                const files = Array.from(input.files || []);
                files.forEach((f) => {
                  void uploadAndReplaceNode(editor, f, props?.pos);
                });
              };
              input.click();
              return true;
            }
            return false;
          },

        insertUploadedAttachmentCard:
          (attrs: TUploadedAttachmentAttrs) =>
          ({ commands }) =>
            commands.insertContent({
              type: this.name,
              attrs: {
                id: uuidv4(),
                assetId: attrs.assetId,
                name: attrs.name,
                size: attrs.size,
                mimeType: attrs.mimeType,
                status: "uploaded",
              },
            }),
      };
    },

    addNodeView() {
      return ReactNodeViewRenderer(FileAttachmentNodeView as any);
    },
  });
