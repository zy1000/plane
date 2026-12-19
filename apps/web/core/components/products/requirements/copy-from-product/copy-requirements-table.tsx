"use client";

import React from "react";
import { ChevronDown, Search } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import type { TRequirement } from "@plane/types";
import { Checkbox, Loader } from "@plane/ui";
import { cn } from "@plane/utils";
import { formatSourceModuleCell } from "@/components/common/import-target-module-panel";
import { RequirementGridPagination } from "@/components/requirements/requirement-grid-pagination";
import { getCursorPageOffset } from "@/components/requirements/requirement-grid-shared";
import {
  COPY_ALL_NODE,
  COPY_UNASSIGNED_NODE,
  getCopyCheckState,
} from "@/hooks/store/use-requirement-copy";

type TTypeOption = {
  id: string;
  name: string;
  count: number;
};

type TCopyRequirementsTableProps = {
  sourceProductId: string;
  activeTreeNode: string;
  activeModulePath: string[];
  typeFilter: string;
  typeOptions: TTypeOption[];
  totalInNode: number;
  onTypeFilterChange: (nextTypeId: string) => void;
  itemSearch: string;
  debouncedSearch: string;
  onItemSearchChange: (value: string) => void;
  rows: TRequirement[];
  totalCount: number;
  isLoadingRows: boolean;
  cursor: string | undefined;
  perPage: number;
  onCursorChange: (nextCursor: string | undefined) => void;
  onPerPageChange: (nextPerPage: number) => void;
  scopeSelectableIds: string[];
  isLoadingSearchIds: boolean;
  sourceModulePathMap?: Map<string, string[]>;
  typeNameById: Map<string, string>;
  isPicked: (productId: string, itemId: string) => boolean;
  pickedCountIn: (productId: string, ids: string[]) => number;
  onToggleItem: (productId: string, itemId: string) => void;
  onToggleItems: (productId: string, ids: string[]) => void;
};

