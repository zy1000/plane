"use client";

import type { CSSProperties, ReactNode } from "react";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Pagination } from "antd";
import { Search } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@plane/propel/table";
import { Avatar } from "@plane/ui";
import { cn, getFileURL } from "@plane/utils";
import { ColumnResizeHandle, useColumnWidths } from "@/components/common/resizable-table-head";
import { getUserAvatarFallbackBackgroundColor } from "@/helpers/user-avatar.helper";
import { CasePriorityBadge } from "@/components/qa/shared/case-priority-badge";
import { useMember } from "@/hooks/store/use-member";
import type { TReportCaseRow, TReportPassRate } from "@/services/qa/report.service";
import { EXECUTION_RESULT_META, type TExecutionResultKey } from "./execution-result";

/** 定宽列；名称、所属计划两列默认平分剩余空间，拖动后切换为像素宽并记在本地（保持无竖向网格线，仅悬停表头显示拖宽线） */
const COLUMN_WIDTHS: Record<string, number> = {
  code: 150,
  name: 240,
  priority: 84,
  result: 112,
  module: 128,
  assignee: 132,
  defect: 84,
  plan_name: 240,
};
const COLUMN_COUNT = 8;

const HEAD_CLASS =
  "group/header relative h-10 border-b border-subtle px-4 py-0 align-middle text-12 font-medium text-secondary";
const CELL_CLASS = "h-11 overflow-hidden border-b border-subtle px-4 py-0";

