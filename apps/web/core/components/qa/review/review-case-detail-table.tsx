/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

"use client";

import { useMemo } from "react";
import type { CSSProperties, ReactNode } from "react";
import { useParams } from "next/navigation";
import { Tag } from "antd";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@plane/propel/table";
import { Checkbox } from "@plane/ui";
import { cn } from "@plane/utils";
import { ColumnResizeHandle, useColumnWidths } from "@/components/common/resizable-table-head";
import { HoverEditableCell } from "@/components/common/hover-editable-cell";
import { TableExternalLink } from "@/components/common/table-external-link";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { CasePriorityBadge } from "@/components/qa/shared/case-priority-badge";
import { tmCaseBasePath } from "@/components/qa/shared/testhub/route-helpers";
import { handleTableRowClick } from "@/helpers/table-interaction";
import type { ReviewCaseListItem } from "@/services/qa/review.service";
import type { TReviewCaseDisplayProperties } from "./review-case-display-filters";

type TReviewEnums = Record<string, Record<string, { color: string; label: string }>>;

type TReviewCaseDetailTableProps = {
  canEditReview?: boolean;
  displayProperties: TReviewCaseDisplayProperties;
  loading?: boolean;
  onCancel: (record: ReviewCaseListItem) => void;
  onAssigneesChange: (record: ReviewCaseListItem, assigneeIds: string[]) => void;
  /** 评审人下拉关掉时才刷新列表，避免每勾一个人就整页重拉 */
  onAssigneesEditClose: () => void;
  onOpenCase: (record: ReviewCaseListItem) => void;
  onReview: (record: ReviewCaseListItem) => void;
  onRowSelectChange: (selectedKeysOnCurrentPage: string[]) => void;
  reviewCases: ReviewCaseListItem[];
  reviewEnums: TReviewEnums;
  selectedCaseIds: string[];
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

const REVIEW_CASE_DATA_COLUMNS: (keyof TReviewCaseDisplayProperties)[] = [
  "code",
  "name",
  "repository",
  "module",
  "priority",
  "assignees",
  "result",
  "created_by",
];

const COLUMN_WIDTHS: Record<string, number> = {
  code: 150,
  name: 260,
  repository: 160,
  module: 150,
  priority: 100,
  assignees: 220,
  result: 120,
  created_by: 160,
  actions: 140,
};


const ReviewCaseTableHead = ({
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

const renderReviewTag = (value: string | undefined, reviewEnums: TReviewEnums) => {
  const rawColor = reviewEnums?.CaseReviewThrough_Result?.[value || ""]?.color || "default";
  const color = rawColor === "gray" ? "default" : rawColor;
  return <Tag color={color}>{value || "-"}</Tag>;
};

export const ReviewCaseDetailTable = ({
  canEditReview = true,
  displayProperties,
  loading = false,
  onAssigneesChange,
  onAssigneesEditClose,
  onCancel,
  onOpenCase,
  onReview,
  onRowSelectChange,
  reviewCases,
  reviewEnums,
  selectedCaseIds,
}: TReviewCaseDetailTableProps) => {
  const selectedKeySet = useMemo(() => new Set(selectedCaseIds.map((id) => String(id))), [selectedCaseIds]);
  const currentPageIds = useMemo(() => reviewCases.map((item) => String(item.id)), [reviewCases]);
  const selectedOnCurrentPage = useMemo(
    () => currentPageIds.filter((id) => selectedKeySet.has(id)),
    [currentPageIds, selectedKeySet]
  );

  const allSelectedOnCurrentPage = currentPageIds.length > 0 && selectedOnCurrentPage.length === currentPageIds.length;
  const isIndeterminate = selectedOnCurrentPage.length > 0 && !allSelectedOnCurrentPage;
  const isColumnVisible = (key: keyof TReviewCaseDisplayProperties) => displayProperties?.[key] ?? true;
  const visibleColumnCount =
    Object.keys(displayProperties).filter((key) => displayProperties[key as keyof TReviewCaseDisplayProperties])
      .length + 2;

  const handleSelectAllOnPage = (checked: boolean) => {
    onRowSelectChange(checked ? currentPageIds : []);
  };

  const handleSelectRow = (caseId: string, checked: boolean) => {
    const nextSelected = checked
      ? Array.from(new Set([...selectedOnCurrentPage, caseId]))
      : selectedOnCurrentPage.filter((id) => id !== caseId);
    onRowSelectChange(nextSelected);
  };

  const { workspaceSlug, productId, projectId } = useParams();
  const { hasWidth, widthOf, setWidth, lockPrecedingColumns } = useColumnWidths(
    COLUMN_WIDTHS,
    workspaceSlug ? `qa-review-case-detail-widths:v1:${String(workspaceSlug)}` : undefined
  );
  const visibleDataKeys = REVIEW_CASE_DATA_COLUMNS.filter((key) => isColumnVisible(key));
  const flexColKey =
    isColumnVisible("name") && !hasWidth("name") ? "name" : visibleDataKeys[visibleDataKeys.length - 1];
  const tableMinWidth = 40 + visibleDataKeys.reduce((sum, key) => sum + widthOf(key), 0) + widthOf("actions");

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
      wrapperClassName="h-full overflow-auto horizontal-scrollbar scrollbar-lg testhub-review-detail-table-scroll hide-vertical-scrollbar"
    >
      <colgroup>
        <col style={{ width: 40 }} />
        {visibleDataKeys.map((key) => (
          <col key={key} style={key === flexColKey ? undefined : { width: widthOf(key) }} />
        ))}
        <col style={{ width: widthOf("actions") }} />
      </colgroup>
      <TableHeader className="sticky top-0 z-[2] bg-layer-1">
        <TableRow>
          <TableHead className="h-12 w-10 min-w-10 border-r border-b border-subtle px-0 py-0">
            <div className="flex h-12 w-full items-center justify-center">
              <Checkbox
                checked={allSelectedOnCurrentPage}
                indeterminate={isIndeterminate}
                onChange={(event) => handleSelectAllOnPage(event.target.checked)}
              />
            </div>
          </TableHead>

          {isColumnVisible("code") && <ReviewCaseTableHead {...headProps("code", 96)}>用例编号</ReviewCaseTableHead>}
          {isColumnVisible("name") && <ReviewCaseTableHead {...headProps("name", 160)}>用例名称</ReviewCaseTableHead>}
          {isColumnVisible("repository") && (
            <ReviewCaseTableHead {...headProps("repository", 100)}>用例库</ReviewCaseTableHead>
          )}
          {isColumnVisible("module") && <ReviewCaseTableHead {...headProps("module", 96)}>模块</ReviewCaseTableHead>}
          {isColumnVisible("priority") && (
            <ReviewCaseTableHead {...headProps("priority", 72)}>优先级</ReviewCaseTableHead>
          )}
          {isColumnVisible("assignees") && (
            <ReviewCaseTableHead {...headProps("assignees", 110)}>评审人</ReviewCaseTableHead>
          )}
          {isColumnVisible("result") && (
            <ReviewCaseTableHead {...headProps("result", 88)}>评审结果</ReviewCaseTableHead>
          )}
          {isColumnVisible("created_by") && (
            <ReviewCaseTableHead {...headProps("created_by", 100)}>创建人</ReviewCaseTableHead>
          )}
          <ReviewCaseTableHead className="sticky right-0 z-[3] border-l bg-layer-1">操作</ReviewCaseTableHead>
        </TableRow>
      </TableHeader>

      <TableBody>
        {loading ? (
          <TableRow>
            <TableCell colSpan={visibleColumnCount} className="h-24 border-r border-b border-subtle text-center">
              <span className="text-secondary">加载中...</span>
            </TableCell>
          </TableRow>
        ) : reviewCases.length === 0 ? (
          <TableRow>
            <TableCell colSpan={visibleColumnCount} className="h-24 border-r border-b border-subtle text-center">
              <span className="text-secondary">暂无数据</span>
            </TableCell>
          </TableRow>
        ) : (
          reviewCases.map((record) => {
            const recordId = String(record.id);

            return (
              <TableRow
                key={recordId}
                onClick={(event) => handleTableRowClick(event, () => onOpenCase(record))}
                className="group h-12 cursor-pointer bg-surface-1 transition-colors hover:bg-surface-2"
              >
                <TableCell
                  data-row-click-ignore="true"
                  onClick={(event) => event.stopPropagation()}
                  className="h-12 w-10 min-w-10 cursor-default border-r border-b border-subtle px-0 py-0"
                >
                  <div className="flex h-12 w-full items-center justify-center">
                    <Checkbox
                      checked={selectedKeySet.has(recordId)}
                      onChange={(event) => handleSelectRow(recordId, event.target.checked)}
                    />
                  </div>
                </TableCell>

                {isColumnVisible("code") && (
                  <TableCell className="h-12 overflow-hidden border-r border-b border-subtle px-page-x py-0">
                    <span className="block max-w-full truncate text-left text-secondary" title={record.code || ""}>
                      {record.code || "-"}
                    </span>
                  </TableCell>
                )}

                {isColumnVisible("name") && (
                  <TableCell className="h-12 overflow-hidden border-r border-b border-subtle px-page-x py-0">
                    <span className="block max-w-full truncate text-left font-medium text-primary" title={record.name || ""}>
                      {record.name || "-"}
                    </span>
                  </TableCell>
                )}

                {isColumnVisible("repository") && (
                  <TableCell className="h-12 overflow-hidden border-r border-b border-subtle px-page-x py-0">
                    {record.repository && record.repository_id && workspaceSlug && productId ? (
                      <TableExternalLink
                        href={`${tmCaseBasePath(String(workspaceSlug), String(productId), projectId ? String(projectId) : null)}/cases?repositoryId=${encodeURIComponent(record.repository_id)}`}
                        title={record.repository}
                        className="text-13"
                      >
                        <span className="truncate">{record.repository}</span>
                      </TableExternalLink>
                    ) : (
                      <span className="block truncate" title={record.repository || ""}>
                        {record.repository || "-"}
                      </span>
                    )}
                  </TableCell>
                )}

                {isColumnVisible("module") && (
                  <TableCell className="h-12 overflow-hidden border-r border-b border-subtle px-page-x py-0">
                    <span className="block truncate" title={record.module || ""}>
                      {record.module || "-"}
                    </span>
                  </TableCell>
                )}

                {isColumnVisible("priority") && (
                  <TableCell className="h-12 overflow-hidden border-r border-b border-subtle px-page-x py-0">
                    <CasePriorityBadge value={record.priority} />
                  </TableCell>
                )}

                {isColumnVisible("assignees") && (
                  <TableCell className="h-12 overflow-hidden border-r border-b border-subtle p-0">
                    <HoverEditableCell canEdit={canEditReview} className="px-page-x">
                      {({ closeEditing }) => (
                        <MemberDropdown
                          multiple
                          value={Array.isArray(record.assignees) ? record.assignees : []}
                          onChange={(val) => onAssigneesChange(record, Array.isArray(val) ? val : [])}
                          onClose={() => {
                            closeEditing();
                            onAssigneesEditClose();
                          }}
                          disabled={!canEditReview}
                          placeholder={canEditReview ? "设置评审人" : "-"}
                          className="w-full text-sm"
                          buttonContainerClassName={cn("w-full text-left p-0", !canEditReview && "cursor-default")}
                          buttonVariant="transparent-with-text"
                          buttonClassName="text-sm p-0 hover:bg-transparent hover:bg-inherit"
                          showUserDetails
                          optionsClassName="z-[60]"
                        />
                      )}
                    </HoverEditableCell>
                  </TableCell>
                )}

                {isColumnVisible("result") && (
                  <TableCell className="h-12 overflow-hidden border-r border-b border-subtle px-page-x py-0">
                    {renderReviewTag(record.result, reviewEnums)}
                  </TableCell>
                )}

                {isColumnVisible("created_by") && (
                  <TableCell
                    data-row-click-ignore="true"
                    onClick={(event) => event.stopPropagation()}
                    className="h-12 overflow-hidden border-r border-b border-subtle px-page-x py-0"
                  >
                    {record.created_by ? (
                      <MemberDropdown
                        multiple={false}
                        value={record.created_by}
                        onChange={() => {}}
                        disabled
                        placeholder="未知用户"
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

                <TableCell
                  data-row-click-ignore="true"
                  onClick={(event) => event.stopPropagation()}
                  className="sticky right-0 z-[1] h-12 cursor-default border-r border-b border-l border-subtle bg-surface-1 px-page-x py-0 group-hover:bg-surface-2"
                >
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="text-accent-primary transition-colors hover:text-accent-primary-hover"
                      onClick={() => onReview(record)}
                    >
                      评审
                    </button>
                    <button
                      type="button"
                      className="text-danger-primary transition-colors hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-50"
                      disabled={!canEditReview}
                      onClick={() => onCancel(record)}
                    >
                      移除
                    </button>
                  </div>
                </TableCell>
              </TableRow>
            );
          })
        )}
      </TableBody>
    </Table>
  );
};
