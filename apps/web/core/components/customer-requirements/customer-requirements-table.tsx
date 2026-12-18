/**
 * 客户需求列表网格：工具栏（portal 到页签行）+ 可编辑类型网格（内置列与全局自定义字段按布局混排、
 * 可重复子表单二级表头与 rowSpan 多行合并、列宽拖拽、逐格行内即时编辑）+ 勾选悬浮批量条 + 分页。
 */
import { type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  CalendarClock,
  FolderInput,
  FolderOpenDot,
  Hash,
  Loader as LoaderIcon,
  Lock,
  Maximize2,
  MoreHorizontal,
  Plus,
  Send,
  Trash2,
  Type,
  UserCheck,
  UserRound,
} from "lucide-react";
import { v4 as uuidv4 } from "uuid";
import { useOutsideClickDetector } from "@plane/hooks";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { IconButton } from "@plane/propel/icon-button";
import { CloseIcon, SearchIcon } from "@plane/propel/icons";
import { Tooltip } from "@plane/propel/tooltip";
import type {
  TRequirementField,
  TRequirementFormRow,
  TRequirementModule,
  TRequirementValue,
} from "@plane/types";
import { AlertModalCore, CustomMenu, Loader } from "@plane/ui";
import { cn } from "@plane/utils";
import { BulkOperationsBar } from "@/components/common/bulk-operations-bar";
import { FiltersDropdown } from "@/components/issues/issue-layouts/filters";
import { RequirementDisplayProperties } from "@/components/requirements/requirement-display-properties";
import { RequirementGridPagination } from "@/components/requirements/requirement-grid-pagination";
import {
  useRequirementColumnPinning,
  type TPinningLeafColumn,
} from "@/components/requirements/use-requirement-column-pinning";
import {
  FORM_GUTTER_COLUMN_WIDTH,
  FORM_ROW_NUMBER_COLUMN_WIDTH,
  getFormRows,
  getMaxFormRows,
  getPinnedBodyClass,
  getPinnedCellStyle,
  type TPinnedBodyTone,
  getRequirementRowKey,
  LeafEditor,
  LeafValue,
  MenuRowLabel,
  REQUIREMENT_GRID_BODY_CELL_CLASS,
  REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
  REQUIREMENT_GRID_CELL_EDITABLE_CLASS,
  REQUIREMENT_GRID_CELL_PAD_CLASS,
  REQUIREMENT_GRID_COLUMN_WIDTH,
  REQUIREMENT_GRID_FALLBACK_LEADING_WIDTH,
  REQUIREMENT_GRID_HEADER_CELL_CLASS,
  REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS,
  REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS,
  REQUIREMENT_GRID_TABLE_CLASS,
  RequirementGridHeader,
  RequirementGridHeaderLabel,
  RequirementGridHoverSelect,
  resolveRequirementTitleColumnWidth,
  useRequirementGridColumnResize,
  useRequirementGridScrollContainer,
} from "@/components/requirements/requirement-grid-shared";
import { RequirementIdentifier } from "@/components/requirements/requirement-identifier";
import { createEmptyRequirementData } from "@/components/requirements/requirement-row-data";
import { SubformRowHandle } from "@/components/requirements/subform-row-handle";
import { useProgressiveRows } from "@/components/requirements/use-progressive-rows";
import { useRequirementAssetUpload } from "@/components/requirements/use-requirement-asset-upload";
import { getSubformDropEdgeClass, moveFormRow, useSubformRowDnd } from "@/components/requirements/use-subform-row-dnd";
import type {
  TCustomerRequirement,
  TCustomerRequirementDetail,
  TCustomerRequirementOptions,
  TCustomerRequirementStatus,
  TCustomerRequirementWritePayload,
} from "@/types/customer-requirement";
import { CUSTOMER_REQUIREMENT_STATUSES } from "@/types/customer-requirement";
import type { TCustomerRequirementColumnKey } from "./columns";
import { CUSTOMER_REQUIREMENT_EXTRA_COLUMNS } from "./columns";
import { CUSTOMER_REQUIREMENT_STATUS_LABEL, CustomerRequirementStatusBadge } from "./constants";
import { CUSTOMER_ORDERABLE_BUILTIN_COLUMNS, mergeCustomerBuiltinAndFields } from "./customer-requirement-builtin-layout";
import {
  CustomerRequirementBuiltinGridCell,
  CustomerRequirementExtraGridCell,
  CustomerRequirementModuleGridCell,
  CustomerRequirementTitleGridCell,
} from "./customer-requirement-grid-cells";
import type { TCustomerRequirementPermissions } from "./permissions";
import { useCustomerRequirementRowAutosave } from "./use-customer-requirement-row-autosave";

const FIRST_PAINT_ROW_BUDGET = 24;

const EXTRA_COLUMN_ICONS: Record<string, typeof UserRound> = {
  reviewers: UserCheck,
  reviewed_at: CalendarClock,
  created_by: UserRound,
  created_at: CalendarClock,
};

