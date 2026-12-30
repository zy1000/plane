/**
 * 项目需求网格。「全部」视图：需求内容只读，唯一能写的是需求级交付状态（RequirementStatusCell
 * 下拉，与关联/解除共用 canManage）。选中某个需求类型时表格换成该类型的字段视图，格子直接改
 * （见 project-requirement-type-table.tsx）；工具栏、勾选解除、空态与分页仍归这里。
 *
 * 没有复用 components/requirements/requirement-grid.tsx —— 那个网格是「一个需求类型
 * 一张表」的可编辑录入界面，整套暂存/批量保存/乐观锁机制在项目侧全无用武之地。
 *
 * 表格骨架与量化常量取自 requirement-grid-shared，与另外两个需求网格共用一套：
 * 编号 / 标题列依次左固定，标题列吃掉容器剩余宽度、其余列定宽、行高 44px。
 * 勾选叠在首列上，不占独立格子，悬停才显形。
 *
 * 列不再全铺：默认 9 列（约 1152px 固定宽），其余靠「显示」勾回，偏好按项目存
 * localStorage。见 project-requirements-columns.ts。
 */
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader as LoaderIcon, Maximize2, Unlink } from "lucide-react";
import { useOutsideClickDetector } from "@plane/hooks";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { IconButton } from "@plane/propel/icon-button";
import { CloseIcon, SearchIcon } from "@plane/propel/icons";
import type {
  TProjectRequirement,
  TRequirementBatchSavePayload,
  TRequirementBatchSaveResponse,
  TRequirementFilter,
  TRequirementItemStatus,
  TRequirementTypeSchema,
} from "@plane/types";
import { Loader } from "@plane/ui";
import { cn } from "@plane/utils";
import { BulkOperationsBar } from "@/components/common/bulk-operations-bar";
import { HoverEditableCell } from "@/components/common/hover-editable-cell";
import { expandFieldsForDisplay, isParsedActionsColumn } from "@/components/requirements/parsed-attachment";
import { handleTableRowClick } from "@/helpers/table-interaction";
import { FiltersDropdown } from "@/components/issues/issue-layouts/filters";
import { RequirementApprovalCell } from "@/components/products/requirements/approval/requirement-approval-cell";
import { ProductChip } from "@/components/products/product-chip";
import { RequirementClarificationCountCell } from "@/components/requirement-clarifications";
import { canEditRequirementContent, isRequirementClosed, RequirementStatusCell } from "@/components/requirements";
import { BuiltinCellValue, REQUIREMENT_BUILTIN_COLUMNS } from "@/components/requirements/requirement-builtin-fields";
import { resolveBuiltinColumns } from "@/components/requirements/requirement-builtin-layout";
import { RequirementDisplayProperties } from "@/components/requirements/requirement-display-properties";
import {
  RequirementColumnHeaderMenu,
  type TRequirementSort,
} from "@/components/requirements/requirement-column-header-menu";
import { RequirementGridPagination } from "@/components/requirements/requirement-grid-pagination";
import {
  useRequirementColumnPinning,
  type TPinningLeafColumn,
} from "@/components/requirements/use-requirement-column-pinning";
import {
  getCurrentPageOffset,
  getPinnedBodyClass,
  getPinnedCellStyle,
  getPinnedHeaderClass,
  type TPinnedBodyTone,
  getRequirementColumnWidth,
  REQUIREMENT_GRID_COLUMN_WIDTH,
  REQUIREMENT_GRID_FALLBACK_LEADING_WIDTH,
  REQUIREMENT_GRID_ROW_CLASS,
  REQUIREMENT_GRID_ROW_SELECTED_CLASS,
  REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS,
  REQUIREMENT_GRID_TABLE_CLASS,
  REQUIREMENT_LIST_BODY_CELL_CLASS,
  REQUIREMENT_LIST_BODY_CELL_FLUSH_CLASS,
  REQUIREMENT_LIST_HEADER_CELL_CLASS,
  REQUIREMENT_LIST_HEADER_CELL_FLUSH_CLASS,
  RequirementGridColumnResizer,
  RequirementGridHoverSelect,
  resolveRequirementTitleColumnWidth,
  useRequirementGridColumnResize,
  useRequirementGridScrollContainer,
} from "@/components/requirements/requirement-grid-shared";
import { RequirementListHeaderLabel } from "@/components/requirements/requirement-list-cells";
import {
  RequirementInlineAssigneeCell,
  RequirementInlineDateCell,
  RequirementInlineDescriptionCell,
  RequirementInlineModuleCell,
  RequirementInlinePriorityCell,
  RequirementInlineTitleCell,
  type TRequirementContentPatch,
  type TRequirementPlanningPatch,
} from "@/components/requirements/requirement-planning-inline-cells";
import { ProjectRequirementDisplayProperties } from "./project-requirement-display-properties";
import {
  PROJECT_REQUIREMENT_ACTION_COLUMN_LABEL,
  PROJECT_REQUIREMENT_ACTION_COLUMN_WIDTH,
  PROJECT_REQUIREMENT_ACTION_HEADER_CLASS,
  ProjectRequirementActionCell,
} from "./project-requirement-action-column";
import { ProjectRequirementTypeTable } from "./project-requirement-type-table";
import {
  useProjectRequirementTypeColumnLayout,
  useProjectRequirementTypeColumns,
} from "./use-project-requirement-type-columns";
import {
  COLUMN_LABEL_KEYS,
  TOGGLEABLE_COLUMNS,
  type TProjectRequirementColumnKey,
} from "./project-requirements-columns";

