/**
 * 客户需求列表：工具栏（portal 到页签行）+ 表格 + 勾选后的悬浮批量条 + 分页。
 *
 * 行是页面筛完、分好页交进来的；这里只管渲染和勾选。表格样式与同页研发需求的「全部」表格同一套
 * （只画横线、48px 行高），勾选列常驻在最前面。
 */
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { observer } from "mobx-react";
import { CircleDot, FolderInput, Loader as LoaderIcon, Send, Trash2 } from "lucide-react";
import { useOutsideClickDetector } from "@plane/hooks";
import { Button } from "@plane/propel/button";
import { IconButton } from "@plane/propel/icon-button";
import { CloseIcon, SearchIcon } from "@plane/propel/icons";
import { Tooltip } from "@plane/propel/tooltip";
import { Checkbox, CustomMenu, Loader } from "@plane/ui";
import { cn } from "@plane/utils";
import { BulkOperationsBar } from "@/components/common/bulk-operations-bar";
import { DictionaryValueTag, resolveDictionaryItemColor } from "@/components/data-dictionaries";
import { FilterHeader, FiltersDropdown } from "@/components/issues/issue-layouts/filters";
import { RequirementGridPagination } from "@/components/requirements/requirement-grid-pagination";
import {
  REQUIREMENT_GRID_ROW_CLASS,
  REQUIREMENT_GRID_ROW_SELECTED_CLASS,
  REQUIREMENT_LIST_BODY_CELL_CLASS,
  REQUIREMENT_LIST_BODY_CELL_FLUSH_CLASS,
  REQUIREMENT_LIST_HEADER_CELL_CLASS,
  REQUIREMENT_LIST_HEADER_CELL_FLUSH_CLASS,
} from "@/components/requirements/requirement-grid-shared";
import {
  REQUIREMENT_LIST_DISPLAY_ID_CLASS,
  RequirementListAssignee,
  RequirementListHeaderLabel,
  RequirementListModule,
} from "@/components/requirements/requirement-list-cells";
import { useMember } from "@/hooks/store/use-member";
import type { TCustomerRequirement, TCustomerRequirementStatus } from "@/types/customer-requirement";
import { CUSTOMER_REQUIREMENT_STATUSES } from "@/types/customer-requirement";
import type { TCustomerRequirementColumnKey } from "./columns";
import { CUSTOMER_REQUIREMENT_COLUMNS } from "./columns";
import {
  CUSTOMER_REQUIREMENT_STATUS_LABEL,
  CustomerRequirementReviewBadge,
  CustomerRequirementStatusBadge,
  formatCustomerRequirementTime,
} from "./constants";
import type { TCustomerRequirementPermissions } from "./permissions";

const SELECT_COLUMN_WIDTH = 44;
const CODE_COLUMN_WIDTH = 112;
const TITLE_MIN_WIDTH = 220;

const EMPTY_CELL = <span className="text-placeholder">—</span>;

type TProps = {
  /** 当前页的行（已筛选、已分页） */
  rows: TCustomerRequirement[];
  /** 筛选后的总条数（分页用） */
  totalCount: number;
  /** 项目里一条客户需求都没有：空态给「新建」而不是「清除筛选」 */
  isProjectEmpty: boolean;
  pageIndex: number;
  perPage: number;
  onPageChange: (pageIndex: number) => void;
  onPerPageChange: (perPage: number) => void;
  isLoading: boolean;
  isMutating: boolean;
  error: string | null;
  onRetry: () => void;
  /** 模块 id → 「父 / 子」路径 */
  modulePathMap: Map<string, string>;
  hiddenColumns: TCustomerRequirementColumnKey[];
  onToggleColumn: (key: TCustomerRequirementColumnKey) => void;
  search: string;
  onSearchChange: (value: string) => void;
  hasActiveFilter: boolean;
  onClearFilters: () => void;
  /** 与筛选行共用容器：换筛选 / 换页时右上角那排控件不该跟着卸载重建 */
  toolbarPortalEl: HTMLElement | null;
  /** 插在搜索后面、其余操作前面（筛选按钮） */
  toolbarAfterSearch?: ReactNode;
  permissions: TCustomerRequirementPermissions;
  selectedIds: string[];
  onSelectedIdsChange: (ids: string[]) => void;
  onOpenDetail: (requirementId: string) => void;
  onCreate: () => void;
  onBulkSetModule: () => void;
  onBulkSetStatus: (status: TCustomerRequirementStatus) => void;
  onBulkSubmitReview: () => void;
  onBulkDelete: () => void;
};

