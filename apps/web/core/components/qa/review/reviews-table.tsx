/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

"use client";

import type { CSSProperties, ReactNode } from "react";
import { useParams } from "next/navigation";
import { Tag, Tooltip } from "antd";
import { DeleteOutlined, EditOutlined } from "@ant-design/icons";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@plane/propel/table";
import { cn } from "@plane/utils";
import { HoverInlineTextCell } from "@/components/common/hover-editable-cell";
import { ColumnResizeHandle, useColumnWidths } from "@/components/common/resizable-table-head";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { formatCNDateTime } from "@/components/qa/cases/util";
import { handleTableRowClick } from "@/helpers/table-interaction";
import type { TReviewDisplayProperties } from "./reviews-display-filters";

export type TReviewTableRecord = {
  id: string;
  assignees?: string[];
  case_count?: number;
  created_at?: string;
  ended_at?: string | null;
  mode?: string;
  module_id?: string | null;
  module_name?: string;
  name: string;
  pass_rate?: Record<string, number>;
  started_at?: string | null;
  state?: string;
};

type TReviewEnums = Record<string, Record<string, { label: string; color: string }>>;

type TReviewsTableProps = {
  canDelete?: boolean;
  canEdit?: boolean;
  displayProperties: TReviewDisplayProperties;
  loading?: boolean;
  onDelete: (record: TReviewTableRecord) => void;
  onEdit: (record: TReviewTableRecord) => void;
  onRename?: (record: TReviewTableRecord, name: string) => Promise<void>;
  onOpen: (record: TReviewTableRecord) => void;
  reviewEnums: TReviewEnums;
  reviews: TReviewTableRecord[];
};

type THeadProps = {
  children: ReactNode;
  className?: string;
  colKey?: string;
  minWidth?: number;
  onResize?: (width: number) => void;
  onResizeStart?: (headerCell: HTMLElement | null) => void;
  style?: CSSProperties;
};

const REVIEW_DATA_COLUMNS: (keyof TReviewDisplayProperties)[] = [
  "name",
  "case_count",
  "state",
  "pass_rate",
  "mode",
  "assignees",
  "module_name",
  "period",
  "created_at",
];

const COLUMN_WIDTHS: Record<string, number> = {
  name: 240,
  case_count: 100,
  state: 120,
  pass_rate: 190,
  mode: 140,
  assignees: 220,
  module_name: 180,
  period: 220,
  created_at: 190,
  actions: 110,
};

const COLOR_HEX_MAP: Record<string, string> = {
  green: "#52c41a",
  red: "#ff4d4f",
  gold: "#faad14",
  blue: "#1677ff",
  gray: "#bfbfbf",
  default: "#d9d9d9",
};

const PASS_RATE_TOOLTIP_STYLE: CSSProperties = {
  color: "#1f2937",
  border: "1px solid rgba(15, 23, 42, 0.08)",
  boxShadow: "0 8px 24px rgba(15, 23, 42, 0.12)",
};

const ReviewTableHead = ({
  children,
  className,
  colKey,
  minWidth = 80,
  onResize,
  onResizeStart,
  style,
}: THeadProps) => (
  <TableHead
    data-col-key={colKey}
    className={cn(
      "group/header relative h-12 border-r border-b border-subtle px-page-x py-0 align-middle text-13 font-medium text-secondary",
      className
    )}
    style={style}
  >
    <span className="block truncate">{children}</span>
    {onResize && <ColumnResizeHandle minWidth={minWidth} onResize={onResize} onResizeStart={onResizeStart} />}
  </TableHead>
);

