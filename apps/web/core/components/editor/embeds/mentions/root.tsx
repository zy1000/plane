/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane web imports
import type { TEditorMentionComponentProps } from "@/plane-web/components/editor/embeds/mentions";
import { EditorAdditionalMentionsRoot } from "@/plane-web/components/editor/embeds/mentions";
// local imports
import { EditorEntityMention } from "./entity-mention";
import { EditorUserMention } from "./user";

export function EditorMentionsRoot(props: TEditorMentionComponentProps) {
  const { entity_identifier, entity_name, entity_code, entity_title } = props;

  switch (entity_name) {
    case "user_mention":
      return <EditorUserMention id={entity_identifier} />;
    case "issue":
    case "requirement":
    case "customer_requirement":
    case "cycle":
    case "release":
      return (
        <EditorEntityMention
          entityType={entity_name}
          entityId={entity_identifier}
          fallbackCode={entity_code}
          fallbackTitle={entity_title}
        />
      );
    default:
      return <EditorAdditionalMentionsRoot {...props} />;
  }
}