type TProps = {
  workspaceSlug: string;
  projectId: string;
  /** 当前页的行（已筛选、已分页） */
  rows: TCustomerRequirement[];
  /** 筛选后的总条数（分页用） */
  totalCount: number;
  /** 项目里一条客户需求都没有：空态展示说明而不是「清除筛选」 */
  isProjectEmpty: boolean;
  pageIndex: number;
  perPage: number;
  onPageChange: (pageIndex: number) => void;
  onPerPageChange: (perPage: number) => void;
  isLoading: boolean;
  isMutating: boolean;
  error: string | null;
  onRetry: () => void;
  modules: TRequirementModule[];
  modulePathMap: Map<string, string>;
  options: TCustomerRequirementOptions;
  hiddenColumns: TCustomerRequirementColumnKey[];
  onToggleColumn: (key: TCustomerRequirementColumnKey) => void;
  pinnedIds?: string[];
  onPinnedIdsChange?: (columnIds: string[]) => void;
  search: string;
  onSearchChange: (value: string) => void;
  hasActiveFilter: boolean;
  onClearFilters: () => void;
  toolbarPortalEl: HTMLElement | null;
  toolbarAfterSearch?: ReactNode;
  permissions: TCustomerRequirementPermissions;
  selectedIds: string[];
  onSelectedIdsChange: (ids: string[]) => void;
  onOpenDetail: (requirementId: string) => void;
  onCreate: () => void;
  onUpdateRow: (
    requirementId: string,
    payload: Partial<TCustomerRequirementWritePayload>
  ) => Promise<TCustomerRequirementDetail>;
  onRowStatusChange: (requirementId: string, status: TCustomerRequirementStatus) => void;
  onModuleChanged: () => void;
  onBulkSetModule: () => void;
  onBulkSetStatus: (status: TCustomerRequirementStatus) => void;
  onBulkSubmitReview: () => void;
  onBulkDelete: () => void;
};

const getRowLockReason = (row: TCustomerRequirement, canEdit: boolean): string | null => {
  if (!canEdit) return null;
  if (row.status === "closed") return "已关闭的需求不能修改，修改状态可重新打开";
  if (row.review_status === "in_review") {
    return "评审中：标题、描述、验收标准与自定义字段只读；模块、负责人与分类属性仍可修改";
  }
  return null;
};

