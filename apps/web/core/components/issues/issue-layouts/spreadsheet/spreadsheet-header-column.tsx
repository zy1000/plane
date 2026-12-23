/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef } from "react";
//types
import { observer } from "mobx-react";
import type { IIssueDisplayFilterOptions, IIssueDisplayProperties } from "@plane/types";
//components
import { ColumnResizeHandle } from "@/components/common/resizable-table-head";
import { shouldRenderColumn } from "@/helpers/issue-filter.helper";
import { WithDisplayPropertiesHOC } from "../properties/with-display-properties-HOC";
import { HeaderColumn } from "./columns/header-column";

const MIN_PROPERTY_COLUMN_WIDTH = 80;

interface Props {
  displayProperties: IIssueDisplayProperties;
  property: keyof IIssueDisplayProperties;
  isEstimateEnabled: boolean;
  displayFilters: IIssueDisplayFilterOptions;
  handleDisplayFilterUpdate: (data: Partial<IIssueDisplayFilterOptions>) => void;
  columnWidth: number;
  isFiller?: boolean;
  onResize: (width: number) => void;
  onResizeStart?: () => void;
  isEpic?: boolean;
}
export const SpreadsheetHeaderColumn = observer(function SpreadsheetHeaderColumn(props: Props) {
  const {
    displayProperties,
    displayFilters,
    property,
    handleDisplayFilterUpdate,
    columnWidth,
    isFiller = false,
    onResize,
    onResizeStart,
    isEpic = false,
  } = props;

  //hooks
  const tableHeaderCellRef = useRef<HTMLTableCellElement | null>(null);

  const shouldRenderProperty = shouldRenderColumn(property);

  return (
    <WithDisplayPropertiesHOC
      displayProperties={displayProperties}
      displayPropertyKey={property}
      shouldRenderProperty={() => shouldRenderProperty}
    >
      <th
        className="group/header relative h-11 items-center overflow-hidden border border-t-0 border-b-0 border-subtle bg-layer-1 py-1 text-13 font-medium"
        style={
          isFiller
            ? { minWidth: columnWidth }
            : { width: columnWidth, minWidth: columnWidth, maxWidth: columnWidth }
        }
        ref={tableHeaderCellRef}
        tabIndex={0}
      >
        <HeaderColumn
          displayFilters={displayFilters}
          handleDisplayFilterUpdate={handleDisplayFilterUpdate}
          property={property}
          onClose={() => {
            tableHeaderCellRef?.current?.focus();
          }}
          isEpic={isEpic}
        />
        <ColumnResizeHandle
          minWidth={MIN_PROPERTY_COLUMN_WIDTH}
          onResizeStart={onResizeStart ? () => onResizeStart() : undefined}
          onResize={onResize}
        />
      </th>
    </WithDisplayPropertiesHOC>
  );
});
