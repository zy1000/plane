import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useOutsideClickDetector } from "@plane/hooks";
import { useTranslation } from "@plane/i18n";
import { Button, getButtonStyling } from "@plane/propel/button";
import { IconButton } from "@plane/propel/icon-button";
import { CloseIcon, SearchIcon } from "@plane/propel/icons";
import type { FilterInstance } from "@plane/shared-state";
import type { TRequirementClarification, TRequirementClarificationExportFormat } from "@plane/types";
import { CustomMenu } from "@plane/ui";
import { cn } from "@plane/utils";
import { FiltersDropdown } from "@/components/issues/issue-layouts/filters";
import { RequirementDisplayProperties } from "@/components/requirements/requirement-display-properties";
import { FiltersToggle } from "@/components/rich-filters/filters-toggle";
import { CLARIFICATION_COLUMNS } from "./columns";
import { CLARIFICATION_FIELD_LABELS } from "./constants";
import type { TClarificationFilterExpression, TClarificationFilterProperty } from "./filters";

/** 列表关键词模糊匹配（编号、问题、原始需求、回复、参考文档、备注、人员、关联需求） */
export const clarificationMatchesKeyword = (row: TRequirementClarification, rawKeyword: string): boolean => {
  const kw = rawKeyword.trim().toLowerCase();
  if (!kw) return true;
  if (
    row.code.toLowerCase().includes(kw) ||
    row.question_stripped.toLowerCase().includes(kw) ||
    row.original_requirement_stripped.toLowerCase().includes(kw) ||
    row.answer_stripped.toLowerCase().includes(kw) ||
    row.ref_doc.toLowerCase().includes(kw) ||
    (row.page_section ?? "").toLowerCase().includes(kw) ||
    row.remark.toLowerCase().includes(kw)
  ) {
    return true;
  }
  if (row.assignee_detail?.display_name?.toLowerCase().includes(kw)) return true;
  if (row.proposer_detail?.display_name?.toLowerCase().includes(kw)) return true;
  if (row.proposers_detail?.some((u) => u.display_name?.toLowerCase().includes(kw))) return true;
  if (
    row.dev_requirements.some(
      (req) => req.display_id.toLowerCase().includes(kw) || req.title.toLowerCase().includes(kw)
    )
  ) {
    return true;
  }
  if (
    row.customer_requirements.some(
      (req) => req.code.toLowerCase().includes(kw) || req.title.toLowerCase().includes(kw)
    )
  ) {
    return true;
  }
  return false;
};

type TClarificationsToolbarProps = {
  search: string;
  onSearchChange: (next: string) => void;
  filter: FilterInstance<TClarificationFilterProperty, TClarificationFilterExpression>;
  hiddenColumns: string[];
  onToggleColumn: (key: string) => void;
  canCreate: boolean;
  canImport?: boolean;
  canExport: boolean;
  isExporting?: boolean;
  isMutating?: boolean;
  onExport: (format: TRequirementClarificationExportFormat) => void;
  onImport: () => void;
  onCreate: () => void;
};

