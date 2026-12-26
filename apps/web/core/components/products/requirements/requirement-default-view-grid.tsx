"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { observer } from "mobx-react";
import { Copy, History, Maximize2, MessageCircleQuestion, Send, Trash2, Undo2 } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  TRequirement,
  TRequirementBulkUpdatePayload,
  TRequirementBulkUpdateResponse,
  TRequirementChangeType,
  TRequirementCloseReasonDetail,
  TRequirementData,
  TRequirementField,
  TRequirementFilter,
  TRequirementItemStatus,
  TRequirementModule,
  TRequirementTypeSchema,
} from "@plane/types";
import { AlertModalCore, CustomMenu, Loader } from "@plane/ui";
import { cn } from "@plane/utils";
import { HoverEditableCell } from "@/components/common/hover-editable-cell";
import { TableExternalLink } from "@/components/common/table-external-link";
import { handleTableRowClick } from "@/helpers/table-interaction";
import {
  collectRequirementGridFilterFields,
  useRequirementGridFilter,
  useRequirementGridFiltersConfig,
} from "@/components/requirements/filters";
import { BuiltinCellValue } from "@/components/requirements/requirement-builtin-fields";
import {
  REQUIREMENT_BUILTIN_TITLE_COLUMN,
  resolveBuiltinColumns,
} from "@/components/requirements/requirement-builtin-layout";
import { RequirementDataToolbar } from "@/components/requirements/requirement-data-toolbar";
import {
  RequirementColumnHeaderMenu,
  type TRequirementSort,
} from "@/components/requirements/requirement-column-header-menu";
import { RequirementListHeaderLabel } from "@/components/requirements/requirement-list-cells";
import {
  RequirementInlineAssigneeCell,
  RequirementInlineDateCell,
  RequirementInlineDescriptionCell,
  RequirementInlineModuleCell,
  RequirementInlinePriorityCell,
  RequirementInlineTitleCell,
  notifyRequirementPlanningError,
  notifyRequirementPlanningSkipped,
  type TRequirementContentPatch,
  type TRequirementPlanningPatch,
} from "@/components/requirements/requirement-planning-inline-cells";
import { RequirementGridPagination } from "@/components/requirements/requirement-grid-pagination";
import { useRequirementColumnPinning, type TPinningLeafColumn } from "@/components/requirements/use-requirement-column-pinning";
import { useRequirementColumnPreferences } from "@/components/requirements/use-requirement-column-preferences";
import { FiltersRow } from "@/components/rich-filters/filters-row";
import { RequirementApprovalCell } from "./approval/requirement-approval-cell";
import {
  getCurrentPageOffset,
  getPinnedBodyClass,
  getPinnedCellStyle,
  getPinnedHeaderClass,
  type TPinnedBodyTone,
  getRequirementColumnWidth,
  MenuRowLabel,
  REQUIREMENT_GRID_COLUMN_WIDTH,
  REQUIREMENT_GRID_FALLBACK_LEADING_WIDTH,
  REQUIREMENT_GRID_ROW_CLASS,
  REQUIREMENT_GRID_ROW_SELECTED_CLASS,
  REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS,
  REQUIREMENT_GRID_TABLE_CLASS,
  RequirementGridColumnResizer,
  RequirementGridHoverSelect,
  resolveRequirementTitleColumnWidth,
  useRequirementGridColumnResize,
  useRequirementGridScrollContainer,
} from "@/components/requirements/requirement-grid-shared";
import { RequirementBulkOperationsBar } from "@/components/requirements/requirement-bulk-operations-bar";
import { RequirementBulkEditPanel, useRequirementBulkEdit } from "@/components/requirements/bulk-edit";
import { copyRequirementData } from "@/components/requirements/requirement-row-data";
import {
  canEditRequirementContent,
  CUSTOMER_REQUIREMENT_STATUSES,
  RequirementStatusCell,
} from "@/components/requirements/requirement-status-cell";
import { useRequirementTitles } from "@/components/requirements/use-requirement-titles";

/**
 * 多类型时的默认视图：跨全部需求类型的总览。
 *
 * 只展示每行都有的八个内置字段，外加一列「所属类型」—— 自定义字段随类型而异，跨类型
 * 摆在一张表里对不上列。刻意做成只读：总览里新增一行，对应类型的必填字段无处可填；
 * 要录入或改值就点进对应的类型视图。唯一例外是状态列 —— 它不是「内容」，走独立的
 * 状态端点，总览里就地可改。
 *
 * 表格骨架照搬工作项的电子表格布局（issues/issue-layouts/spreadsheet）：
 * 编号、标题依次左固定，标题列吃掉容器剩余宽度；其余列定宽 144px、行高 48px（格子样式见下方本地常量）。
 * 勾选叠在首列上，不占独立格子；行操作折进编号格（编号隐藏时回退到标题格），
 * 悬停才显形。量化与样式常量都在 requirement-grid-shared.tsx，三个需求网格共用。
 */

/** 编号列要给悬停行菜单留位，比默认属性列宽一截（类型视图同理） */
const DISPLAY_ID_COLUMN_WIDTH = REQUIREMENT_GRID_COLUMN_WIDTH + 32;

/**
 * 总览表的格子外观：只留横向分隔线，不画竖线；表头 40px / 13px，正文行 48px / 14px。
 * 类型视图（可编辑网格）仍用 requirement-grid-shared 的带竖线版本 —— 那边是逐格编辑，
 * 需要格线定位；总览只读，靠行分隔就够。
 */
const HEADER_CELL_FLUSH_CLASS =
  "group/header relative h-10 border-b border-subtle bg-layer-1 text-left align-middle font-medium";
const BODY_CELL_FLUSH_CLASS = "h-12 overflow-hidden border-b border-subtle align-middle text-14 text-primary";
const BODY_CELL_CLASS = `${BODY_CELL_FLUSH_CLASS} px-page-x`;

type TProps = {
  /** 父项列要把 UUID 换成标题，跨页的父项得回头查接口 */
  workspaceSlug: string;
  productId: string;
  /** 默认 product；项目客户需求总览传 project_customer（隐藏已发布状态与来源编号列、开启关闭原因） */
  entityKind?: "product" | "project_customer";
  closeReasons?: TRequirementCloseReasonDetail[];
  requirementTypes: TRequirementTypeSchema[];
  requirements: TRequirement[];
  totalCount: number;
  perPage: number;
  nextCursor?: string;
  prevCursor?: string;
  nextPageResults?: boolean;
  prevPageResults?: boolean;
  isLoading: boolean;
  isMutating: boolean;
  error: string | null;
  readOnly?: boolean;
  canCreate?: boolean;
  canDelete?: boolean;
  /** 基线快照没有搜索 / 筛选接口，整排工具栏都不渲染 */
  hideToolbar?: boolean;
  /** 父项标题只在当前页解析，不 ids= 去拉活需求 */
  skipRemoteParentTitles?: boolean;
  emptyText?: string;
  search: string;
  filters?: TRequirementFilter[];
  sort?: TRequirementSort;
  onSearchChange: (value: string) => void;
  onFiltersChange?: (value: TRequirementFilter[]) => void;
  onCursorChange: (value: string | undefined) => void;
  onPerPageChange: (value: number) => void;
  onSortChange?: (value: TRequirementSort) => void;
  onDelete: (ids: string[]) => Promise<unknown>;
  /** 复制一行：新行绑定同一个类型，插在原行后面 */
  onDuplicate: (payload: { requirementTypeId: string; data: TRequirementData; afterId: string }) => Promise<unknown>;
  /** 不传则类型列只显示名称，不跳进类型视图 */
  onOpenRequirementTypeView?: (requirementTypeId: string) => void;
  /** 打开这一行的详情 */
  onOpenDetail: (requirementId: string) => void;
  /** 审批列上的待审胶囊点进去看那张变更单 */
  onOpenChangeRequest?: (changeRequestId: string) => void;
  /** 提交 1..N 条需求进入评审。默认视图是唯一能组装跨需求类型变更单的地方；changeType 传 "delete" 时开的是删除评审单 */
  onSubmitReview?: (requirementIds: string[], changeType?: TRequirementChangeType) => void;
  onWithdrawReview?: (changeRequestId: string) => void;
  /**
   * 改需求级交付状态。总览虽然是只读视图，状态是唯一例外 —— 它不属于「对应类型才能填
   * 的内容」，走独立的状态端点；不传则状态格只读。
   */
  onStatusChange?: (requirementId: string, status: TRequirementItemStatus) => void;
  /** 与类型视图共用顶部工具栏容器：切视图时右上角不该整排控件消失 */
  toolbarPortalEl?: HTMLElement | null;
  /** 批量「移到模块」；不传则批量条不给这个动作 */
  onMoveToModule?: (requirementIds: string[]) => void;
  /** 产品集的需求：勾选行后批量设置使用范围 */
  onSetScope?: (requirementIds: string[]) => void;
  /** 产品的模块树：传了筛选里才有「模块」属性（基线快照页不传） */
  filterModules?: TRequirementModule[];
  /** 页面追加的列（产品集页的「使用范围」、产品页的「来源」），内容由页面给 */
  extraColumns?: TRequirementExtraColumn[];
  /** 从产品集引用的行（is_reference）的行菜单只有这一项：转为自有。不传则这些行没有行菜单 */
  onConvertReference?: (requirement: TRequirement) => void;
  /** 勾选行里有产品集引用的行时，批量条多一个「转为自有」 */
  onConvertReferences?: (requirements: TRequirement[]) => void;
  /** 单行或批量发起需求澄清（转为 Q&A）；有澄清创建权限时传 */
  onClarify?: (requirements: TRequirement[]) => void;
  /** 跨页「选择全部 N 条」：按当前筛选拉取全部匹配需求轻量摘要 */
  onFetchAllIds?: () => Promise<import("@/services/requirement.service").TRequirementSelectionSummary[]>;
  /** 批量修改属性写入口 */
  onBulkUpdateProperties?: (payload: TRequirementBulkUpdatePayload) => Promise<TRequirementBulkUpdateResponse>;
  /** 总览表行内改标题 / 描述（走单条 PATCH）；不传则标题与描述只读 */
  onUpdateContent?: (requirement: TRequirement, patch: TRequirementContentPatch) => Promise<void>;
  /** 总览表行内改模块（走 set-module 旁路端点）；不传则模块只读 */
  onModuleChange?: (requirement: TRequirement, moduleId: string | null, moduleName: string | null) => Promise<void>;
  /** 外部筛选范围（模块 / 自有引用分段）切换时重置选区 */
  selectionResetKey?: string;
};

