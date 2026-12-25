/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useMemo, useState } from "react";
import { CircleAlert, Info } from "lucide-react";
import type { TDataDictionaryItem, TProjectPermissionGroup } from "@plane/types";
import { Avatar, Checkbox } from "@plane/ui";
import { cn, getFileURL } from "@plane/utils";
import { PaginationBar } from "@/components/common/pagination-bar";
import { getJobRoleGroups, jobRoleSourceText } from "@/components/project/settings/members/helpers";
import { JobRoleTags } from "@/components/workspace/settings/permission-groups";
import type { TProjectMemberImportRow, TProjectMemberImportValidation } from "@/services/project/project-member.service";

type TFilterTab = "all" | "valid" | "skip" | "error";

const DEFAULT_PAGE_SIZE = 50;

type TProps = {
  validation: TProjectMemberImportValidation;
  selectedRowNumbers: Set<number>;
  groups: TProjectPermissionGroup[];
  jobRoleMap: Map<string, TDataDictionaryItem>;
  isJobRoleColored: boolean;
  isImporting?: boolean;
  onToggleRow: (rowNumber: number) => void;
  onToggleAllValid: (checked: boolean) => void;
  error: string | null;
};

const CHIP = "inline-flex max-w-full items-center truncate rounded-md border px-2 py-0.5 text-12 font-medium";

const STATUS_BADGE: Record<TProjectMemberImportRow["status"], { label: string; className: string }> = {
  valid: {
    label: "可导入",
    className: "border-success-subtle bg-success-subtle text-success-primary",
  },
  skip: {
    label: "已跳过",
    className: "border-subtle bg-layer-1 text-secondary",
  },
  error: {
    label: "校验失败",
    className: "border-danger-subtle bg-danger-subtle text-danger-primary",
  },
};