export function ClarificationsToolbar(props: TClarificationsToolbarProps) {
  const {
    search,
    onSearchChange,
    filter,
    hiddenColumns,
    onToggleColumn,
    canCreate,
    canImport = canCreate,
    canExport,
    isExporting = false,
    isMutating = false,
    onExport,
    onImport,
    onCreate,
  } = props;

  const { t } = useTranslation();
  const [searchInput, setSearchInput] = useState(search);
  const [isSearchOpen, setIsSearchOpen] = useState(() => search.trim().length > 0);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const scheduleSearch = (value: string) => {
    setSearchInput(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => onSearchChange(value), 250);
  };

  const clearSearch = () => {
    setSearchInput("");
    if (searchTimer.current) clearTimeout(searchTimer.current);
    onSearchChange("");
    setIsSearchOpen(false);
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      if (searchTimer.current) clearTimeout(searchTimer.current);
      onSearchChange(searchInput.trim());
    } else if (event.key === "Escape") {
      if (searchInput) clearSearch();
      else {
        setIsSearchOpen(false);
        searchInputRef.current?.blur();
      }
    }
  };

  useOutsideClickDetector(searchInputRef, () => {
    if (isSearchOpen && searchInput.trim() === "") setIsSearchOpen(false);
  });

  useEffect(() => {
    if (document.activeElement !== searchInputRef.current) setSearchInput(search);
    if (search.trim().length > 0) setIsSearchOpen(true);
  }, [search]);

  useEffect(
    () => () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    },
    []
  );

  const displayColumns = useMemo(
    () => [
      { id: "code", name: CLARIFICATION_FIELD_LABELS.code, locked: true },
      ...CLARIFICATION_COLUMNS.map((col) => ({ id: col.key, name: col.label })),
    ],
    []
  );

  return (
    <div className="flex items-center gap-2">
      <div className="flex items-center">
        {!isSearchOpen && (
          <IconButton
            variant="ghost"
            size="lg"
            className="-mr-1"
            onClick={() => {
              setIsSearchOpen(true);
              window.setTimeout(() => searchInputRef.current?.focus(), 0);
            }}
            icon={SearchIcon}
            aria-label="搜索"
          />
        )}
        <div
          className={cn(
            "box-border flex h-7 w-0 items-center justify-start gap-1 overflow-hidden rounded-md border border-transparent bg-surface-1 text-placeholder opacity-0 transition-[width] ease-linear",
            { "w-36 border-subtle px-2.5 opacity-100 md:w-60": isSearchOpen }
          )}
        >
          <SearchIcon className="h-3.5 w-3.5 shrink-0" />
          <input
            ref={searchInputRef}
            className="w-full min-w-0 border-none bg-transparent text-13 text-primary placeholder:text-placeholder focus:outline-none"
            placeholder="搜索编号、问题、原始需求..."
            aria-label="搜索需求澄清"
            value={searchInput}
            onChange={(event) => scheduleSearch(event.target.value)}
            onKeyDown={handleSearchKeyDown}
          />
          {isSearchOpen && (
            <button type="button" className="grid place-items-center" aria-label="清除搜索" onClick={clearSearch}>
              <CloseIcon className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      <FiltersToggle filter={filter} />

      <FiltersDropdown title={t("common.display")} placement="bottom-end">
        <div className="vertical-scrollbar scrollbar-sm relative h-full w-full overflow-hidden overflow-y-auto">
          <RequirementDisplayProperties
            columns={displayColumns}
            hiddenIds={hiddenColumns}
            onToggle={onToggleColumn}
          />
        </div>
      </FiltersDropdown>

      {canExport && (
        <CustomMenu
          placement="bottom-end"
          closeOnSelect
          disabled={isExporting || isMutating}
          customButtonClassName={cn(
            getButtonStyling("secondary", "lg"),
            "gap-1.5 whitespace-nowrap"
          )}
          customButton={
            <>
              <span>{isExporting ? "导出中..." : "导出"}</span>
              <ChevronDown className="size-3.5 shrink-0" />
            </>
          }
        >
          <CustomMenu.MenuItem onClick={() => onExport("standard")}>
            导出标准数据（可再导入）
          </CustomMenu.MenuItem>
          <CustomMenu.MenuItem onClick={() => onExport("tracking_list")}>
            按模板导出（Tracking List）
          </CustomMenu.MenuItem>
        </CustomMenu>
      )}
      {canImport && (
        <Button variant="secondary" size="lg" disabled={isMutating} onClick={onImport}>
          导入
        </Button>
      )}
      {canCreate && (
        <Button variant="primary" size="lg" disabled={isMutating} onClick={onCreate}>
          新建
        </Button>
      )}
    </div>
  );
}