const dateOnly = (value?: string | number | Date | null) => {
  if (!value) return "-";
  const date = typeof value === "string" || typeof value === "number" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "-";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const formatReviewPeriod = (startedAt?: string | null, endedAt?: string | null) => {
  const startDate = dateOnly(startedAt);
  const endDate = dateOnly(endedAt);
  const hasStartDate = startDate !== "-";
  const hasEndDate = endDate !== "-";

  if (!hasStartDate && !hasEndDate) return "";
  return `${hasStartDate ? startDate : "~"} - ${hasEndDate ? endDate : "~"}`;
};

const renderEnumTag = (value: string | undefined, enumMap: TReviewEnums[string] | undefined) => {
  const rawColor = enumMap?.[value || ""]?.color || "default";
  const color = rawColor === "gray" ? "default" : rawColor;
  return <Tag color={color}>{value || "-"}</Tag>;
};

const PassRateCell = ({
  caseCount,
  passRate,
  reviewEnums,
}: {
  caseCount?: number;
  passRate?: Record<string, number>;
  reviewEnums: TReviewEnums;
}) => {
  const enums = reviewEnums?.CaseReviewThrough_Result || {};
  const orderKeys = Object.keys(enums);
  const totalCount =
    typeof caseCount === "number"
      ? caseCount || 0
      : Object.values(passRate || {}).reduce((sum: number, value) => sum + Number(value || 0), 0);
  const passKey = orderKeys.find((key) => enums[key]?.color === "green") || "通过";
  const passed = Number(passRate?.[passKey] || 0);
  const percent = totalCount > 0 ? Math.floor((passed / totalCount) * 100) : 0;

  const segments = orderKeys.map((key) => {
    const count = Number(passRate?.[key] || 0);
    const enumColor = enums[key]?.color || "default";
    const color = COLOR_HEX_MAP[enumColor] || enumColor;
    const widthPct = totalCount > 0 ? (count / totalCount) * 100 : 0;
    return { key, count, color, widthPct };
  });

  const tooltipContent = (
    <div className="flex min-w-28 flex-col gap-1">
      {orderKeys.map((key) => {
        const enumColor = enums[key]?.color || "default";
        const color = COLOR_HEX_MAP[enumColor] || enumColor;
        return (
          <div key={key} className="flex items-center gap-2 text-xs">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: color }} />
            <span className="text-[#1f2937]">{key}</span>
            <span className="ml-auto text-[#6b7280]">{Number(passRate?.[key] || 0)}</span>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="flex items-center gap-2">
      <Tooltip mouseEnterDelay={0.25} title={tooltipContent} color="#fff" overlayInnerStyle={PASS_RATE_TOOLTIP_STYLE}>
        <div className="min-w-28 flex-1">
          <div className="flex h-1.5 w-full overflow-hidden rounded-full border border-subtle bg-surface-2">
            {segments.map((segment, index) => (
              <div
                key={`${segment.key}-${index}`}
                className="h-full"
                style={{ width: `${segment.widthPct}%`, backgroundColor: segment.color }}
              />
            ))}
          </div>
        </div>
      </Tooltip>
      <span className="w-9 shrink-0 text-right text-xs text-primary">{percent}%</span>
    </div>
  );
};

export const ReviewsTable = ({
  canDelete = true,
  canEdit = true,
  displayProperties,
  loading = false,
  onDelete,
  onEdit,
  onRename,
  onOpen,
  reviewEnums,
  reviews,
}: TReviewsTableProps) => {
  const { workspaceSlug } = useParams();
  const { hasWidth, widthOf, setWidth, lockPrecedingColumns } = useColumnWidths(
    COLUMN_WIDTHS,
    workspaceSlug ? `qa-reviews-table-widths:v1:${String(workspaceSlug)}` : undefined
  );
  const isColumnVisible = (key: keyof TReviewDisplayProperties) => displayProperties?.[key] ?? true;
  const visibleColumnCount =
    Object.keys(displayProperties).filter((key) => displayProperties[key as keyof TReviewDisplayProperties]).length + 1;

  const visibleDataKeys = REVIEW_DATA_COLUMNS.filter((key) => isColumnVisible(key));
  const flexColKey =
    isColumnVisible("name") && !hasWidth("name") ? "name" : visibleDataKeys[visibleDataKeys.length - 1];
  const tableMinWidth = visibleDataKeys.reduce((sum, key) => sum + widthOf(key), 0) + widthOf("actions");

  const headProps = (key: string, minWidth = 80) => ({
    colKey: key,
    minWidth,
    onResizeStart: lockPrecedingColumns,
    onResize: (w: number) => setWidth(key, w),
  });

  return (
    <Table
      className="w-full table-fixed border-separate border-spacing-0 border-t border-l border-subtle"
      style={{ minWidth: tableMinWidth }}
      wrapperClassName="h-full overflow-auto testhub-reviews-table-scroll scrollbar-always-visible"
    >
      <colgroup>
        {visibleDataKeys.map((key) => (
          <col key={key} style={key === flexColKey ? undefined : { width: widthOf(key) }} />
        ))}
        <col style={{ width: widthOf("actions") }} />
      </colgroup>
      <TableHeader className="sticky top-0 z-[2] bg-layer-1">
        <TableRow>
          {isColumnVisible("name") && <ReviewTableHead {...headProps("name", 160)}>评审名称</ReviewTableHead>}
          {isColumnVisible("case_count") && <ReviewTableHead {...headProps("case_count", 72)}>用例数</ReviewTableHead>}
          {isColumnVisible("state") && <ReviewTableHead {...headProps("state", 80)}>状态</ReviewTableHead>}
          {isColumnVisible("pass_rate") && <ReviewTableHead {...headProps("pass_rate", 130)}>通过率</ReviewTableHead>}
          {isColumnVisible("mode") && <ReviewTableHead {...headProps("mode", 96)}>评审模式</ReviewTableHead>}
          {isColumnVisible("assignees") && <ReviewTableHead {...headProps("assignees", 110)}>评审人</ReviewTableHead>}
          {isColumnVisible("module_name") && (
            <ReviewTableHead {...headProps("module_name", 100)}>所属模块</ReviewTableHead>
          )}
          {isColumnVisible("period") && <ReviewTableHead {...headProps("period", 120)}>评审周期</ReviewTableHead>}
          {isColumnVisible("created_at") && (
            <ReviewTableHead {...headProps("created_at", 130)}>创建时间</ReviewTableHead>
          )}
          <ReviewTableHead className="sticky right-0 z-[3] border-l bg-layer-1">操作</ReviewTableHead>
        </TableRow>
      </TableHeader>

      <TableBody>
        {loading ? (
          <TableRow>
            <TableCell colSpan={visibleColumnCount} className="h-24 border-r border-b border-subtle text-center">
              <span className="text-secondary">加载中...</span>
            </TableCell>
          </TableRow>
        ) : reviews.length === 0 ? (
          <TableRow>
            <TableCell colSpan={visibleColumnCount} className="h-24 border-r border-b border-subtle text-center">
              <span className="text-secondary">暂无数据</span>
            </TableCell>
          </TableRow>
        ) : (
          reviews.map((record) => (
            <TableRow
              key={record.id}
              onClick={(event) => handleTableRowClick(event, () => onOpen(record))}
              className="group h-12 cursor-pointer bg-surface-1 transition-colors hover:bg-surface-2"
            >
              {isColumnVisible("name") && (
                <TableCell className="h-12 overflow-hidden border-r border-b border-subtle p-0">
                  <HoverInlineTextCell
                    value={record.name}
                    canEdit={Boolean(canEdit && onRename)}
                    onSave={(name) => onRename?.(record, name)}
                    editLabel="编辑评审名称"
                    className="px-page-x"
                    inputClassName="text-13 font-medium"
                    renderDisplay={() => (
                      <span
                        className="block max-w-full truncate text-left font-medium text-primary"
                        title={record.name || ""}
                      >
                        {record.name || "-"}
                      </span>
                    )}
                  />
                </TableCell>
              )}
              {isColumnVisible("case_count") && (
                <TableCell className="h-12 overflow-hidden border-r border-b border-subtle px-page-x py-0">
                  {record.case_count ?? 0}
                </TableCell>
              )}
              {isColumnVisible("state") && (
                <TableCell className="h-12 overflow-hidden border-r border-b border-subtle px-page-x py-0">
                  {renderEnumTag(record.state, reviewEnums?.CaseReview_State)}
                </TableCell>
              )}
              {isColumnVisible("pass_rate") && (
                <TableCell className="h-12 overflow-hidden border-r border-b border-subtle px-page-x py-0">
                  <PassRateCell caseCount={record.case_count} passRate={record.pass_rate} reviewEnums={reviewEnums} />
                </TableCell>
              )}
              {isColumnVisible("mode") && (
                <TableCell className="h-12 overflow-hidden border-r border-b border-subtle px-page-x py-0">
                  {renderEnumTag(record.mode, reviewEnums?.CaseReview_ReviewMode)}
                </TableCell>
              )}
              {isColumnVisible("assignees") && (
                <TableCell
                  data-row-click-ignore="true"
                  onClick={(event) => event.stopPropagation()}
                  className="h-12 overflow-hidden border-r border-b border-subtle px-page-x py-0"
                >
                  {Array.isArray(record.assignees) && record.assignees.length > 0 ? (
                    <MemberDropdown
                      multiple
                      value={record.assignees}
                      onChange={() => {}}
                      disabled
                      placeholder=""
                      className="w-full text-sm"
                      buttonContainerClassName="w-full text-left p-0 cursor-default"
                      buttonVariant="transparent-with-text"
                      buttonClassName="text-sm p-0 hover:bg-transparent hover:bg-inherit"
                      showUserDetails
                      optionsClassName="z-[60]"
                    />
                  ) : (
                    <span className="text-placeholder">-</span>
                  )}
                </TableCell>
              )}
              {isColumnVisible("module_name") && (
                <TableCell className="h-12 overflow-hidden border-r border-b border-subtle px-page-x py-0">
                  <span className="block truncate" title={record.module_name || ""}>
                    {record.module_name || ""}
                  </span>
                </TableCell>
              )}
              {isColumnVisible("period") && (
                <TableCell className="h-12 overflow-hidden border-r border-b border-subtle px-page-x py-0">
                  <span className="block truncate">{formatReviewPeriod(record.started_at, record.ended_at)}</span>
                </TableCell>
              )}
              {isColumnVisible("created_at") && (
                <TableCell className="h-12 overflow-hidden border-r border-b border-subtle px-page-x py-0">
                  <span className="block truncate">{formatCNDateTime(record.created_at)}</span>
                </TableCell>
              )}
              <TableCell
                data-row-click-ignore="true"
                onClick={(event) => event.stopPropagation()}
                className="sticky right-0 z-[1] h-12 cursor-default border-r border-b border-l border-subtle bg-surface-1 px-page-x py-0 group-hover:bg-surface-2"
              >
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="text-secondary transition-colors hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={!canEdit}
                    onClick={() => onEdit(record)}
                    aria-label="编辑评审"
                  >
                    <EditOutlined />
                  </button>
                  <button
                    type="button"
                    className="text-red-500 transition-colors hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={!canDelete}
                    onClick={() => onDelete(record)}
                    aria-label="删除评审"
                  >
                    <DeleteOutlined />
                  </button>
                </div>
              </TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  );
};
