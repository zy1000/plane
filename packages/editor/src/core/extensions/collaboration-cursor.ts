/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { HocuspocusProvider } from "@hocuspocus/provider";
import { Extension } from "@tiptap/core";
import { yCursorPlugin } from "y-prosemirror";
import { CORE_EXTENSIONS } from "@/constants/extension";
import type { TUserDetails } from "@/types";

export type TCollaborationCursorOptions = {
  provider?: HocuspocusProvider;
  user?: TUserDetails;
};

const FALLBACK_COLORS = [
  "#059669",
  "#7C3AED",
  "#2563EB",
  "#D97706",
  "#DC2626",
  "#0891B2",
  "#DB2777",
];

function pickColorForUser(user?: { id?: string; name?: string; color?: string }): string {
  if (user?.color && user.color.startsWith("#")) return user.color;
  const seed = user?.id || user?.name || "user";
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return FALLBACK_COLORS[Math.abs(hash) % FALLBACK_COLORS.length];
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(37, 99, 235, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const CollaborationCursorExtension = Extension.create<TCollaborationCursorOptions>({
  name: CORE_EXTENSIONS.COLLABORATION_CURSOR,

  addOptions() {
    return {
      provider: undefined,
      user: undefined,
    };
  },

  onCreate() {
    const awareness = this.options.provider?.awareness;
    if (!awareness || !this.options.user) return;
    const resolvedColor = pickColorForUser(this.options.user);
    awareness.setLocalStateField("user", {
      id: this.options.user.id,
      name: this.options.user.name || "协作成员",
      color: resolvedColor,
    });
  },

  addProseMirrorPlugins() {
    const awareness = this.options.provider?.awareness;
    if (!awareness) return [];

    return [
      yCursorPlugin(awareness, {
        cursorBuilder: (user: { name?: string; color?: string }) => {
          const color = pickColorForUser(user);
          const cursor = document.createElement("span");
          cursor.classList.add("collaboration-cursor__caret");
          cursor.setAttribute("style", `border-color: ${color}`);

          const label = document.createElement("span");
          label.classList.add("collaboration-cursor__label");
          label.setAttribute("style", `background-color: ${color}`);
          label.textContent = user?.name || "协作成员";

          cursor.appendChild(label);
          return cursor;
        },
        selectionBuilder: (user: { color?: string }) => {
          const color = pickColorForUser(user);
          return {
            style: `background-color: ${hexToRgba(color, 0.16)}; border-bottom: 1.5px solid ${color};`,
            class: "ProseMirror-yjs-selection",
          };
        },
      }),
    ];
  },
});
