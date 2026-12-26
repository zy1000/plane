"use client";

import type { CSSProperties, ReactNode } from "react";
import { useParams } from "next/navigation";
import { Tag, Tooltip } from "antd";
import { DeleteOutlined, EditOutlined } from "@ant-design/icons";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@plane/propel/table";
import { cn } from "@plane/utils";
import { HoverInlineTextCell } from "@/components/common/hover-editable-cell";
import { ColumnResizeHandle, useColumnWidths } from "@/components/common/resizable-table-head";
import { TableExternalLink } from "@/components/common/table-external-link";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { formatCNDateTime } from "@/components/qa/cases/util";
import { handleTableRowClick } from "@/helpers/table-interaction";
import type { TReportListItem, TReportPassRate } from "@/services/qa/report.service";

type Props = {
  reports: TReportListItem[];
  loading?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
  onOpen: (record: TReportListItem) => void;
  onEdit: (record: TReportListItem) => void;
  onRename?: (record: TReportListItem, name: string) => Promise<void>;
  onDelete: (record: TReportListItem) => void;
};

const REPORT_TYPE_COLOR: Record<string, string> = {
  计划报告: "blue",
  对外报告: "gold",
};

/** 定宽列；报告名称、计划名称两列默认平分剩余空间，手动拖宽后切换为像素宽并记在本地 */
const COLUMN_WIDTHS: Record<string, number> = {
  name: 220,
  report_type: 100,
  module_name: 130,
  plan_names: 220,
  pass_rate: 170,
  created_by: 130,
  created_at: 160,
  actions: 80,
};
const COLUMN_COUNT = 8;

const HEAD_CLASS =
  "group/header relative h-12 border-r border-b border-subtle px-4 py-0 align-middle text-13 font-medium whitespace-nowrap text-secondary";
const CELL_CLASS = "h-12 overflow-hidden border-r border-b border-subtle px-4 py-0";

const Head = ({
  children,
  className,
  colKey,
  minWidth = 80,
  onResize,
  onResizeStart,
  style,
}: {
  children: ReactNode;
  className?: string;
  colKey?: string;
  minWidth?: number;
  onResize?: (width: number) => void;
  onResizeStart?: (headerCell: HTMLElement | null) => void;
  style?: CSSProperties;
}) => (
  <TableHead data-col-key={colKey} className={cn(HEAD_CLASS, className)} style={style}>
    <span className="block truncate">{children}</span>
    {onResize && <ColumnResizeHandle minWidth={minWidth} onResize={onResize} onResizeStart={onResizeStart} />}
  </TableHead>
);

const PASS_RATE_KEYS = ["成功", "失败", "阻塞", "无效", "未执行"] as const;
const PASS_RATE_COLOR: Record<string, string> = {
  成功: "#52c41a",
  失败: "#ff4d4f",
  阻塞: "#faad14",
  无效: "#3b5999",
  未执行: "#bfbfbf",
};
const PASS_RATE_TOOLTIP_STYLE: CSSProperties = {
  color: "#1f2937",
  border: "1px solid rgba(15, 23, 42, 0.08)",
  boxShadow: "0 8px 24px rgba(15, 23, 42, 0.12)",
};