type TProps = {
  workspaceSlug: string;
  projectId: string;
  requirementTypes: TRequirementTypeSchema[];
  requirements: TProjectRequirement[];
  totalCount: number;
  perPage: number;
  nextCursor?: string;
  prevCursor?: string;
  nextPageResults?: boolean;
  prevPageResults?: boolean;
  isLoading: boolean;
  isMutating: boolean;
  error: string | null;
  onRetry: () => void;
  /** 有 project.requirement_link.manage 才能关联/解除关联 */
  canManage: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  onCursorChange: (value: string | undefined) => void;
  onPerPageChange: (value: number) => void;
  sort?: TRequirementSort;
  onSortChange?: (value: TRequirementSort) => void;
  onOpenDetail: (requirementId: string) => void;
  onLink: () => void;
  /** 「提研发需求」：建在所选产品下，产品和需求一并关联进本项目。不传就不出这个按钮（个人页只读复用） */
  onCreate?: () => void;
  onUnlink: (requirementIds: string[]) => void;
  /** 单行或批量发起需求澄清（转为 Q&A）；有创建权限时传 */
  onClarify?: (requirements: TProjectRequirement[]) => void;
  /** 改需求级交付状态。与关联/解除共用 canManage，不单设权限 key；不传则状态列恒只读 */
  onStatusChange?: (requirementId: string, status: TRequirementItemStatus) => void;
  /** 总览表行内改排期列（优先级 / 负责人 / 起止日期）；仅对 editableProductIds 内且未锁定/未关闭的行生效 */
  onUpdatePlanning?: (requirement: TProjectRequirement, patch: TRequirementPlanningPatch) => Promise<void>;
  /** 总览表行内改标题 / 描述（走产品单条 PATCH）；仅对 editableProductIds 内且未锁定/未关闭的行生效 */
  onUpdateContent?: (requirement: TProjectRequirement, patch: TRequirementContentPatch) => Promise<void>;
  /** 总览表行内改模块（走产品 set-module 旁路端点）；仅对 editableProductIds 内且非引用行生效 */
  onModuleChange?: (
    requirement: TProjectRequirement,
    moduleId: string | null,
    moduleName: string | null
  ) => Promise<void>;
  /** 与筛选行共用容器：换筛选/换页时右上角那排控件不该跟着卸载重建 */
  toolbarPortalEl?: HTMLElement | null;
  /** 插在搜索后面、其余操作前面，例如过滤按钮 */
  toolbarAfterSearch?: ReactNode;
  /** 本项目到底有没有关联过需求（取自分面总数，不随筛选变化） */
  hasAnyLinked: boolean;
  /** 当前生效的分面筛选数量。用来区分「没关联」和「筛没了」 */
  activeFilterCount: number;
  onClearFilters: () => void;
  /** 列显隐由页面持有：视图页签要把它和筛选一起记住 */
  hiddenColumns: TProjectRequirementColumnKey[];
  onToggleColumn: (key: TProjectRequirementColumnKey) => void;
  /** 「全部」视图的左侧固定列偏好（默认空数组 = 不固定） */
  pinnedIds?: string[];
  onPinnedIdsChange?: (columnIds: string[]) => void;
  /** 选中的需求类型：传了就换成该类型的字段视图 */
  activeRequirementType?: TRequirementTypeSchema | null;
  /** 类型视图下的自定义字段 / 子表列筛选条件，用于按命中的子行裁剪展示 */
  customFilters?: TRequirementFilter[];
  /** 类型视图里「所属产品」列只在跨产品浏览时出现 */
  showProductColumn?: boolean;
  /** 当前用户能改需求内容的产品；不在里面的行只读 */
  editableProductIds?: Set<string>;
  /** 类型视图存一行：打这一行所属产品的 bulk-save。不传则类型视图整表只读 */
  onSaveRow?: (productId: string, payload: TRequirementBatchSavePayload) => Promise<TRequirementBatchSaveResponse>;
};

const EMPTY_PRODUCT_IDS = new Set<string>();
/** 没给保存入口（如个人页只读复用）时类型视图整表只读，这个兜底永远不会被调到 */
const rejectSaveRow = () => Promise.reject({ error: "Read only." });

