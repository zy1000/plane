/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { Handle } from "hast-util-to-mdast";
import type { PhrasingContent } from "mdast";

export const parseMarks: Record<string, Handle> = {
  u: (state, node) => state.all(node),
  i: (state, node) => ({
    type: "emphasis",
    children: state.all(node) as PhrasingContent[],
  }),
  em: (state, node) => ({
    type: "emphasis",
    children: state.all(node) as PhrasingContent[],
  }),
};