/** 「显示」下拉里的列开关：一列一个小胶囊，点亮即显示 */
const ColumnToggles = ({
  hiddenColumns,
  onToggle,
}: {
  hiddenColumns: TCustomerRequirementColumnKey[];
  onToggle: (key: TCustomerRequirementColumnKey) => void;
}) => {
  const [isExpanded, setIsExpanded] = useState(true);
  return (
    <>
      <FilterHeader
        title="显示列"
        isPreviewEnabled={isExpanded}
        handleIsPreviewEnabled={() => setIsExpanded((value) => !value)}
      />
      {isExpanded && (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {CUSTOMER_REQUIREMENT_COLUMNS.map((column) => {
            const isVisible = !hiddenColumns.includes(column.key);
            return (
              <button
                key={column.key}
                type="button"
                aria-pressed={isVisible}
                className={cn(
                  "rounded-sm border px-2 py-0.5 text-11 transition-all",
                  isVisible ? "border-accent-strong bg-accent-primary text-on-color" : "border-subtle hover:bg-layer-1"
                )}
                onClick={() => onToggle(column.key)}
              >
                {column.label}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
};

/** 评审人一格：名字用顿号连起来，放不下省略 */
const ReviewerNames = observer(function ReviewerNames({ userIds }: { userIds: string[] }) {
  const { getUserDetails } = useMember();
  if (userIds.length === 0) return EMPTY_CELL;
  const names = userIds.map((id) => getUserDetails(id)?.display_name).filter(Boolean);
  const text = names.join("、");
  return (
    <span className="block truncate text-13 text-secondary" title={text}>
      {text || "—"}
    </span>
  );
});

export const CustomerRequirementsTable = (props: TProps) => {
  const {
    rows,
    totalCount,
    isProjectEmpty,
    pageIndex,
    perPage,
    onPageChange,
    onPerPageChange,
    isLoading,
    isMutating,
    error,
    onRetry,
    modulePathMap,
    hiddenColumns,
    onToggleColumn,
    search,
    onSearchChange,
    hasActiveFilter,
    onClearFilters,
    toolbarPortalEl,
    toolbarAfterSearch,
    permissions,
    selectedIds,
    onSelectedIdsChange,
    onOpenDetail,
    onCreate,
    onBulkSetModule,
    onBulkSetStatus,
    onBulkSubmitReview,
    onBulkDelete,
  } = props;

  // ── 搜索：输入 300ms 后才生效；Enter 立即提交，Esc 清空或收起 ─────────────────
  const [searchInput, setSearchInput] = useState(search);
  const [isSearchOpen, setIsSearchOpen] = useState(() => search.trim().length > 0);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const scheduleSearch = (value: string) => {
    setSearchInput(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => onSearchChange(value), 300);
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
  // 外面清了搜索（「清除筛选」）要把输入框一起清掉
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

  // ── 勾选 ─────────────────────────────────────────────────────────────────
  const canSelect = permissions.canEdit || permissions.canSubmit || permissions.canDelete;
  const visibleIds = rows.map((row) => row.id);
  const selectedOnPage = visibleIds.filter((id) => selectedIds.includes(id));
  const allSelected = visibleIds.length > 0 && selectedOnPage.length === visibleIds.length;
  const toggleAll = () =>
    onSelectedIdsChange(
      allSelected
        ? selectedIds.filter((id) => !visibleIds.includes(id))
        : Array.from(new Set([...selectedIds, ...visibleIds]))
    );
  const toggleOne = (id: string) =>
    onSelectedIdsChange(selectedIds.includes(id) ? selectedIds.filter((item) => item !== id) : [...selectedIds, id]);

  const [hasLoadedOnce, setHasLoadedOnce] = useState(!isLoading);
  useEffect(() => {
    if (!isLoading) setHasLoadedOnce(true);
  }, [isLoading]);

  const columns = CUSTOMER_REQUIREMENT_COLUMNS.filter((column) => !hiddenColumns.includes(column.key));
  const minWidth =
    (canSelect ? SELECT_COLUMN_WIDTH : 0) +
    CODE_COLUMN_WIDTH +
    TITLE_MIN_WIDTH +
    columns.reduce((sum, column) => sum + column.width, 0);

  const renderDictionary = (item: TCustomerRequirement["source_detail"]) =>
    item ? <DictionaryValueTag label={item.label} color={resolveDictionaryItemColor(item)} className="text-13" /> : EMPTY_CELL;

  const renderCell = (key: TCustomerRequirementColumnKey, row: TCustomerRequirement) => {
    switch (key) {
      case "module":
        return <RequirementListModule name={row.module_id ? (modulePathMap.get(row.module_id) ?? null) : null} />;
      case "owner":
        return row.owner_id ? <RequirementListAssignee memberId={row.owner_id} /> : EMPTY_CELL;
      case "source":
        return renderDictionary(row.source_detail);
      case "requirement_type":
        return renderDictionary(row.requirement_type_detail);
      case "priority":
        return renderDictionary(row.priority_detail);
      case "status":
        return <CustomerRequirementStatusBadge status={row.status} />;
      case "review":
        return <CustomerRequirementReviewBadge status={row.review_status} />;
      case "reviewers":
        return <ReviewerNames userIds={row.reviewer_ids} />;
      case "reviewed_at":
        return row.reviewed_at ? (
          <span className="text-13 text-secondary tabular-nums">{formatCustomerRequirementTime(row.reviewed_at)}</span>
        ) : (
          EMPTY_CELL
        );
      case "created_by":
        return row.created_by ? <RequirementListAssignee memberId={row.created_by} /> : EMPTY_CELL;
      case "created_at":
        return (
          <span className="text-13 text-secondary tabular-nums">{formatCustomerRequirementTime(row.created_at)}</span>
        );
      default:
        return EMPTY_CELL;
    }
  };

  const toolbar = (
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
            { "w-30 border-subtle px-2.5 opacity-100 md:w-64": isSearchOpen }
          )}
        >
          <SearchIcon className="h-3.5 w-3.5" />
          <input
            ref={searchInputRef}
            className="w-full max-w-[234px] border-none bg-transparent text-13 text-primary placeholder:text-placeholder focus:outline-none"
            placeholder="搜索编号或标题"
            aria-label="搜索客户需求"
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
      {toolbarAfterSearch}
      <FiltersDropdown title="显示" placement="bottom-end">
        <div className="vertical-scrollbar relative scrollbar-sm h-full w-full divide-y divide-subtle-1 overflow-hidden overflow-y-auto px-2.5">
          <div className="py-2">
            <ColumnToggles hiddenColumns={hiddenColumns} onToggle={onToggleColumn} />
          </div>
        </div>
      </FiltersDropdown>
      {permissions.canCreate && (
        <Button variant="primary" size="lg" disabled={isMutating} onClick={onCreate}>
          新建客户需求
        </Button>
      )}
    </div>
  );

  const isEmpty = rows.length === 0;

  return (
    <div className="relative flex flex-1 flex-col overflow-hidden">
      {toolbarPortalEl ? createPortal(toolbar, toolbarPortalEl) : <div className="px-4 py-2">{toolbar}</div>}

      <div className="horizontal-scrollbar vertical-scrollbar scrollbar-lg min-h-0 min-w-0 flex-1 overflow-auto bg-surface-1">
        {isLoading && isEmpty ? (
          hasLoadedOnce ? (
            <div className="grid h-full place-items-center p-10">
              <LoaderIcon className="size-5 animate-spin text-tertiary" />
            </div>
          ) : (
            <div className="p-6">
              <Loader>
                <Loader.Item height="420px" />
              </Loader>
            </div>
          )
        ) : error ? (
          <div className="grid h-full place-items-center p-6 text-center">
            <div>
              <p className="text-13 text-secondary">{error}</p>
              <Button variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
                重试
              </Button>
            </div>
          </div>
        ) : isEmpty ? (
          <div className="grid h-full place-items-center p-10 text-center">
            {isProjectEmpty ? (
              <div className="max-w-md">
                <p className="text-14 font-medium text-primary">还没有客户需求</p>
                <p className="mt-1.5 text-13 leading-5 text-secondary">
                  客户提的要求记在这里，评审通过后再安排研发。
                </p>
                {permissions.canCreate && (
                  <Button variant="primary" size="lg" className="mt-4" onClick={onCreate}>
                    新建客户需求
                  </Button>
                )}
              </div>
            ) : (
              <div className="max-w-md">
                <p className="text-14 font-medium text-primary">没有符合条件的客户需求</p>
                {hasActiveFilter && (
                  <Button variant="secondary" size="sm" className="mt-4" onClick={onClearFilters}>
                    清除筛选
                  </Button>
                )}
              </div>
            )}
          </div>
        ) : (
          <table
            className="w-full table-fixed border-separate border-spacing-0 bg-surface-1 text-left text-13"
            style={{ minWidth }}
          >
            <colgroup>
              {canSelect && <col style={{ width: SELECT_COLUMN_WIDTH }} />}
              <col style={{ width: CODE_COLUMN_WIDTH }} />
              <col />
              {columns.map((column) => (
                <col key={column.key} style={{ width: column.width }} />
              ))}
            </colgroup>
            <thead className="sticky top-0 z-[12] text-13 font-medium">
              <tr>
                {canSelect && (
                  <th className={REQUIREMENT_LIST_HEADER_CELL_FLUSH_CLASS}>
                    <div className="grid h-full place-items-center pl-2">
                      <Checkbox
                        className="size-3.5 !outline-none"
                        iconClassName="size-3"
                        checked={allSelected}
                        indeterminate={!allSelected && selectedOnPage.length > 0}
                        onChange={toggleAll}
                        aria-label="全选本页"
                      />
                    </div>
                  </th>
                )}
                <th className={REQUIREMENT_LIST_HEADER_CELL_CLASS}>
                  <RequirementListHeaderLabel label="编号" />
                </th>
                <th className={REQUIREMENT_LIST_HEADER_CELL_CLASS}>
                  <RequirementListHeaderLabel label="标题" />
                </th>
                {columns.map((column) => (
                  <th key={column.key} className={REQUIREMENT_LIST_HEADER_CELL_CLASS}>
                    <RequirementListHeaderLabel label={column.label} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const isSelected = selectedIds.includes(row.id);
                return (
                  <tr
                    key={row.id}
                    className={cn(REQUIREMENT_GRID_ROW_CLASS, isSelected && REQUIREMENT_GRID_ROW_SELECTED_CLASS)}
                  >
                    {canSelect && (
                      <td className={REQUIREMENT_LIST_BODY_CELL_FLUSH_CLASS}>
                        <div className="grid h-full place-items-center pl-2">
                          <Checkbox
                            className="size-3.5 !outline-none"
                            iconClassName="size-3"
                            checked={isSelected}
                            onChange={() => toggleOne(row.id)}
                            aria-label={`选择 ${row.code}`}
                          />
                        </div>
                      </td>
                    )}
                    <td className={REQUIREMENT_LIST_BODY_CELL_CLASS}>
                      <button
                        type="button"
                        onClick={() => onOpenDetail(row.id)}
                        className={cn(REQUIREMENT_LIST_DISPLAY_ID_CLASS, "block w-full")}
                      >
                        {row.code}
                      </button>
                    </td>
                    <td className={REQUIREMENT_LIST_BODY_CELL_CLASS}>
                      <Tooltip tooltipContent={row.title}>
                        <button
                          type="button"
                          onClick={() => onOpenDetail(row.id)}
                          className={cn(
                            "block w-full truncate text-left font-medium hover:text-accent-primary",
                            row.status === "closed" && "text-tertiary"
                          )}
                        >
                          {row.title}
                        </button>
                      </Tooltip>
                    </td>
                    {columns.map((column) => (
                      <td key={column.key} className={cn("truncate", REQUIREMENT_LIST_BODY_CELL_CLASS)}>
                        {renderCell(column.key, row)}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="relative shrink-0">
        {canSelect && (
          <BulkOperationsBar
            selectedCount={selectedIds.length}
            selectedLabel={`已选择 ${selectedIds.length} 条`}
            onClearSelection={() => onSelectedIdsChange([])}
          >
            {permissions.canEdit && (
              <Button variant="ghost" size="lg" disabled={isMutating} onClick={onBulkSetModule}>
                <FolderInput className="size-3.5" />
                设置模块
              </Button>
            )}
            {permissions.canEdit && (
              <CustomMenu
                className="shrink-0"
                placement="top-start"
                closeOnSelect
                disabled={isMutating}
                customButton={
                  <span className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-13 font-medium whitespace-nowrap text-secondary hover:bg-layer-transparent-hover">
                    <CircleDot className="size-3.5 shrink-0" />
                    修改状态
                  </span>
                }
                customButtonClassName="flex shrink-0"
              >
                {CUSTOMER_REQUIREMENT_STATUSES.map((status) => (
                  <CustomMenu.MenuItem key={status} onClick={() => onBulkSetStatus(status)}>
                    <CustomerRequirementStatusBadge status={status} className="text-primary" />
                    <span className="sr-only">{CUSTOMER_REQUIREMENT_STATUS_LABEL[status]}</span>
                  </CustomMenu.MenuItem>
                ))}
              </CustomMenu>
            )}
            {permissions.canSubmit && (
              <Button variant="ghost" size="lg" disabled={isMutating} onClick={onBulkSubmitReview}>
                <Send className="size-3.5" />
                提交评审
              </Button>
            )}
            {permissions.canDelete && (
              <Button
                variant="ghost"
                size="lg"
                className="text-danger-primary"
                disabled={isMutating}
                onClick={onBulkDelete}
              >
                <Trash2 className="size-3.5" />
                删除
              </Button>
            )}
          </BulkOperationsBar>
        )}
        {!error && (!isEmpty || totalCount > 0) && (
          <RequirementGridPagination
            totalCount={totalCount}
            perPage={perPage}
            pageIndex={pageIndex}
            isLoading={isLoading}
            onPageChange={onPageChange}
            onPerPageChange={onPerPageChange}
          />
        )}
      </div>
    </div>
  );
};