export const CopyRequirementsTable: React.FC<TCopyRequirementsTableProps> = ({
  sourceProductId,
  activeTreeNode,
  activeModulePath,
  typeFilter,
  typeOptions,
  totalInNode,
  onTypeFilterChange,
  itemSearch,
  debouncedSearch,
  onItemSearchChange,
  rows,
  totalCount,
  isLoadingRows,
  cursor,
  perPage,
  onCursorChange,
  onPerPageChange,
  scopeSelectableIds,
  isLoadingSearchIds,
  sourceModulePathMap,
  typeNameById,
  isPicked,
  pickedCountIn,
  onToggleItem,
  onToggleItems,
}) => {
  const { t } = useTranslation();

  const isAllScope = activeTreeNode === COPY_ALL_NODE;
  const isModuleScope = !isAllScope && activeTreeNode !== COPY_UNASSIGNED_NODE;
  const currentPageOffset = getCursorPageOffset(cursor) ?? 0;

  const pickedInScope = pickedCountIn(sourceProductId, scopeSelectableIds);
  const scopeState = getCopyCheckState(pickedInScope, scopeSelectableIds.length);

  const isFiltered = Boolean(debouncedSearch) || typeFilter !== "ALL";
  const scopeCountDisplay = isLoadingSearchIds ? "…" : scopeSelectableIds.length;
  const scopeLabel = isFiltered
    ? t("requirement_copy.select_scope_search", { count: scopeCountDisplay })
    : isAllScope
      ? t("requirement_copy.select_scope_product", { count: scopeCountDisplay })
      : t("requirement_copy.select_scope_module", { count: scopeCountDisplay });

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-surface-1">
      {/* 顶栏：全产品态单行极简筛选条，点进具体模块时左侧单行展示模块路径 */}
      <div className="flex h-[54px] shrink-0 items-center justify-between gap-3 border-b border-subtle px-5">
        {!isAllScope && (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="min-w-0 truncate text-14 font-semibold text-primary" title={activeModulePath.join(" / ")}>
              {activeModulePath.join(" / ") || t("requirement_copy.unassigned_node")}
            </span>
            {isModuleScope && (
              <span className="inline-flex h-[18px] shrink-0 items-center rounded bg-layer-1 px-1.5 text-11 font-medium whitespace-nowrap text-tertiary">
                {t("requirement_copy.includes_submodules")}
              </span>
            )}
          </div>
        )}

        <div className={cn("flex shrink-0 items-center gap-2.5", isAllScope && "flex-1 justify-between")}>
          <div className="relative inline-flex items-center">
            <select
              value={typeFilter}
              onChange={(event) => onTypeFilterChange(event.target.value)}
              className="h-8 appearance-none rounded-md border border-subtle bg-surface-1 pr-7 pl-2.5 text-13 text-primary outline-none transition-colors hover:border-strong focus:border-accent-strong"
            >
              <option value="ALL">{t("requirement_copy.all_types", { count: totalInNode })}</option>
              {typeOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {t("requirement_copy.type_option", { name: opt.name, count: opt.count })}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 size-3.5 text-tertiary" />
          </div>

          <label className="flex h-8 w-[210px] shrink-0 items-center gap-2 rounded-md border border-subtle bg-surface-1 px-2.5 focus-within:border-accent-strong">
            <Search className="size-3.5 shrink-0 text-placeholder" />
            <input
              value={itemSearch}
              onChange={(event) => onItemSearchChange(event.target.value)}
              className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
              placeholder={t("requirement_copy.search_items")}
            />
          </label>
        </div>
      </div>

      {/* 跨页全选条兼表头 */}
      <div className="mx-5 mt-3 mb-1 grid h-[38px] shrink-0 grid-cols-[16px_minmax(0,1fr)_124px_64px] items-center gap-x-4 rounded-md bg-layer-1 px-3.5">
        <Checkbox
          checked={scopeState === "checked"}
          indeterminate={scopeState === "indeterminate"}
          disabled={isLoadingSearchIds || scopeSelectableIds.length === 0}
          onChange={() => onToggleItems(sourceProductId, scopeSelectableIds)}
          aria-label={scopeLabel}
        />
        <span className="flex min-w-0 items-center gap-2.5 text-12">
          <span className="truncate font-medium text-primary">{scopeLabel}</span>
          {pickedInScope > 0 && (
            <span className="shrink-0 text-tertiary tabular-nums">
              {t("requirement_copy.selected_in_scope", { count: pickedInScope })}
            </span>
          )}
        </span>
        <span className="truncate text-12 text-tertiary">{t("requirement_copy.column_module")}</span>
        <span className="truncate text-12 text-tertiary">{t("requirement_copy.column_type")}</span>
      </div>

      {/* 需求列表：46px 舒展行高，仅标题深色、辅助列浅灰 */}
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-2">
        {isLoadingRows && rows.length === 0 ? (
          <div className="py-4">
            <Loader>
              <Loader.Item height="180px" />
            </Loader>
          </div>
        ) : rows.length === 0 ? (
          <p className="grid h-full min-h-[220px] place-items-center text-13 text-tertiary">
            {t("requirement_copy.empty_items")}
          </p>
        ) : (
          <div role="table" className="min-w-full">
            {rows.map((item) => {
              const picked = isPicked(sourceProductId, item.id);
              const rawPath = item.module_id ? sourceModulePathMap?.get(item.module_id) : undefined;
              const modFormatted = rawPath
                ? formatSourceModuleCell(rawPath, t("requirement_copy.unassigned_node"))
                : {
                    display: item.module_name || t("requirement_copy.unassigned_node"),
                    full: item.module_name || t("requirement_copy.unassigned_node"),
                  };
              const typeName =
                (item.requirement_type_id ? typeNameById.get(item.requirement_type_id) : undefined) ?? "—";

              return (
                <div
                  key={item.id}
                  role="row"
                  onClick={() => onToggleItem(sourceProductId, item.id)}
                  className={cn(
                    "grid h-[46px] cursor-pointer grid-cols-[16px_86px_minmax(0,1fr)_124px_64px] items-center gap-x-4 border-b border-subtle px-3.5 transition-colors",
                    picked ? "bg-accent-subtle/50" : "hover:bg-surface-2"
                  )}
                >
                  <Checkbox
                    checked={picked}
                    onChange={() => onToggleItem(sourceProductId, item.id)}
                    onClick={(event) => event.stopPropagation()}
                  />
                  <span className="truncate font-mono text-12 text-tertiary tabular-nums">{item.display_id}</span>
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-13 text-primary" title={item.title}>
                      {item.title || "—"}
                    </span>
                    {item.parent_id && (
                      <span className="inline-flex h-[18px] shrink-0 items-center rounded bg-layer-1 px-1.5 text-11 font-medium text-tertiary">
                        {t("requirement_copy.tag_sub_requirement")}
                      </span>
                    )}
                    {item.is_reference && (
                      <span className="inline-flex h-[18px] shrink-0 items-center rounded border border-subtle bg-layer-1 px-1.5 text-11 font-medium text-secondary">
                        {t("requirement_copy.tag_reference")}
                      </span>
                    )}
                  </span>
                  <span className="truncate text-12 text-tertiary" title={modFormatted.full}>
                    {modFormatted.display}
                  </span>
                  <span className="truncate text-12 text-tertiary" title={typeName}>
                    {typeName}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {totalCount > 0 && (
        <RequirementGridPagination
          totalCount={totalCount}
          perPage={perPage}
          pageIndex={currentPageOffset}
          isLoading={isLoadingRows}
          onPageChange={(pageIndex) => onCursorChange(pageIndex <= 0 ? undefined : `${perPage}:${pageIndex}:0`)}
          onPerPageChange={(pageSize) => {
            onPerPageChange(pageSize);
            onCursorChange(undefined);
          }}
        />
      )}
    </section>
  );
};