const Head = ({
  children,
  className,
  colKey,
  minWidth = 72,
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

type TResultFilter = TExecutionResultKey | "";

type Props = {
  rows: TReportCaseRow[];
  count: number;
  loading: boolean;
  /** 概览里的五态计数，用来给筛选分段按钮标数字 */
  passRate: TReportPassRate | null | undefined;
  onQueryChange: (query: { page: number; pageSize: number; result?: string; name?: string }) => void;
};

const AssigneeCell = ({ id, name }: { id: string | null; name: string | null }) => {
  const { getUserDetails } = useMember();
  if (!id && !name) return <span className="text-placeholder">-</span>;
  const user = id ? getUserDetails(id) : undefined;
  const displayName = user?.display_name || name || "";
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Avatar
        src={getFileURL(user?.avatar_url ?? "")}
        name={displayName}
        size="sm"
        fallbackBackgroundColor={getUserAvatarFallbackBackgroundColor(user)}
      />
      <span className="truncate" title={displayName}>
        {displayName}
      </span>
    </span>
  );
};

const ResultPill = ({ result }: { result: string }) => {
  const meta = EXECUTION_RESULT_META.find((m) => m.key === result);
  if (!meta) return <span className="text-placeholder">{result || "-"}</span>;
  return (
    <span className={cn("inline-flex h-[22px] items-center gap-1.5 rounded-full px-2 text-12 font-medium", meta.pillClass)}>
      <span className={cn("size-[7px] rounded-full", meta.dotClass)} />
      {meta.label}
    </span>
  );
};

/** 执行明细：全站同款 propel 表格 + 按执行结果筛选的分段按钮 */
export const ReportCaseTable = ({ rows, count, loading, passRate, onQueryChange }: Props) => {
  const { workspaceSlug } = useParams();
  const { hasWidth, widthOf, setWidth, lockPrecedingColumns } = useColumnWidths(
    COLUMN_WIDTHS,
    workspaceSlug ? `qa-report-case-widths:v1:${String(workspaceSlug)}` : undefined
  );
  const headProps = (key: string, minWidth = 72) => ({
    colKey: key,
    minWidth,
    onResizeStart: lockPrecedingColumns,
    onResize: (w: number) => setWidth(key, w),
  });
  const bothFlexLocked = hasWidth("name") && hasWidth("plan_name");
  const tableMinWidth =
    widthOf("code") +
    (hasWidth("name") ? widthOf("name") : 160) +
    widthOf("priority") +
    widthOf("result") +
    widthOf("module") +
    widthOf("assignee") +
    widthOf("defect") +
    (hasWidth("plan_name") ? widthOf("plan_name") : 160);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [keyword, setKeyword] = useState("");
  /** 已经发给后端的关键字；输入框清空后失焦时据此决定要不要重新拉 */
  const [appliedKeyword, setAppliedKeyword] = useState("");
  const [result, setResult] = useState<TResultFilter>("");

  // 报告切换时后端总数会变，回到第一页
  useEffect(() => {
    setPage(1);
  }, [count]);

  const totalAll = EXECUTION_RESULT_META.reduce((sum, m) => sum + Number(passRate?.[m.key] || 0), 0);

  const emit = (next: { page?: number; pageSize?: number; result?: TResultFilter; name?: string }) => {
    const nextPage = next.page ?? page;
    const nextSize = next.pageSize ?? pageSize;
    const nextResult = next.result ?? result;
    const nextName = (next.name ?? keyword).trim();
    setAppliedKeyword(nextName);
    onQueryChange({
      page: nextPage,
      pageSize: nextSize,
      result: nextResult || undefined,
      name: nextName || undefined,
    });
  };

  const handleResult = (next: TResultFilter) => {
    if (next === result) return;
    setResult(next);
    setPage(1);
    emit({ result: next, page: 1 });
  };

  const handleSearch = () => {
    setPage(1);
    emit({ page: 1 });
  };

  const handlePagination = (p: number, s?: number) => {
    const nextSize = s || pageSize;
    setPage(p);
    setPageSize(nextSize);
    emit({ page: p, pageSize: nextSize });
  };

  const from = count === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, count);

  return (
    <div className="flex flex-col">
      {/* 工具条：结果筛选 + 搜索 */}
      <div className="flex flex-wrap items-center gap-2.5 px-5 py-3">
        <div className="flex gap-0.5 rounded-[7px] bg-layer-1 p-[3px]">
          <SegmentButton active={result === ""} onClick={() => handleResult("")}>
            全部 <b className="text-12 font-medium text-tertiary">{totalAll}</b>
          </SegmentButton>
          {EXECUTION_RESULT_META.map((m) => (
            <SegmentButton key={m.key} active={result === m.key} onClick={() => handleResult(m.key)}>
              <span className={cn("size-[7px] rounded-full", m.dotClass)} />
              {m.label}
              <b className="text-12 font-medium text-tertiary">{Number(passRate?.[m.key] || 0)}</b>
            </SegmentButton>
          ))}
        </div>
        <div className="flex-1" />
        <label className="flex h-8 w-60 items-center gap-2 rounded-md border border-strong bg-surface-1 px-2.5 text-13 focus-within:border-accent-strong">
          <Search className="size-3.5 shrink-0 text-placeholder" />
          <input
            className="min-w-0 flex-1 bg-transparent text-primary outline-none placeholder:text-placeholder"
            placeholder="搜索编号 / 名称"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleSearch();
            }}
            onBlur={() => {
              if (!keyword.trim() && appliedKeyword) {
                setPage(1);
                emit({ page: 1, name: "" });
              }
            }}
          />
        </label>
      </div>

      <Table
        className="w-full table-fixed border-separate border-spacing-0"
        style={{ minWidth: Math.max(1040, tableMinWidth) }}
        wrapperClassName="overflow-auto horizontal-scrollbar scrollbar-lg"
      >
        <colgroup>
          <col style={{ width: widthOf("code") }} />
          <col style={hasWidth("name") ? { width: widthOf("name") } : undefined} />
          <col style={{ width: widthOf("priority") }} />
          <col style={{ width: widthOf("result") }} />
          <col style={{ width: widthOf("module") }} />
          <col style={{ width: widthOf("assignee") }} />
          <col style={{ width: widthOf("defect") }} />
          <col style={!bothFlexLocked && hasWidth("plan_name") ? { width: widthOf("plan_name") } : undefined} />
        </colgroup>
        <TableHeader className="bg-layer-1">
          <TableRow>
            <Head className="pl-5" {...headProps("code", 96)}>
              编号
            </Head>
            <Head {...headProps("name", 140)}>名称</Head>
            <Head {...headProps("priority", 68)}>优先级</Head>
            <Head {...headProps("result", 88)}>执行结果</Head>
            <Head {...headProps("module", 88)}>所属模块</Head>
            <Head {...headProps("assignee", 92)}>执行人</Head>
            <Head className="text-right" {...headProps("defect", 64)}>
              缺陷
            </Head>
            <Head {...headProps("plan_name", 140)}>所属计划</Head>
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading && rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={COLUMN_COUNT} className="h-24 border-b border-subtle text-center">
                <span className="text-secondary">加载中...</span>
              </TableCell>
            </TableRow>
          ) : rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={COLUMN_COUNT} className="h-24 border-b border-subtle text-center">
                <span className="text-secondary">{result || keyword ? "没有符合条件的用例" : "暂无执行明细"}</span>
              </TableCell>
            </TableRow>
          ) : (
            rows.map((r) => {
              return (
                <TableRow key={r.id} className="h-11 bg-surface-1 transition-colors hover:bg-surface-2">
                  <TableCell className={cn(CELL_CLASS, "pl-5 font-mono text-13 tracking-wide text-secondary")}>
                    <span className="block truncate" title={r.code || ""}>
                      {r.code || "-"}
                    </span>
                  </TableCell>
                  <TableCell className={CELL_CLASS}>
                    <span className="block truncate text-primary" title={r.name || ""}>
                      {r.name || "-"}
                    </span>
                  </TableCell>
                  <TableCell className={CELL_CLASS}>
                    <CasePriorityBadge value={r.priority} />
                  </TableCell>
                  <TableCell className={CELL_CLASS}>
                    <ResultPill result={r.result} />
                  </TableCell>
                  <TableCell className={cn(CELL_CLASS, "text-secondary")}>
                    <span className="block truncate" title={r.module || ""}>
                      {r.module || "-"}
                    </span>
                  </TableCell>
                  <TableCell className={CELL_CLASS}>
                    <AssigneeCell id={r.assignee_id} name={r.assignee_name} />
                  </TableCell>
                  <TableCell
                    className={cn(
                      CELL_CLASS,
                      "text-right tabular-nums",
                      r.defect_count ? "font-semibold text-danger-primary" : "text-tertiary"
                    )}
                  >
                    {r.defect_count || 0}
                  </TableCell>
                  <TableCell className={cn(CELL_CLASS, "text-secondary")}>
                    <span className="block truncate" title={r.plan_name || ""}>
                      {r.plan_name || "-"}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>

      <div className="flex h-12 items-center gap-3 px-5 text-13 text-tertiary">
        <span>
          第 {from}–{to} 条，共 {count} 条
        </span>
        <div className="flex-1" />
        <Pagination
          current={page}
          pageSize={pageSize}
          total={count}
          showSizeChanger
          pageSizeOptions={["10", "20", "50", "100"]}
          size="small"
          locale={{ items_per_page: "条 / 页" }}
          // 改每页条数时 rc-pagination 会先 onShowSizeChange（旧页码）再 onChange（钳过的页码），只接后者
          onChange={handlePagination}
        />
      </div>
    </div>
  );
};

const SegmentButton = ({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) => (
  <button
    type="button"
    onClick={onClick}
    className={cn(
      "inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-[5px] px-2.5 text-13 transition-colors",
      active ? "bg-surface-1 font-medium text-primary shadow-sm" : "text-secondary hover:text-primary"
    )}
  >
    {children}
  </button>
);
