/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { mergeAttributes } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";

type TArgs = {
  enableHistory: boolean;
};

const normalizeOrderedListStart = (value: unknown): number => {
  const parsed = typeof value === "number" ? value : parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 1;
};

export const CustomStarterKitExtension = (args: TArgs) => {
  const { enableHistory } = args;

  return StarterKit.configure({
    bulletList: {
      HTMLAttributes: {
        class: "list-disc pl-7 space-y-(--list-spacing-y)",
      },
    },
    orderedList: {
      HTMLAttributes: {
        class: "list-decimal pl-7 space-y-(--list-spacing-y)",
      },
    },
    listItem: {
      HTMLAttributes: {
        class: "not-prose space-y-2",
      },
    },
    code: false,
    codeBlock: false,
    horizontalRule: false,
    blockquote: false,
    paragraph: {
      HTMLAttributes: {
        class: "editor-paragraph-block",
      },
    },
    heading: {
      HTMLAttributes: {
        class: "editor-heading-block",
      },
    },
    dropcursor: {
      class:
        "text-tertiary transition-all motion-reduce:transition-none motion-reduce:hover:transform-none duration-200 ease-[cubic-bezier(0.165, 0.84, 0.44, 1)]",
    },
    ...(enableHistory ? {} : { history: false }),
  }).extend({
    addExtensions() {
      const baseExtensions = this.parent?.() ?? [];
      return baseExtensions.map((ext) => {
        if (ext.name !== "orderedList") return ext;
        return ext.extend({
          addAttributes() {
            const parentAttrs = (this.parent?.() ?? {}) as Record<string, any>;
            return {
              ...parentAttrs,
              start: {
                ...parentAttrs.start,
                default: 1,
                parseHTML: (element: HTMLElement) => {
                  if (!element.hasAttribute("start")) return 1;
                  return normalizeOrderedListStart(element.getAttribute("start"));
                },
              },
            };
          },
          renderHTML({ HTMLAttributes }: { HTMLAttributes: Record<string, any> }) {
            const { start, ...attributesWithoutStart } = HTMLAttributes;
            const safeStart = normalizeOrderedListStart(start);
            return safeStart === 1
              ? ["ol", mergeAttributes(this.options.HTMLAttributes, attributesWithoutStart), 0]
              : ["ol", mergeAttributes(this.options.HTMLAttributes, { ...attributesWithoutStart, start: safeStart }), 0];
          },
        });
      });
    },
  });
};
