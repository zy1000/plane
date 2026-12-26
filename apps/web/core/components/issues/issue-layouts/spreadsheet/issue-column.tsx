/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef } from "react";
import { observer } from "mobx-react";
// types
import type { IIssueDisplayProperties, TIssue } from "@plane/types";
// components
import { HoverEditableCell } from "@/components/common/hover-editable-cell";
import { SPREADSHEET_COLUMNS } from "@/plane-web/components/issues/issue-layouts/utils";
import { shouldRenderColumn } from "@/helpers/issue-filter.helper";
import { WithDisplayPropertiesHOC } from "../properties/with-display-properties-HOC";

/** 工作项表格中支持行内编辑的属性列（其余为只读/外链列） */
const EDITABLE_SPREADSHEET_PROPERTIES = new Set<keyof IIssueDisplayProperties>([
  "state",
  "priority",
  "assignee",
  "start_date",
  "due_date",
  "cycle",
  "release",
  "modules",
  "product",
  "product_module",
  "stage",
  "estimate",
  "labels",
]);

type Props = {
  displayProperties: IIssueDisplayProperties;
  issueDetail: TIssue;
  disableUserActions: boolean;
  property: keyof IIssueDisplayProperties;
  updateIssue: ((projectId: string | null, issueId: string, data: Partial<TIssue>) => Promise<void>) | undefined;
  isEstimateEnabled: boolean;
  columnWidth: number;
  isFiller?: boolean;
};

export const IssueColumn = observer(function IssueColumn(props: Props) {
  const { displayProperties, issueDetail, disableUserActions, property, updateIssue, columnWidth, isFiller = false } =
    props;
  // router
  const tableCellRef = useRef<HTMLTableCellElement | null>(null);

  const shouldRenderProperty = shouldRenderColumn(property);

  const Column = SPREADSHEET_COLUMNS[property];

  if (!Column) return null;

  const handleUpdateIssue = async (issue: TIssue, data: Partial<TIssue>) => {
    if (updateIssue) await updateIssue(issue.project_id, issue.id, data);
  };

  const isEditableProperty = EDITABLE_SPREADSHEET_PROPERTIES.has(property);
  // 产品模块在未选单产品（为空或多产品缺陷）时不可编辑，不显示无效的编辑图标
  const canEditCell =
    isEditableProperty &&
    !disableUserActions &&
    !(
      property === "product_module" &&
      (!issueDetail.product_id || (issueDetail.product_ids && issueDetail.product_ids.length > 1))
    );

  return (
    <WithDisplayPropertiesHOC
      displayProperties={displayProperties}
      displayPropertyKey={property}
      shouldRenderProperty={() => shouldRenderProperty}
    >
      <td
        tabIndex={0}
        className="relative h-11 border-r-[1px] border-subtle text-13 after:absolute after:bottom-[-1px] after:w-full after:border after:border-subtle"
        style={
          isFiller
            ? { minWidth: columnWidth }
            : { width: columnWidth, minWidth: columnWidth, maxWidth: columnWidth }
        }
        ref={tableCellRef}
      >
        {isEditableProperty ? (
          <HoverEditableCell canEdit={canEditCell} contentClassName="block w-full">
            {({ closeEditing }) => (
              <Column
                issue={issueDetail}
                onChange={handleUpdateIssue}
                disabled={disableUserActions}
                onClose={() => {
                  closeEditing();
                  tableCellRef?.current?.focus();
                }}
              />
            )}
          </HoverEditableCell>
        ) : (
          <Column
            issue={issueDetail}
            onChange={handleUpdateIssue}
            disabled={disableUserActions}
            onClose={() => tableCellRef?.current?.focus()}
          />
        )}
      </td>
    </WithDisplayPropertiesHOC>
  );
});
