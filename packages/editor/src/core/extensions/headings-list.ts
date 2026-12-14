/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
// constants
import { CORE_EXTENSIONS } from "@/constants/extension";
// types
import type { IMarking } from "@/types";

export type HeadingExtensionStorage = {
  headings: IMarking[];
};

declare module "@tiptap/core" {
  interface Storage {
    [CORE_EXTENSIONS.HEADINGS_LIST]: HeadingExtensionStorage;
  }
}

export const HeadingListExtension = Extension.create<unknown, HeadingExtensionStorage>({
  name: CORE_EXTENSIONS.HEADINGS_LIST,

  addStorage() {
    return {
      headings: [] as IMarking[],
    };
  },

  addProseMirrorPlugins() {
    let initialized = false;
    const collectHeadings = (doc: any): IMarking[] => {
      const headings: IMarking[] = [];
      const seqMap: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };

      doc.descendants((node: any) => {
        if (node.type.name === "heading") {
          const level = Number(node.attrs.level) || 1;
          const text = node.textContent;
          seqMap[level] = (seqMap[level] || 0) + 1;
          headings.push({
            type: "heading",
            level,
            text,
            sequence: seqMap[level],
          });
        }
      });
      return headings;
    };

    const plugin = new Plugin({
      key: new PluginKey("heading-list"),
      view: (editorView) => {
        this.storage.headings = collectHeadings(editorView.state.doc);
        initialized = true;
        return {};
      },
      appendTransaction: (transactions, _, newState) => {
        if (initialized && !transactions.some((tr) => tr.docChanged)) {
          return null;
        }
        initialized = true;
        this.storage.headings = collectHeadings(newState.doc);
        return null;
      },
    });

    return [plugin];
  },

  getHeadings() {
    return this.storage.headings;
  },
});