export type TRequirementExtraColumn = {
  key: string;
  label: string;
  width: number;
  sortable?: boolean;
  /** 默认排在最右；"after-title" 紧跟标题列，不用横向滚动就能看到 */
  position?: "after-title" | "end";
  render: (requirement: TRequirement) => ReactNode;
};

const NO_EXTRA_COLUMNS: TRequirementExtraColumn[] = [];

export const RequirementDefaultViewGrid = observer(function RequirementDefaultViewGrid(props: TProps) {
  const {
    workspaceSlug,
    productId,
    entityKind = "product",
    closeReasons,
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
    readOnly = false,
    canDelete = true,
    hideToolbar = false,
    skipRemoteParentTitles = false,
    emptyText,
    search,
    filters = [],
    sort,
    onSearchChange,
    onFiltersChange,
    onCursorChange,
    onPerPageChange,
    onSortChange,
    onDelete,
    onDuplicate,
    onOpenRequirementTypeView,
    onOpenDetail,
    onOpenChangeRequest,
    onSubmitReview,
    onWithdrawReview,
    onStatusChange,
    toolbarPortalEl,
    onMoveToModule,
    onSetScope,
    filterModules,
    extraColumns = NO_EXTRA_COLUMNS,
    onConvertReference,
    onConvertReferences,
    onClarify,
    onFetchAllIds,
    onBulkUpdateProperties,
    onUpdateContent,
    onModuleChange,
    selectionResetKey,
  } = props;
  const { t } = useTranslation();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  /** 待确认删除的行；非空即弹确认框，批量与单行共用同一条链路 */
  const [idsToDelete, setIdsToDelete] = useState<string[]>([]);
  /**
   * 行菜单要 portal 出滚动容器：编号列 sticky 会自建层叠上下文，菜单若留在格内会被
   * 下面几行的 sticky 格盖住（和工作项电子表格同一套修法）。
   */
  const [menuPortalEl, setMenuPortalEl] = useState<HTMLDivElement | null>(null);

  const isCustomerScope = entityKind === "project_customer";
  const storageKey = `requirement:columns:${workspaceSlug}:${entityKind}:${productId}:default`;
  const {
    hiddenIds: hiddenFieldIds,
    pinnedIds,
    setHiddenIds: setHiddenFieldIds,
    setPinnedIds,
  } = useRequirementColumnPreferences({
    workspaceSlug,
    scopeKey: `${entityKind}:default`,
    legacyHiddenStorageKey: isCustomerScope ? undefined : `requirement:columns:${workspaceSlug}:${productId}:default`,
  });

  const requirementTypeNames = useMemo(
    () => Object.fromEntries(requirementTypes.map((requirementType) => [requirementType.id, requirementType.name])),
    [requirementTypes]
  );
  // 与类型视图同一份内置列定义：列头、列序、列宽都不该在两个视图里各写一遍。
  // 一张表混多个需求类型，无法同时满足多份内置字段布局 —— 显式传 null 走 canonical
  // 回退顺序（内置在前），只有单类型视图（RequirementGrid）吃各自类型的布局。
  const builtinColumns = [
    REQUIREMENT_BUILTIN_TITLE_COLUMN,
    ...resolveBuiltinColumns("product", null).map((entry) => entry.column),
  ];
  /**
   * 编号 / 标题两列左固定（见下方 colgroup）：横滚时编号还在，才认得出
   * 「这是哪一行」。其余内置列跟着定宽的属性列走。
   */
  const titleColumn = builtinColumns.find((column) => column.key === "title");
  const propertyBuiltinColumns = builtinColumns.filter((column) => column.key !== "title");
  /** 描述紧跟标题；审批、状态依次插在描述之后，其余内置列跟在后面 */
  const descriptionColumn = propertyBuiltinColumns.find((column) => column.key === "description_html");
  const statusColumn = propertyBuiltinColumns.find((column) => column.key === "status");
  const remainingBuiltinColumns = propertyBuiltinColumns.filter(
    (column) => column.key !== "description_html" && column.key !== "status"
  );

  const displayColumns = useMemo(
    () => [
      { id: "display_id", name: t("requirements.identifier.column") },
      ...(!isCustomerScope ? [{ id: "source_display_id", name: t("requirements.identifier.source_column") }] : []),
      { id: "title", name: t("requirement_fields.builtin.title") },
      ...extraColumns
        .filter((column) => column.position === "after-title")
        .map((column) => ({ id: column.key, name: column.label })),
      { id: "module", name: t("requirement_modules.column") },
      { id: "description_html", name: t("requirement_fields.builtin.description") },
      { id: "approval", name: t("requirement_approval.column") },
      { id: "status", name: t("requirement_fields.builtin.status") },
      { id: "priority", name: t("requirement_fields.builtin.priority") },
      { id: "assignee_id", name: t("requirement_fields.builtin.assignee") },
      { id: "start_date", name: t("requirement_fields.builtin.start_date") },
      { id: "target_date", name: t("requirement_fields.builtin.target_date") },
      { id: "parent_id", name: t("requirement_fields.builtin.parent") },
      { id: "requirement_type", name: t("workspace_products.requirements.data.views.requirement_type_column") },
      ...extraColumns
        .filter((column) => column.position !== "after-title")
        .map((column) => ({ id: column.key, name: column.label })),
    ],
    [extraColumns, isCustomerScope, t]
  );

  const isDisplayIdVisible = !hiddenFieldIds.includes("display_id");
  const isTitleVisible = !hiddenFieldIds.includes("title");
  const isModuleVisible = !hiddenFieldIds.includes("module");
  const isSourceDisplayIdVisible = !isCustomerScope && !hiddenFieldIds.includes("source_display_id");
  const isDescriptionVisible = !hiddenFieldIds.includes("description_html");
  const isApprovalVisible = !hiddenFieldIds.includes("approval");
  const isStatusVisible = !hiddenFieldIds.includes("status");
  const isRequirementTypeVisible = !hiddenFieldIds.includes("requirement_type");
  const visibleExtraColumns = useMemo(
    () => extraColumns.filter((column) => !hiddenFieldIds.includes(column.key)),
    [extraColumns, hiddenFieldIds]
  );
  const showFallbackLeadingColumn = !isDisplayIdVisible && !isTitleVisible;

  const customFilterFields = useMemo(() => {
    const seenFieldIds = new Set<string>();
    const fields: TRequirementField[] = [];
    for (const requirementType of requirementTypes) {
      for (const field of collectRequirementGridFilterFields(requirementType.fields)) {
        if (seenFieldIds.has(field.id)) continue;
        seenFieldIds.add(field.id);
        fields.push(field);
      }
    }
    return fields;
  }, [requirementTypes]);
  const { configs: filterConfigs, areAllConfigsInitialized } = useRequirementGridFiltersConfig({
    workspaceSlug,
    entityKind,
    customFields: customFilterFields,
    modules: filterModules,
  });
  const filter = useRequirementGridFilter({
    areAllConfigsInitialized,
    configs: filterConfigs,
    initialFilters: filters,
    instanceKey: `${workspaceSlug}:${entityKind}:${productId}:default`,
    onFiltersChange,
  });
  const toggleDisplayColumn = (id: string) =>
    setHiddenFieldIds((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id);
      const next = [...current, id];
      const hasVisible = displayColumns.some((column) => !next.includes(column.id));
      return hasVisible ? next : current;
    });

  const { setScrollContainer, containerWidth } = useRequirementGridScrollContainer();
  const { getWidth, startResize } = useRequirementGridColumnResize();

  const showSelectColumn = !readOnly;
  const leadingActionHost: "display_id" | "title" | "fallback" = isDisplayIdVisible
    ? "display_id"
    : isTitleVisible
      ? "title"
      : "fallback";
  const selectHost = showSelectColumn ? leadingActionHost : null;
  const fallbackLeadingWidth = showFallbackLeadingColumn ? REQUIREMENT_GRID_FALLBACK_LEADING_WIDTH : 0;
  /** 标题列之外的所有列默认宽，用来反推标题列该吃掉多少 */
  const defaultPropertyColumnsWidth =
    fallbackLeadingWidth +
    (isDisplayIdVisible ? DISPLAY_ID_COLUMN_WIDTH : 0) +
    (isModuleVisible ? REQUIREMENT_GRID_COLUMN_WIDTH : 0) +
    (isSourceDisplayIdVisible ? REQUIREMENT_GRID_COLUMN_WIDTH : 0) +
    (isApprovalVisible ? REQUIREMENT_GRID_COLUMN_WIDTH : 0) +
    (isDescriptionVisible ? getRequirementColumnWidth("description_html") : 0) +
    (!hiddenFieldIds.includes("status") ? getRequirementColumnWidth("status") : 0) +
    propertyBuiltinColumns
      .filter((column) => column.key !== "description_html" && column.key !== "status")
      .reduce(
        (total, column) =>
          !hiddenFieldIds.includes(column.key) ? total + getRequirementColumnWidth(column.key) : total,
        0
      ) +
    (isRequirementTypeVisible ? REQUIREMENT_GRID_COLUMN_WIDTH : 0) +
    visibleExtraColumns.reduce((total, column) => total + column.width, 0);

  const defaultTitleColumnWidth = resolveRequirementTitleColumnWidth(containerWidth, defaultPropertyColumnsWidth);
  const columnSnapshot = useMemo(() => {
    const snapshot: Record<string, number> = {};
    if (isTitleVisible) snapshot.title = defaultTitleColumnWidth;
    if (isDisplayIdVisible) snapshot.display_id = DISPLAY_ID_COLUMN_WIDTH;
    if (isModuleVisible) snapshot.module = REQUIREMENT_GRID_COLUMN_WIDTH;
    if (isSourceDisplayIdVisible) snapshot.source_display_id = REQUIREMENT_GRID_COLUMN_WIDTH;
    if (isApprovalVisible) snapshot.approval = REQUIREMENT_GRID_COLUMN_WIDTH;
    if (isRequirementTypeVisible) snapshot.requirement_type = REQUIREMENT_GRID_COLUMN_WIDTH;
    propertyBuiltinColumns.forEach((column) => {
      if (!hiddenFieldIds.includes(column.key)) {
        snapshot[column.key] = getRequirementColumnWidth(column.key);
      }
    });
    return snapshot;
  }, [
    defaultTitleColumnWidth,
    hiddenFieldIds,
    isApprovalVisible,
    isDisplayIdVisible,
    isModuleVisible,
    isRequirementTypeVisible,
    isSourceDisplayIdVisible,
    isTitleVisible,
    propertyBuiltinColumns,
  ]);
  const titleColumnWidth = isTitleVisible ? getWidth("title", defaultTitleColumnWidth) : 0;
  const displayIdWidth = isDisplayIdVisible ? getWidth("display_id", DISPLAY_ID_COLUMN_WIDTH) : 0;
  const moduleWidth = getWidth("module", REQUIREMENT_GRID_COLUMN_WIDTH);
  const sourceDisplayIdWidth = getWidth("source_display_id", REQUIREMENT_GRID_COLUMN_WIDTH);
  const propertyColumnsWidth =
    fallbackLeadingWidth +
    displayIdWidth +
    (isModuleVisible ? moduleWidth : 0) +
    (isSourceDisplayIdVisible ? sourceDisplayIdWidth : 0) +
    (isApprovalVisible ? getWidth("approval", REQUIREMENT_GRID_COLUMN_WIDTH) : 0) +
    (isDescriptionVisible && descriptionColumn
      ? getWidth(descriptionColumn.key, getRequirementColumnWidth(descriptionColumn.key))
      : 0) +
    (!hiddenFieldIds.includes("status") && statusColumn
      ? getWidth(statusColumn.key, getRequirementColumnWidth(statusColumn.key))
      : 0) +
    remainingBuiltinColumns.reduce(
      (total, column) =>
        !hiddenFieldIds.includes(column.key)
          ? total + getWidth(column.key, getRequirementColumnWidth(column.key))
          : total,
      0
    ) +
    (isRequirementTypeVisible ? getWidth("requirement_type", REQUIREMENT_GRID_COLUMN_WIDTH) : 0) +
    visibleExtraColumns.reduce((total, column) => total + column.width, 0);
  const tableWidth = titleColumnWidth + propertyColumnsWidth;
  const leadingExtraColumns = visibleExtraColumns.filter((column) => column.position === "after-title");
  const trailingExtraColumns = visibleExtraColumns.filter((column) => column.position !== "after-title");

  const leafColumns = useMemo<TPinningLeafColumn[]>(() => {
    const cols: TPinningLeafColumn[] = [];
    if (showFallbackLeadingColumn) cols.push({ id: "fallback", width: fallbackLeadingWidth, pinnable: false });
    if (isDisplayIdVisible) {
      cols.push({ id: "display_id", label: t("requirements.identifier.column"), width: displayIdWidth });
    }
    if (isSourceDisplayIdVisible) {
      cols.push({
        id: "source_display_id",
        label: t("requirements.identifier.source_column"),
        width: sourceDisplayIdWidth,
      });
    }
    if (isTitleVisible) {
      cols.push({
        id: "title",
        label: t(titleColumn?.labelKey ?? "requirement_fields.builtin.title"),
        width: titleColumnWidth,
      });
    }
    leadingExtraColumns.forEach((column) => {
      cols.push({ id: column.key, label: column.label, width: column.width });
    });
    if (isModuleVisible) {
      cols.push({ id: "module", label: t("requirement_modules.column"), width: moduleWidth });
    }
    if (isDescriptionVisible && descriptionColumn) {
      cols.push({
        id: descriptionColumn.key,
        label: t(descriptionColumn.labelKey),
        width: getWidth(descriptionColumn.key, getRequirementColumnWidth(descriptionColumn.key)),
      });
    }
    if (isApprovalVisible) {
      cols.push({
        id: "approval",
        label: t("requirement_approval.column"),
        width: getWidth("approval", REQUIREMENT_GRID_COLUMN_WIDTH),
      });
    }
    if (isStatusVisible && statusColumn) {
      cols.push({
        id: statusColumn.key,
        label: t(statusColumn.labelKey),
        width: getWidth(statusColumn.key, getRequirementColumnWidth(statusColumn.key)),
      });
    }
    remainingBuiltinColumns.forEach((column) => {
      if (!hiddenFieldIds.includes(column.key)) {
        cols.push({
          id: column.key,
          label: t(column.labelKey),
          width: getWidth(column.key, getRequirementColumnWidth(column.key)),
        });
      }
    });
    if (isRequirementTypeVisible) {
      cols.push({
        id: "requirement_type",
        label: t("workspace_products.requirements.data.views.requirement_type_column"),
        width: getWidth("requirement_type", REQUIREMENT_GRID_COLUMN_WIDTH),
      });
    }
    trailingExtraColumns.forEach((column) => {
      cols.push({ id: column.key, label: column.label, width: column.width });
    });
    return cols;
  }, [
    descriptionColumn,
    displayIdWidth,
    fallbackLeadingWidth,
    getWidth,
    hiddenFieldIds,
    isApprovalVisible,
    isDescriptionVisible,
    isDisplayIdVisible,
    isModuleVisible,
    isRequirementTypeVisible,
    isSourceDisplayIdVisible,
    isStatusVisible,
    isTitleVisible,
    leadingExtraColumns,
    moduleWidth,
    remainingBuiltinColumns,
    showFallbackLeadingColumn,
    sourceDisplayIdWidth,
    statusColumn,
    t,
    titleColumn?.labelKey,
    titleColumnWidth,
    trailingExtraColumns,
  ]);

  const pinning = useRequirementColumnPinning({
    leafColumns,
    pinnedIds,
    onPinnedIdsChange: setPinnedIds,
    containerWidth,
  });

  // 若用户隐藏了正在排序的列，自动清除排序，避免列表在无表头提示的情况下隐形排序
  useEffect(() => {
    if (!sort || !onSortChange || !leafColumns.length) return;
    const isSortColVisible = leafColumns.some((col) => col.id === sort.field);
    if (!isSortColVisible) onSortChange(null);
  }, [leafColumns, onSortChange, sort]);
  // 父项列存的是 UUID，页内命中不发请求，跨页父项攒成一次批量取
  const parentTitles = useRequirementTitles({
    workspaceSlug,
    entityKind,
    entityId: productId,
    knownRows: requirements,
    parentIds: useMemo(() => requirements.map((requirement) => requirement.parent_id), [requirements]),
    skipRemote: skipRemoteParentTitles,
  });
  const resolveParentTitle = useCallback((parentId: string) => parentTitles[parentId], [parentTitles]);
  const currentPageOffset = getCurrentPageOffset(prevCursor, nextCursor, prevPageResults, nextPageResults);
  const visibleIds = requirements.map((requirement) => requirement.id);
  const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
  /**
   * 勾选会跨页保留；can_submit_review 只随当前页数据下发。
   * 翻页后旧行不在 requirements 里，若当场 find 会把可提交数算成 0，提交按钮被藏掉。
   * 用已见过的行缓存判断，删除则本来就按 selectedIds，两边一致。
   */
  const canSubmitReviewByIdRef = useRef<Map<string, boolean>>(new Map());
  const deletableByIdRef = useRef<Map<string, boolean>>(new Map());
  const referenceByIdRef = useRef<Map<string, boolean>>(new Map());
  for (const item of requirements) {
    canSubmitReviewByIdRef.current.set(item.id, Boolean(item.can_submit_review));
    // 从产品集引用的行不归本产品删
    deletableByIdRef.current.set(item.id, !item.is_locked && !item.is_reference && item.approved_version === null);
    referenceByIdRef.current.set(item.id, Boolean(item.is_reference));
  }
  /** 可提交的选中行。撤回不做批量 —— 撤回作用在变更单上，一个选区可能跨多张单 */
  const submittableSelectedIds = useMemo(
    () => selectedIds.filter((id) => canSubmitReviewByIdRef.current.get(id)),
    [requirements, selectedIds]
  );
  /** 只有从未通过审批的草稿能直接删；已确认的走「申请删除」评审（与类型视图同一条规则） */
  const deletableSelectedIds = useMemo(
    () => selectedIds.filter((id) => deletableByIdRef.current.get(id)),
    [requirements, selectedIds]
  );
  /** 引用行的模块归产品集，后端整批拒绝：「移动到模块」只带本产品自己的行 */
  const movableSelectedIds = useMemo(
    () => selectedIds.filter((id) => !referenceByIdRef.current.get(id)),
    [requirements, selectedIds]
  );

  /** 选中的产品集引用行（只认当前页，转换确认框要列出编号和标题） */
  const referenceSelectedRows = useMemo(
    () => requirements.filter((item) => item.is_reference && selectedIds.includes(item.id)),
    [requirements, selectedIds]
  );
  /** 选中行里未关闭且非产品集引用的可发起澄清行（只认当前页） */
  const clarifiableSelectedRows = useMemo(
    () =>
      requirements.filter(
        (item) => item.status !== "closed" && !item.is_reference && selectedIds.includes(item.id)
      ),
    [requirements, selectedIds]
  );

  const filtersSignature = useMemo(() => JSON.stringify(filters), [filters]);
  useEffect(() => {
    setSelectedIds([]);
  }, [search, filtersSignature, selectionResetKey]);

  const bulkEdit = useRequirementBulkEdit({
    requirements,
    selectedIds,
    onSelectIds: setSelectedIds,
    onClearSelection: () => setSelectedIds([]),
    onFetchAllIds,
    onSelectAllLoaded: (items) => {
      for (const item of items) {
        canSubmitReviewByIdRef.current.set(item.id, item.can_submit_review);
        deletableByIdRef.current.set(item.id, item.deletable);
        referenceByIdRef.current.set(item.id, item.is_reference);
      }
    },
    onBulkUpdate: onBulkUpdateProperties,
  });

  const handleInlinePlanningUpdate = useCallback(
    async (requirement: TRequirement, patch: TRequirementPlanningPatch) => {
      if (!onBulkUpdateProperties) return;
      try {
        const response = await onBulkUpdateProperties({
          requirement_ids: [requirement.id],
          visible_ids: [requirement.id],
          ...patch,
        });
        notifyRequirementPlanningSkipped(response);
      } catch (requestError) {
        notifyRequirementPlanningError(requestError, t("requirement_grid.toast.failed"));
      }
    },
    [onBulkUpdateProperties, t]
  );

  const toggleAll = () => {
    const visibleSet = new Set(visibleIds);
    setSelectedIds((current) =>
      allSelected
        ? current.filter((id) => !visibleSet.has(id))
        : Array.from(new Set([...current, ...visibleIds]))
    );
  };
  const toggleOne = (id: string) =>
    setSelectedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));

  /**
   * 删除一律走二次确认。
   *
   * 主网格的删除是「暂存 + 保存更改」的两步，本身就有反悔余地；这里是点一下就直接
   * 打接口，没有撤销，所以必须挡一道 —— 与类型列表等其他删除入口的 AlertModalCore
   * 保持一致。
   */
  const confirmDelete = async () => {
    if (!idsToDelete.length) return;
    try {
      await onDelete(idsToDelete);
      setSelectedIds((current) => current.filter((id) => !idsToDelete.includes(id)));
    } catch (requestError) {
      // 删除端点是全有或全无：本地数据过期时（行刚被别人审批通过）仍可能整批 409。
      // 已通过审批的行要走删除评审，映射成可行动的提示；其余错误回退到后端文案
      const payload = requestError as { code?: string; error?: string };
      setToast({
        type: TOAST_TYPE.ERROR,
        title: t("error"),
        message:
          payload?.code === "REQUIREMENT_DELETE_NEEDS_APPROVAL"
            ? t("workspace_products.requirements.toast.delete_needs_review")
            : (payload?.error ?? t("workspace_products.requirements.toast.failed")),
      });
    } finally {
      setIdsToDelete([]);
    }
  };

  /**
   * 复制一行。走 copyRequirementDetailData 而不是直接深拷贝 —— 它会给子表单的每一行
   * 重新分配 UUID，否则新旧两行的表单行 ID 会撞在一起。
   */
  const handleDuplicate = (requirement: TRequirement) => {
    const fields =
      requirementTypes.find((requirementType) => requirementType.id === requirement.requirement_type_id)?.fields ?? [];
    return onDuplicate({
      requirementTypeId: requirement.requirement_type_id,
      data: copyRequirementData(requirement.data, fields),
      afterId: requirement.id,
    });
  };

  const renderRowActionMenu = (requirement: TRequirement) => {
    const canClarifyRow = Boolean(onClarify && requirement.status !== "closed" && !requirement.is_reference);
    // 从产品集引用的行：复制 / 提审 / 删除 / 发起澄清都不归本产品，行菜单只有「转为自有」
    if (requirement.is_reference) {
      if (!onConvertReference) return null;
      return (
        <span
          data-row-click-ignore="true"
          onClick={(e) => e.stopPropagation()}
          className="shrink-0 opacity-0 transition-opacity group-hover/requirement:opacity-100 focus-within:opacity-100"
        >
          <CustomMenu
            ellipsis
            placement="bottom-end"
            buttonClassName="text-tertiary hover:text-primary"
            portalElement={menuPortalEl}
          >
            <CustomMenu.MenuItem onClick={() => onConvertReference(requirement)}>
              <MenuRowLabel icon={Copy} label={t("workspace_product_sets.requirements.convert")} />
            </CustomMenu.MenuItem>
          </CustomMenu>
        </span>
      );
    }
    return (
    <span
      data-row-click-ignore="true"
      onClick={(e) => e.stopPropagation()}
      className="shrink-0 opacity-0 transition-opacity group-hover/requirement:opacity-100 focus-within:opacity-100"
    >
      {/* 总览视图只给发起澄清、复制与删除：改字段值要回到对应的类型视图 */}
      <CustomMenu
        ellipsis
        placement="bottom-end"
        buttonClassName="text-tertiary hover:text-primary"
        portalElement={menuPortalEl}
      >
        {canClarifyRow && (
          <CustomMenu.MenuItem onClick={() => onClarify!([requirement])}>
            <MenuRowLabel icon={MessageCircleQuestion} label="发起澄清" />
          </CustomMenu.MenuItem>
        )}
        <CustomMenu.MenuItem onClick={() => void handleDuplicate(requirement)} disabled={isMutating}>
          <MenuRowLabel icon={Copy} label={t("requirement_grid.data.copy")} />
        </CustomMenu.MenuItem>
        {requirement.can_submit_review && onSubmitReview && (
          <CustomMenu.MenuItem onClick={() => onSubmitReview([requirement.id])}>
            <MenuRowLabel icon={Send} label={t("requirement_approval.submit_review")} />
          </CustomMenu.MenuItem>
        )}
        {requirement.can_withdraw && requirement.pending_change_request_id && onWithdrawReview && (
          <CustomMenu.MenuItem onClick={() => onWithdrawReview(requirement.pending_change_request_id as string)}>
            <MenuRowLabel icon={Undo2} label={t("requirement_approval.withdraw_review")} />
          </CustomMenu.MenuItem>
        )}
        {requirement.pending_change_request_id && onOpenChangeRequest && (
          <CustomMenu.MenuItem onClick={() => onOpenChangeRequest(requirement.pending_change_request_id as string)}>
            <MenuRowLabel icon={History} label={t("requirement_approval.view_change_request")} />
          </CustomMenu.MenuItem>
        )}
        {/* 评审中的行不能删；已通过审批的删除要走评审，所以文案变成「申请删除」 */}
        {!requirement.is_locked && (
          <CustomMenu.MenuItem
            onClick={() => {
              if (requirement.approved_version !== null && onSubmitReview) {
                onSubmitReview([requirement.id], "delete");
                return;
              }
              setIdsToDelete([requirement.id]);
            }}
            disabled={isMutating}
          >
            <MenuRowLabel
              icon={Trash2}
              label={
                requirement.approved_version !== null ? t("requirement_approval.request_delete") : t("delete")
              }
              tone={requirement.approved_version !== null ? undefined : "danger"}
            />
          </CustomMenu.MenuItem>
        )}
      </CustomMenu>
    </span>
    );
  };

  if (isLoading && !requirements.length) {
    return (
      <div className="p-6">
        <Loader>
          <Loader.Item height="420px" />
        </Loader>
      </div>
    );
  }

  if (error) {
    return (
      <div className="grid flex-1 place-items-center p-6 text-center">
        <p className="text-13 text-secondary">{error}</p>
      </div>
    );
  }

  const toolbar = (
    <RequirementDataToolbar
      search={search}
      onSearchChange={onSearchChange}
      searchPlaceholder={t("workspace_products.requirements.data.search_placeholder")}
      filter={filter}
      displayColumns={displayColumns}
      hiddenIds={hiddenFieldIds}
      onToggleDisplay={toggleDisplayColumn}
      pinnableColumns={pinning.pinnableOptions}
      pinnedIds={pinning.activePinnedIds}
      onTogglePin={pinning.togglePinColumn}
      onClearPinned={pinning.clearPinnedColumns}
    />
  );

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div ref={setMenuPortalEl} className="requirement-grid-menu-portal" />
      {!hideToolbar &&
        (toolbarPortalEl ? (
          createPortal(toolbar, toolbarPortalEl)
        ) : (
          <div className="relative z-20 px-4 py-2">{toolbar}</div>
        ))}

      {!hideToolbar && <FiltersRow filter={filter} />}

      {/*
        min-w-0：列方向 flex 子项默认 min-width:auto，会被定宽表格撑到整表宽度，父级再
        overflow-hidden 裁掉——表现就是「右边列被切掉、容器自身却滚不动」。压到 0 后
        宽度才受容器约束，overflow-auto 才能出横向滚动条。
      */}
      <div
        ref={setScrollContainer}
        className="horizontal-scrollbar vertical-scrollbar scrollbar-lg min-h-0 min-w-0 flex-1 overflow-auto bg-surface-1"
      >
        {/*
          列宽全部显式给定（table-fixed + colgroup）：编号、标题两列左固定，
          标题列吃掉容器剩余宽度，其余列一律定宽。这样表格恒好铺满容器
          —— 既不会短一截露出背景，也不会因为定宽相加超出而把最右边的列（「所属
          类型」正是总览视图的立身之本）挤到屏幕外。放不下时整表横滚，前两列留在原地。
        */}
        <table className={REQUIREMENT_GRID_TABLE_CLASS} style={{ width: tableWidth }}>
          <colgroup>
            {showFallbackLeadingColumn && <col style={{ width: fallbackLeadingWidth }} />}
            {isDisplayIdVisible && <col style={{ width: displayIdWidth }} />}
            {isSourceDisplayIdVisible && <col style={{ width: sourceDisplayIdWidth }} />}
            {isTitleVisible && <col style={{ width: titleColumnWidth }} />}
            {leadingExtraColumns.map((column) => (
              <col key={column.key} style={{ width: column.width }} />
            ))}
            {isModuleVisible && <col style={{ width: moduleWidth }} />}
            {isDescriptionVisible && descriptionColumn && (
              <col
                style={{ width: getWidth(descriptionColumn.key, getRequirementColumnWidth(descriptionColumn.key)) }}
              />
            )}
            {isApprovalVisible && <col style={{ width: getWidth("approval", REQUIREMENT_GRID_COLUMN_WIDTH) }} />}
            {!hiddenFieldIds.includes("status") && statusColumn && (
              <col style={{ width: getWidth(statusColumn.key, getRequirementColumnWidth(statusColumn.key)) }} />
            )}
            {remainingBuiltinColumns.map((column) =>
              !hiddenFieldIds.includes(column.key) ? (
                <col key={column.key} style={{ width: getWidth(column.key, getRequirementColumnWidth(column.key)) }} />
              ) : null
            )}
            {isRequirementTypeVisible && (
              <col style={{ width: getWidth("requirement_type", REQUIREMENT_GRID_COLUMN_WIDTH) }} />
            )}
            {trailingExtraColumns.map((column) => (
              <col key={column.key} style={{ width: column.width }} />
            ))}
          </colgroup>
          <thead className="sticky top-0 z-[12] text-13 font-medium">
            <tr>
              {showFallbackLeadingColumn && (() => {
                const pin = pinning.getColumnPinState("fallback");
                return (
                  <th
                    className={cn("group/header relative", HEADER_CELL_FLUSH_CLASS, getPinnedHeaderClass(pin))}
                    style={getPinnedCellStyle(pin, {
                      width: fallbackLeadingWidth,
                      minWidth: fallbackLeadingWidth,
                      maxWidth: fallbackLeadingWidth,
                    })}
                  >
                    <div className="flex h-full w-full min-w-0 items-center" />
                    {selectHost === "fallback" && (
                      <RequirementGridHoverSelect
                        checked={allSelected}
                        indeterminate={!allSelected && selectedIds.length > 0}
                        disabled={!visibleIds.length}
                        onChange={toggleAll}
                        ariaLabel={t("requirement_grid.data.select_row")}
                        hoverGroup="header"
                        forceVisible={selectedIds.length > 0}
                      />
                    )}
                  </th>
                );
              })()}
              {isDisplayIdVisible && (() => {
                const pin = pinning.getColumnPinState("display_id");
                return (
                  <th
                    className={cn("group/header relative", HEADER_CELL_FLUSH_CLASS, getPinnedHeaderClass(pin))}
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
                      onTogglePin={() => pinning.togglePinColumn("display_id")}
                      flush={selectHost === "display_id"}
                      triggerClassName={
                        selectHost === "display_id" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : undefined
                      }
                      overlay={
                        selectHost === "display_id" ? (
                          <RequirementGridHoverSelect
                            checked={allSelected}
                            indeterminate={!allSelected && selectedIds.length > 0}
                            disabled={!visibleIds.length}
                            onChange={toggleAll}
                            ariaLabel={t("requirement_grid.data.select_row")}
                            hoverGroup="header"
                            forceVisible={selectedIds.length > 0}
                          />
                        ) : undefined
                      }
                    >
                      <RequirementListHeaderLabel label={t("requirements.identifier.column")} />
                    </RequirementColumnHeaderMenu>
                    <RequirementGridColumnResizer
                      onMouseDown={(event) => startResize("display_id", columnSnapshot, event)}
                    />
                  </th>
                );
              })()}
              {isSourceDisplayIdVisible && (() => {
                const pin = pinning.getColumnPinState("source_display_id");
                return (
                  <th
                    className={cn("group/header relative", HEADER_CELL_FLUSH_CLASS, getPinnedHeaderClass(pin))}
                    style={getPinnedCellStyle(pin)}
                  >
                    <RequirementColumnHeaderMenu
                      sortable
                      sortKey="source_display_id"
                      sort={sort}
                      onSortChange={onSortChange}
                      pin={pin}
                      onTogglePin={() => pinning.togglePinColumn("source_display_id")}
                    >
                      <RequirementListHeaderLabel label={t("requirements.identifier.source_column")} />
                    </RequirementColumnHeaderMenu>
                    <RequirementGridColumnResizer
                      onMouseDown={(event) => startResize("source_display_id", columnSnapshot, event)}
                    />
                  </th>
                );
              })()}
              {isTitleVisible && (() => {
                const pin = pinning.getColumnPinState("title");
                return (
                  <th
                    className={cn("group/header relative", HEADER_CELL_FLUSH_CLASS, getPinnedHeaderClass(pin))}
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
                      onTogglePin={() => pinning.togglePinColumn("title")}
                      flush={selectHost === "title"}
                      triggerClassName={
                        selectHost === "title" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : undefined
                      }
                      overlay={
                        selectHost === "title" ? (
                          <RequirementGridHoverSelect
                            checked={allSelected}
                            indeterminate={!allSelected && selectedIds.length > 0}
                            disabled={!visibleIds.length}
                            onChange={toggleAll}
                            ariaLabel={t("requirement_grid.data.select_row")}
                            hoverGroup="header"
                            forceVisible={selectedIds.length > 0}
                          />
                        ) : undefined
                      }
                    >
                      <RequirementListHeaderLabel label={t(titleColumn?.labelKey ?? "requirement_fields.builtin.title")} />
                    </RequirementColumnHeaderMenu>
                    <RequirementGridColumnResizer onMouseDown={(event) => startResize("title", columnSnapshot, event)} />
                  </th>
                );
              })()}
              {leadingExtraColumns.map((column) => {
                const pin = pinning.getColumnPinState(column.key);
                return (
                  <th
                    key={column.key}
                    className={cn("group/header relative", HEADER_CELL_FLUSH_CLASS, getPinnedHeaderClass(pin))}
                    style={getPinnedCellStyle(pin)}
                  >
                    <RequirementColumnHeaderMenu
                      sortable={Boolean(column.sortable)}
                      sortKey={column.sortable ? column.key : undefined}
                      sort={sort}
                      onSortChange={onSortChange}
                      pin={pin}
                      onTogglePin={() => pinning.togglePinColumn(column.key)}
                    >
                      <RequirementListHeaderLabel label={column.label} />
                    </RequirementColumnHeaderMenu>
                  </th>
                );
              })}
              {/* 模块紧跟标题：只读展示（挂靠走左侧树 / 批量移动） */}
              {isModuleVisible && (() => {
                const pin = pinning.getColumnPinState("module");
                return (
                  <th
                    className={cn("group/header relative", HEADER_CELL_FLUSH_CLASS, getPinnedHeaderClass(pin))}
                    style={getPinnedCellStyle(pin)}
                  >
                    <RequirementColumnHeaderMenu
                      sortable
                      sortKey="module"
                      sort={sort}
                      onSortChange={onSortChange}
                      pin={pin}
                      onTogglePin={() => pinning.togglePinColumn("module")}
                    >
                      <RequirementListHeaderLabel label={t("requirement_modules.column")} />
                    </RequirementColumnHeaderMenu>
                    <RequirementGridColumnResizer onMouseDown={(event) => startResize("module", columnSnapshot, event)} />
                  </th>
                );
              })()}
              {isDescriptionVisible && descriptionColumn && (() => {
                const pin = pinning.getColumnPinState(descriptionColumn.key);
                return (
                  <th
                    className={cn("group/header relative", HEADER_CELL_FLUSH_CLASS, getPinnedHeaderClass(pin))}
                    style={getPinnedCellStyle(pin)}
                  >
                    <RequirementColumnHeaderMenu
                      sortable
                      sortKey={descriptionColumn.key}
                      sort={sort}
                      onSortChange={onSortChange}
                      pin={pin}
                      onTogglePin={() => pinning.togglePinColumn(descriptionColumn.key)}
                    >
                      <RequirementListHeaderLabel label={t(descriptionColumn.labelKey)} />
                    </RequirementColumnHeaderMenu>
                    <RequirementGridColumnResizer
                      onMouseDown={(event) => startResize(descriptionColumn.key, columnSnapshot, event)}
                    />
                  </th>
                );
              })()}
              {/* 审批紧跟描述：每行都要扫一眼，不能放到要横滚才看得见的地方 */}
              {isApprovalVisible && (() => {
                const pin = pinning.getColumnPinState("approval");
                return (
                  <th
                    className={cn("group/header relative", HEADER_CELL_FLUSH_CLASS, getPinnedHeaderClass(pin))}
                    style={getPinnedCellStyle(pin)}
                  >
                    <RequirementColumnHeaderMenu
                      sortable
                      sortKey="approval"
                      sort={sort}
                      onSortChange={onSortChange}
                      pin={pin}
                      onTogglePin={() => pinning.togglePinColumn("approval")}
                    >
                      <RequirementListHeaderLabel label={t("requirement_approval.column")} />
                    </RequirementColumnHeaderMenu>
                    <RequirementGridColumnResizer
                      onMouseDown={(event) => startResize("approval", columnSnapshot, event)}
                    />
                  </th>
                );
              })()}
              {/* 状态紧跟审批：需求级交付状态（人工维护），同样是逐行要扫的信号 */}
              {!hiddenFieldIds.includes("status") && statusColumn && (() => {
                const pin = pinning.getColumnPinState(statusColumn.key);
                return (
                  <th
                    className={cn("group/header relative", HEADER_CELL_FLUSH_CLASS, getPinnedHeaderClass(pin))}
                    style={getPinnedCellStyle(pin)}
                  >
                    <RequirementColumnHeaderMenu
                      sortable
                      sortKey={statusColumn.key}
                      sort={sort}
                      onSortChange={onSortChange}
                      pin={pin}
                      onTogglePin={() => pinning.togglePinColumn(statusColumn.key)}
                    >
                      <RequirementListHeaderLabel label={t(statusColumn.labelKey)} />
                    </RequirementColumnHeaderMenu>
                    <RequirementGridColumnResizer
                      onMouseDown={(event) => startResize(statusColumn.key, columnSnapshot, event)}
                    />
                  </th>
                );
              })()}
              {remainingBuiltinColumns.map((column) => {
                if (hiddenFieldIds.includes(column.key)) return null;
                const pin = pinning.getColumnPinState(column.key);
                return (
                  <th
                    key={column.key}
                    className={cn("group/header relative", HEADER_CELL_FLUSH_CLASS, getPinnedHeaderClass(pin))}
                    style={getPinnedCellStyle(pin)}
                  >
                    <RequirementColumnHeaderMenu
                      sortable
                      sortKey={column.key}
                      sort={sort}
                      onSortChange={onSortChange}
                      pin={pin}
                      onTogglePin={() => pinning.togglePinColumn(column.key)}
                    >
                      <RequirementListHeaderLabel label={t(column.labelKey)} />
                    </RequirementColumnHeaderMenu>
                    <RequirementGridColumnResizer
                      onMouseDown={(event) => startResize(column.key, columnSnapshot, event)}
                    />
                  </th>
                );
              })}
              {isRequirementTypeVisible && (() => {
                const pin = pinning.getColumnPinState("requirement_type");
                return (
                  <th
                    className={cn("group/header relative", HEADER_CELL_FLUSH_CLASS, getPinnedHeaderClass(pin))}
                    style={getPinnedCellStyle(pin)}
                  >
                    <RequirementColumnHeaderMenu
                      sortable
                      sortKey="requirement_type"
                      sort={sort}
                      onSortChange={onSortChange}
                      pin={pin}
                      onTogglePin={() => pinning.togglePinColumn("requirement_type")}
                    >
                      <RequirementListHeaderLabel label={t("workspace_products.requirements.data.views.requirement_type_column")} />
                    </RequirementColumnHeaderMenu>
                    <RequirementGridColumnResizer
                      onMouseDown={(event) => startResize("requirement_type", columnSnapshot, event)}
                    />
                  </th>
                );
              })()}
              {trailingExtraColumns.map((column) => {
                const pin = pinning.getColumnPinState(column.key);
                return (
                  <th
                    key={column.key}
                    className={cn("group/header relative", HEADER_CELL_FLUSH_CLASS, getPinnedHeaderClass(pin))}
                    style={getPinnedCellStyle(pin)}
                  >
                    <RequirementColumnHeaderMenu
                      sortable={Boolean(column.sortable)}
                      sortKey={column.sortable ? column.key : undefined}
                      sort={sort}
                      onSortChange={onSortChange}
                      pin={pin}
                      onTogglePin={() => pinning.togglePinColumn(column.key)}
                    >
                      <RequirementListHeaderLabel label={column.label} />
                    </RequirementColumnHeaderMenu>
                  </th>
                );
              })}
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
                  {/* 编号 / 标题默认不固定，按用户固定偏好动态 sticky；全隐藏时保留窄操作槽 */}
                  {showFallbackLeadingColumn && (() => {
                    const pin = pinning.getColumnPinState("fallback");
                    return (
                      <td
                        className={cn("relative", BODY_CELL_FLUSH_CLASS, getPinnedBodyClass(pin, { tone: pinnedRowTone }))}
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
                          {!readOnly && renderRowActionMenu(requirement)}
                        </div>
                        {selectHost === "fallback" && (
                          <RequirementGridHoverSelect
                            checked={isSelected}
                            onChange={() => toggleOne(requirement.id)}
                            ariaLabel={t("requirement_grid.data.select_row")}
                            hoverGroup="requirement"
                          />
                        )}
                      </td>
                    );
                  })()}
                  {isDisplayIdVisible && (() => {
                    const pin = pinning.getColumnPinState("display_id");
                    return (
                      <td
                        className={cn("relative", BODY_CELL_FLUSH_CLASS, getPinnedBodyClass(pin, { tone: pinnedRowTone }))}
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
                          {requirement.display_id ? (
                            <span className="min-w-0 flex-1 truncate text-left font-mono text-[12.5px] font-medium text-tertiary">
                              {requirement.display_id}
                            </span>
                          ) : (
                            <span className="min-w-0 flex-1 text-placeholder">—</span>
                          )}
                          {!readOnly && renderRowActionMenu(requirement)}
                        </div>
                        {selectHost === "display_id" && (
                          <RequirementGridHoverSelect
                            checked={isSelected}
                            onChange={() => toggleOne(requirement.id)}
                            ariaLabel={t("requirement_grid.data.select_row")}
                            hoverGroup="requirement"
                          />
                        )}
                      </td>
                    );
                  })()}
                  {isSourceDisplayIdVisible && (() => {
                    const pin = pinning.getColumnPinState("source_display_id");
                    return (
                      <td
                        className={cn(BODY_CELL_CLASS, "truncate", getPinnedBodyClass(pin, { tone: pinnedRowTone }))}
                        style={getPinnedCellStyle(pin)}
                      >
                        {requirement.source_display_id ? (
                          <span className="font-mono text-12 text-tertiary">{requirement.source_display_id}</span>
                        ) : (
                          <span className="text-placeholder">—</span>
                        )}
                      </td>
                    );
                  })()}
                  {isTitleVisible && (() => {
                    const pin = pinning.getColumnPinState("title");
                    const canEditTitle = canEditRequirementContent(
                      requirement,
                      !readOnly && Boolean(onUpdateContent)
                    );
                    const hasInlineMenu = !readOnly && !isDisplayIdVisible;
                    return (
                      <td
                        className={cn("relative", BODY_CELL_FLUSH_CLASS, getPinnedBodyClass(pin, { tone: pinnedRowTone }))}
                        style={getPinnedCellStyle(pin, {
                          width: titleColumnWidth,
                          minWidth: titleColumnWidth,
                          maxWidth: titleColumnWidth,
                        })}
                      >
                        <div className="flex h-full w-full min-w-0 items-center">
                          <RequirementInlineTitleCell
                            title={requirement.title}
                            canEdit={canEditTitle}
                            onSave={onUpdateContent ? (title) => onUpdateContent(requirement, { title }) : undefined}
                            className={cn(
                              "min-w-0 flex-1",
                              selectHost === "title" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : "px-page-x"
                            )}
                          />
                          {hasInlineMenu && <span className="shrink-0 pr-2">{renderRowActionMenu(requirement)}</span>}
                        </div>
                        {selectHost === "title" && (
                          <RequirementGridHoverSelect
                            checked={isSelected}
                            onChange={() => toggleOne(requirement.id)}
                            ariaLabel={t("requirement_grid.data.select_row")}
                            hoverGroup="requirement"
                          />
                        )}
                      </td>
                    );
                  })()}
                  {leadingExtraColumns.map((column) => {
                    const pin = pinning.getColumnPinState(column.key);
                    return (
                      <td
                        key={column.key}
                        className={cn(BODY_CELL_CLASS, getPinnedBodyClass(pin, { tone: pinnedRowTone }))}
                        style={getPinnedCellStyle(pin)}
                      >
                        {column.render(requirement)}
                      </td>
                    );
                  })}
                  {isModuleVisible && (() => {
                    const pin = pinning.getColumnPinState("module");
                    const canEditModule = Boolean(!readOnly && onModuleChange && !requirement.is_reference);
                    return (
                      <td
                        className={cn(BODY_CELL_FLUSH_CLASS, getPinnedBodyClass(pin, { tone: pinnedRowTone }))}
                        style={getPinnedCellStyle(pin)}
                      >
                        <RequirementInlineModuleCell
                          workspaceSlug={workspaceSlug}
                          productId={isCustomerScope ? undefined : productId}
                          projectCustomerId={isCustomerScope ? productId : undefined}
                          moduleId={requirement.module_id}
                          moduleName={requirement.module_name}
                          canEdit={canEditModule}
                          onChange={
                            onModuleChange
                              ? (moduleId, moduleName) => onModuleChange(requirement, moduleId, moduleName)
                              : undefined
                          }
                        />
                      </td>
                    );
                  })()}
                  {/* 总览列一律单行截断：描述是富文本，简单纯文本原地改、复杂富文本弹窗改 */}
                  {isDescriptionVisible && descriptionColumn && (() => {
                    const pin = pinning.getColumnPinState(descriptionColumn.key);
                    const canEditDescription = canEditRequirementContent(
                      requirement,
                      !readOnly && Boolean(onUpdateContent)
                    );
                    return (
                      <td
                        className={cn(
                          BODY_CELL_FLUSH_CLASS,
                          "truncate",
                          getPinnedBodyClass(pin, { tone: pinnedRowTone })
                        )}
                        style={getPinnedCellStyle(pin)}
                      >
                        <RequirementInlineDescriptionCell
                          workspaceSlug={workspaceSlug}
                          entityId={productId}
                          requirementId={requirement.id}
                          value={requirement.description_html}
                          canEdit={canEditDescription}
                          onSave={
                            onUpdateContent
                              ? (description_html) => onUpdateContent(requirement, { description_html })
                              : undefined
                          }
                        />
                      </td>
                    );
                  })()}
                  {isApprovalVisible && (() => {
                    const pin = pinning.getColumnPinState("approval");
                    return (
                      <td
                        className={cn(
                          BODY_CELL_CLASS,
                          "transition-colors duration-700",
                          getPinnedBodyClass(pin, { tone: pinnedRowTone }),
                          bulkEdit.isCellFlashed(requirement.id, "approval") && "!bg-success-subtle"
                        )}
                        style={getPinnedCellStyle(pin)}
                      >
                        <RequirementApprovalCell requirement={requirement} onOpenChangeRequest={onOpenChangeRequest} />
                      </td>
                    );
                  })()}
                  {!hiddenFieldIds.includes("status") && statusColumn && (() => {
                    const pin = pinning.getColumnPinState(statusColumn.key);
                    const canEditStatus = Boolean(!readOnly && onStatusChange && !requirement.is_reference);
                    return (
                      <td
                        className={cn(
                          BODY_CELL_FLUSH_CLASS,
                          "transition-colors duration-700",
                          getPinnedBodyClass(pin, { tone: pinnedRowTone }),
                          bulkEdit.isCellFlashed(requirement.id, "status") && "!bg-success-subtle"
                        )}
                        style={getPinnedCellStyle(pin)}
                      >
                        {/*
                          总览只读，状态格是唯一能改的格：悬停显编辑图标、点图标展开状态下拉，
                          点单元格其余区域走整行打开需求详情。
                        */}
                        <HoverEditableCell canEdit={canEditStatus} className="px-page-x">
                          {({ closeEditing }) => (
                            <RequirementStatusCell
                              status={requirement.status}
                              allowedStatuses={isCustomerScope ? CUSTOMER_REQUIREMENT_STATUSES : undefined}
                              disabledStatuses={isCustomerScope && requirement.is_locked ? ["closed"] : undefined}
                              pillDot
                              className="h-[22px] rounded-md px-2"
                              onClose={closeEditing}
                              onChange={
                                canEditStatus && onStatusChange
                                  ? (status) => onStatusChange(requirement.id, status)
                                  : undefined
                              }
                            />
                          )}
                        </HoverEditableCell>
                      </td>
                    );
                  })()}
                  {remainingBuiltinColumns.map((column) => {
                    if (hiddenFieldIds.includes(column.key)) return null;
                    const pin = pinning.getColumnPinState(column.key);
                    const isPlanningColumn =
                      column.key === "priority" ||
                      column.key === "assignee_id" ||
                      column.key === "start_date" ||
                      column.key === "target_date";
                    const canEditPlanning =
                      isPlanningColumn &&
                      canEditRequirementContent(requirement, !readOnly && Boolean(onBulkUpdateProperties));
                    return (
                      <td
                        key={column.key}
                        className={cn(
                          isPlanningColumn ? BODY_CELL_FLUSH_CLASS : BODY_CELL_CLASS,
                          "truncate transition-colors duration-700",
                          getPinnedBodyClass(pin, { tone: pinnedRowTone }),
                          bulkEdit.isCellFlashed(requirement.id, column.key) && "!bg-success-subtle"
                        )}
                        style={getPinnedCellStyle(pin)}
                      >
                        {column.key === "priority" ? (
                          <RequirementInlinePriorityCell
                            priority={requirement.priority}
                            canEdit={canEditPlanning}
                            onChange={(priority) => handleInlinePlanningUpdate(requirement, { priority })}
                          />
                        ) : column.key === "assignee_id" ? (
                          <RequirementInlineAssigneeCell
                            assigneeId={requirement.assignee_id}
                            canEdit={canEditPlanning}
                            onChange={(assignee_id) => handleInlinePlanningUpdate(requirement, { assignee_id })}
                          />
                        ) : column.key === "start_date" || column.key === "target_date" ? (
                          <RequirementInlineDateCell
                            columnKey={column.key}
                            value={requirement[column.key]}
                            startDate={requirement.start_date}
                            targetDate={requirement.target_date}
                            canEdit={canEditPlanning}
                            onChange={(nextDate) => handleInlinePlanningUpdate(requirement, { [column.key]: nextDate })}
                          />
                        ) : (
                          <BuiltinCellValue
                            columnKey={column.key}
                            values={requirement}
                            resolveParentTitle={resolveParentTitle}
                          />
                        )}
                      </td>
                    );
                  })}
                  {isRequirementTypeVisible && (() => {
                    const pin = pinning.getColumnPinState("requirement_type");
                    return (
                      <td
                        className={cn(BODY_CELL_CLASS, getPinnedBodyClass(pin, { tone: pinnedRowTone }))}
                        style={getPinnedCellStyle(pin)}
                      >
                        {onOpenRequirementTypeView ? (
                          <TableExternalLink
                            onClick={() => onOpenRequirementTypeView(requirement.requirement_type_id)}
                            title={t("workspace_products.requirements.data.views.open_requirement_type_view", {
                              name: requirementTypeNames[requirement.requirement_type_id] ?? "",
                            })}
                            className="text-12"
                          >
                            <span className="truncate">
                              {requirementTypeNames[requirement.requirement_type_id] ?? "—"}
                            </span>
                          </TableExternalLink>
                        ) : (
                          <span className="inline-flex h-[22px] max-w-full items-center rounded px-[7px] bg-layer-1 text-12 text-secondary">
                            <span className="truncate">
                              {requirementTypeNames[requirement.requirement_type_id] ?? "—"}
                            </span>
                          </span>
                        )}
                      </td>
                    );
                  })()}
                  {trailingExtraColumns.map((column) => {
                    const pin = pinning.getColumnPinState(column.key);
                    return (
                      <td
                        key={column.key}
                        className={cn(BODY_CELL_CLASS, getPinnedBodyClass(pin, { tone: pinnedRowTone }))}
                        style={getPinnedCellStyle(pin)}
                      >
                        {column.render(requirement)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
        {!requirements.length && (
          <div className="grid place-items-center p-10 text-center">
            <p className="text-13 text-secondary">
              {emptyText ?? t("workspace_products.requirements.data.views.empty")}
            </p>
          </div>
        )}
      </div>

      <div className="relative shrink-0">
        {!readOnly && (
          <RequirementBulkOperationsBar
            selectedCount={selectedIds.length}
            totalCount={totalCount}
            isSelectingAll={bulkEdit.isSelectingAll}
            onSelectAll={onFetchAllIds ? () => void bulkEdit.handleSelectAll() : undefined}
            disabled={isMutating || bulkEdit.isSubmitting}
            onClearSelection={() => setSelectedIds([])}
            isEditPanelOpen={bulkEdit.isPanelOpen}
            onToggleEditPanel={onBulkUpdateProperties ? bulkEdit.togglePanel : undefined}
            editPanel={
              onBulkUpdateProperties ? (
                <RequirementBulkEditPanel
                  entityKind={entityKind}
                  selectedCount={selectedIds.length}
                  knownRows={bulkEdit.knownRows}
                  closeReasons={closeReasons}
                  submitting={bulkEdit.isSubmitting}
                  onCancel={() => bulkEdit.setIsPanelOpen(false)}
                  onApply={bulkEdit.requestApply}
                />
              ) : undefined
            }
            submitReviewCount={submittableSelectedIds.length}
            onSubmitReview={onSubmitReview ? () => onSubmitReview(submittableSelectedIds) : undefined}
            onMoveToModule={
              onMoveToModule && movableSelectedIds.length > 0 ? () => onMoveToModule(movableSelectedIds) : undefined
            }
            onSetScope={onSetScope ? () => onSetScope(selectedIds) : undefined}
            convertCount={referenceSelectedRows.length}
            onConvertReferences={
              onConvertReferences
                ? () => {
                    onConvertReferences(referenceSelectedRows);
                    setSelectedIds([]);
                  }
                : undefined
            }
            clarifyCount={clarifiableSelectedRows.length}
            onClarify={
              onClarify && clarifiableSelectedRows.length > 0
                ? () => {
                    onClarify(clarifiableSelectedRows);
                    setSelectedIds([]);
                  }
                : undefined
            }
            deleteCount={deletableSelectedIds.length}
            onDelete={canDelete ? () => setIdsToDelete(deletableSelectedIds) : undefined}
          />
        )}
        <RequirementGridPagination
          totalCount={totalCount}
          perPage={perPage}
          pageIndex={currentPageOffset}
          isLoading={isLoading}
          onPageChange={(pageIndex) => onCursorChange(`${perPage}:${pageIndex}:0`)}
          onPerPageChange={onPerPageChange}
        />
      </div>

      <AlertModalCore
        isOpen={bulkEdit.pendingBeyondPageChanges !== null}
        isSubmitting={bulkEdit.isSubmitting}
        handleClose={bulkEdit.cancelBeyondPageApply}
        handleSubmit={bulkEdit.confirmBeyondPageApply}
        title={t("requirement_grid.bulk_edit.confirm_beyond_page_title", { count: selectedIds.length })}
        content={t("requirement_grid.bulk_edit.confirm_beyond_page_desc", {
          count: selectedIds.length,
          fields: bulkEdit.pendingFieldsSummary,
        })}
        primaryButtonText={{
          default: t("requirement_grid.bulk_edit.confirm_action"),
          loading: t("saving"),
        }}
        secondaryButtonText={t("cancel")}
      />

      <AlertModalCore
        isOpen={idsToDelete.length > 0}
        isSubmitting={isMutating}
        handleClose={() => setIdsToDelete([])}
        handleSubmit={() => void confirmDelete()}
        title={t(
          idsToDelete.length > 1
            ? "workspace_products.requirements.data.views.delete_many_title"
            : "workspace_products.requirements.data.views.delete_one_title"
        )}
        content={t(
          idsToDelete.length > 1
            ? "workspace_products.requirements.data.views.delete_many_description"
            : "workspace_products.requirements.data.views.delete_one_description",
          { count: idsToDelete.length }
        )}
        // AlertModalCore 的按钮默认是英文硬编码，本功能里的 version-history 也是显式传的
        primaryButtonText={{ default: t("delete"), loading: t("deleting") }}
        secondaryButtonText={t("cancel")}
      />
    </div>
  );
});
