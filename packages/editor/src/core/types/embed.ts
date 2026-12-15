/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

export type TEmbedItem = {
  id: string;
  title: string;
  subTitle: string;
  icon: React.ReactNode;
  projectId: string;
  workspaceSlug: string;
};

export type TEntityEmbedType = "issue" | "requirement" | "customer_requirement" | "cycle" | "release";

export type TEntityEmbedPickerKind = "issue" | "requirement" | "cycle" | "release";

export type TEntityEmbedInsertPayload = {
  entity_identifier: string;
  entity_name: TEntityEmbedType;
  project_identifier?: string;
  workspace_identifier?: string;
  entity_code?: string;
  entity_title?: string;
};

export type TEntityEmbedComponentProps = {
  entity_identifier: string;
  entity_name: TEntityEmbedType;
  project_identifier?: string;
  workspace_identifier?: string;
  entity_code?: string;
  entity_title?: string;
  editable: boolean;
  onDelete?: () => void;
};

export type TEntityEmbedHandler = {
  renderComponent: (props: TEntityEmbedComponentProps) => React.ReactNode;
  onOpenPicker?: (
    kind: TEntityEmbedPickerKind,
    onInsert: (items: TEntityEmbedInsertPayload[]) => void
  ) => void;
};