export const ProjectRequirementsGrid = (props: TProps) => {
  const {
    workspaceSlug,
    projectId,
    requirementTypes,
    requirements,
    totalCount,
    perPage,
    nextCursor,
    prevCursor,
    nextPageResults,
    prevPageResults,
    isLoading,
    isMutating,
    error,
    onRetry,
    canManage,
    search,
    onSearchChange,
    onCursorChange,
    onPerPageChange,
    sort,
    onSortChange,
    onOpenDetail,
    onLink,
    onCreate,
    onUnlink,
    onClarify,
    onStatusChange,
    onUpdatePlanning,
    onUpdateContent,
    onModuleChange,
    toolbarPortalEl,
    toolbarAfterSearch,
    hasAnyLinked,
    activeFilterCount,
    onClearFilters,
    hiddenColumns,
    onToggleColumn,
    pinnedIds = [],
    onPinnedIdsChange,
    activeRequirementType = null,
    customFilters,
    showProductColumn = true,
    editableProductIds = EMPTY_PRODUCT_IDS,
    onSaveRow,
  } = props;
  const { t } = useTranslation();
  const typeColumns = useProjectRequirementTypeColumns(workspaceSlug, projectId, activeRequirementType?.id ?? null);
  /** 类型视图子表单行菜单的 portal 宿主，挂在滚动容器外 */
  const [menuPortalEl, setMenuPortalEl] = useState<HTMLDivElement | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  /** 整块骨架屏只给进页首次加载；之后切类型 / 筛选 / 翻页都留着当前内容等新数据 */
  const [hasLoadedOnce, setHasLoadedOnce] = useState(!isLoading);
  useEffect(() => {
    if (!isLoading) setHasLoadedOnce(true);
  }, [isLoading]);
  const [searchInput, setSearchInput] = useState(search);
  const [isSearchOpen, setIsSearchOpen] = useState(() => search.trim().length > 0);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // --- 列显隐（状态在页面，见 useProjectRequirementColumns）-----------------
  const isVisible = useCallback((key: TProjectRequirementColumnKey) => !hiddenColumns.includes(key), [hiddenColumns]);
  const isDisplayIdVisible = isVisible("display_id");
  // 模块与编号一样特殊：可见时紧跟编号钉在左侧，不进「标题之后」的普通列序
  const isModuleVisible = isVisible("module");
  const isTitleVisible = isVisible("title");
  const showFallbackLeadingColumn = !isDisplayIdVisible && !isModuleVisible && !isTitleVisible;
  const propertyColumns = useMemo(
    () =>
      TOGGLEABLE_COLUMNS.filter(
        (key) =>
          key !== "display_id" &&
          key !== "module" &&
          key !== "title" &&
          (showProductColumn || key !== "product") &&
          isVisible(key)
      ),
    [isVisible, showProductColumn]
  );
  const builtinByKey = useMemo(
    () => Object.fromEntries(REQUIREMENT_BUILTIN_COLUMNS.map((column) => [column.key, column])),
    []
  );
  const columnLabel = useCallback(
    (key: TProjectRequirementColumnKey) => {
      const own = COLUMN_LABEL_KEYS[key];
      if (own) return t(own);
      const builtin = builtinByKey[key];
      return builtin ? t(builtin.labelKey) : key;
    },
    [builtinByKey, t]
  );

  /** 类型视图「显示」里的列：全部字段均可隐藏（至少保留一列） */
  const typeDisplayColumns = useMemo(() => {
    if (!activeRequirementType) return [];
    return [
      { id: "display_id", name: t("requirements.identifier.column") },
      { id: "module", name: t("requirement_modules.column") },
      { id: "title", name: t("requirement_fields.builtin.title") },
      ...(showProductColumn ? [{ id: "product", name: columnLabel("product") }] : []),
      ...resolveBuiltinColumns("product", activeRequirementType.builtin_fields).map((entry) => ({
        id: entry.key,
        name: t(entry.column.labelKey),
      })),
      ...expandFieldsForDisplay(activeRequirementType.fields.filter((field) => field.is_active)).flatMap((field) =>
          field.field_type === "form"
            ? [
                { id: field.id, name: field.name },
                ...field.children
                  .filter((child) => child.is_active && !isParsedActionsColumn(child))
                  .map((child) => ({ id: child.id, name: `${field.name} / ${child.name}`, parentId: field.id })),
              ]
            : [{ id: field.id, name: field.name }]
        ),
      { id: "issues", name: columnLabel("issues") },
      { id: "clarifications", name: columnLabel("clarifications") },
      { id: "approval", name: columnLabel("approval") },
    ];
  }, [activeRequirementType, columnLabel, showProductColumn, t]);

  // --- 搜索 -----------------------------------------------------------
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
      const trimmedQuery = searchInput.trim();
      setSearchInput(trimmedQuery);
      if (searchTimer.current) clearTimeout(searchTimer.current);
      onSearchChange(trimmedQuery);
      return;
    }
    if (event.key === "Escape") {
      if (searchInput.trim() !== "") clearSearch();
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

  // 换页/换筛选后选区里的 id 可能已经不在本页了，留着会让「解除关联 N 条」数不对
  useEffect(() => {
    const visible = new Set(requirements.map((requirement) => requirement.id));
    setSelectedIds((current) => current.filter((id) => visible.has(id)));
  }, [requirements]);

  const requirementTypeNames = useMemo(
    () => Object.fromEntries(requirementTypes.map((requirementType) => [requirementType.id, requirementType.name])),
    [requirementTypes]
  );

  const titleColumn = builtinByKey["title"];
  const { setScrollContainer, containerWidth } = useRequirementGridScrollContainer();
  const { getWidth, startResize } = useRequirementGridColumnResize();

  /** 每列的默认宽度：内置列各有自己的宽度定义，本页特有列按需定宽 */
  const defaultColumnWidth = useCallback(
    (key: TProjectRequirementColumnKey) => {
      if (key === "clarifications") return 104;
      return builtinByKey[key] ? getRequirementColumnWidth(key) : REQUIREMENT_GRID_COLUMN_WIDTH;
    },
    [builtinByKey]
  );
  const defaultPropertyColumnsWidth = propertyColumns.reduce((total, key) => total + defaultColumnWidth(key), 0);
  const defaultDisplayIdWidth = isDisplayIdVisible ? defaultColumnWidth("display_id") : 0;
  const defaultModuleWidth = isModuleVisible ? defaultColumnWidth("module") : 0;
  const fallbackLeadingWidth = showFallbackLeadingColumn ? REQUIREMENT_GRID_FALLBACK_LEADING_WIDTH : 0;
  const showActionColumn = canManage || Boolean(onClarify);
  const showSelectColumn = showActionColumn;
  /** 行尾「操作」列（发起澄清 / 解除关联），与勾选同门控 */
  const actionColumnWidth = showActionColumn ? PROJECT_REQUIREMENT_ACTION_COLUMN_WIDTH : 0;
  const leadingActionHost: "display_id" | "module" | "title" | "fallback" = isDisplayIdVisible
    ? "display_id"
    : isModuleVisible
      ? "module"
      : isTitleVisible
        ? "title"
        : "fallback";
  const selectHost = showSelectColumn ? leadingActionHost : null;
  const defaultTitleColumnWidth = resolveRequirementTitleColumnWidth(
    containerWidth,
    fallbackLeadingWidth + defaultPropertyColumnsWidth + defaultDisplayIdWidth + defaultModuleWidth + actionColumnWidth
  );
  const columnSnapshot = useMemo(() => {
    const snapshot: Record<string, number> = {};
    if (isTitleVisible) snapshot.title = defaultTitleColumnWidth;
    if (isDisplayIdVisible) snapshot.display_id = defaultDisplayIdWidth;
    if (isModuleVisible) snapshot.module = defaultModuleWidth;
    propertyColumns.forEach((key) => {
      snapshot[key] = defaultColumnWidth(key);
    });
    return snapshot;
  }, [
    defaultColumnWidth,
    defaultDisplayIdWidth,
    defaultModuleWidth,
    defaultTitleColumnWidth,
    isDisplayIdVisible,
    isModuleVisible,
    isTitleVisible,
    propertyColumns,
  ]);
  const displayIdWidth = isDisplayIdVisible ? getWidth("display_id", defaultDisplayIdWidth) : 0;
  const moduleWidth = isModuleVisible ? getWidth("module", defaultModuleWidth) : 0;
  const titleColumnWidth = isTitleVisible ? getWidth("title", defaultTitleColumnWidth) : 0;
  const propertyColumnsWidth = propertyColumns.reduce(
    (total, key) => total + getWidth(key, defaultColumnWidth(key)),
    0
  );
  const tableWidth =
    fallbackLeadingWidth + displayIdWidth + moduleWidth + titleColumnWidth + propertyColumnsWidth + actionColumnWidth;

  const allViewLeafColumns = useMemo<TPinningLeafColumn[]>(() => {
    const cols: TPinningLeafColumn[] = [];
    if (showFallbackLeadingColumn) cols.push({ id: "fallback", width: fallbackLeadingWidth, pinnable: false });
    if (isDisplayIdVisible) cols.push({ id: "display_id", label: columnLabel("display_id"), width: displayIdWidth });
    if (isModuleVisible) cols.push({ id: "module", label: columnLabel("module"), width: moduleWidth });
    if (isTitleVisible) {
      cols.push({
        id: "title",
        label: t(titleColumn?.labelKey ?? "requirement_fields.builtin.title"),
        width: titleColumnWidth,
      });
    }
    propertyColumns.forEach((key) => {
      cols.push({
        id: key,
        label: columnLabel(key),
        width: getWidth(key, defaultColumnWidth(key)),
      });
    });
    if (showActionColumn) cols.push({ id: "actions", width: actionColumnWidth, pinnable: false });
    return cols;
  }, [
    actionColumnWidth,
    columnLabel,
    defaultColumnWidth,
    displayIdWidth,
    fallbackLeadingWidth,
    getWidth,
    isDisplayIdVisible,
    isModuleVisible,
    isTitleVisible,
    moduleWidth,
    propertyColumns,
    showActionColumn,
    showFallbackLeadingColumn,
    t,
    titleColumn?.labelKey,
    titleColumnWidth,
  ]);

  const handleAllPinnedChange = useCallback(
    (columnIds: string[]) => {
      onPinnedIdsChange?.(columnIds);
    },
    [onPinnedIdsChange]
  );

  const allPinning = useRequirementColumnPinning({
    leafColumns: allViewLeafColumns,
    pinnedIds,
    onPinnedIdsChange: handleAllPinnedChange,
    containerWidth,
  });

  const effectiveEditableProductIds = onSaveRow ? editableProductIds : EMPTY_PRODUCT_IDS;
  const typeColumnLayout = useProjectRequirementTypeColumnLayout({
    requirementType: activeRequirementType,
    requirements,
    hiddenIds: typeColumns.hiddenIds,
    pinnedIds: typeColumns.pinnedIds,
    onPinnedIdsChange: typeColumns.setPinnedIds,
    containerWidth,
    showProductColumn,
    showActionColumn,
    editableProductIds: effectiveEditableProductIds,
  });

  // 若用户隐藏了正在排序的列（或选中单产品后自动隐藏「所属产品」列），自动清除排序
  useEffect(() => {
    if (!sort || !onSortChange) return;
    const activePinning = activeRequirementType ? typeColumnLayout.pinning : allPinning;
    if (!activePinning.pinnableOptions.length) return;
    const isSortColVisible = activePinning.pinnableOptions.some((option) => option.id === sort.field);
    if (!isSortColVisible) onSortChange(null);
  }, [activeRequirementType, allPinning, onSortChange, sort, typeColumnLayout.pinning]);

  /**
   * 父项标题只从**本页已有的行**里解析，不额外发请求。
   *
   * 产品页可以用 useRequirementTitles 去补跨页的父项，那里一个网格只服务一个产品；
   * 项目页的行可以横跨多个产品，补齐要按产品分组发 N 次请求，而父项对交付跟踪并不
   * 是关键信息。解析不出来时 BuiltinCellValue 会显示占位文案，绝不会把 UUID 甩出来。
   */
  const titleById = useMemo(
    () => new Map(requirements.map((requirement) => [requirement.id, requirement.title])),
    [requirements]
  );
  const resolveParentTitle = useCallback((parentId: string) => titleById.get(parentId), [titleById]);

  const currentPageOffset = getCurrentPageOffset(prevCursor, nextCursor, prevPageResults, nextPageResults);
  const visibleIds = requirements.map((requirement) => requirement.id);
  const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));

  const toggleAll = () => setSelectedIds(allSelected ? [] : visibleIds);
  const toggleOne = (id: string) =>
    setSelectedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));

  const renderHoverSelect = ({
    checked,
    hoverGroup,
    indeterminate,
    onChange,
  }: {
    checked: boolean;
    hoverGroup: "header" | "requirement";
    indeterminate?: boolean;
    onChange: () => void;
  }) => (
    <RequirementGridHoverSelect
      checked={checked}
      indeterminate={indeterminate}
      disabled={hoverGroup === "header" && !visibleIds.length}
      onChange={onChange}
      ariaLabel={t("requirement_grid.data.select_row")}
      hoverGroup={hoverGroup}
      // 常显：解除关联靠勾选，悬停才出现的话根本找不到
      forceVisible
    />
  );

  // --- 单元格 ---------------------------------------------------------
  const renderCell = (key: TProjectRequirementColumnKey, requirement: TProjectRequirement) => {
    switch (key) {
      case "display_id":
        return requirement.display_id ? (
          <span className="min-w-0 flex-1 truncate text-left font-mono text-[12.5px] font-medium text-tertiary">
            {requirement.display_id}
          </span>
        ) : (
          <span className="text-placeholder">—</span>
        );
      case "module": {
        const canEditModule = Boolean(
          onModuleChange && requirement.product_id && editableProductIds.has(requirement.product_id) && !requirement.is_reference
        );
        return (
          <RequirementInlineModuleCell
            workspaceSlug={workspaceSlug}
            productId={requirement.product_id ?? undefined}
            moduleId={requirement.module_id}
            moduleName={requirement.module_name}
            canEdit={canEditModule}
            className={selectHost === "module" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : "px-page-x"}
            onChange={
              onModuleChange
                ? (moduleId, moduleName) => onModuleChange(requirement, moduleId, moduleName)
                : undefined
            }
          />
        );
      }
      case "product":
        return requirement.product_id ? (
          <ProductChip
            identifier={requirement.product_identifier}
            name={requirement.product_name}
            href={`/${workspaceSlug}/products/${requirement.product_id}/requirements`}
            hideIcon
          />
        ) : (
          <span className="text-placeholder">—</span>
        );
      case "issues": {
        /*
         * 关联工作项完成率，与需求状态是两根轴（状态人工维护，不从这里派生）。
         * 口径：分母去掉已取消（cancelled 既不算没做也不算做完）。
         * 全部被取消时分母为 0，百分比无意义，退回占位符。
         */
        if (!requirement.issue_count) return <span className="text-placeholder">—</span>;
        const effectiveCount = requirement.issue_count - requirement.cancelled_issue_count;
        const percent =
          effectiveCount > 0 ? `${Math.round((requirement.completed_issue_count / effectiveCount) * 100)}%` : "—";
        return (
          <span className="text-12 text-secondary">
            {requirement.completed_issue_count}/{effectiveCount} · {percent}
          </span>
        );
      }
      case "clarifications":
        return <RequirementClarificationCountCell count={requirement.clarification_count} />;
      case "approval":
        return (
          <RequirementApprovalCell
            requirement={requirement}
            changeRequestHref={
              requirement.pending_change_request_id && requirement.product_id
                ? `/${workspaceSlug}/products/${requirement.product_id}/requirements?tab=changes&cr=${requirement.pending_change_request_id}`
                : undefined
            }
          />
        );
      case "requirement_type":
        return (
          <span className="inline-flex max-w-full items-center rounded-md bg-layer-2 px-2 py-0.5 text-12 text-secondary">
            <span className="truncate">{requirementTypeNames[requirement.requirement_type_id] ?? "—"}</span>
          </span>
        );
      case "status": {
        const canEditStatus = Boolean(canManage && onStatusChange);
        return (
          <HoverEditableCell canEdit={canEditStatus} className="px-page-x">
            {({ closeEditing }) => (
              <RequirementStatusCell
                status={requirement.status}
                pillDot
                className="h-[22px] rounded-md px-2"
                onClose={closeEditing}
                onChange={canEditStatus && onStatusChange ? (next) => onStatusChange(requirement.id, next) : undefined}
              />
            )}
          </HoverEditableCell>
        );
      }
      case "priority": {
        const canEditPlanning = canEditRequirementContent(
          requirement,
          Boolean(onUpdatePlanning && requirement.product_id && editableProductIds.has(requirement.product_id))
        );
        return (
          <RequirementInlinePriorityCell
            priority={requirement.priority}
            canEdit={canEditPlanning}
            onChange={onUpdatePlanning ? (priority) => onUpdatePlanning(requirement, { priority }) : undefined}
          />
        );
      }
      case "assignee_id": {
        const canEditPlanning = canEditRequirementContent(
          requirement,
          Boolean(onUpdatePlanning && requirement.product_id && editableProductIds.has(requirement.product_id))
        );
        return (
          <RequirementInlineAssigneeCell
            assigneeId={requirement.assignee_id}
            canEdit={canEditPlanning}
            onChange={onUpdatePlanning ? (assignee_id) => onUpdatePlanning(requirement, { assignee_id }) : undefined}
          />
        );
      }
      case "start_date":
      case "target_date": {
        const canEditPlanning = canEditRequirementContent(
          requirement,
          Boolean(onUpdatePlanning && requirement.product_id && editableProductIds.has(requirement.product_id))
        );
        return (
          <RequirementInlineDateCell
            columnKey={key}
            value={requirement[key]}
            startDate={requirement.start_date}
            targetDate={requirement.target_date}
            canEdit={canEditPlanning}
            onChange={onUpdatePlanning ? (nextDate) => onUpdatePlanning(requirement, { [key]: nextDate }) : undefined}
          />
        );
      }
      case "description_html": {
        const canEditDescription = canEditRequirementContent(
          requirement,
          Boolean(onUpdateContent && requirement.product_id && editableProductIds.has(requirement.product_id))
        );
        return (
          <RequirementInlineDescriptionCell
            workspaceSlug={workspaceSlug}
            entityId={requirement.product_id ?? projectId}
            requirementId={requirement.id}
            value={requirement.description_html}
            canEdit={canEditDescription}
            onSave={
              onUpdateContent
                ? (description_html) => onUpdateContent(requirement, { description_html })
                : undefined
            }
          />
        );
      }
      default:
        return <BuiltinCellValue columnKey={key} values={requirement} resolveParentTitle={resolveParentTitle} />;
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
            aria-label={t("search")}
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
            value={searchInput}
            onChange={(event) => scheduleSearch(event.target.value)}
            onKeyDown={handleSearchKeyDown}
          />
          {isSearchOpen && (
            <button type="button" className="grid place-items-center" onClick={clearSearch}>
              <CloseIcon className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>
      {toolbarAfterSearch}
      <FiltersDropdown title={t("common.display")} placement="bottom-end">
        {activeRequirementType ? (
          <div className="vertical-scrollbar relative scrollbar-sm h-full w-full overflow-hidden overflow-y-auto">
            <RequirementDisplayProperties
              columns={typeDisplayColumns}
              hiddenIds={typeColumns.hiddenIds}
              onToggle={typeColumns.toggleColumn}
              pinnableColumns={typeColumnLayout.pinning.pinnableOptions}
              pinnedIds={typeColumnLayout.pinning.activePinnedIds}
              onTogglePin={typeColumnLayout.pinning.togglePinColumn}
              onClearPinned={typeColumnLayout.pinning.clearPinnedColumns}
            />
          </div>
        ) : (
          <div className="vertical-scrollbar relative scrollbar-sm h-full w-full divide-y divide-subtle-1 overflow-hidden overflow-y-auto px-2.5">
            <div className="py-2">
              <ProjectRequirementDisplayProperties
                hiddenColumns={hiddenColumns}
                onToggle={onToggleColumn}
                showProductColumn={showProductColumn}
                pinnableColumns={allPinning.pinnableOptions}
                pinnedIds={allPinning.activePinnedIds}
                onTogglePin={onPinnedIdsChange ? allPinning.togglePinColumn : undefined}
                onClearPinned={onPinnedIdsChange ? allPinning.clearPinnedColumns : undefined}
              />
            </div>
          </div>
        )}
      </FiltersDropdown>
      {onCreate && (
        <Button variant="primary" size="lg" disabled={isMutating} onClick={onCreate}>
          {t("project_requirements.create")}
        </Button>
      )}
      {canManage && (
        <Button variant="secondary" size="lg" disabled={isMutating} onClick={onLink}>
          {t("project_requirements.link")}
        </Button>
      )}
    </div>
  );

  const isEmpty = requirements.length === 0;
  /**
   * 「一条都没关联」与「当前筛选没命中」是两件事，文案和 CTA 都不一样。
   * hasAnyLinked 用分面总数判断 —— 它不随筛选变化，正是为此存在。
   */
  const hasActiveFilter = Boolean(search.trim() || activeFilterCount);
  const isFilteredEmpty = isEmpty && (hasActiveFilter || hasAnyLinked);

  return (
    <div className="relative flex flex-1 flex-col overflow-hidden">
      <div ref={setMenuPortalEl} className="requirement-grid-menu-portal" />
      {toolbarPortalEl ? createPortal(toolbar, toolbarPortalEl) : <div className="px-4 py-2">{toolbar}</div>}

      <div
        ref={setScrollContainer}
        className="horizontal-scrollbar vertical-scrollbar scrollbar-lg min-h-0 min-w-0 flex-1 overflow-auto bg-surface-1"
      >
        {/*
          加载与报错只占表格区域，不能整个组件提前返回 —— 右上角的创建 / 关联按钮是从这里
          portal 出去的，提前返回会让它们跟着消失。
          没有行就不渲染表格：否则会看到一条空荡荡的表头横在那里，横滚时还会错位
        */}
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
                {t("retry")}
              </Button>
            </div>
          </div>
        ) : isEmpty ? (
          <div className="grid h-full place-items-center p-10 text-center">
            {/*
              两种空态语义完全不同，不能共用一段文案：
              1. 筛没了 —— 有需求，只是当前筛选/搜索没命中，该给的是「清除筛选」
              2. 一条研发需求都没有 —— 提一条新的，或从产品里关联已有的；产品会自动关联进本项目，
                 所以这里不再分「有没有关联产品」，也不再给「关联产品」。
                 创建 / 关联按钮右上角一直在，空态里不再重复放，只留标题和一句说明
            */}
            {isFilteredEmpty ? (
              <div className="max-w-md">
                <p className="text-14 font-medium text-primary">{t("project_requirements.filtered_empty.title")}</p>
                <p className="mt-1.5 text-13 leading-5 text-secondary">
                  {t("project_requirements.filtered_empty.description")}
                </p>
                {(activeFilterCount > 0 || search.trim()) && (
                  <Button variant="secondary" size="sm" className="mt-4" onClick={onClearFilters}>
                    {t("project_requirements.clear_filters")}
                  </Button>
                )}
              </div>
            ) : (
              <div className="max-w-md">
                <p className="text-14 font-medium text-primary">{t("project_requirements.empty.title")}</p>
                <p className="mt-1.5 text-13 leading-5 text-secondary">{t("project_requirements.empty.description")}</p>
              </div>
            )}
          </div>
        ) : activeRequirementType ? (
          <ProjectRequirementTypeTable
            key={activeRequirementType.id}
            workspaceSlug={workspaceSlug}
            menuPortalEl={menuPortalEl}
            requirementType={activeRequirementType}
            requirements={requirements}
            filters={customFilters}
            columnLayout={typeColumnLayout}
            canManage={canManage}
            selectedIds={selectedIds}
            onToggleOne={toggleOne}
            onToggleAll={toggleAll}
            isMutating={isMutating}
            onUnlink={(requirementId) => onUnlink([requirementId])}
            onClarify={onClarify ? (req) => onClarify([req]) : undefined}
            editableProductIds={effectiveEditableProductIds}
            onSaveRow={onSaveRow ?? rejectSaveRow}
            onOpenDetail={onOpenDetail}
            onStatusChange={onStatusChange}
            sort={sort}
            onSortChange={onSortChange}
          />
        ) : (
          <table className={REQUIREMENT_GRID_TABLE_CLASS} style={{ width: tableWidth }}>
            <colgroup>
              {showFallbackLeadingColumn && <col style={{ width: fallbackLeadingWidth }} />}
              {isDisplayIdVisible && <col style={{ width: displayIdWidth }} />}
              {isModuleVisible && <col style={{ width: moduleWidth }} />}
              {isTitleVisible && <col style={{ width: titleColumnWidth }} />}
              {propertyColumns.map((key) => (
                <col key={key} style={{ width: getWidth(key, defaultColumnWidth(key)) }} />
              ))}
              {showActionColumn && <col style={{ width: actionColumnWidth }} />}
            </colgroup>
            <thead className="sticky top-0 z-[12] text-13 font-medium">
              <tr>
                {showFallbackLeadingColumn && (() => {
                  const pin = allPinning.getColumnPinState("fallback");
                  return (
                    <th
                      className={cn(
                        "group/header relative",
                        REQUIREMENT_LIST_HEADER_CELL_FLUSH_CLASS,
                        getPinnedHeaderClass(pin)
                      )}
                      style={getPinnedCellStyle(pin, {
                        width: fallbackLeadingWidth,
                        minWidth: fallbackLeadingWidth,
                        maxWidth: fallbackLeadingWidth,
                      })}
                    >
                      <div className="flex h-full w-full min-w-0 items-center" />
                      {selectHost === "fallback" &&
                        renderHoverSelect({
                          checked: allSelected,
                          hoverGroup: "header",
                          indeterminate: !allSelected && selectedIds.length > 0,
                          onChange: toggleAll,
                        })}
                    </th>
                  );
                })()}
                {isDisplayIdVisible && (() => {
                  const pin = allPinning.getColumnPinState("display_id");
                  return (
                    <th
                      className={cn(
                        "group/header relative",
                        REQUIREMENT_LIST_HEADER_CELL_FLUSH_CLASS,
                        getPinnedHeaderClass(pin)
                      )}
                      style={getPinnedCellStyle(pin, {
                        width: displayIdWidth,
                        minWidth: displayIdWidth,
                        maxWidth: displayIdWidth,
                      })}
                    >
                      <RequirementColumnHeaderMenu
                        sortable
                        sortKey="display_id"
                        sort={sort}
                        onSortChange={onSortChange}
                        pin={pin}
                        onTogglePin={() => allPinning.togglePinColumn("display_id")}
                        flush={selectHost === "display_id"}
                        triggerClassName={
                          selectHost === "display_id" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : undefined
                        }
                        overlay={
                          selectHost === "display_id"
                            ? renderHoverSelect({
                                checked: allSelected,
                                hoverGroup: "header",
                                indeterminate: !allSelected && selectedIds.length > 0,
                                onChange: toggleAll,
                              })
                            : undefined
                        }
                      >
                        <RequirementListHeaderLabel label={columnLabel("display_id")} />
                      </RequirementColumnHeaderMenu>
                      <RequirementGridColumnResizer
                        onMouseDown={(event) => startResize("display_id", columnSnapshot, event)}
                      />
                    </th>
                  );
                })()}
                {isModuleVisible && (() => {
                  const pin = allPinning.getColumnPinState("module");
                  return (
                    <th
                      className={cn(
                        "group/header relative",
                        REQUIREMENT_LIST_HEADER_CELL_FLUSH_CLASS,
                        getPinnedHeaderClass(pin)
                      )}
                      style={getPinnedCellStyle(pin, {
                        width: moduleWidth,
                        minWidth: moduleWidth,
                        maxWidth: moduleWidth,
                      })}
                    >
                      <RequirementColumnHeaderMenu
                        sortable
                        sortKey="module"
                        sort={sort}
                        onSortChange={onSortChange}
                        pin={pin}
                        onTogglePin={() => allPinning.togglePinColumn("module")}
                        flush={selectHost === "module"}
                        triggerClassName={
                          selectHost === "module" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : undefined
                        }
                        overlay={
                          selectHost === "module"
                            ? renderHoverSelect({
                                checked: allSelected,
                                hoverGroup: "header",
                                indeterminate: !allSelected && selectedIds.length > 0,
                                onChange: toggleAll,
                              })
                            : undefined
                        }
                      >
                        <RequirementListHeaderLabel label={columnLabel("module")} />
                      </RequirementColumnHeaderMenu>
                      <RequirementGridColumnResizer
                        onMouseDown={(event) => startResize("module", columnSnapshot, event)}
                      />
                    </th>
                  );
                })()}
                {isTitleVisible && (() => {
                  const pin = allPinning.getColumnPinState("title");
                  return (
                    <th
                      className={cn(
                        "group/header relative",
                        REQUIREMENT_LIST_HEADER_CELL_FLUSH_CLASS,
                        getPinnedHeaderClass(pin)
                      )}
                      style={getPinnedCellStyle(pin, {
                        width: titleColumnWidth,
                        minWidth: titleColumnWidth,
                        maxWidth: titleColumnWidth,
                      })}
                    >
                      <RequirementColumnHeaderMenu
                        sortable
                        sortKey="title"
                        sort={sort}
                        onSortChange={onSortChange}
                        pin={pin}
                        onTogglePin={() => allPinning.togglePinColumn("title")}
                        flush={selectHost === "title"}
                        triggerClassName={
                          selectHost === "title" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : undefined
                        }
                        overlay={
                          selectHost === "title"
                            ? renderHoverSelect({
                                checked: allSelected,
                                hoverGroup: "header",
                                indeterminate: !allSelected && selectedIds.length > 0,
                                onChange: toggleAll,
                              })
                            : undefined
                        }
                      >
                        <RequirementListHeaderLabel
                          label={t(titleColumn?.labelKey ?? "requirement_fields.builtin.title")}
                        />
                      </RequirementColumnHeaderMenu>
                      <RequirementGridColumnResizer
                        onMouseDown={(event) => startResize("title", columnSnapshot, event)}
                      />
                    </th>
                  );
                })()}
                {propertyColumns.map((key) => {
                  const pin = allPinning.getColumnPinState(key);
                  return (
                    <th
                      key={key}
                      className={cn(
                        "group/header relative",
                        REQUIREMENT_LIST_HEADER_CELL_FLUSH_CLASS,
                        getPinnedHeaderClass(pin)
                      )}
                      style={getPinnedCellStyle(pin)}
                    >
                      <RequirementColumnHeaderMenu
                        sortable={key !== "clarifications"}
                        sortKey={key}
                        sort={sort}
                        onSortChange={onSortChange}
                        pin={pin}
                        onTogglePin={() => allPinning.togglePinColumn(key)}
                      >
                        <RequirementListHeaderLabel label={columnLabel(key)} />
                      </RequirementColumnHeaderMenu>
                      <RequirementGridColumnResizer onMouseDown={(event) => startResize(key, columnSnapshot, event)} />
                    </th>
                  );
                })}
                {showActionColumn && (
                  <th
                    className={cn(REQUIREMENT_LIST_HEADER_CELL_CLASS, PROJECT_REQUIREMENT_ACTION_HEADER_CLASS)}
                    style={{ width: actionColumnWidth }}
                  >
                    <RequirementListHeaderLabel label={PROJECT_REQUIREMENT_ACTION_COLUMN_LABEL} />
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {requirements.map((requirement) => {
                const isSelected = selectedIds.includes(requirement.id);
                const pinnedRowTone: TPinnedBodyTone = isSelected ? "selected" : "default";
                return (
                  <tr
                    key={requirement.id}
                    onClick={(event) => handleTableRowClick(event, () => onOpenDetail(requirement.id))}
                    className={cn(
                      "group/requirement cursor-pointer",
                      REQUIREMENT_GRID_ROW_CLASS,
                      isSelected && REQUIREMENT_GRID_ROW_SELECTED_CLASS
                    )}
                  >
                    {showFallbackLeadingColumn && (() => {
                      const pin = allPinning.getColumnPinState("fallback");
                      return (
                        <td
                          className={cn(
                            "relative",
                            REQUIREMENT_LIST_BODY_CELL_FLUSH_CLASS,
                            getPinnedBodyClass(pin, { tone: pinnedRowTone })
                          )}
                          style={getPinnedCellStyle(pin, {
                            width: fallbackLeadingWidth,
                            minWidth: fallbackLeadingWidth,
                            maxWidth: fallbackLeadingWidth,
                          })}
                        >
                          <div
                            className={cn(
                              "flex h-full w-full min-w-0 items-center justify-end gap-1",
                              selectHost === "fallback" ? "pl-9 pr-1.5" : "px-2"
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => onOpenDetail(requirement.id)}
                              title={t("requirement_detail.open")}
                              className="grid size-6 shrink-0 place-items-center rounded text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
                            >
                              <Maximize2 className="size-3.5" />
                            </button>
                          </div>
                          {selectHost === "fallback" &&
                            renderHoverSelect({
                              checked: isSelected,
                              hoverGroup: "requirement",
                              onChange: () => toggleOne(requirement.id),
                            })}
                        </td>
                      );
                    })()}
                    {isDisplayIdVisible && (() => {
                      const pin = allPinning.getColumnPinState("display_id");
                      return (
                        <td
                          className={cn(
                            "relative",
                            REQUIREMENT_LIST_BODY_CELL_FLUSH_CLASS,
                            getPinnedBodyClass(pin, { tone: pinnedRowTone })
                          )}
                          style={getPinnedCellStyle(pin, {
                            width: displayIdWidth,
                            minWidth: displayIdWidth,
                            maxWidth: displayIdWidth,
                          })}
                        >
                          <div
                            className={cn(
                              "flex h-full w-full min-w-0 items-center gap-1.5",
                              selectHost === "display_id" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : "px-page-x"
                            )}
                          >
                            {renderCell("display_id", requirement)}
                          </div>
                          {selectHost === "display_id" &&
                            renderHoverSelect({
                              checked: isSelected,
                              hoverGroup: "requirement",
                              onChange: () => toggleOne(requirement.id),
                            })}
                        </td>
                      );
                    })()}
                    {isModuleVisible && (() => {
                      const pin = allPinning.getColumnPinState("module");
                      return (
                        <td
                          className={cn(
                            "relative",
                            REQUIREMENT_LIST_BODY_CELL_FLUSH_CLASS,
                            getPinnedBodyClass(pin, { tone: pinnedRowTone })
                          )}
                          style={getPinnedCellStyle(pin, {
                            width: moduleWidth,
                            minWidth: moduleWidth,
                            maxWidth: moduleWidth,
                          })}
                        >
                          <div className="flex h-full w-full min-w-0 items-center">
                            <div className="h-full min-w-0 flex-1">{renderCell("module", requirement)}</div>
                            {!isDisplayIdVisible && !isTitleVisible && (
                              <button
                                type="button"
                                onClick={() => onOpenDetail(requirement.id)}
                                title={t("requirement_detail.open")}
                                className="mr-1.5 grid size-6 shrink-0 place-items-center rounded text-tertiary opacity-0 transition-opacity group-hover/requirement:opacity-100 hover:bg-layer-transparent-hover hover:text-primary focus-visible:opacity-100"
                              >
                                <Maximize2 className="size-3.5" />
                              </button>
                            )}
                          </div>
                          {selectHost === "module" &&
                            renderHoverSelect({
                              checked: isSelected,
                              hoverGroup: "requirement",
                              onChange: () => toggleOne(requirement.id),
                            })}
                        </td>
                      );
                    })()}
                    {isTitleVisible && (() => {
                      const pin = allPinning.getColumnPinState("title");
                      const canEditTitle = canEditRequirementContent(
                        requirement,
                        Boolean(onUpdateContent && requirement.product_id && editableProductIds.has(requirement.product_id))
                      );
                      return (
                        <td
                          className={cn(
                            "relative",
                            REQUIREMENT_LIST_BODY_CELL_FLUSH_CLASS,
                            getPinnedBodyClass(pin, { tone: pinnedRowTone })
                          )}
                          style={getPinnedCellStyle(pin, {
                            width: titleColumnWidth,
                            minWidth: titleColumnWidth,
                            maxWidth: titleColumnWidth,
                          })}
                        >
                          <RequirementInlineTitleCell
                            title={requirement.title}
                            canEdit={canEditTitle}
                            onSave={onUpdateContent ? (title) => onUpdateContent(requirement, { title }) : undefined}
                            className={selectHost === "title" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : "px-page-x"}
                          />
                          {selectHost === "title" &&
                            renderHoverSelect({
                              checked: isSelected,
                              hoverGroup: "requirement",
                              onChange: () => toggleOne(requirement.id),
                            })}
                        </td>
                      );
                    })()}
                    {propertyColumns.map((key) => {
                      const pin = allPinning.getColumnPinState(key);
                      const isFlushEditable =
                        key === "status" ||
                        key === "priority" ||
                        key === "assignee_id" ||
                        key === "start_date" ||
                        key === "target_date" ||
                        key === "description_html";
                      return (
                        <td
                          key={key}
                          className={cn(
                            "truncate",
                            isFlushEditable ? REQUIREMENT_LIST_BODY_CELL_FLUSH_CLASS : REQUIREMENT_LIST_BODY_CELL_CLASS,
                            getPinnedBodyClass(pin, { tone: pinnedRowTone })
                          )}
                          style={getPinnedCellStyle(pin)}
                        >
                          {renderCell(key, requirement)}
                        </td>
                      );
                    })}
                    {showActionColumn && (
                      <ProjectRequirementActionCell
                        cellClassName={REQUIREMENT_LIST_BODY_CELL_FLUSH_CLASS}
                        rowClassName={
                          isSelected
                            ? "bg-accent-primary/5 group-hover/requirement:bg-accent-primary/10"
                            : "group-hover/requirement:bg-layer-transparent-hover"
                        }
                        disabled={isMutating}
                        onClarify={
                          onClarify && !isRequirementClosed(requirement) ? () => onClarify([requirement]) : undefined
                        }
                        onUnlink={canManage ? () => onUnlink([requirement.id]) : undefined}
                      />
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/*
        totalCount > 0 但本页 0 行 = 停在越界的页码上。这时**必须**留着分页，
        否则唯一能回到第一页的控件也没了，用户就卡死在空页上。
      */}
      <div className="relative shrink-0">
        {/* 勾选后的批量操作：与产品需求页同一种底部浅色浮条 */}
        {showSelectColumn && (() => {
          const selectedReqs = requirements.filter((req) => selectedIds.includes(req.id));
          const clarifiableReqs = selectedReqs.filter((req) => !isRequirementClosed(req));
          return (
            <BulkOperationsBar
              selectedCount={selectedIds.length}
              selectedLabel={t("requirement_grid.data.selected_count", { count: selectedIds.length })}
              onClearSelection={() => setSelectedIds([])}
            >
              {onClarify && clarifiableReqs.length > 0 && (
                <Button
                  variant="ghost"
                  size="lg"
                  className="text-accent-primary"
                  disabled={isMutating}
                  onClick={() => onClarify(clarifiableReqs)}
                >
                  发起澄清
                </Button>
              )}
              {canManage && (
                <Button
                  variant="ghost"
                  size="lg"
                  className="text-danger-primary"
                  disabled={isMutating}
                  onClick={() => onUnlink(selectedIds)}
                >
                  <Unlink className="size-3.5" />
                  {t("project_requirements.unlink")}
                </Button>
              )}
            </BulkOperationsBar>
          );
        })()}
        {!error && (!isEmpty || totalCount > 0) && (
          <RequirementGridPagination
            totalCount={totalCount}
            perPage={perPage}
            pageIndex={currentPageOffset}
            isLoading={isLoading}
            onPageChange={(pageIndex) => onCursorChange(pageIndex <= 0 ? undefined : `${perPage}:${pageIndex}:0`)}
            onPerPageChange={onPerPageChange}
          />
        )}
      </div>
    </div>
  );
};
