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
import {
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowUpToLine,
  FolderOpenDot,
  Hash,
  Lock,
  Maximize2,
  MoreHorizontal,
  Trash2,
} from "lucide-react";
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
import { RequirementClarificationCountCell } from "@/components/requirement-clarifications";
import {
  getFormRowFileAsset,
  getSubformColumnDataFieldId,
  getSubformColumnDefaultWidth,
  isFileDrivenForm,
  isParsedActionsColumn,
} from "@/components/requirements/parsed-attachment";
import {
  BuiltinCellEditor,
  BuiltinCellValue,
  pickBuiltinValues,
} from "@/components/requirements/requirement-builtin-fields";
import { REQUIREMENT_BUILTIN_TITLE_COLUMN } from "@/components/requirements/requirement-builtin-layout";
import {
  RequirementParsedAttachmentActionsCell,
  useParsedSubformFileUploader,
} from "@/components/requirements/requirement-parsed-attachment-cells";
import {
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
  REQUIREMENT_GRID_HEADER_CELL_CLASS,
  REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS,
  REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS,
  REQUIREMENT_GRID_TABLE_CLASS,
  RequirementGridHeader,
  RequirementGridHeaderLabel,
  RequirementGridHoverSelect,
} from "@/components/requirements/requirement-grid-shared";
import type { TRequirementSort } from "@/components/requirements/requirement-column-header-menu";
import { RequirementIdentifier } from "@/components/requirements/requirement-identifier";
import { createEmptyRequirementData } from "@/components/requirements/requirement-row-data";
import {
  canEditRequirementContent,
  isRequirementClosed,
  RequirementStatusCell,
} from "@/components/requirements/requirement-status-cell";
import { SubformRowHandle } from "@/components/requirements/subform-row-handle";
import {
  resolveRequirementSubformVisibility,
  SubformAddRowCells,
  SubformFilterSummaryCells,
} from "@/components/requirements/subform-filter";
import { useProgressiveRows } from "@/components/requirements/use-progressive-rows";
import { useRequirementAssetUploadByEntity } from "@/components/requirements/use-requirement-asset-upload";
import { useRequirementRowAutosave } from "@/components/requirements/use-requirement-row-autosave";
import { getSubformDropEdgeClass, moveFormRow, useSubformRowDnd } from "@/components/requirements/use-subform-row-dnd";
import {
  PROJECT_REQUIREMENT_ACTION_COLUMN_LABEL,
  PROJECT_REQUIREMENT_ACTION_HEADER_CLASS,
  ProjectRequirementActionCell,
} from "./project-requirement-action-column";
import { COLUMN_ICONS, COLUMN_LABEL_KEYS } from "./project-requirements-columns";
import type { TProjectRequirementTypeColumnLayout } from "./use-project-requirement-type-columns";

/** 首屏先画多少行（按子表单展开后的 tr 数估），其余在 transition 里补齐 —— 同产品类型视图 */
const FIRST_PAINT_ROW_BUDGET = 24;