export function MemberFileImportPreview({
  validation,
  selectedRowNumbers,
  groups,
  jobRoleMap,
  isJobRoleColored,
  isImporting = false,
  onToggleRow,
  onToggleAllValid,
  error,
}: TProps) {
  const [tab, setTab] = useState<TFilterTab>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const validRows = useMemo(
    () => validation.rows.filter((row) => row.status === "valid" && Boolean(row.member?.id)),
    [validation.rows]
  );
  const visibleRows = useMemo(() => {
    if (tab === "valid") return validRows;
    if (tab === "skip") return validation.rows.filter((row) => row.status === "skip");
    if (tab === "error") return validation.rows.filter((row) => row.status === "error");
    return validation.rows;
  }, [tab, validRows, validation.rows]);

  const pageCount = Math.max(1, Math.ceil(visibleRows.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const pageRows = useMemo(
    () => visibleRows.slice((safePage - 1) * pageSize, safePage * pageSize),
    [pageSize, safePage, visibleRows]
  );

  useEffect(() => {
    setPage(1);
  }, [tab, validation]);

  const selectedValidCount = useMemo(
    () => validRows.filter((row) => selectedRowNumbers.has(row.row_number)).length,
    [selectedRowNumbers, validRows]
  );
  const isAllValidSelected = validRows.length > 0 && selectedValidCount === validRows.length;
  const isHeaderCheckboxDisabled = validRows.length === 0 || tab === "skip" || tab === "error" || isImporting;

  const tabs: { key: TFilterTab; label: string; count: number }[] = [
    { key: "all", label: "全部", count: validation.total_count },
    { key: "valid", label: "可导入", count: validation.valid_count },
    { key: "skip", label: "已跳过", count: validation.skip_count },
    { key: "error", label: "失败", count: validation.error_count },
  ];

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <div className="flex items-start gap-2 rounded-md border border-danger-subtle bg-danger-subtle px-3 py-2 text-13 text-danger-primary">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}

      {validation.ignored_headers.length > 0 && (
        <div className="flex items-start gap-2 rounded-md border border-subtle bg-layer-1 px-3 py-2 text-13 text-secondary">
          <Info className="mt-0.5 size-4 shrink-0 text-tertiary" />
          <span className="min-w-0 break-words">
            已忽略未识别列：{validation.ignored_headers.join("、")}
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-0.5 rounded-lg bg-layer-3 p-0.5" role="tablist">
          {tabs.map((item) => {
            const isActive = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setTab(item.key)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-12 transition-colors",
                  isActive
                    ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                    : "font-medium text-secondary hover:text-primary"
                )}
              >
                {item.label}
                <span className={cn("ml-1 tabular-nums", isActive ? "text-accent-primary/80" : "text-tertiary")}>
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="text-12 text-secondary tabular-nums">
          已选导入 <strong className="font-semibold text-primary">{selectedValidCount}</strong> 人
        </div>
      </div>

      <div className="flex h-[min(52vh,460px)] flex-col overflow-hidden rounded-[10px] border border-subtle bg-surface-1">
        <div className="vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-auto">
          <table className="w-full table-fixed text-13">
            <thead className="sticky top-0 z-[1] bg-surface-2 text-left text-12 text-tertiary">
              <tr className="border-b border-subtle">
                <th className="w-10 py-2.5 pl-3.5">
                  <Checkbox
                    aria-label="全选可导入成员"
                    checked={isAllValidSelected}
                    indeterminate={selectedValidCount > 0 && !isAllValidSelected}
                    disabled={isHeaderCheckboxDisabled}
                    onChange={() => onToggleAllValid(!isAllValidSelected)}
                  />
                </th>
                <th className="w-20 px-2 py-2.5 font-medium whitespace-nowrap">行号</th>
                <th className="w-[22%] px-3 py-2.5 font-medium">成员</th>
                <th className="w-[18%] px-3 py-2.5 font-medium">项目角色</th>
                <th className="w-[22%] px-3 py-2.5 font-medium">权限组</th>
                <th className="px-3 py-2.5 font-medium">校验结果</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-subtle">
              {pageRows.map((row) => {
                const isSelectable = row.status === "valid" && Boolean(row.member?.id);
                const isChecked = isSelectable && selectedRowNumbers.has(row.row_number);
                const badge = STATUS_BADGE[row.status];
                const jobRoleIds = row.job_roles.map((role) => role.id);
                const directGroupIds = row.groups.map((group) => group.id);
                const inheritedGroups =
                  row.status === "valid" ? getJobRoleGroups(groups, jobRoleIds, directGroupIds) : [];

                return (
                  <tr
                    key={row.row_number}
                    className={cn("align-top", row.status !== "valid" && "bg-surface-2/40")}
                  >
                    <td className="py-2.5 pl-3.5">
                      <Checkbox
                        aria-label={`选择第 ${row.row_number} 行`}
                        checked={isChecked}
                        disabled={!isSelectable || isImporting}
                        onChange={() => onToggleRow(row.row_number)}
                      />
                    </td>
                    <td className="px-2 py-2.5 text-12 whitespace-nowrap text-tertiary tabular-nums">
                      第 {row.row_number} 行
                    </td>
                    <td className="px-3 py-2.5">
                      {row.member ? (
                        <div className="flex items-center gap-2">
                          <Avatar
                            name={row.member.display_name}
                            src={getFileURL(row.member.avatar_url ?? "")}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-primary">{row.member.display_name}</p>
                            {row.member.employee_id && (
                              <p className="truncate text-11 text-tertiary tabular-nums">{row.member.employee_id}</p>
                            )}
                          </div>
                        </div>
                      ) : (
                        <span className="break-all text-secondary">{row.raw_identifier || "—"}</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      {row.status === "skip" ? (
                        <span className="text-placeholder">—</span>
                      ) : row.job_roles.length > 0 ? (
                        <div className="flex flex-col gap-1">
                          {jobRoleIds.every((id) => jobRoleMap.has(id)) ? (
                            <JobRoleTags
                              jobRoleIds={jobRoleIds}
                              jobRoleMap={jobRoleMap}
                              isColored={isJobRoleColored}
                              max={3}
                            />
                          ) : (
                            <span className="flex flex-wrap gap-1">
                              {row.job_roles.map((role) => (
                                <span
                                  key={role.id}
                                  className="inline-flex h-5 max-w-full items-center truncate rounded border border-subtle bg-layer-1 px-1.5 text-12 text-secondary"
                                >
                                  {role.label}
                                </span>
                              ))}
                            </span>
                          )}
                          {row.job_roles_inherited && (
                            <span className="text-11 text-tertiary">工作区默认</span>
                          )}
                        </div>
                      ) : row.raw_job_roles ? (
                        <span className="break-words text-12 text-secondary">{row.raw_job_roles}</span>
                      ) : (
                        <span className="text-placeholder">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      {row.status === "skip" ? (
                        <span className="text-placeholder">—</span>
                      ) : row.groups.length > 0 || inheritedGroups.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {row.groups.map((group) => (
                            <span
                              key={group.id}
                              className={cn(CHIP, "border-accent-subtle-1 bg-accent-subtle text-accent-primary")}
                            >
                              {group.name}
                            </span>
                          ))}
                          {inheritedGroups.map(({ group, jobRoleIds: sourceIds }) => (
                            <span
                              key={`job-role-${group.id}`}
                              title={`${jobRoleSourceText(sourceIds, jobRoleMap)}获得`}
                              className={cn(CHIP, "border-dashed border-accent-subtle-1 text-accent-primary")}
                            >
                              {group.name}
                            </span>
                          ))}
                        </div>
                      ) : row.raw_groups ? (
                        <span className="break-words text-12 text-secondary">{row.raw_groups}</span>
                      ) : (
                        <span className="text-placeholder">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-col items-start gap-1">
                        <span className={cn("inline-flex rounded-md border px-2 py-0.5 text-11 font-medium", badge.className)}>
                          {badge.label}
                        </span>
                        {row.skip_reason && <span className="text-12 text-secondary">{row.skip_reason}</span>}
                        {row.errors.map((message, index) => (
                          <span key={index} className="text-12 leading-4 text-danger-primary break-words">
                            {message}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                );
              })}

              {visibleRows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-13 text-tertiary">
                    当前筛选下暂无记录
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          current={safePage}
          pageSize={pageSize}
          total={visibleRows.length}
          onChange={(nextPage, nextSize) => {
            setPage(nextPage);
            if (nextSize !== pageSize) setPageSize(nextSize);
          }}
        />
      </div>
    </div>
  );
}