const PassRateCell = ({ passRate }: { passRate?: TReportPassRate | null }) => {
  const counts = PASS_RATE_KEYS.map((key) => ({ key, count: Number(passRate?.[key] || 0) }));
  const totalCount = counts.reduce((sum, { count }) => sum + count, 0);
  const passed = counts[0].count;
  const percent = totalCount > 0 ? Math.floor((passed / totalCount) * 100) : 0;

  const tooltipContent = (
    <div className="flex min-w-28 flex-col gap-1">
      {counts.map(({ key, count }) => (
        <div key={key} className="flex items-center gap-2 text-xs">
          <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: PASS_RATE_COLOR[key] }} />
          <span className="text-[#1f2937]">{key}</span>
          <span className="ml-auto text-[#6b7280]">{count}</span>
        </div>
      ))}
    </div>
  );

  return (
    <div className="flex items-center gap-2">
      <Tooltip mouseEnterDelay={0.25} title={tooltipContent} color="#fff" styles={{ body: PASS_RATE_TOOLTIP_STYLE }}>
        <div className="min-w-24 flex-1">
          <div className="flex h-1.5 w-full overflow-hidden rounded-full border border-subtle bg-surface-2">
            {counts.map(({ key, count }) => (
              <div
                key={key}
                className="h-full"
                style={{
                  width: `${totalCount > 0 ? (count / totalCount) * 100 : 0}%`,
                  backgroundColor: PASS_RATE_COLOR[key],
                }}
              />
            ))}
          </div>
        </div>
      </Tooltip>
      <span className="w-9 shrink-0 text-right text-xs text-primary">{percent}%</span>
    </div>
  );
};

