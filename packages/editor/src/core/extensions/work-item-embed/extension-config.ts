/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { mergeAttributes, Node } from "@tiptap/core";
import type { MarkdownSerializerState } from "@tiptap/pm/markdown";
import type { Node as NodeType } from "@tiptap/pm/model";
// constants
import { CORE_EXTENSIONS } from "@/constants/extension";

const ENTITY_LABEL_MAP: Record<string, string> = {
  issue: "工作项",
  requirement: "研发需求",
  customer_requirement: "客户需求",
  cycle: "迭代",
  release: "发布",
};

function getEmbedFallbackText(node: NodeType): string {
  const entityName = (node.attrs?.entity_name as string) || "issue";
  const label = ENTITY_LABEL_MAP[entityName] || "关联项";
  const code = (node.attrs?.entity_code as string) || "";
  const title = (node.attrs?.entity_title as string) || "";
  const summary = [code, title].filter(Boolean).join(" ").trim() || (node.attrs?.entity_identifier as string) || "";
  return `[${label}] ${summary}`.trim();
}

export const WorkItemEmbedExtensionConfig = Node.create({
  name: CORE_EXTENSIONS.WORK_ITEM_EMBED,
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      entity_identifier: {
        default: undefined,
      },
      project_identifier: {
        default: undefined,
      },
      workspace_identifier: {
        default: undefined,
      },
      id: {
        default: undefined,
      },
      entity_name: {
        default: "issue",
      },
      entity_code: {
        default: undefined,
      },
      entity_title: {
        default: undefined,
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: "issue-embed-component",
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["issue-embed-component", mergeAttributes(HTMLAttributes)];
  },

  renderText({ node }) {
    return getEmbedFallbackText(node);
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: MarkdownSerializerState, node: NodeType) {
          state.write(`> ${getEmbedFallbackText(node)}\n`);
          state.closeBlock(node);
        },
      },
    };
  },
});