export const CustomerRequirementsTable = (props: TProps) => {
  const {
    workspaceSlug,
    projectId,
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
    modules,
    modulePathMap,
    options,
    hiddenColumns,
    onToggleColumn,
    pinnedIds = [],
    onPinnedIdsChange,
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
    onUpdateRow,
    onRowStatusChange,
    onModuleChanged,
    onBulkSetModule,
    onBulkSetStatus,
    onBulkSubmitReview,
    onBulkDelete,
  } = props;

  const { t } = useTranslation();
  const { setScrollContainer, containerWidth } = useRequirementGridScrollContainer();
  const [menuPortalEl, setMenuPortalEl] = useState<HTMLDivElement | null>(null);
  const [childRowToDelete, setChildRowToDelete] = useState<{
    requirementId: string;
    formId: string;
    rowId: string;
  } | null>(null);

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

  // ── 行内自动保存 & 资产上传 ──────────────────────────────────────────────────
  const autosave = useCustomerRequirementRowAutosave({
    requirements: rows,
    onSave: onUpdateRow,
    onModuleChanged,
  });
  const uploadAsset = useRequirementAssetUpload({ workspaceSlug, entityId: projectId });

  // ── 列流与列宽拖拽 ─────────────────────────────────────────────────────────
  const allFields = useMemo(() => options.fields ?? [], [options.fields]);
  const activeFields = useMemo(() => allFields.filter((field) => field.is_active), [allFields]);
  const visibleRootFields = useMemo(
    () =>
      activeFields
        .filter((field) => !hiddenColumns.includes(field.id))
        .map((field) =>
          field.field_type === "form"
            ? {
                ...field,
                children: field.children.filter((child) => child.is_active && !hiddenColumns.includes(child.id)),
              }
            : field
        ),
    [activeFields, hiddenColumns]
  );
  const formFields = useMemo(
    () => visibleRootFields.filter((field) => field.field_type === "form"),
    [visibleRootFields]
  );
  const orderedColumns = useMemo(
    () =>
      mergeCustomerBuiltinAndFields(options.builtin_fields, visibleRootFields).filter(
        (descriptor) => descriptor.kind !== "builtin" || !hiddenColumns.includes(descriptor.entry.key)
      ),
    [options.builtin_fields, visibleRootFields, hiddenColumns]
  );
  const visibleExtraColumns = useMemo(
    () => CUSTOMER_REQUIREMENT_EXTRA_COLUMNS.filter((col) => !hiddenColumns.includes(col.key)),
    [hiddenColumns]
  );

  const showCodeColumn = !hiddenColumns.includes("code");
  const showModuleColumn = !hiddenColumns.includes("module");
  const showTitleColumn = !hiddenColumns.includes("title");
  const showFallbackLeadingColumn = !showCodeColumn && !showModuleColumn && !showTitleColumn;
  const leadingActionHost: "code" | "module" | "title" | "fallback" = showCodeColumn
    ? "code"
    : showModuleColumn
      ? "module"
      : showTitleColumn
        ? "title"
        : "fallback";
  const selectHost = canSelect ? leadingActionHost : null;
  const fallbackLeadingWidth = showFallbackLeadingColumn ? REQUIREMENT_GRID_FALLBACK_LEADING_WIDTH : 0;
  const showActionGutter =
    permissions.canEdit && rows.some((row) => row.status !== "closed" && row.review_status !== "in_review");

  const { getWidth, startResize } = useRequirementGridColumnResize();

  const gutterWidth = formFields.reduce(
    (sum, field) =>
      field.children.length && showActionGutter ? sum + FORM_GUTTER_COLUMN_WIDTH + FORM_ROW_NUMBER_COLUMN_WIDTH : sum,
    0
  );
  const defaultCodeWidth = REQUIREMENT_GRID_COLUMN_WIDTH;
  const defaultModuleWidth = REQUIREMENT_GRID_COLUMN_WIDTH;
  const defaultNonTitleWidth =
    fallbackLeadingWidth +
    (showCodeColumn ? defaultCodeWidth : 0) +
    (showModuleColumn ? defaultModuleWidth : 0) +
    orderedColumns.reduce((sum, descriptor) => {
      if (descriptor.kind === "builtin") return sum + descriptor.entry.column.defaultWidth;
      const field = descriptor.field;
      if (field.field_type !== "form" || !field.children.length) return sum + REQUIREMENT_GRID_COLUMN_WIDTH;
      return sum + field.children.length * REQUIREMENT_GRID_COLUMN_WIDTH;
    }, 0) +
    gutterWidth +
    visibleExtraColumns.reduce((sum, col) => sum + col.width, 0);

  const defaultTitleColumnWidth = resolveRequirementTitleColumnWidth(containerWidth, defaultNonTitleWidth);
  const columnSnapshot = useMemo(() => {
    const snapshot: Record<string, number> = {};
    if (showCodeColumn) snapshot.code = defaultCodeWidth;
    if (showTitleColumn) snapshot.title = defaultTitleColumnWidth;
    if (showModuleColumn) snapshot.module = defaultModuleWidth;
    orderedColumns.forEach((descriptor) => {
      if (descriptor.kind === "builtin") {
        snapshot[descriptor.entry.key] = descriptor.entry.column.defaultWidth;
        return;
      }
      const field = descriptor.field;
      if (field.field_type !== "form" || !field.children.length) {
        snapshot[field.id] = REQUIREMENT_GRID_COLUMN_WIDTH;
        return;
      }
      field.children.forEach((child) => {
        snapshot[child.id] = REQUIREMENT_GRID_COLUMN_WIDTH;
      });
    });
    visibleExtraColumns.forEach((col) => {
      snapshot[col.key] = col.width;
    });
    return snapshot;
  }, [defaultTitleColumnWidth, orderedColumns, showCodeColumn, showModuleColumn, showTitleColumn, visibleExtraColumns]);

  const codeWidth = showCodeColumn ? getWidth("code", defaultCodeWidth) : 0;
  const moduleWidth = showModuleColumn ? getWidth("module", defaultModuleWidth) : 0;
  const titleColumnWidth = showTitleColumn ? getWidth("title", defaultTitleColumnWidth) : 0;
  const tableWidth =
    fallbackLeadingWidth +
    Object.entries(columnSnapshot).reduce((sum, [key, width]) => sum + getWidth(key, width), 0) +
    gutterWidth;

  const leafColumns = useMemo<TPinningLeafColumn[]>(() => {
    const cols: TPinningLeafColumn[] = [];
    if (showFallbackLeadingColumn) cols.push({ id: "fallback", width: fallbackLeadingWidth, pinnable: false });
    if (showCodeColumn) cols.push({ id: "code", label: "编号", width: codeWidth });
    if (showModuleColumn) cols.push({ id: "module", label: "模块", width: moduleWidth });
    if (showTitleColumn) cols.push({ id: "title", label: "标题", width: titleColumnWidth });
    orderedColumns.forEach((descriptor) => {
      if (descriptor.kind === "builtin") {
        const colKey = descriptor.entry.key;
        cols.push({
          id: colKey,
          label: descriptor.entry.column.label,
          width: getWidth(colKey, descriptor.entry.column.defaultWidth),
        });
        return;
      }
      const field = descriptor.field;
      if (field.field_type !== "form" || !field.children.length) {
        cols.push({
          id: field.id,
          label: field.name,
          width: getWidth(field.id, REQUIREMENT_GRID_COLUMN_WIDTH),
        });
        return;
      }
      if (showActionGutter) {
        cols.push({ id: `${field.id}::row-number`, width: FORM_ROW_NUMBER_COLUMN_WIDTH, pinnable: false });
      }
      field.children.forEach((child) => {
        cols.push({
          id: child.id,
          label: `${field.name} / ${child.name}`,
          width: getWidth(child.id, REQUIREMENT_GRID_COLUMN_WIDTH),
        });
      });
      if (showActionGutter) {
        cols.push({ id: `${field.id}::gutter`, width: FORM_GUTTER_COLUMN_WIDTH, pinnable: false });
      }
    });
    visibleExtraColumns.forEach((col) => {
      cols.push({ id: col.key, label: col.label, width: getWidth(col.key, col.width) });
    });
    return cols;
  }, [
    codeWidth,
    fallbackLeadingWidth,
    getWidth,
    moduleWidth,
    orderedColumns,
    showActionGutter,
    showCodeColumn,
    showFallbackLeadingColumn,
    showModuleColumn,
    showTitleColumn,
    titleColumnWidth,
    visibleExtraColumns,
  ]);

  const handlePinnedIdsChange = (columnIds: string[]) => {
    onPinnedIdsChange?.(columnIds);
  };

  const pinning = useRequirementColumnPinning({
    leafColumns,
    pinnedIds,
    onPinnedIdsChange: handlePinnedIdsChange,
    containerWidth,
  });

  // ── 子表单数据更新与拖拽 ────────────────────────────────────────────────────
  const setRootValue = (requirementId: string, fieldId: string, value: TRequirementValue) =>
    autosave.updateData(requirementId, (data) => ({ ...data, [fieldId]: value }));

  const setChildValue = (
    requirementId: string,
    formId: string,
    rowId: string,
    childId: string,
    value: TRequirementValue
  ) =>
    autosave.updateData(requirementId, (data) => ({
      ...data,
      [formId]: getFormRows(data, formId).map((row) =>
        row.id === rowId ? { ...row, values: { ...row.values, [childId]: value } } : row
      ),
    }));

  const insertFormRow = (requirementId: string, form: TRequirementField, index?: number) =>
    autosave.updateData(requirementId, (data) => {
      const formRows = [...getFormRows(data, form.id)];
      const newRow: TRequirementFormRow = { id: uuidv4(), values: createEmptyRequirementData(form.children) };
      formRows.splice(index ?? formRows.length, 0, newRow);
      return { ...data, [form.id]: formRows };
    });

  const confirmDeleteFormRow = () => {
    if (!childRowToDelete) return;
    const { requirementId, formId, rowId } = childRowToDelete;
    autosave.updateData(requirementId, (data) => ({
      ...data,
      [formId]: getFormRows(data, formId).filter((row) => row.id !== rowId),
    }));
    setChildRowToDelete(null);
  };

  const { getRowRef, getDropRef, isDragging, dropEdgeOf } = useSubformRowDnd({
    onReorder: ({ groupId, sourceRowId, targetRowId, edge }) => {
      const [requirementId, formId] = groupId.split(":");
      const targetReq = rows.find((r) => r.id === requirementId);
      if (!targetReq) return;
      const currentRows = getFormRows(autosave.getData(targetReq), formId);
      const next = moveFormRow(currentRows, sourceRowId, targetRowId, edge);
      if (next === currentRows) return;
      autosave.updateData(requirementId, (data) => ({ ...data, [formId]: next }));
    },
  });

  const progressiveRows = useProgressiveRows(rows, {
    budget: FIRST_PAINT_ROW_BUDGET,
    weigh: (row) => Math.max(1, getMaxFormRows(row.data ?? {}, formFields)),
  });

  const displayColumns = useMemo(
    () => [
      { id: "code", name: "编号" },
      { id: "module", name: "模块" },
      { id: "title", name: "标题" },
      ...CUSTOMER_ORDERABLE_BUILTIN_COLUMNS.map((col) => ({ id: col.key, name: col.label })),
      ...activeFields.flatMap((field) =>
        field.field_type === "form"
          ? [
              { id: field.id, name: field.name },
              ...field.children
                .filter((child) => child.is_active)
                .map((child) => ({ id: child.id, name: `${field.name} / ${child.name}`, parentId: field.id })),
            ]
          : [{ id: field.id, name: field.name }]
      ),
      ...CUSTOMER_REQUIREMENT_EXTRA_COLUMNS.map((col) => ({ id: col.key, name: col.label })),
    ],
    [activeFields]
  );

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
            placeholder={t("search")}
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
      <FiltersDropdown title={t("common.display")} placement="bottom-end">
        <div className="vertical-scrollbar relative scrollbar-sm h-full w-full overflow-hidden overflow-y-auto">
          <RequirementDisplayProperties
            columns={displayColumns}
            hiddenIds={hiddenColumns}
            onToggle={onToggleColumn}
            pinnableColumns={pinning.pinnableOptions}
            pinnedIds={pinning.activePinnedIds}
            onTogglePin={onPinnedIdsChange ? pinning.togglePinColumn : undefined}
            onClearPinned={onPinnedIdsChange ? pinning.clearPinnedColumns : undefined}
          />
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
  const leadingHeaderClassName = cn("group/header relative", REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS);
  const widthStyle = (width: number) => ({ width, minWidth: width, maxWidth: width });

  const renderRequirementBody = (requirement: TCustomerRequirement) => {
    const key = requirement.id;
    const data = autosave.getData(requirement);
    const isClosed = requirement.status === "closed";
    const isInReview = requirement.review_status === "in_review";
    const canEditMeta = permissions.canEdit && !isClosed;
    const canEditContent = canEditMeta && !isInReview;
    const lockReason = getRowLockReason(requirement, permissions.canEdit);
    const isSelected = selectedIds.includes(key);
    const totalRows = Math.max(1, getMaxFormRows(data, formFields));

    const rowStateClass = isInReview
      ? "bg-warning-subtle/15"
      : isClosed
        ? "bg-surface-1 opacity-65 group-hover/requirement:bg-layer-transparent-hover"
        : isSelected
          ? "bg-accent-primary/5 group-hover/requirement:bg-accent-primary/10"
          : "bg-surface-1 group-hover/requirement:bg-layer-transparent-hover";
    const groupCellClass = "transition-colors duration-150 motion-reduce:transition-none";
    const pinnedRowTone: TPinnedBodyTone = isInReview
      ? "warning"
      : isClosed
        ? "default"
        : isSelected
          ? "selected"
          : "default";
    const rowSelectCheckbox = (
      <RequirementGridHoverSelect
        checked={isSelected}
        onChange={() => toggleOne(key)}
        ariaLabel={`选择 ${requirement.code}`}
        hoverGroup="requirement"
        forceVisible
      />
    );
    const openDetailButton = (alwaysVisible: boolean) => (
      <button
        type="button"
        onClick={() => onOpenDetail(key)}
        title={t("requirement_detail.open")}
        className={cn(
          "grid size-6 shrink-0 place-items-center rounded text-tertiary transition-opacity hover:bg-layer-transparent-hover hover:text-primary focus-visible:opacity-100",
          !alwaysVisible && "opacity-0 group-hover:opacity-100"
        )}
      >
        <Maximize2 className="size-3.5" />
      </button>
    );
    const lockIndicator = lockReason ? (
      <Tooltip tooltipContent={lockReason}>
        <span className="grid size-5 shrink-0 place-items-center text-placeholder" aria-label={lockReason}>
          <Lock className="size-3.5" />
        </span>
      </Tooltip>
    ) : null;

    return (
      <tbody key={key} className="group/requirement">
        {Array.from({ length: totalRows }, (_, rowIndex) => {
          const isFirstRow = rowIndex === 0;
          return (
            <tr
              key={getRequirementRowKey(key, data, formFields, rowIndex)}
              className={cn("group transition-colors duration-150 motion-reduce:transition-none", rowStateClass)}
            >
              {isFirstRow && showFallbackLeadingColumn && (() => {
                const pin = pinning.getColumnPinState("fallback");
                return (
                  <td
                    rowSpan={totalRows}
                    className={cn(
                      "relative",
                      REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
                      groupCellClass,
                      getPinnedBodyClass(pin, { tone: pinnedRowTone })
                    )}
                    style={getPinnedCellStyle(pin, widthStyle(fallbackLeadingWidth))}
                  >
                    <div
                      className={cn(
                        "flex h-full w-full min-w-0 items-center justify-end gap-1",
                        selectHost === "fallback" ? "pl-9 pr-1.5" : "px-2"
                      )}
                    >
                      {lockIndicator}
                      {openDetailButton(true)}
                    </div>
                    {selectHost === "fallback" && rowSelectCheckbox}
                  </td>
                );
              })()}

              {isFirstRow && showCodeColumn && (() => {
                const pin = pinning.getColumnPinState("code");
                return (
                  <td
                    rowSpan={totalRows}
                    className={cn(
                      "relative",
                      REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
                      groupCellClass,
                      getPinnedBodyClass(pin, { tone: pinnedRowTone })
                    )}
                    style={getPinnedCellStyle(pin, widthStyle(codeWidth))}
                  >
                    <div
                      className={cn(
                        "flex h-full w-full min-w-0 items-center gap-1.5",
                        selectHost === "code" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : "px-page-x"
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => onOpenDetail(key)}
                        className="min-w-0 flex-1 truncate text-left hover:text-accent-primary"
                      >
                        <RequirementIdentifier displayId={requirement.code} size="md" />
                      </button>
                      {!showTitleColumn && leadingActionHost === "code" && lockIndicator}
                    </div>
                    {selectHost === "code" && rowSelectCheckbox}
                  </td>
                );
              })()}

              {isFirstRow && showModuleColumn && (() => {
                const pin = pinning.getColumnPinState("module");
                return (
                  <td
                    rowSpan={totalRows}
                    className={cn(
                      "relative",
                      REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
                      groupCellClass,
                      canEditMeta && REQUIREMENT_GRID_CELL_EDITABLE_CLASS,
                      getPinnedBodyClass(pin, { tone: pinnedRowTone, editable: canEditMeta })
                    )}
                    style={getPinnedCellStyle(pin, widthStyle(moduleWidth))}
                  >
                    <div
                      className={cn(
                        "flex h-full w-full min-w-0 items-center gap-1",
                        selectHost === "module" && "pl-8",
                        !showCodeColumn && leadingActionHost === "module" && "pr-1.5"
                      )}
                    >
                      <div className="h-full min-w-0 flex-1">
                        <CustomerRequirementModuleGridCell
                          row={requirement}
                          modules={modules}
                          modulePathMap={modulePathMap}
                          editable={canEditMeta}
                          onChangeModule={(nextModuleId) =>
                            autosave.updateBuiltin(key, { module_id: nextModuleId }, { isModuleChange: true })
                          }
                        />
                      </div>
                      {!showTitleColumn && leadingActionHost === "module" && lockIndicator}
                      {!showCodeColumn && leadingActionHost === "module" && openDetailButton(false)}
                    </div>
                    {selectHost === "module" && rowSelectCheckbox}
                  </td>
                );
              })()}

              {isFirstRow && showTitleColumn && (() => {
                const pin = pinning.getColumnPinState("title");
                return (
                  <td
                    rowSpan={totalRows}
                    className={cn(
                      "relative",
                      REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
                      groupCellClass,
                      canEditContent && REQUIREMENT_GRID_CELL_EDITABLE_CLASS,
                      getPinnedBodyClass(pin, { tone: pinnedRowTone, editable: canEditContent })
                    )}
                    style={getPinnedCellStyle(pin, widthStyle(titleColumnWidth))}
                  >
                    <div
                      className={cn(
                        "flex h-full w-full min-w-0 items-center gap-1.5",
                        selectHost === "title"
                          ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS
                          : canEditContent
                            ? "pr-page-x"
                            : "px-page-x"
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <CustomerRequirementTitleGridCell
                          row={requirement}
                          editable={canEditContent}
                          onCommitTitle={(nextTitle) => autosave.updateBuiltin(key, { title: nextTitle })}
                          onOpenDetail={() => onOpenDetail(key)}
                        />
                      </span>
                      {lockIndicator}
                      {!showCodeColumn && leadingActionHost === "title" && openDetailButton(false)}
                    </div>
                    {selectHost === "title" && rowSelectCheckbox}
                  </td>
                );
              })()}

              {orderedColumns.flatMap((descriptor) => {
                if (descriptor.kind === "builtin") {
                  if (!isFirstRow) return [];
                  const colKey = descriptor.entry.key;
                  const pin = pinning.getColumnPinState(colKey);
                  const isContentCol = colKey === "description_html" || colKey === "acceptance_criteria_html";
                  const colEditable =
                    colKey === "review"
                      ? false
                      : colKey === "status"
                        ? permissions.canEdit
                        : isContentCol
                          ? canEditContent
                          : canEditMeta;
                  const cellEditable = colEditable && colKey !== "status";
                  return [
                    <td
                      key={colKey}
                      rowSpan={totalRows}
                      className={cn(
                        REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
                        groupCellClass,
                        cellEditable && REQUIREMENT_GRID_CELL_EDITABLE_CLASS,
                        getPinnedBodyClass(pin, { tone: pinnedRowTone, editable: cellEditable })
                      )}
                      style={getPinnedCellStyle(pin)}
                    >
                      <CustomerRequirementBuiltinGridCell
                        columnKey={colKey}
                        row={requirement}
                        workspaceSlug={workspaceSlug}
                        projectId={projectId}
                        options={options}
                        canEditContent={canEditContent}
                        canEditMeta={canEditMeta}
                        canChangeStatus={permissions.canEdit}
                        onPatchBuiltin={(patch) => autosave.updateBuiltin(key, patch)}
                        onChangeStatus={(nextStatus) => onRowStatusChange(key, nextStatus)}
                        onUploadAsset={uploadAsset}
                      />
                    </td>,
                  ];
                }

                const field = descriptor.field;
                if (field.field_type !== "form") {
                  if (!isFirstRow) return [];
                  const pin = pinning.getColumnPinState(field.id);
                  return [
                    <td
                      key={field.id}
                      rowSpan={totalRows}
                      className={cn(
                        REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
                        groupCellClass,
                        canEditContent && REQUIREMENT_GRID_CELL_EDITABLE_CLASS,
                        getPinnedBodyClass(pin, { tone: pinnedRowTone, editable: canEditContent })
                      )}
                      style={getPinnedCellStyle(pin)}
                    >
                      {canEditContent ? (
                        <LeafEditor
                          field={field}
                          value={data[field.id]}
                          siblings={data}
                          workspaceSlug={workspaceSlug}
                          entityId={projectId}
                          onChange={(value) => setRootValue(key, field.id, value)}
                          onUpload={uploadAsset}
                          deferTextCommit
                        />
                      ) : (
                        <div className={REQUIREMENT_GRID_CELL_PAD_CLASS}>
                          <LeafValue
                            field={field}
                            value={data[field.id]}
                            siblings={data}
                            workspaceSlug={workspaceSlug}
                          />
                        </div>
                      )}
                    </td>,
                  ];
                }

                const form = field;
                if (form.children.length === 0) {
                  const emptyPin = pinning.getColumnPinState(form.id);
                  return [
                    <td
                      key={`${form.id}-empty`}
                      className={cn(
                        REQUIREMENT_GRID_BODY_CELL_CLASS,
                        "text-placeholder",
                        groupCellClass,
                        getPinnedBodyClass(emptyPin, { tone: pinnedRowTone })
                      )}
                      style={getPinnedCellStyle(emptyPin)}
                    >
                      {isFirstRow ? t("requirement_fields.fields.no_children") : null}
                    </td>,
                  ];
                }

                const formRows = getFormRows(data, form.id);
                const subRow = formRows[rowIndex];
                const isLastFormRow = rowIndex === Math.max(0, formRows.length - 1);
                const isRowDraggable = Boolean(subRow) && canEditContent;
                const dragGroupId = `${key}:${form.id}`;
                const dragRowKey = `${dragGroupId}:${subRow?.id ?? ""}`;
                const dragCellClass = isRowDraggable
                  ? cn(getSubformDropEdgeClass(dropEdgeOf(dragRowKey)), isDragging(dragRowKey) && "opacity-40")
                  : "";
                const dragPayload = { groupId: dragGroupId, rowId: subRow?.id ?? "", rowKey: dragRowKey };

                const childCells = form.children.map((child) => {
                  const childPin = pinning.getColumnPinState(child.id);
                  const childEditable = Boolean(subRow && canEditContent);
                  return (
                    <td
                      key={`${form.id}-${child.id}`}
                      ref={isRowDraggable ? getDropRef(`${dragRowKey}#${child.id}`, dragPayload) : undefined}
                      className={cn(
                        REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
                        groupCellClass,
                        childEditable && REQUIREMENT_GRID_CELL_EDITABLE_CLASS,
                        getPinnedBodyClass(childPin, { tone: pinnedRowTone, editable: childEditable }),
                        dragCellClass
                      )}
                      style={getPinnedCellStyle(childPin)}
                    >
                      {subRow ? (
                        canEditContent ? (
                          <LeafEditor
                            field={child}
                            value={subRow.values[child.id]}
                            siblings={subRow.values}
                            workspaceSlug={workspaceSlug}
                            entityId={projectId}
                            onChange={(value) => setChildValue(key, form.id, subRow.id, child.id, value)}
                            onUpload={uploadAsset}
                            deferTextCommit
                          />
                        ) : (
                          <div className={REQUIREMENT_GRID_CELL_PAD_CLASS}>
                            <LeafValue
                              field={child}
                              value={subRow.values[child.id]}
                              siblings={subRow.values}
                              workspaceSlug={workspaceSlug}
                            />
                          </div>
                        )
                      ) : null}
                    </td>
                  );
                });

                if (!showActionGutter) return childCells;

                const rowNumPin = pinning.getColumnPinState(`${form.id}::row-number`);
                const handleCell = (
                  <td
                    key={`${form.id}-row-number`}
                    ref={isRowDraggable ? getRowRef(dragRowKey, dragPayload) : undefined}
                    className={cn(
                      REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
                      "relative px-1 text-center tabular-nums",
                      isRowDraggable && "cursor-grab active:cursor-grabbing",
                      groupCellClass,
                      getPinnedBodyClass(rowNumPin, { tone: pinnedRowTone }),
                      dragCellClass
                    )}
                    style={getPinnedCellStyle(rowNumPin)}
                  >
                    {subRow && (
                      <SubformRowHandle
                        index={rowIndex + 1}
                        label={t("requirement_grid.data.reorder_child")}
                        draggable={isRowDraggable}
                      />
                    )}
                  </td>
                );

                const gutterPin = pinning.getColumnPinState(`${form.id}::gutter`);
                const gutterCell = (
                  <td
                    key={`${form.id}-gutter`}
                    ref={isRowDraggable ? getDropRef(`${dragRowKey}#gutter`, dragPayload) : undefined}
                    className={cn(
                      REQUIREMENT_GRID_BODY_CELL_CLASS,
                      "px-0.5 text-center",
                      groupCellClass,
                      getPinnedBodyClass(gutterPin, { tone: pinnedRowTone }),
                      dragCellClass
                    )}
                    style={getPinnedCellStyle(gutterPin)}
                  >
                    {canEditContent ? (
                      <div className="flex items-center justify-center gap-0.5">
                        {isLastFormRow && (
                          <button
                            type="button"
                            onClick={() => insertFormRow(key, form)}
                            aria-label={t("requirement_grid.data.add_child")}
                            title={t("requirement_grid.data.add_child")}
                            className={cn(
                              "grid size-6 shrink-0 place-items-center rounded transition-colors hover:bg-layer-transparent-hover hover:text-accent-primary motion-reduce:transition-none",
                              subRow
                                ? "text-tertiary opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                                : "text-accent-primary"
                            )}
                          >
                            <Plus className="size-3.5" />
                          </button>
                        )}
                        {subRow ? (
                          <CustomMenu
                            ariaLabel={t("requirement_grid.data.child_actions")}
                            customButton={
                              <span className="grid size-6 place-items-center rounded text-tertiary opacity-0 transition-colors group-hover:opacity-100 focus-within:opacity-100 hover:bg-layer-transparent-hover hover:text-primary">
                                <MoreHorizontal className="size-3.5" />
                              </span>
                            }
                            placement="bottom-end"
                            portalElement={menuPortalEl}
                          >
                            <CustomMenu.MenuItem onClick={() => insertFormRow(key, form, rowIndex)}>
                              <MenuRowLabel icon={ArrowUpToLine} label={t("requirement_grid.data.insert_above")} />
                            </CustomMenu.MenuItem>
                            <CustomMenu.MenuItem onClick={() => insertFormRow(key, form, rowIndex + 1)}>
                              <MenuRowLabel icon={ArrowDownToLine} label={t("requirement_grid.data.insert_below")} />
                            </CustomMenu.MenuItem>
                            <CustomMenu.MenuItem
                              onClick={() =>
                                setChildRowToDelete({ requirementId: key, formId: form.id, rowId: subRow.id })
                              }
                            >
                              <MenuRowLabel icon={Trash2} label={t("delete")} tone="danger" />
                            </CustomMenu.MenuItem>
                          </CustomMenu>
                        ) : null}
                      </div>
                    ) : null}
                  </td>
                );

                return [handleCell, ...childCells, gutterCell];
              })}

              {isFirstRow &&
                visibleExtraColumns.map((col) => {
                  const pin = pinning.getColumnPinState(col.key);
                  return (
                    <td
                      key={col.key}
                      rowSpan={totalRows}
                      className={cn(
                        "truncate",
                        REQUIREMENT_GRID_BODY_CELL_CLASS,
                        groupCellClass,
                        getPinnedBodyClass(pin, { tone: pinnedRowTone })
                      )}
                      style={getPinnedCellStyle(pin)}
                    >
                      <CustomerRequirementExtraGridCell columnKey={col.key} row={requirement} />
                    </td>
                  );
                })}
            </tr>
          );
        })}
      </tbody>
    );
  };

  return (
    <div className="relative flex flex-1 flex-col overflow-hidden">
      <div ref={setMenuPortalEl} className="requirement-grid-menu-portal" />
      {toolbarPortalEl ? createPortal(toolbar, toolbarPortalEl) : <div className="px-4 py-2">{toolbar}</div>}

      <div
        ref={setScrollContainer}
        className="horizontal-scrollbar vertical-scrollbar scrollbar-lg min-h-0 min-w-0 flex-1 overflow-auto bg-surface-1"
      >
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
          <table className={REQUIREMENT_GRID_TABLE_CLASS} style={{ width: tableWidth }}>
            <colgroup>
              {showFallbackLeadingColumn && <col style={{ width: fallbackLeadingWidth }} />}
              {showCodeColumn && <col style={{ width: codeWidth }} />}
              {showModuleColumn && <col style={{ width: moduleWidth }} />}
              {showTitleColumn && <col style={{ width: titleColumnWidth }} />}
              {orderedColumns.flatMap((descriptor) => {
                if (descriptor.kind === "builtin") {
                  const colKey = descriptor.entry.key;
                  return [<col key={colKey} style={{ width: getWidth(colKey, descriptor.entry.column.defaultWidth) }} />];
                }
                const field = descriptor.field;
                return field.field_type !== "form" || !field.children.length
                  ? [<col key={field.id} style={{ width: getWidth(field.id, REQUIREMENT_GRID_COLUMN_WIDTH) }} />]
                  : [
                      ...(showActionGutter
                        ? [<col key={`${field.id}-row-number`} style={{ width: FORM_ROW_NUMBER_COLUMN_WIDTH }} />]
                        : []),
                      ...field.children.map((child) => (
                        <col key={child.id} style={{ width: getWidth(child.id, REQUIREMENT_GRID_COLUMN_WIDTH) }} />
                      )),
                      ...(showActionGutter
                        ? [<col key={`${field.id}-gutter`} style={{ width: FORM_GUTTER_COLUMN_WIDTH }} />]
                        : []),
                    ];
              })}
              {visibleExtraColumns.map((col) => (
                <col key={col.key} style={{ width: getWidth(col.key, col.width) }} />
              ))}
            </colgroup>

            <RequirementGridHeader
              rootFields={visibleRootFields}
              showActionGutter={showActionGutter}
              showFormRowNumber={showActionGutter}
              pinning={pinning}
              onFieldResize={(fieldId, event) => startResize(fieldId, columnSnapshot, event)}
              leadingHeaders={(() => {
                const headerSelectCheckbox = (
                  <RequirementGridHoverSelect
                    checked={allSelected}
                    indeterminate={!allSelected && selectedOnPage.length > 0}
                    disabled={!rows.length}
                    onChange={toggleAll}
                    ariaLabel="全选本页"
                    hoverGroup="header"
                    forceVisible
                  />
                );
                return [
                  ...(showFallbackLeadingColumn
                    ? [
                        {
                          key: "fallback-leading",
                          pinId: "fallback",
                          className: leadingHeaderClassName,
                          style: widthStyle(fallbackLeadingWidth),
                          content: (
                            <>
                              <div className="flex h-full w-full min-w-0 items-center" />
                              {selectHost === "fallback" && headerSelectCheckbox}
                            </>
                          ),
                        },
                      ]
                    : []),
                  ...(showCodeColumn
                    ? [
                        {
                          key: "code",
                          pinId: "code",
                          className: leadingHeaderClassName,
                          style: widthStyle(codeWidth),
                          onResize: (event: ReactMouseEvent<HTMLDivElement>) => startResize("code", columnSnapshot, event),
                          content: (
                            <>
                              <div
                                className={cn(
                                  "flex h-full w-full min-w-0 items-center gap-1.5",
                                  selectHost === "code" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : "px-page-x"
                                )}
                              >
                                <RequirementGridHeaderLabel icon={Hash} label="编号" />
                              </div>
                              {selectHost === "code" && headerSelectCheckbox}
                            </>
                          ),
                        },
                      ]
                    : []),
                  ...(showModuleColumn
                    ? [
                        {
                          key: "module",
                          pinId: "module",
                          className: leadingHeaderClassName,
                          style: widthStyle(moduleWidth),
                          onResize: (event: ReactMouseEvent<HTMLDivElement>) => startResize("module", columnSnapshot, event),
                          content: (
                            <>
                              <div
                                className={cn(
                                  "flex h-full w-full min-w-0 items-center gap-1.5",
                                  selectHost === "module" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : "px-page-x"
                                )}
                              >
                                <RequirementGridHeaderLabel icon={FolderOpenDot} label="模块" />
                              </div>
                              {selectHost === "module" && headerSelectCheckbox}
                            </>
                          ),
                        },
                      ]
                    : []),
                  ...(showTitleColumn
                    ? [
                        {
                          key: "title",
                          pinId: "title",
                          className: leadingHeaderClassName,
                          style: widthStyle(titleColumnWidth),
                          onResize: (event: ReactMouseEvent<HTMLDivElement>) => startResize("title", columnSnapshot, event),
                          content: (
                            <>
                              <div
                                className={cn(
                                  "flex h-full w-full min-w-0 items-center gap-1.5",
                                  selectHost === "title" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : "px-page-x"
                                )}
                              >
                                <RequirementGridHeaderLabel icon={Type} label="标题" />
                              </div>
                              {selectHost === "title" && headerSelectCheckbox}
                            </>
                          ),
                        },
                      ]
                    : []),
                ];
              })()}
              orderedColumns={orderedColumns.map((descriptor) =>
                descriptor.kind === "builtin"
                  ? {
                      kind: "builtin" as const,
                      header: {
                        key: descriptor.entry.key,
                        content: (
                          <RequirementGridHeaderLabel
                            icon={descriptor.entry.column.icon}
                            label={descriptor.entry.column.label}
                          />
                        ),
                        onResize: (event: ReactMouseEvent<HTMLDivElement>) =>
                          startResize(descriptor.entry.key, columnSnapshot, event),
                      },
                    }
                  : descriptor
              )}
              extraHeaders={visibleExtraColumns.map((col) => ({
                key: col.key,
                className: REQUIREMENT_GRID_HEADER_CELL_CLASS,
                content: (
                  <RequirementGridHeaderLabel
                    icon={EXTRA_COLUMN_ICONS[col.key] ?? UserRound}
                    label={col.label}
                  />
                ),
                onResize: (event: ReactMouseEvent<HTMLDivElement>) => startResize(col.key, columnSnapshot, event),
              }))}
            />

            {progressiveRows.map(renderRequirementBody)}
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

      <AlertModalCore
        isOpen={Boolean(childRowToDelete)}
        handleClose={() => setChildRowToDelete(null)}
        handleSubmit={confirmDeleteFormRow}
        title={t("requirement_grid.data.delete_child_title")}
        content={t("requirement_grid.data.delete_child_description")}
        primaryButtonText={{ loading: t("deleting"), default: t("delete") }}
        secondaryButtonText={t("cancel")}
      />
    </div>
  );
};