/** 测试报告列表：与用例评审页同款的 propel 表格 */
export const ReportListTable = ({
  reports,
  loading = false,
  canEdit = true,
  canDelete = true,
  onOpen,
  onEdit,
  onRename,
  onDelete,
}: Props) => {
  const { workspaceSlug, projectId } = useParams();
  const { hasWidth, widthOf, setWidth, lockPrecedingColumns } = useColumnWidths(
    COLUMN_WIDTHS,
    workspaceSlug ? `qa-report-list-widths:v1:${String(workspaceSlug)}` : undefined
  );

  const headProps = (key: string, minWidth = 80) => ({
    colKey: key,
    minWidth,
    onResizeStart: lockPrecedingColumns,
    onResize: (w: number) => setWidth(key, w),
  });
  const bothFlexLocked = hasWidth("name") && hasWidth("plan_names");
  const tableMinWidth =
    (hasWidth("name") ? widthOf("name") : 160) +
    widthOf("report_type") +
    widthOf("module_name") +
    (hasWidth("plan_names") ? widthOf("plan_names") : 160) +
    widthOf("pass_rate") +
    widthOf("created_by") +
    widthOf("created_at") +
    widthOf("actions");

  return (
    <Table
      className="w-full table-fixed border-separate border-spacing-0 border-t border-l border-subtle"
      style={{ minWidth: Math.max(1090, tableMinWidth) }}
      wrapperClassName="h-full overflow-auto horizontal-scrollbar vertical-scrollbar scrollbar-lg"
    >
      <colgroup>
        <col style={hasWidth("name") ? { width: widthOf("name") } : undefined} />
        <col style={{ width: widthOf("report_type") }} />
        <col style={{ width: widthOf("module_name") }} />
        <col style={hasWidth("plan_names") ? { width: widthOf("plan_names") } : undefined} />
        <col style={{ width: widthOf("pass_rate") }} />
        <col style={{ width: widthOf("created_by") }} />
        <col style={bothFlexLocked ? undefined : { width: widthOf("created_at") }} />
        <col style={{ width: widthOf("actions") }} />
      </colgroup>
      <TableHeader className="sticky top-0 z-[2] bg-layer-1">
        <TableRow>
          <Head {...headProps("name", 135)}>报告名称</Head>
          <Head {...headProps("report_type", 80)}>报告类型</Head>
          <Head {...headProps("module_name", 96)}>所属模块</Head>
          <Head {...headProps("plan_names", 135)}>计划名称</Head>
          <Head {...headProps("pass_rate", 130)}>通过率</Head>
          <Head {...headProps("created_by", 96)}>创建人</Head>
          <Head {...headProps("created_at", 130)}>创建时间</Head>
          <Head className="sticky right-0 z-[3] border-l bg-layer-1">操作</Head>
        </TableRow>
      </TableHeader>

    <TableBody>
      {loading ? (
        <TableRow>
          <TableCell colSpan={COLUMN_COUNT} className="h-24 border-r border-b border-subtle text-center">
            <span className="text-secondary">加载中...</span>
          </TableCell>
        </TableRow>
      ) : reports.length === 0 ? (
        <TableRow>
          <TableCell colSpan={COLUMN_COUNT} className="h-24 border-r border-b border-subtle text-center">
            <span className="text-secondary">暂无测试报告</span>
          </TableCell>
        </TableRow>
      ) : (
        reports.map((record) => {
          const planItems = Array.isArray(record.plans) ? record.plans : [];
          const planNames = Array.isArray(record.plan_names) ? record.plan_names.join("、") : "";
          const creator = record.created_by_detail;
          const ws = workspaceSlug?.toString();
          const pid = projectId?.toString();
          return (
            <TableRow
              key={record.id}
              onClick={(event) => handleTableRowClick(event, () => onOpen(record))}
              className="group h-12 cursor-pointer bg-surface-1 transition-colors hover:bg-surface-2"
            >
              <TableCell className="h-12 overflow-hidden border-r border-b border-subtle p-0">
                <HoverInlineTextCell
                  value={record.name}
                  canEdit={Boolean(canEdit && onRename)}
                  onSave={(name) => onRename?.(record, name)}
                  editLabel="编辑报告名称"
                  className="px-4"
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
              <TableCell className={CELL_CLASS}>
                <Tag color={REPORT_TYPE_COLOR[record.report_type] || "default"}>{record.report_type || "-"}</Tag>
              </TableCell>
              <TableCell className={CELL_CLASS}>
                <span className="block truncate text-secondary" title={record.module_name || ""}>
                  {record.module_name || ""}
                </span>
              </TableCell>
              <TableCell className={CELL_CLASS}>
                {ws && pid && planItems.length > 0 ? (
                  <div className="flex min-w-0 items-center gap-1 overflow-hidden" title={planNames || undefined}>
                    {planItems.map((plan, idx) => (
                      <span key={plan.id} className="inline-flex min-w-0 items-center">
                        {idx > 0 && <span className="mr-0.5 text-tertiary">、</span>}
                        <TableExternalLink
                          href={`/${ws}/projects/${pid}/testhub/plan-cases?planId=${encodeURIComponent(plan.id)}`}
                          title={plan.name}
                          className="text-13"
                        >
                          <span className="truncate">{plan.name}</span>
                        </TableExternalLink>
                      </span>
                    ))}
                  </div>
                ) : planNames ? (
                  <span className="block truncate text-secondary" title={planNames}>
                    {planNames}
                  </span>
                ) : (
                  <span className="text-placeholder">-</span>
                )}
              </TableCell>
              <TableCell className={CELL_CLASS}>
                <PassRateCell passRate={record.pass_rate} />
              </TableCell>
              <TableCell
                data-row-click-ignore="true"
                onClick={(event) => event.stopPropagation()}
                className={CELL_CLASS}
              >
                {creator?.id ? (
                  <MemberDropdown
                    multiple
                    value={[creator.id]}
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
              <TableCell className={cn(CELL_CLASS, "text-secondary")}>
                <span className="block truncate">{formatCNDateTime(record.created_at)}</span>
              </TableCell>
              <TableCell
                data-row-click-ignore="true"
                onClick={(event) => event.stopPropagation()}
                className="sticky right-0 z-[1] h-12 cursor-default border-r border-b border-l border-subtle bg-surface-1 px-4 py-0 group-hover:bg-surface-2"
              >
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="text-secondary transition-colors hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={!canEdit}
                    onClick={() => onEdit(record)}
                    aria-label="编辑报告"
                  >
                    <EditOutlined />
                  </button>
                  <button
                    type="button"
                    className="text-red-500 transition-colors hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={!canDelete}
                    onClick={() => onDelete(record)}
                    aria-label="删除报告"
                  >
                    <DeleteOutlined />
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
