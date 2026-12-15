/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { mergeAttributes } from "@tiptap/core";
import type { MentionOptions } from "@tiptap/extension-mention";
import Mention from "@tiptap/extension-mention";
import type { MarkdownSerializerState } from "@tiptap/pm/markdown";
import type { Node as NodeType } from "@tiptap/pm/model";
// types
import type { TMentionHandler } from "@/types";
// local types
import type { TMentionComponentAttributes } from "./types";
import { EMentionComponentAttributeNames } from "./types";

export type TMentionExtensionOptions = MentionOptions & {
  renderComponent: TMentionHandler["renderComponent"];
  getMentionedEntityDetails: TMentionHandler["getMentionedEntityDetails"];
};

export const CustomMentionExtensionConfig = Mention.extend<TMentionExtensionOptions>({
  addAttributes() {
    return {
      [EMentionComponentAttributeNames.ID]: {
        default: null,
      },
      [EMentionComponentAttributeNames.ENTITY_IDENTIFIER]: {
        default: null,
      },
      [EMentionComponentAttributeNames.ENTITY_NAME]: {
        default: null,
      },
      [EMentionComponentAttributeNames.ENTITY_CODE]: {
        default: null,
      },
      [EMentionComponentAttributeNames.ENTITY_TITLE]: {
        default: null,
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: "mention-component",
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["mention-component", mergeAttributes(HTMLAttributes)];
  },

  renderText({ node }) {
    return getMentionDisplayText(this.options, node);
  },

  addStorage() {
    const options = this.options;
    return {
      markdown: {
        serialize(state: MarkdownSerializerState, node: NodeType) {
          state.write(getMentionDisplayText(options, node));
        },
      },
    };
  },
});

function getMentionDisplayText(options: TMentionExtensionOptions, node: NodeType): string {
  const attrs = node.attrs as TMentionComponentAttributes;
  const mentionEntityId = attrs[EMentionComponentAttributeNames.ENTITY_IDENTIFIER];
  const mentionEntityName = attrs[EMentionComponentAttributeNames.ENTITY_NAME] ?? "user_mention";
  const mentionEntityDetails = options.getMentionedEntityDetails?.(mentionEntityId ?? "", mentionEntityName);
  if (mentionEntityDetails?.display_name) {
    return mentionEntityName === "user_mention"
      ? `@${mentionEntityDetails.display_name}`
      : mentionEntityDetails.display_name;
  }
  const snapshot = [
    attrs[EMentionComponentAttributeNames.ENTITY_CODE],
    attrs[EMentionComponentAttributeNames.ENTITY_TITLE],
  ]
    .filter(Boolean)
    .join(" ")
    .trim();
  if (snapshot) {
    return mentionEntityName === "user_mention" ? `@${snapshot}` : snapshot;
  }
  return `@${attrs[EMentionComponentAttributeNames.ID] ?? mentionEntityId}`;
}