type TProps = {
  workspaceSlug: string;
  /** 子表单行菜单的 portal 宿主（挂在滚动容器外），避免 sticky 标题列把菜单盖住 */
  menuPortalEl: HTMLElement | null;
  requirementType: TRequirementTypeSchema;
  requirements: TProjectRequirement[];
  /** 自定义字段 / 子表列筛选条件，用于按命中的子行裁剪展示 */
  filters?: TRequirementFilter[];
  /** 与工具栏「显示」面板共用的列宽与固定列布局实例 */
  columnLayout: TProjectRequirementTypeColumnLayout;
  /** 关联管理权限：勾选（解除关联）与改状态共用 */
  canManage: boolean;
  selectedIds: string[];
  onToggleOne: (requirementId: string) => void;
  onToggleAll: () => void;
  /** 行尾「操作」列的解除关联（先弹确认，由页面负责） */
  onUnlink: (requirementId: string) => void;
  /** 行尾「操作」列的发起澄清（转为 Q&A） */
  onClarify?: (requirement: TProjectRequirement) => void;
  isMutating?: boolean;
  /** 当前用户能改需求内容的产品 */
  editableProductIds: Set<string>;
  /** 存一行：打这一行所属产品的 bulk-save */
  onSaveRow: (productId: string, payload: TRequirementBatchSavePayload) => Promise<TRequirementBatchSaveResponse>;
  onOpenDetail: (requirementId: string) => void;
  onStatusChange?: (requirementId: string, status: TRequirementItemStatus) => void;
  sort?: TRequirementSort;
  onSortChange?: (value: TRequirementSort) => void;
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
    menuPortalEl,
    requirementType,
    requirements,
    filters,
    columnLayout,
    canManage,
    selectedIds,
    onToggleOne,
    onToggleAll,
    onUnlink,
    onClarify,
    isMutating,
    editableProductIds,
    onSaveRow,
    onOpenDetail,
    onStatusChange,
    sort,
    onSortChange,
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
  const {
    isUploading: isGridSubformUploading,
    uploadFilesToFormRows,
    conflictModal: subformConflictModal,
  } = useParsedSubformFileUploader({
    workspaceSlug,
  });
  const gridFileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingGridFileTarget, setPendingGridFileTarget] = useState<{
    requirementId: string;
    productId: string;
    form: TRequirementField;
  } | null>(null);
  const [fileDragTargetKey, setFileDragTargetKey] = useState<string | null>(null);
  const rawFormById = useMemo(
    () =>
      new Map(
        (requirementType?.fields ?? [])
          .filter((field) => field.is_active && field.field_type === "form")
          .map((field) => [field.id, field])
      ),
    [requirementType]
  );

  const triggerGridFormUpload = (requirementId: string, productId: string, form: TRequirementField) => {
    const rawForm = rawFormById.get(form.id) ?? form;
    setPendingGridFileTarget({ requirementId, productId, form: rawForm });
    gridFileInputRef.current?.click();
  };

  const handleGridFilesUpload = async (
    requirementId: string,
    productId: string,
    rawForm: TRequirementField,
    files: File[]
  ) => {
    if (files.length === 0) return;
    const currentData =
      autosave.getRow(requirementId)?.data ??
      requirementsById.get(requirementId)?.data ??
      {};
    await uploadFilesToFormRows({
      files,
      form: rawForm,
      existingRows: getFormRows(currentData, rawForm.id),
      entityId: productId,
      fallbackUpload: uploadFor(productId),
      applyRows: (updater, meta) => {
        if (filters?.length && meta?.affectedRowIds.length) {
          setPinnedSubRowIds((prev) => {
            const next = new Set(prev);
            meta.affectedRowIds.forEach((id) => next.add(id));
            return next;
          });
        }
        autosave.updateData(requirementId, (data) => {
          const currentRows = getFormRows(data, rawForm.id);
          const nextRows = updater(currentRows);
          return nextRows === currentRows ? data : { ...data, [rawForm.id]: nextRows };
        });
      },
    });
  };

  // --- 列（与工具栏共用 useProjectRequirementTypeColumnLayout）--------------
  const {
    visibleRootFields,
    formFields,
    orderedColumns,
    showDisplayIdColumn,
    showModuleColumn,
    showTitleColumn,
    showFallbackLeadingColumn,
    showProductColumn,
    showIssuesColumn,
    showClarificationsColumn,
    showApprovalColumn,
    leadingActionHost,
    selectHost,
    fallbackLeadingWidth,
    displayIdWidth,
    moduleWidth,
    titleColumnWidth,
    actionColumnWidth,
    tableWidth,
    showActionGutter,
    columnSnapshot,
    getWidth,
    startResize,
    pinning,
  } = columnLayout;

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
    const showSubformAddRow = isRowEditable && showActionGutter;
    const totalRows = Math.max(
      1,
      ...formFields.map((form) => {
        const vis = subformVisByForm.get(form.id);
        if (!showSubformAddRow || form.children.length === 0) {
          return vis?.displayRowCount ?? 1;
        }
        const visibleCount = vis?.visibleRows.length ?? getFormRows(data, form.id).length;
        return Math.max(1, visibleCount + (vis?.showSummaryBar ? 1 : 0) + 1);
      })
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
        {saveState.error && (() => {
          const saveErrorMessage =
            saveState.error === "version_conflict" || saveState.error === "in_review" || saveState.error === "closed"
              ? t("requirement_grid.data.conflict")
              : saveState.error;
          return (
            <Tooltip tooltipContent={saveErrorMessage}>
              <span
                className="grid size-5 shrink-0 place-items-center text-danger-primary"
                aria-label={saveErrorMessage}
              >
                <AlertCircle className="size-3.5" />
              </span>
            </Tooltip>
          );
        })()}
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
                const canAddForForm = showSubformAddRow && form.children.length > 0;
                const summaryIdx = vis.showSummaryBar
                  ? canAddForForm
                    ? vis.visibleRows.length
                    : Math.max(1, vis.visibleRows.length)
                  : -1;
                const addIdx = canAddForForm ? vis.visibleRows.length + (vis.showSummaryBar ? 1 : 0) : -1;
                if (rowIndex === summaryIdx) return `${form.id}:summary`;
                if (rowIndex === addIdx) return `${form.id}:add`;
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
                const canAddForForm = showSubformAddRow && form.children.length > 0;
                const summaryRowIndex = formVis?.showSummaryBar
                  ? canAddForForm
                    ? visibleFormRows.length
                    : Math.max(1, visibleFormRows.length)
                  : -1;
                const addRowIndex = canAddForForm
                  ? visibleFormRows.length + (formVis?.showSummaryBar ? 1 : 0)
                  : -1;
                if (rowIndex === summaryRowIndex && formVis) {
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
                if (rowIndex === addRowIndex) {
                  const rawForm = rawFormById.get(form.id) ?? form;
                  const fileDriven = isFileDrivenForm(rawForm);
                  return [
                    <SubformAddRowCells
                      key={`${form.id}-add-row`}
                      form={form}
                      showActionGutter={showActionGutter}
                      pinning={pinning}
                      pinnedRowTone={pinnedRowTone}
                      isEmptyOnly={visibleFormRows.length === 0 && totalRows === 1}
                      label={
                        fileDriven
                          ? t(
                              isGridSubformUploading
                                ? "requirement_detail.subform.uploading_files"
                                : "requirement_detail.subform.upload_file"
                            )
                          : t("requirement_grid.data.add_row")
                      }
                      dropHint={fileDriven ? t("requirement_detail.subform.drop_files_hint") : undefined}
                      onAdd={() =>
                        fileDriven
                          ? triggerGridFormUpload(key, productId, rawForm)
                          : insertFormRow(key, rawForm)
                      }
                      onDropFiles={
                        fileDriven
                          ? (files) => void handleGridFilesUpload(key, productId, rawForm, files)
                          : undefined
                      }
                    />,
                  ];
                }
                const row = visibleFormRows[rowIndex];
                const originalRowIndex = row ? (formVis?.originalIndexById.get(row.id) ?? rowIndex) : rowIndex;
                const isUnmatchedSubRow = Boolean(
                  row && formVis?.hasActiveFilter && formVis.isExpanded && !formVis.matchedRowIds.has(row.id)
                );
                const unmatchedCellClass = isUnmatchedSubRow ? "bg-layer-1/60 text-tertiary opacity-70" : "";
                const isRowDraggable = Boolean(row) && isRowEditable;
                const dragGroupId = `${key}:${form.id}`;
                const dragRowKey = `${dragGroupId}:${row?.id ?? ""}`;
                const dragCellClass = isRowDraggable
                  ? cn(getSubformDropEdgeClass(dropEdgeOf(dragRowKey)), isDragging(dragRowKey) && "opacity-40")
                  : "";
                const dragPayload = { groupId: dragGroupId, rowId: row?.id ?? "", rowKey: dragRowKey };
                const rawForm = rawFormById.get(form.id) ?? form;
                const fileDriven = isFileDrivenForm(rawForm);
                const fileDropGroupKey = `${key}:${form.id}`;
                const isFileDropHighlight = fileDragTargetKey === fileDropGroupKey;
                const canDropFilesOnCells = fileDriven && isRowEditable;
                const fileCellDragProps = canDropFilesOnCells
                  ? {
                      onDragOver: (event: DragEvent<HTMLTableCellElement>) => {
                        if (Array.from(event.dataTransfer?.types ?? []).includes("Files")) {
                          event.preventDefault();
                          event.stopPropagation();
                          if (fileDragTargetKey !== fileDropGroupKey) setFileDragTargetKey(fileDropGroupKey);
                        }
                      },
                      onDragLeave: (event: DragEvent<HTMLTableCellElement>) => {
                        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                          setFileDragTargetKey((curr) => (curr === fileDropGroupKey ? null : curr));
                        }
                      },
                      onDrop: (event: DragEvent<HTMLTableCellElement>) => {
                        setFileDragTargetKey((curr) => (curr === fileDropGroupKey ? null : curr));
                        const files = Array.from(event.dataTransfer?.files ?? []);
                        if (files.length > 0) {
                          event.preventDefault();
                          event.stopPropagation();
                          void handleGridFilesUpload(key, productId, rawForm, files);
                        }
                      },
                    }
                  : {};
                const childCells = form.children.map((child) => {
                  const dataFieldId = getSubformColumnDataFieldId(child);
                  const isActionsCol = isParsedActionsColumn(child);
                  const childPin = pinning.getColumnPinState(child.id);
                  const childEditable = Boolean(row && isRowEditable && !isActionsCol);
                  return (
                    <td
                      key={`${form.id}-${child.id}`}
                      ref={isRowDraggable ? getDropRef(`${dragRowKey}#${child.id}`, dragPayload) : undefined}
                      {...fileCellDragProps}
                      className={cn(
                        REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
                        groupCellClass,
                        childEditable && REQUIREMENT_GRID_CELL_EDITABLE_CLASS,
                        !childPin.isPinned && unmatchedCellClass,
                        getPinnedBodyClass(childPin, { tone: pinnedRowTone, editable: childEditable }),
                        isUnmatchedSubRow && childPin.isPinned && "opacity-70",
                        isFileDropHighlight && "!bg-accent-subtle/40",
                        dragCellClass
                      )}
                      style={getPinnedCellStyle(childPin)}
                    >
                      {row ? (
                        isActionsCol ? (
                          <div className={REQUIREMENT_GRID_CELL_PAD_CLASS}>
                            <RequirementParsedAttachmentActionsCell
                              value={row.values[dataFieldId]}
                              workspaceSlug={workspaceSlug}
                              onDelete={
                                isRowEditable
                                  ? () => setChildRowToDelete({ requirementId: key, formId: form.id, rowId: row.id })
                                  : undefined
                              }
                            />
                          </div>
                        ) : isRowEditable ? (
                          <LeafEditor
                            field={child}
                            value={row.values[dataFieldId]}
                            siblings={row.values}
                            workspaceSlug={workspaceSlug}
                            entityId={productId}
                            onChange={(value) => setChildValue(key, form.id, row.id, dataFieldId, value)}
                            onUpload={uploadAsset}
                            deferTextCommit
                          />
                        ) : (
                          <div className={REQUIREMENT_GRID_CELL_PAD_CLASS}>
                            <LeafValue
                              field={child}
                              value={row.values[dataFieldId]}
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
                const rowActionMenu =
                  isRowEditable && row ? (
                    <CustomMenu
                      ariaLabel={t("requirement_grid.data.child_actions")}
                      customButton={
                        <span className="grid size-6 place-items-center rounded text-placeholder transition-colors group-hover:text-secondary hover:bg-layer-transparent-hover hover:text-primary">
                          <MoreHorizontal className="size-3.5" />
                        </span>
                      }
                      placement="bottom-start"
                      portalElement={menuPortalEl}
                    >
                      {!fileDriven && (
                        <>
                          <CustomMenu.MenuItem
                            onClick={() => insertFormRow(key, rawForm, { beforeRowId: row.id })}
                          >
                            <MenuRowLabel icon={ArrowUpToLine} label={t("requirement_grid.data.insert_above")} />
                          </CustomMenu.MenuItem>
                          <CustomMenu.MenuItem
                            onClick={() => insertFormRow(key, rawForm, { afterRowId: row.id })}
                          >
                            <MenuRowLabel icon={ArrowDownToLine} label={t("requirement_grid.data.insert_below")} />
                          </CustomMenu.MenuItem>
                        </>
                      )}
                      <CustomMenu.MenuItem
                        onClick={() => setChildRowToDelete({ requirementId: key, formId: form.id, rowId: row.id })}
                      >
                        <MenuRowLabel icon={Trash2} label={t("delete")} tone="danger" />
                      </CustomMenu.MenuItem>
                    </CustomMenu>
                  ) : undefined;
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
                        actions={rowActionMenu}
                      />
                    )}
                  </td>
                );
                return [handleCell, ...childCells];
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
              {isFirstRow && showClarificationsColumn && (() => {
                const pin = pinning.getColumnPinState("clarifications");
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
                    <RequirementClarificationCountCell count={requirement.clarification_count} />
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
              {isFirstRow && (canManage || Boolean(onClarify)) && (
                <ProjectRequirementActionCell
                  rowSpan={totalRows}
                  cellClassName={cn(REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS, groupCellClass)}
                  rowClassName={rowStateClass}
                  disabled={isMutating}
                  onClarify={onClarify && !isRequirementClosed(requirement) ? () => onClarify(requirement) : undefined}
                  onUnlink={canManage ? () => onUnlink(key) : undefined}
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
                  ...(showActionGutter
                    ? [<col key={`${field.id}-row-number`} style={{ width: FORM_ROW_NUMBER_COLUMN_WIDTH }} />]
                    : []),
                  ...field.children.map((child) => (
                    <col
                      key={child.id}
                      style={{
                        width: getWidth(
                          child.id,
                          getSubformColumnDefaultWidth(child, REQUIREMENT_GRID_COLUMN_WIDTH)
                        ),
                      }}
                    />
                  )),
                ];
          })}
          {showIssuesColumn && <col style={{ width: getWidth("issues", REQUIREMENT_GRID_COLUMN_WIDTH) }} />}
          {showClarificationsColumn && <col style={{ width: getWidth("clarifications", 104) }} />}
          {showApprovalColumn && <col style={{ width: getWidth("approval", REQUIREMENT_GRID_COLUMN_WIDTH) }} />}
          {(canManage || Boolean(onClarify)) && <col style={{ width: actionColumnWidth }} />}
        </colgroup>
        <RequirementGridHeader
          rootFields={visibleRootFields}
          showActionGutter={false}
          showFormRowNumber={showActionGutter}
          pinning={pinning}
          sort={sort}
          onSortChange={onSortChange}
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
                      flush: selectHost === "display_id",
                      triggerClassName:
                        selectHost === "display_id" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : undefined,
                      overlay: selectHost === "display_id" ? headerSelectCheckbox : undefined,
                      content: <RequirementGridHeaderLabel icon={Hash} label={t("requirements.identifier.column")} />,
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
                      flush: selectHost === "module",
                      triggerClassName:
                        selectHost === "module" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : undefined,
                      overlay: selectHost === "module" ? headerSelectCheckbox : undefined,
                      content: <RequirementGridHeaderLabel icon={FolderOpenDot} label={t("requirement_modules.column")} />,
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
                      flush: selectHost === "title",
                      triggerClassName:
                        selectHost === "title" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : undefined,
                      overlay: selectHost === "title" ? headerSelectCheckbox : undefined,
                      content: (
                        <RequirementGridHeaderLabel
                          icon={REQUIREMENT_BUILTIN_TITLE_COLUMN.icon}
                          label={t(REQUIREMENT_BUILTIN_TITLE_COLUMN.labelKey)}
                        />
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
                    className: REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS,
                    content: <RequirementGridHeaderLabel icon={COLUMN_ICONS.issues} label={t(COLUMN_LABEL_KEYS.issues ?? "")} />,
                    onResize: (event: ReactMouseEvent<HTMLDivElement>) => startResize("issues", columnSnapshot, event),
                  },
                ]
              : []),
            ...(showClarificationsColumn
              ? [
                  {
                    key: "clarifications",
                    sortKey: false as const,
                    className: REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS,
                    content: (
                      <RequirementGridHeaderLabel
                        icon={COLUMN_ICONS.clarifications}
                        label={t(COLUMN_LABEL_KEYS.clarifications ?? "")}
                      />
                    ),
                    onResize: (event: ReactMouseEvent<HTMLDivElement>) =>
                      startResize("clarifications", columnSnapshot, event),
                  },
                ]
              : []),
            ...(showApprovalColumn
              ? [
                  {
                    key: "approval",
                    className: REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS,
                    content: <RequirementGridHeaderLabel icon={COLUMN_ICONS.approval} label={t(COLUMN_LABEL_KEYS.approval ?? "")} />,
                    onResize: (event: ReactMouseEvent<HTMLDivElement>) => startResize("approval", columnSnapshot, event),
                  },
                ]
              : []),
            ...(canManage || Boolean(onClarify)
              ? [
                  {
                    key: "actions",
                    sortKey: false as const,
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

      <input
        ref={gridFileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(event) => {
          const picked = Array.from(event.target.files ?? []);
          const target = pendingGridFileTarget;
          setPendingGridFileTarget(null);
          event.target.value = "";
          if (target && picked.length > 0) {
            void handleGridFilesUpload(target.requirementId, target.productId, target.form, picked);
          }
        }}
      />

      {subformConflictModal}

      <AlertModalCore
        isOpen={childRowToDelete !== null}
        handleClose={() => setChildRowToDelete(null)}
        handleSubmit={confirmDeleteFormRow}
        isSubmitting={false}
        title={t(
          childRowToDelete && isFileDrivenForm(rawFormById.get(childRowToDelete.formId))
            ? "requirement_detail.subform.delete_file_row_title"
            : "requirement_grid.data.delete_child_title"
        )}
        content={
          childRowToDelete && isFileDrivenForm(rawFormById.get(childRowToDelete.formId))
            ? t("requirement_detail.subform.delete_file_row_description", {
                name: (() => {
                  const rawForm = rawFormById.get(childRowToDelete.formId);
                  if (!rawForm) return "";
                  const reqData =
                    autosave.getRow(childRowToDelete.requirementId)?.data ??
                    requirementsById.get(childRowToDelete.requirementId)?.data ??
                    {};
                  const targetRow = getFormRows(reqData, rawForm.id).find((r) => r.id === childRowToDelete.rowId);
                  return getFormRowFileAsset(rawForm, targetRow)?.name ?? "";
                })(),
              })
            : t("requirement_grid.data.delete_child_description")
        }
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
