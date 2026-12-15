/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
import { ReactNodeViewRenderer, NodeViewWrapper } from "@tiptap/react";
import type { NodeViewProps } from "@tiptap/react";
// types
import type { TEntityEmbedHandler, TEntityEmbedType } from "@/types";
// local imports
import { WorkItemEmbedExtensionConfig } from "./extension-config";
import type { TWorkItemEmbedAttributes } from "./types";
import { EWorkItemEmbedAttributeNames } from "./types";

type LegacyProps = {
  widgetCallback: ({
    issueId,
    projectId,
    workspaceSlug,
  }: {
    issueId: string;
    projectId: string | undefined;
    workspaceSlug: string | undefined;
  }) => React.ReactNode;
};

type Props = LegacyProps | { entityEmbedHandler: TEntityEmbedHandler };

function WorkItemEmbedNodeView(nodeProps: NodeViewProps & { extProps: Props }) {
  const { node, editor, deleteNode, extProps } = nodeProps;
  const [, setEditableTick] = useState(0);

  // 协同文档锁定/解锁通过 setEditable + editableChange meta 切换，不重建节点视图，需订阅刷新
  useEffect(() => {
    const onTr = ({ transaction }: { transaction: { getMeta?: (key: string) => unknown } }) => {
      if (transaction?.getMeta?.("editableChange") !== undefined) {
        setEditableTick((n) => n + 1);
      }
    };
    editor.on("transaction", onTr);
    return () => {
      editor.off("transaction", onTr);
    };
  }, [editor]);

  const attrs = node.attrs as TWorkItemEmbedAttributes;
  const entityName = (attrs[EWorkItemEmbedAttributeNames.ENTITY_NAME] as TEntityEmbedType) || "issue";
  const isEditable = editor.isEditable;

  return (
    <NodeViewWrapper key={attrs[EWorkItemEmbedAttributeNames.ID]} className="my-2">
      {"entityEmbedHandler" in extProps
        ? extProps.entityEmbedHandler.renderComponent({
            entity_identifier: attrs[EWorkItemEmbedAttributeNames.ENTITY_IDENTIFIER] ?? "",
            entity_name: entityName,
            project_identifier: attrs[EWorkItemEmbedAttributeNames.PROJECT_IDENTIFIER],
            workspace_identifier: attrs[EWorkItemEmbedAttributeNames.WORKSPACE_IDENTIFIER],
            entity_code: attrs[EWorkItemEmbedAttributeNames.ENTITY_CODE],
            entity_title: attrs[EWorkItemEmbedAttributeNames.ENTITY_TITLE],
            editable: isEditable,
            onDelete: isEditable
              ? () => {
                  if (!editor.isEditable) return;
                  deleteNode();
                }
              : undefined,
          })
        : extProps.widgetCallback({
            issueId: attrs[EWorkItemEmbedAttributeNames.ENTITY_IDENTIFIER] ?? "",
            projectId: attrs[EWorkItemEmbedAttributeNames.PROJECT_IDENTIFIER],
            workspaceSlug: attrs[EWorkItemEmbedAttributeNames.WORKSPACE_IDENTIFIER],
          })}
    </NodeViewWrapper>
  );
}

export function WorkItemEmbedExtension(props: Props) {
  return WorkItemEmbedExtensionConfig.extend({
    addNodeView() {
      return ReactNodeViewRenderer((nodeProps: NodeViewProps) => (
        <WorkItemEmbedNodeView {...nodeProps} extProps={props} />
      ));
    },
  });
}
