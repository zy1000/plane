/**
 * 项目需求页的类型视图表格：选中某个需求类型后，这一类的字段排成列，格子直接改。
 *
 * 版式与产品需求页的类型视图（requirements/requirement-grid.tsx）一致 —— 编号 / 模块 / 标题
 * 左固定，内置列与自定义字段按类型布局交叉，子表单逐行展开、其余列 rowSpan 跨行。
 * 没有直接复用那张表：它假设整张表只属于一个产品，还带着建行、删行、提交评审、
 * 自有工具栏与筛选，项目页都用不上；这里只拿它的单元格编辑器与「改一格存一行」。
 *
 * 和产品页的两点不同：
 * 1. 一页可以横跨多个产品。能不能改按行看 —— 所属产品可编辑（editableProductIds）且
 *    不在评审中、未关闭；写入打这一行所属产品的 bulk-save，父项候选、附件归属也按行取产品。
 * 2. 项目侧特有的列（所属产品、工作项、审批）照旧显示；所属产品只在跨产品浏览时出现。
 */
import { type MouseEvent as ReactMouseEvent, useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownToLine, ArrowUpToLine, FolderOpenDot, Hash, Lock, Maximize2, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { v4 as uuidv4 } from "uuid";
import { useTranslation } from "@plane/i18n";
import { Tooltip } from "@plane/propel/tooltip";
import type {
  TProjectRequirement,
  TRequirementBatchSavePayload,
  TRequirementBatchSaveResponse,
  TRequirementField,
  TRequirementFilter,
  TRequirementFormRow,
  TRequirementItemStatus,
  TRequirementTypeSchema,
  TRequirementValue,
} from "@plane/types";
import { AlertModalCore, CustomMenu } from "@plane/ui";
import { cn } from "@plane/utils";
import { ProductChip } from "@/components/products/product-chip";
import { RequirementApprovalCell } from "@/components/products/requirements/approval/requirement-approval-cell";
import {
  BuiltinCellEditor,
  BuiltinCellValue,
  pickBuiltinValues,
} from "@/components/requirements/requirement-builtin-fields";
import {
  mergeBuiltinAndFields,
  REQUIREMENT_BUILTIN_TITLE_COLUMN,
} from "@/components/requirements/requirement-builtin-layout";
import {
  FORM_GUTTER_COLUMN_WIDTH,
  FORM_ROW_NUMBER_COLUMN_WIDTH,
  getFormRows,
  getMaxFormRows,
  getPinnedBodyClass,
  getPinnedCellStyle,
  type TPinnedBodyTone,
  getRequirementColumnWidth,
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
} from "@/components/requirements/requirement-grid-shared";
import { RequirementIdentifier } from "@/components/requirements/requirement-identifier";
import {
  useRequirementColumnPinning,
  type TPinningLeafColumn,
} from "@/components/requirements/use-requirement-column-pinning";
import { createEmptyRequirementData } from "@/components/requirements/requirement-row-data";
import {
  canEditRequirementContent,
  isRequirementClosed,
  RequirementStatusCell,
} from "@/components/requirements/requirement-status-cell";
import { SubformRowHandle } from "@/components/requirements/subform-row-handle";
import { resolveRequirementSubformVisibility, SubformFilterSummaryCells } from "@/components/requirements/subform-filter";
import { useProgressiveRows } from "@/components/requirements/use-progressive-rows";
import { useRequirementAssetUploadByEntity } from "@/components/requirements/use-requirement-asset-upload";
import { useRequirementRowAutosave } from "@/components/requirements/use-requirement-row-autosave";
import { getSubformDropEdgeClass, moveFormRow, useSubformRowDnd } from "@/components/requirements/use-subform-row-dnd";
import {
  PROJECT_REQUIREMENT_ACTION_COLUMN_LABEL,
  PROJECT_REQUIREMENT_ACTION_COLUMN_WIDTH,
  PROJECT_REQUIREMENT_ACTION_HEADER_CLASS,
  ProjectRequirementActionCell,
} from "./project-requirement-action-column";
import { COLUMN_ICONS, COLUMN_LABEL_KEYS } from "./project-requirements-columns";

/** 首屏先画多少行（按子表单展开后的 tr 数估），其余在 transition 里补齐 —— 同产品类型视图 */
const FIRST_PAINT_ROW_BUDGET = 24;

type TProps = {
  workspaceSlug: string;
  /** 外层滚动容器的宽度：标题列吃掉剩余宽度要用。滚动容器归外壳，空态与这张表共用一个 */
  containerWidth: number;
  /** 子表单行菜单的 portal 宿主（挂在滚动容器外），避免 sticky 标题列把菜单盖住 */
  menuPortalEl: HTMLElement | null;
  requirementType: TRequirementTypeSchema;
  requirements: TProjectRequirement[];
  /** 自定义字段 / 子表列筛选条件，用于按命中的子行裁剪展示 */
  filters?: TRequirementFilter[];
  /** 「显示」里关掉的列：内置列 key / 字段 UUID / product · issues · approval */
  hiddenIds: string[];
  /** 独立固定的列 ID 列表；空数组表示不固定 */
  pinnedIds: string[];
  onPinnedIdsChange: (columnIds: string[]) => void;
  /** 跨产品浏览（左栏没选具体产品）时才出「所属产品」列 */
  showProductColumn: boolean;
  /** 关联管理权限：勾选（解除关联）与改状态共用 */
  canManage: boolean;
  selectedIds: string[];
  onToggleOne: (requirementId: string) => void;
  onToggleAll: () => void;
  /** 行尾「操作」列的解除关联（先弹确认，由页面负责） */
  onUnlink: (requirementId: string) => void;
  isMutating?: boolean;
  /** 当前用户能改需求内容的产品 */
  editableProductIds: Set<string>;
  /** 存一行：打这一行所属产品的 bulk-save */
  onSaveRow: (productId: string, payload: TRequirementBatchSavePayload) => Promise<TRequirementBatchSaveResponse>;
  onOpenDetail: (requirementId: string) => void;
  onStatusChange?: (requirementId: string, status: TRequirementItemStatus) => void;
};

/** 这一行为什么不能改。null = 能改 */
const getReadOnlyReason = (requirement: TProjectRequirement, editableProductIds: Set<string>) => {
  if (!requirement.product_id || !editableProductIds.has(requirement.product_id)) {
    return `你没有「${requirement.product_name ?? "所属产品"}」的编辑权限，只能查看`;
  }
  if (requirement.is_locked) return "评审中，通过或撤回后才能修改";
  if (isRequirementClosed(requirement)) return "已关闭的需求不能修改";
  return null;
};

export const ProjectRequirementTypeTable = (props: TProps) => {
  const {
    workspaceSlug,
    containerWidth,
    menuPortalEl,
    requirementType,
    requirements,
    filters,
    hiddenIds,
    pinnedIds,
    onPinnedIdsChange,
    showProductColumn: showProductColumnProp,
    canManage,
    selectedIds,
    onToggleOne,
    onToggleAll,
    onUnlink,
    isMutating,
    editableProductIds,
    onSaveRow,
    onOpenDetail,
    onStatusChange,
  } = props;
  const { t } = useTranslation();
  /** 待确认删除的子表单行。改动即时落库、没有撤销，所以一律二次确认 */
  const [childRowToDelete, setChildRowToDelete] = useState<{
    requirementId: string;
    formId: string;
    rowId: string;
  } | null>(null);
  const [expandedSubforms, setExpandedSubforms] = useState<Set<string>>(() => new Set());
  const [pinnedSubRowIds, setPinnedSubRowIds] = useState<Set<string>>(() => new Set());
  const filtersSignature = useMemo(() => JSON.stringify(filters ?? []), [filters]);
  useEffect(() => {
    setExpandedSubforms(new Set());
    setPinnedSubRowIds(new Set());
  }, [filtersSignature]);
  const toggleExpandSubform = useCallback((requirementId: string, formId: string) => {
    const expandKey = `${requirementId}:${formId}`;
    setExpandedSubforms((prev) => {
      const next = new Set(prev);
      if (next.has(expandKey)) next.delete(expandKey);
      else next.add(expandKey);
      return next;
    });
  }, []);

  const requirementsById = useMemo(
    () => new Map(requirements.map((requirement) => [requirement.id, requirement])),
    [requirements]
  );

  // --- 保存：按行所属产品分发 ---------------------------------------------
  const saveRow = useCallback(
    (payload: TRequirementBatchSavePayload) => {
      const requirementId = payload.updates[0]?.id;
      const productId = requirementId ? requirementsById.get(requirementId)?.product_id : null;
      if (!productId) return Promise.reject({ error: "Unable to save this requirement." });
      return onSaveRow(productId, payload);
    },
    [onSaveRow, requirementsById]
  );
  const autosave = useRequirementRowAutosave({ requirements, onSave: saveRow });
  const uploadFor = useRequirementAssetUploadByEntity({ workspaceSlug });

  // --- 列 ----------------------------------------------------------------
  const isHidden = useCallback((id: string) => hiddenIds.includes(id), [hiddenIds]);
  const activeFields = useMemo(() => requirementType.fields.filter((field) => field.is_active), [requirementType]);
  // 保留类型里配置的字段顺序，只按显隐 / 停用过滤（子表单的子字段同理）
  const visibleRootFields = useMemo(
    () =>
      activeFields
        .filter((field) => !hiddenIds.includes(field.id))
        .map((field) =>
          field.field_type === "form"
            ? Object.assign({}, field, {
                children: field.children.filter((child) => child.is_active && !hiddenIds.includes(child.id)),
              })
            : field
        ),
    [activeFields, hiddenIds]
  );
  const formFields = visibleRootFields.filter((field) => field.field_type === "form");
  const orderedColumns = useMemo(
    () =>
      mergeBuiltinAndFields("product", requirementType.builtin_fields, visibleRootFields).filter(
        (descriptor) => descriptor.kind !== "builtin" || !hiddenIds.includes(descriptor.entry.key)
      ),
    [requirementType.builtin_fields, visibleRootFields, hiddenIds]
  );
  const showDisplayIdColumn = !isHidden("display_id");
  const showModuleColumn = !isHidden("module");
  const showTitleColumn = !isHidden("title");
  const showFallbackLeadingColumn = !showDisplayIdColumn && !showModuleColumn && !showTitleColumn;
  const showProductColumn = showProductColumnProp && !isHidden("product");
  const showIssuesColumn = !isHidden("issues");
  const showApprovalColumn = !isHidden("approval");
  const leadingActionHost: "display_id" | "module" | "title" | "fallback" = showDisplayIdColumn
    ? "display_id"
    : showModuleColumn
      ? "module"
      : showTitleColumn
        ? "title"
        : "fallback";
  const selectHost = canManage ? leadingActionHost : null;
  const fallbackLeadingWidth = showFallbackLeadingColumn ? REQUIREMENT_GRID_FALLBACK_LEADING_WIDTH : 0;
  /** 子表单行首的序号 / 拖拽把手与末尾的 + ⋯：整页只读时收起 */
  const showActionGutter = requirements.some((requirement) => getReadOnlyReason(requirement, editableProductIds) === null);

  const { getWidth, startResize } = useRequirementGridColumnResize();

  const gutterWidth = formFields.reduce(
    (sum, field) =>
      field.children.length && showActionGutter ? sum + FORM_GUTTER_COLUMN_WIDTH + FORM_ROW_NUMBER_COLUMN_WIDTH : sum,
    0
  );
  /** 行尾「操作」列（解除关联），与勾选同一个权限 */
  const actionColumnWidth = canManage ? PROJECT_REQUIREMENT_ACTION_COLUMN_WIDTH : 0;
  const defaultNonTitleWidth =
    fallbackLeadingWidth +
    (showDisplayIdColumn ? REQUIREMENT_GRID_COLUMN_WIDTH : 0) + // 编号
    (showModuleColumn ? REQUIREMENT_GRID_COLUMN_WIDTH : 0) +
    (showProductColumn ? REQUIREMENT_GRID_COLUMN_WIDTH : 0) +
    orderedColumns.reduce((sum, descriptor) => {
      if (descriptor.kind === "builtin") return sum + getRequirementColumnWidth(descriptor.entry.key);
      const field = descriptor.field;
      if (field.field_type !== "form" || !field.children.length) return sum + REQUIREMENT_GRID_COLUMN_WIDTH;
      return sum + field.children.length * REQUIREMENT_GRID_COLUMN_WIDTH;
    }, 0) +
    gutterWidth +
    (showIssuesColumn ? REQUIREMENT_GRID_COLUMN_WIDTH : 0) +
    (showApprovalColumn ? REQUIREMENT_GRID_COLUMN_WIDTH : 0) +
    actionColumnWidth;
  const defaultTitleColumnWidth = resolveRequirementTitleColumnWidth(containerWidth, defaultNonTitleWidth);
  const columnSnapshot = useMemo(() => {
    const snapshot: Record<string, number> = {};
    if (showDisplayIdColumn) snapshot.display_id = REQUIREMENT_GRID_COLUMN_WIDTH;
    if (showTitleColumn) snapshot.title = defaultTitleColumnWidth;
    if (showModuleColumn) snapshot.module = REQUIREMENT_GRID_COLUMN_WIDTH;
    if (showProductColumn) snapshot.product = REQUIREMENT_GRID_COLUMN_WIDTH;
    orderedColumns.forEach((descriptor) => {
      if (descriptor.kind === "builtin") {
        snapshot[descriptor.entry.key] = getRequirementColumnWidth(descriptor.entry.key);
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
    if (showIssuesColumn) snapshot.issues = REQUIREMENT_GRID_COLUMN_WIDTH;
    if (showApprovalColumn) snapshot.approval = REQUIREMENT_GRID_COLUMN_WIDTH;
    return snapshot;
  }, [
    defaultTitleColumnWidth,
    orderedColumns,
    showApprovalColumn,
    showDisplayIdColumn,
    showIssuesColumn,
    showModuleColumn,
    showProductColumn,
    showTitleColumn,
  ]);
  const displayIdWidth = showDisplayIdColumn ? getWidth("display_id", REQUIREMENT_GRID_COLUMN_WIDTH) : 0;
  const moduleWidth = showModuleColumn ? getWidth("module", REQUIREMENT_GRID_COLUMN_WIDTH) : 0;
  const titleColumnWidth = showTitleColumn ? getWidth("title", defaultTitleColumnWidth) : 0;
  const tableWidth =
    fallbackLeadingWidth +
    Object.entries(columnSnapshot).reduce((sum, [key, width]) => sum + getWidth(key, width), 0) +
    gutterWidth +
    actionColumnWidth;

  const leafColumns = useMemo<TPinningLeafColumn[]>(() => {
    const cols: TPinningLeafColumn[] = [];
    if (showFallbackLeadingColumn) cols.push({ id: "fallback", width: fallbackLeadingWidth, pinnable: false });
    if (showDisplayIdColumn) {
      cols.push({ id: "display_id", label: t("requirements.identifier.column"), width: displayIdWidth });
    }
    if (showModuleColumn) {
      cols.push({ id: "module", label: t("requirement_modules.column"), width: moduleWidth });
    }
    if (showTitleColumn) {
      cols.push({
        id: "title",
        label: t(REQUIREMENT_BUILTIN_TITLE_COLUMN.labelKey),
        width: titleColumnWidth,
      });
    }
    if (showProductColumn) {
      cols.push({
        id: "product",
        label: t(COLUMN_LABEL_KEYS.product ?? ""),
        width: getWidth("product", REQUIREMENT_GRID_COLUMN_WIDTH),
      });
    }
    orderedColumns.forEach((descriptor) => {
      if (descriptor.kind === "builtin") {
        const entry = descriptor.entry;
        cols.push({
          id: entry.key,
          label: t(entry.column.labelKey),
          width: getWidth(entry.key, getRequirementColumnWidth(entry.key)),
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
    if (showIssuesColumn) {
      cols.push({
        id: "issues",
        label: t(COLUMN_LABEL_KEYS.issues ?? ""),
        width: getWidth("issues", REQUIREMENT_GRID_COLUMN_WIDTH),
      });
    }
    if (showApprovalColumn) {
      cols.push({
        id: "approval",
        label: t(COLUMN_LABEL_KEYS.approval ?? ""),
        width: getWidth("approval", REQUIREMENT_GRID_COLUMN_WIDTH),
      });
    }
    if (canManage) {
      cols.push({ id: "actions", width: actionColumnWidth, pinnable: false });
    }
    return cols;
  }, [
    actionColumnWidth,
    canManage,
    displayIdWidth,
    fallbackLeadingWidth,
    getWidth,
    moduleWidth,
    orderedColumns,
    showActionGutter,
    showApprovalColumn,
    showDisplayIdColumn,
    showFallbackLeadingColumn,
    showIssuesColumn,
    showModuleColumn,
    showProductColumn,
    showTitleColumn,
    t,
    titleColumnWidth,
  ]);

  const pinning = useRequirementColumnPinning({
    leafColumns,
    pinnedIds,
    onPinnedIdsChange,
    containerWidth,
  });

  /** 父项标题只从本页已有的行里解析 —— 跨产品补齐要按产品发 N 次请求，同「全部」视图 */
  const resolveParentTitle = useCallback(
    (parentId: string) => requirementsById.get(parentId)?.title,
    [requirementsById]
  );

  // --- 写 ------------------------------------------------------------------
  const setRootValue = (requirementId: string, fieldId: string, value: TRequirementValue) =>
    autosave.updateData(requirementId, (data) => ({ ...data, [fieldId]: value }));

  const setChildValue = (requirementId: string, formId: string, rowId: string, childId: string, value: TRequirementValue) => {
    if (filters?.length) {
      setPinnedSubRowIds((prev) => (prev.has(rowId) ? prev : new Set(prev).add(rowId)));
    }
    autosave.updateData(requirementId, (data) => ({
      ...data,
      [formId]: getFormRows(data, formId).map((row) =>
        row.id === rowId ? Object.assign({}, row, { values: { ...row.values, [childId]: value } }) : row
      ),
    }));
  };

  const insertFormRow = (
    requirementId: string,
    form: TRequirementField,
    anchor?: { beforeRowId?: string; afterRowId?: string }
  ) => {
    const newRowId = uuidv4();
    if (filters?.length) {
      setPinnedSubRowIds((prev) => new Set(prev).add(newRowId));
    }
    autosave.updateData(requirementId, (data) => {
      const rows = [...getFormRows(data, form.id)];
      const row: TRequirementFormRow = { id: newRowId, values: createEmptyRequirementData(form.children) };
      let insertIndex = rows.length;
      if (anchor?.beforeRowId) {
        const idx = rows.findIndex((item) => item.id === anchor.beforeRowId);
        if (idx >= 0) insertIndex = idx;
      } else if (anchor?.afterRowId) {
        const idx = rows.findIndex((item) => item.id === anchor.afterRowId);
        if (idx >= 0) insertIndex = idx + 1;
      }
      rows.splice(insertIndex, 0, row);
      return { ...data, [form.id]: rows };
    });
  };

  const confirmDeleteFormRow = () => {
    if (!childRowToDelete) return;
    const { requirementId, formId, rowId } = childRowToDelete;
    autosave.updateData(requirementId, (data) => ({
      ...data,
      [formId]: getFormRows(data, formId).filter((row) => row.id !== rowId),
    }));
    setChildRowToDelete(null);
  };

  /** 子表单行拖拽重排。groupId 是 `${需求id}:${子表单id}`，同产品类型视图 */
  const { getRowRef, getDropRef, isDragging, dropEdgeOf } = useSubformRowDnd({
    onReorder: ({ groupId, sourceRowId, targetRowId, edge }) => {
      const [requirementId, formId] = groupId.split(":");
      const current = autosave.getRow(requirementId);
      if (!current) return;
      const rows = getFormRows(current.data, formId);
      const next = moveFormRow(rows, sourceRowId, targetRowId, edge);
      // 落在相邻那条边上等于没动，别发一次空保存去 bump version
      if (next === rows) return;
      autosave.updateData(requirementId, (data) => ({ ...data, [formId]: next }));
    },
  });

  // --- 行 ------------------------------------------------------------------
  const visibleRequirements = useProgressiveRows(requirements, {
    budget: FIRST_PAINT_ROW_BUDGET,
    weigh: (requirement) => Math.max(1, getMaxFormRows(requirement.data ?? {}, formFields)),
  });
  const allSelected = requirements.length > 0 && requirements.every((requirement) => selectedIds.includes(requirement.id));

  const renderRequirementRows = (requirement: TProjectRequirement) => {
    const key = requirement.id;
    const productId = requirement.product_id ?? "";
    const localRow = autosave.getRow(key);
    const saveState = autosave.getSaveState(key);
    // 本地值优先：正在保存中的改动还没回到 requirements 里
    const data = localRow?.data ?? requirement.data ?? {};
    const builtin = localRow?.builtin ?? pickBuiltinValues(requirement);
    const readOnlyReason = getReadOnlyReason(requirement, editableProductIds);
    const isRowEditable = readOnlyReason === null && canEditRequirementContent(requirement, true);
    const isSelected = selectedIds.includes(key);
    const parentScope = { workspaceSlug, productId };
    const uploadAsset = uploadFor(productId);
    const subformVisByForm = resolveRequirementSubformVisibility({
      requirementId: key,
      data,
      formFields,
      filters,
      expandedFormKeys: expandedSubforms,
      pinnedSubRowIds,
    });
    const totalRows = Math.max(
      1,
      ...formFields.map((form) => subformVisByForm.get(form.id)?.displayRowCount ?? 1)
    );
    // 行底色同产品类型视图：评审中 > 已关闭 > 保存失败 > 选中 > 正常
    const rowStateClass = requirement.is_locked
      ? requirement.pending_change_type === "delete"
        ? "bg-danger-subtle/25 opacity-70"
        : "bg-warning-subtle/20 opacity-80"
      : isRequirementClosed(requirement)
        ? "bg-surface-1 opacity-60 group-hover/requirement:bg-layer-transparent-hover"
        : saveState.error
          ? "bg-danger-subtle/25"
          : isSelected
            ? "bg-accent-primary/5 group-hover/requirement:bg-accent-primary/10"
            : "bg-surface-1 group-hover/requirement:bg-layer-transparent-hover";
    const groupCellClass = "transition-colors duration-150 motion-reduce:transition-none";
    const pinnedRowTone: TPinnedBodyTone = requirement.is_locked
      ? requirement.pending_change_type === "delete"
        ? "danger"
        : "warning"
      : isRequirementClosed(requirement)
        ? "default"
        : saveState.error
          ? "danger"
          : isSelected
            ? "selected"
            : "default";
    const widthStyle = (width: number) => ({ width, minWidth: width, maxWidth: width });
    const rowSelectCheckbox = (
      <RequirementGridHoverSelect
        checked={isSelected}
        onChange={() => onToggleOne(key)}
        ariaLabel={t("requirement_grid.data.select_row")}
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
    const rowStatusBadges = (
      <>
        {readOnlyReason && (
          <Tooltip tooltipContent={readOnlyReason}>
            <span className="grid size-5 shrink-0 place-items-center text-placeholder" aria-label={readOnlyReason}>
              <Lock className="size-3.5" />
            </span>
          </Tooltip>
        )}
        {saveState.error && (
          <span className="shrink-0 text-11 text-danger-primary" title={saveState.error}>
            {t("requirement_grid.data.conflict")}
          </span>
        )}
      </>
    );

    return (
      <tbody key={key} className="group/requirement">
        {Array.from({ length: totalRows }, (_, rowIndex) => {
          const isFirstRow = rowIndex === 0;
          const renderKey = `${key}-${
            formFields
              .map((form) => {
                const vis = subformVisByForm.get(form.id);
                if (!vis) return "";
                const summaryIdx = Math.max(1, vis.visibleRows.length);
                if (vis.showSummaryBar && rowIndex === summaryIdx) return `${form.id}:summary`;
                return vis.visibleRows[rowIndex]?.id ?? "";
              })
              .filter(Boolean)
              .join("-") || `row-${rowIndex}`
          }`;
          return (
            <tr
              key={renderKey}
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
                      {rowStatusBadges}
                      {openDetailButton(true)}
                    </div>
                    {selectHost === "fallback" && rowSelectCheckbox}
                  </td>
                );
              })()}
              {isFirstRow && showDisplayIdColumn && (() => {
                const pin = pinning.getColumnPinState("display_id");
                return (
                  <td
                    rowSpan={totalRows}
                    className={cn(
                      "relative",
                      REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
                      groupCellClass,
                      getPinnedBodyClass(pin, { tone: pinnedRowTone })
                    )}
                    style={getPinnedCellStyle(pin, widthStyle(displayIdWidth))}
                  >
                    <div
                      className={cn(
                        "flex h-full w-full min-w-0 items-center gap-1.5",
                        selectHost === "display_id" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : "px-page-x"
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {requirement.display_id ? (
                          <button
                            type="button"
                            onClick={() => onOpenDetail(key)}
                            className="min-w-0 truncate text-left hover:text-accent-primary"
                          >
                            <RequirementIdentifier displayId={requirement.display_id} size="md" />
                          </button>
                        ) : (
                          <span className="text-placeholder">—</span>
                        )}
                      </span>
                      {!showTitleColumn && leadingActionHost === "display_id" && rowStatusBadges}
                    </div>
                    {selectHost === "display_id" && rowSelectCheckbox}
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
                      getPinnedBodyClass(pin, { tone: pinnedRowTone })
                    )}
                    style={getPinnedCellStyle(pin, widthStyle(moduleWidth))}
                  >
                    <div
                      className={cn(
                        "flex h-full w-full min-w-0 items-center gap-1.5",
                        selectHost === "module" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : "px-page-x"
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {requirement.module_name ? (
                          <span className="min-w-0 truncate text-secondary" title={requirement.module_name}>
                            {requirement.module_name}
                          </span>
                        ) : (
                          <span className="text-placeholder">—</span>
                        )}
                      </span>
                      {!showTitleColumn && leadingActionHost === "module" && rowStatusBadges}
                      {!showDisplayIdColumn && leadingActionHost === "module" && openDetailButton(false)}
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
                      isRowEditable && REQUIREMENT_GRID_CELL_EDITABLE_CLASS,
                      getPinnedBodyClass(pin, { tone: pinnedRowTone, editable: isRowEditable })
                    )}
                    style={getPinnedCellStyle(pin, widthStyle(titleColumnWidth))}
                  >
                    <div
                      className={cn(
                        "flex h-full w-full min-w-0 items-center gap-1.5",
                        selectHost === "title"
                          ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS
                          : isRowEditable
                            ? "pr-page-x"
                            : "px-page-x"
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        {isRowEditable ? (
                          <BuiltinCellEditor
                            columnKey="title"
                            values={builtin}
                            onChange={(patch) => autosave.updateBuiltin(key, patch)}
                            parentScope={parentScope}
                            rowId={key}
                            deferTextCommit
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => onOpenDetail(key)}
                            className="block w-full truncate text-left font-medium hover:text-accent-primary"
                          >
                            <BuiltinCellValue columnKey="title" values={builtin} />
                          </button>
                        )}
                      </span>
                      {rowStatusBadges}
                      {!showDisplayIdColumn && leadingActionHost === "title" && openDetailButton(false)}
                    </div>
                    {selectHost === "title" && rowSelectCheckbox}
                  </td>
                );
              })()}
              {isFirstRow && showProductColumn && (() => {
                const pin = pinning.getColumnPinState("product");
                return (
                  <td
                    rowSpan={totalRows}
                    className={cn(
                      "truncate",
                      REQUIREMENT_GRID_BODY_CELL_CLASS,
                      groupCellClass,
                      getPinnedBodyClass(pin, { tone: pinnedRowTone })
                    )}
                    style={getPinnedCellStyle(pin)}
                  >
                    {requirement.product_id ? (
                      <ProductChip
                        identifier={requirement.product_identifier}
                        name={requirement.product_name}
                        href={`/${workspaceSlug}/products/${requirement.product_id}/requirements`}
                        hideIcon
                      />
                    ) : (
                      <span className="text-placeholder">—</span>
                    )}
                  </td>
                );
              })()}
              {orderedColumns.flatMap((descriptor) => {
                if (descriptor.kind === "builtin") {
                  if (!isFirstRow) return [];
                  const column = descriptor.entry;
                  const pin = pinning.getColumnPinState(column.key);
                  const cellEditable = isRowEditable && column.key !== "status";
                  return [
                    <td
                      key={column.key}
                      rowSpan={totalRows}
                      className={cn(
                        REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
                        groupCellClass,
                        cellEditable && REQUIREMENT_GRID_CELL_EDITABLE_CLASS,
                        getPinnedBodyClass(pin, { tone: pinnedRowTone, editable: cellEditable })
                      )}
                      style={getPinnedCellStyle(pin)}
                    >
                      {column.key === "status" ? (
                        // 需求级交付状态走项目端点，看关联管理权限；closed 行要能重开，不受行级只读影响
                        <div className={REQUIREMENT_GRID_CELL_PAD_CLASS}>
                          <RequirementStatusCell
                            status={requirement.status}
                            onChange={canManage && onStatusChange ? (next) => onStatusChange(key, next) : undefined}
                          />
                        </div>
                      ) : isRowEditable ? (
                        <BuiltinCellEditor
                          columnKey={column.key}
                          values={builtin}
                          onChange={(patch) => autosave.updateBuiltin(key, patch)}
                          parentScope={parentScope}
                          rowId={key}
                          deferTextCommit
                        />
                      ) : (
                        <div className={REQUIREMENT_GRID_CELL_PAD_CLASS}>
                          <BuiltinCellValue columnKey={column.key} values={builtin} resolveParentTitle={resolveParentTitle} />
                        </div>
                      )}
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
                        isRowEditable && REQUIREMENT_GRID_CELL_EDITABLE_CLASS,
                        getPinnedBodyClass(pin, { tone: pinnedRowTone, editable: isRowEditable })
                      )}
                      style={getPinnedCellStyle(pin)}
                    >
                      {isRowEditable ? (
                        <LeafEditor
                          field={field}
                          value={data[field.id]}
                          siblings={data}
                          workspaceSlug={workspaceSlug}
                          entityId={productId}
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
                const formVis = subformVisByForm.get(form.id);
                const visibleFormRows = formVis?.visibleRows ?? getFormRows(data, form.id);
                const summaryRowIndex = Math.max(1, visibleFormRows.length);
                if (formVis?.showSummaryBar && rowIndex === summaryRowIndex) {
                  return [
                    <SubformFilterSummaryCells
                      key={`${form.id}-filter-summary`}
                      form={form}
                      showActionGutter={showActionGutter}
                      pinning={pinning}
                      pinnedRowTone={pinnedRowTone}
                      totalCount={formVis.fullRows.length}
                      matchedCount={formVis.matchedRowIds.size}
                      hiddenCount={formVis.hiddenCount}
                      isExpanded={formVis.isExpanded}
                      onToggleExpand={() => toggleExpandSubform(key, form.id)}
                    />,
                  ];
                }
                const row = visibleFormRows[rowIndex];
                const originalRowIndex = row ? (formVis?.originalIndexById.get(row.id) ?? rowIndex) : rowIndex;
                const isUnmatchedSubRow = Boolean(
                  row && formVis?.hasActiveFilter && formVis.isExpanded && !formVis.matchedRowIds.has(row.id)
                );
                const unmatchedCellClass = isUnmatchedSubRow ? "bg-layer-1/60 text-tertiary opacity-70" : "";
                // 「新增子行」挂在本组可见数据末行的沟槽上。组是空的时候末行就是第 0 行
                const isLastFormRow = rowIndex === Math.max(0, visibleFormRows.length - 1);
                const isRowDraggable = Boolean(row) && isRowEditable;
                const dragGroupId = `${key}:${form.id}`;
                const dragRowKey = `${dragGroupId}:${row?.id ?? ""}`;
                const dragCellClass = isRowDraggable
                  ? cn(getSubformDropEdgeClass(dropEdgeOf(dragRowKey)), isDragging(dragRowKey) && "opacity-40")
                  : "";
                const dragPayload = { groupId: dragGroupId, rowId: row?.id ?? "", rowKey: dragRowKey };
                const childCells = form.children.map((child) => {
                  const childPin = pinning.getColumnPinState(child.id);
                  const childEditable = Boolean(row && isRowEditable);
                  return (
                    <td
                      key={`${form.id}-${child.id}`}
                      ref={isRowDraggable ? getDropRef(`${dragRowKey}#${child.id}`, dragPayload) : undefined}
                      className={cn(
                        REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
                        groupCellClass,
                        childEditable && REQUIREMENT_GRID_CELL_EDITABLE_CLASS,
                        !childPin.isPinned && unmatchedCellClass,
                        getPinnedBodyClass(childPin, { tone: pinnedRowTone, editable: childEditable }),
                        isUnmatchedSubRow && childPin.isPinned && "opacity-70",
                        dragCellClass
                      )}
                      style={getPinnedCellStyle(childPin)}
                    >
                      {row ? (
                        isRowEditable ? (
                          <LeafEditor
                            field={child}
                            value={row.values[child.id]}
                            siblings={row.values}
                            workspaceSlug={workspaceSlug}
                            entityId={productId}
                            onChange={(value) => setChildValue(key, form.id, row.id, child.id, value)}
                            onUpload={uploadAsset}
                            deferTextCommit
                          />
                        ) : (
                          <div className={REQUIREMENT_GRID_CELL_PAD_CLASS}>
                            <LeafValue
                              field={child}
                              value={row.values[child.id]}
                              siblings={row.values}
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
                      !rowNumPin.isPinned && unmatchedCellClass,
                      groupCellClass,
                      getPinnedBodyClass(rowNumPin, { tone: pinnedRowTone }),
                      isUnmatchedSubRow && rowNumPin.isPinned && "opacity-70",
                      dragCellClass
                    )}
                    style={getPinnedCellStyle(rowNumPin)}
                  >
                    {row && (
                      <SubformRowHandle
                        index={originalRowIndex + 1}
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
                      !gutterPin.isPinned && unmatchedCellClass,
                      groupCellClass,
                      getPinnedBodyClass(gutterPin, { tone: pinnedRowTone }),
                      isUnmatchedSubRow && gutterPin.isPinned && "opacity-70",
                      dragCellClass
                    )}
                    style={getPinnedCellStyle(gutterPin)}
                  >
                    {isRowEditable ? (
                      <div className="flex items-center justify-center gap-0.5">
                        {/* 空组时常显 —— 那一排格子什么都没有，再藏进 hover 就没人找得到第一行怎么加 */}
                        {isLastFormRow && (
                          <button
                            type="button"
                            onClick={() => insertFormRow(key, form)}
                            aria-label={t("requirement_grid.data.add_child")}
                            title={t("requirement_grid.data.add_child")}
                            className={cn(
                              "grid size-6 shrink-0 place-items-center rounded transition-colors hover:bg-layer-transparent-hover hover:text-accent-primary motion-reduce:transition-none",
                              row
                                ? "text-tertiary opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                                : "text-accent-primary"
                            )}
                          >
                            <Plus className="size-3.5" />
                          </button>
                        )}
                        {row ? (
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
                            <CustomMenu.MenuItem
                              onClick={() => insertFormRow(key, form, { beforeRowId: row.id })}
                            >
                              <MenuRowLabel icon={ArrowUpToLine} label={t("requirement_grid.data.insert_above")} />
                            </CustomMenu.MenuItem>
                            <CustomMenu.MenuItem
                              onClick={() => insertFormRow(key, form, { afterRowId: row.id })}
                            >
                              <MenuRowLabel icon={ArrowDownToLine} label={t("requirement_grid.data.insert_below")} />
                            </CustomMenu.MenuItem>
                            <CustomMenu.MenuItem
                              onClick={() => setChildRowToDelete({ requirementId: key, formId: form.id, rowId: row.id })}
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
              {isFirstRow && showIssuesColumn && (() => {
                const pin = pinning.getColumnPinState("issues");
                return (
                  <td
                    rowSpan={totalRows}
                    className={cn(
                      "truncate",
                      REQUIREMENT_GRID_BODY_CELL_CLASS,
                      groupCellClass,
                      getPinnedBodyClass(pin, { tone: pinnedRowTone })
                    )}
                    style={getPinnedCellStyle(pin)}
                  >
                    <IssueProgress requirement={requirement} />
                  </td>
                );
              })()}
              {isFirstRow && showApprovalColumn && (() => {
                const pin = pinning.getColumnPinState("approval");
                return (
                  <td
                    rowSpan={totalRows}
                    className={cn(
                      REQUIREMENT_GRID_BODY_CELL_CLASS,
                      groupCellClass,
                      getPinnedBodyClass(pin, { tone: pinnedRowTone })
                    )}
                    style={getPinnedCellStyle(pin)}
                  >
                    <RequirementApprovalCell requirement={requirement} />
                  </td>
                );
              })()}
              {isFirstRow && canManage && (
                <ProjectRequirementActionCell
                  rowSpan={totalRows}
                  cellClassName={cn(REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS, groupCellClass)}
                  rowClassName={rowStateClass}
                  disabled={isMutating}
                  onUnlink={() => onUnlink(key)}
                />
              )}
            </tr>
          );
        })}
      </tbody>
    );
  };

  const leadingHeaderClassName = cn("group/header relative", REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS);
  const headerWidthStyle = (width: number) => ({ width, minWidth: width, maxWidth: width });

  return (
    <>
      <table className={REQUIREMENT_GRID_TABLE_CLASS} style={{ width: tableWidth }}>
        <colgroup>
          {showFallbackLeadingColumn && <col style={{ width: fallbackLeadingWidth }} />}
          {showDisplayIdColumn && <col style={{ width: displayIdWidth }} />}
          {showModuleColumn && <col style={{ width: moduleWidth }} />}
          {showTitleColumn && <col style={{ width: titleColumnWidth }} />}
          {showProductColumn && <col style={{ width: getWidth("product", REQUIREMENT_GRID_COLUMN_WIDTH) }} />}
          {orderedColumns.flatMap((descriptor) => {
            if (descriptor.kind === "builtin") {
              const columnKey = descriptor.entry.key;
              return [<col key={columnKey} style={{ width: getWidth(columnKey, getRequirementColumnWidth(columnKey)) }} />];
            }
            const field = descriptor.field;
            return field.field_type !== "form" || !field.children.length
              ? [<col key={field.id} style={{ width: getWidth(field.id, REQUIREMENT_GRID_COLUMN_WIDTH) }} />]
              : [
                  ...(showActionGutter ? [<col key={`${field.id}-row-number`} style={{ width: FORM_ROW_NUMBER_COLUMN_WIDTH }} />] : []),
                  ...field.children.map((child) => (
                    <col key={child.id} style={{ width: getWidth(child.id, REQUIREMENT_GRID_COLUMN_WIDTH) }} />
                  )),
                  ...(showActionGutter ? [<col key={`${field.id}-gutter`} style={{ width: FORM_GUTTER_COLUMN_WIDTH }} />] : []),
                ];
          })}
          {showIssuesColumn && <col style={{ width: getWidth("issues", REQUIREMENT_GRID_COLUMN_WIDTH) }} />}
          {showApprovalColumn && <col style={{ width: getWidth("approval", REQUIREMENT_GRID_COLUMN_WIDTH) }} />}
          {canManage && <col style={{ width: actionColumnWidth }} />}
        </colgroup>
        <RequirementGridHeader
          rootFields={visibleRootFields}
          showActionGutter={showActionGutter}
          showFormRowNumber={showActionGutter}
          pinning={pinning}
          leadingHeaders={(() => {
            const headerSelectCheckbox = (
              <RequirementGridHoverSelect
                checked={allSelected}
                indeterminate={!allSelected && selectedIds.length > 0}
                disabled={!requirements.length}
                onChange={onToggleAll}
                ariaLabel={t("requirement_grid.data.select_all")}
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
                      style: headerWidthStyle(fallbackLeadingWidth),
                      content: (
                        <>
                          <div className="flex h-full w-full min-w-0 items-center" />
                          {selectHost === "fallback" && headerSelectCheckbox}
                        </>
                      ),
                    },
                  ]
                : []),
              ...(showDisplayIdColumn
                ? [
                    {
                      key: "display-id",
                      pinId: "display_id",
                      className: leadingHeaderClassName,
                      style: headerWidthStyle(displayIdWidth),
                      onResize: (event: ReactMouseEvent<HTMLDivElement>) => startResize("display_id", columnSnapshot, event),
                      content: (
                        <>
                          <div
                            className={cn(
                              "flex h-full w-full min-w-0 items-center gap-1.5",
                              selectHost === "display_id" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : "px-page-x"
                            )}
                          >
                            <RequirementGridHeaderLabel icon={Hash} label={t("requirements.identifier.column")} />
                          </div>
                          {selectHost === "display_id" && headerSelectCheckbox}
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
                      style: headerWidthStyle(moduleWidth),
                      onResize: (event: ReactMouseEvent<HTMLDivElement>) => startResize("module", columnSnapshot, event),
                      content: (
                        <>
                          <div
                            className={cn(
                              "flex h-full w-full min-w-0 items-center gap-1.5",
                              selectHost === "module" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : "px-page-x"
                            )}
                          >
                            <RequirementGridHeaderLabel icon={FolderOpenDot} label={t("requirement_modules.column")} />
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
                      style: headerWidthStyle(titleColumnWidth),
                      onResize: (event: ReactMouseEvent<HTMLDivElement>) => startResize("title", columnSnapshot, event),
                      content: (
                        <>
                          <div
                            className={cn(
                              "flex h-full w-full min-w-0 items-center gap-1.5",
                              selectHost === "title" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : "px-page-x"
                            )}
                          >
                            <RequirementGridHeaderLabel
                              icon={REQUIREMENT_BUILTIN_TITLE_COLUMN.icon}
                              label={t(REQUIREMENT_BUILTIN_TITLE_COLUMN.labelKey)}
                            />
                          </div>
                          {selectHost === "title" && headerSelectCheckbox}
                        </>
                      ),
                    },
                  ]
                : []),
            ];
          })()}
          builtinHeaders={
            showProductColumn
              ? [
                  {
                    key: "product",
                    content: <RequirementGridHeaderLabel icon={COLUMN_ICONS.product} label={t(COLUMN_LABEL_KEYS.product ?? "")} />,
                    onResize: (event: ReactMouseEvent<HTMLDivElement>) => startResize("product", columnSnapshot, event),
                  },
                ]
              : []
          }
          orderedColumns={orderedColumns.map((descriptor) =>
            descriptor.kind === "builtin"
              ? {
                  kind: "builtin" as const,
                  header: {
                    key: descriptor.entry.key,
                    content: (
                      <RequirementGridHeaderLabel
                        icon={descriptor.entry.column.icon}
                        label={t(descriptor.entry.column.labelKey)}
                      />
                    ),
                    onResize: (event: ReactMouseEvent<HTMLDivElement>) =>
                      startResize(descriptor.entry.key, columnSnapshot, event),
                  },
                }
              : descriptor
          )}
          extraHeaders={[
            ...(showIssuesColumn
              ? [
                  {
                    key: "issues",
                    className: REQUIREMENT_GRID_HEADER_CELL_CLASS,
                    content: <RequirementGridHeaderLabel icon={COLUMN_ICONS.issues} label={t(COLUMN_LABEL_KEYS.issues ?? "")} />,
                    onResize: (event: ReactMouseEvent<HTMLDivElement>) => startResize("issues", columnSnapshot, event),
                  },
                ]
              : []),
            ...(showApprovalColumn
              ? [
                  {
                    key: "approval",
                    className: REQUIREMENT_GRID_HEADER_CELL_CLASS,
                    content: <RequirementGridHeaderLabel icon={COLUMN_ICONS.approval} label={t(COLUMN_LABEL_KEYS.approval ?? "")} />,
                    onResize: (event: ReactMouseEvent<HTMLDivElement>) => startResize("approval", columnSnapshot, event),
                  },
                ]
              : []),
            ...(canManage
              ? [
                  {
                    key: "actions",
                    className: cn(REQUIREMENT_GRID_HEADER_CELL_CLASS, PROJECT_REQUIREMENT_ACTION_HEADER_CLASS),
                    content: <RequirementGridHeaderLabel label={PROJECT_REQUIREMENT_ACTION_COLUMN_LABEL} />,
                  },
                ]
              : []),
          ]}
          onFieldResize={(fieldId, event) => startResize(fieldId, columnSnapshot, event)}
        />
        {visibleRequirements.map(renderRequirementRows)}
      </table>

      <AlertModalCore
        isOpen={childRowToDelete !== null}
        handleClose={() => setChildRowToDelete(null)}
        handleSubmit={confirmDeleteFormRow}
        isSubmitting={false}
        title={t("requirement_grid.data.delete_child_title")}
        content={t("requirement_grid.data.delete_child_description")}
        primaryButtonText={{ default: t("delete"), loading: t("deleting") }}
        secondaryButtonText={t("cancel")}
      />
    </>
  );
};

/** 关联工作项完成率，口径同「全部」视图：分母去掉已取消，全被取消时退回占位符 */
const IssueProgress = ({ requirement }: { requirement: TProjectRequirement }) => {
  if (!requirement.issue_count) return <span className="text-placeholder">—</span>;
  const effectiveCount = requirement.issue_count - requirement.cancelled_issue_count;
  const percent = effectiveCount > 0 ? `${Math.round((requirement.completed_issue_count / effectiveCount) * 100)}%` : "—";
  return (
    <span className="text-12 text-secondary">
      {requirement.completed_issue_count}/{effectiveCount} · {percent}
    </span>
  );
};
