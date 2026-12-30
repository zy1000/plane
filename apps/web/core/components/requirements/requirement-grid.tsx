import {
  type DragEvent,
  forwardRef,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { observer } from "mobx-react";
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowUpToLine,
  BookMarked,
  Columns3,
  Copy,
  FolderOpenDot,
  Hash,
  Maximize2,
  MessageCircleQuestion,
  History,
  MoreHorizontal,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  Undo2,
} from "lucide-react";
import { v4 as uuidv4 } from "uuid";
import { useOutsideClickDetector } from "@plane/hooks";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { IconButton } from "@plane/propel/icon-button";
import { CloseIcon, SearchIcon } from "@plane/propel/icons";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Tooltip } from "@plane/propel/tooltip";
import type {
  TRequirement,
  TRequirementBatchSavePayload,
  TRequirementBatchSaveResponse,
  TRequirementBuiltinFieldConfig,
  TRequirementBulkUpdatePayload,
  TRequirementBulkUpdateResponse,
  TRequirementChangeType,
  TRequirementCloseReasonDetail,
  TRequirementField,
  TRequirementFilter,
  TRequirementFormRow,
  TRequirementItemStatus,
  TRequirementModule,
  TRequirementValue,
} from "@plane/types";
import { AlertModalCore, Checkbox, CustomMenu, Loader } from "@plane/ui";
import { cn } from "@plane/utils";
import { FiltersDropdown } from "@/components/issues/issue-layouts/filters";
import {
  collectRequirementGridFilterFields,
  useRequirementGridFilter,
  useRequirementGridFiltersConfig,
} from "@/components/requirements/filters";
import {
  expandFieldsForDisplay,
  getFormRowFileAsset,
  getSubformColumnDataFieldId,
  getSubformColumnDefaultWidth,
  isFileDrivenForm,
  isParsedActionsColumn,
} from "@/components/requirements/parsed-attachment";
import { RequirementDisplayProperties } from "@/components/requirements/requirement-display-properties";
import {
  RequirementParsedAttachmentActionsCell,
  useParsedSubformFileUploader,
} from "@/components/requirements/requirement-parsed-attachment-cells";
import { FiltersRow } from "@/components/rich-filters/filters-row";
import { FiltersToggle } from "@/components/rich-filters/filters-toggle";
import {
  BuiltinCellEditor,
  BuiltinCellValue,
  createEmptyBuiltinValues,
  pickBuiltinValues,
  resolveDefaultRequirementAssigneeId,
} from "./requirement-builtin-fields";
import {
  mergeBuiltinAndFields,
  REQUIREMENT_BUILTIN_TITLE_COLUMN,
  resolveBuiltinColumns,
} from "./requirement-builtin-layout";
import {
  FORM_ROW_NUMBER_COLUMN_WIDTH,
  getCurrentPageOffset,
  getPinnedBodyClass,
  getPinnedCellStyle,
  type TPinnedBodyTone,
  getRequirementColumnWidth,
  getRequirementRowKey,
  getFormColumnCount,
  getFormRows,
  getMaxFormRows,
  LeafEditor,
  LeafValue,
  MenuRowLabel,
  REQUIREMENT_GRID_BODY_CELL_CLASS,
  REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
  REQUIREMENT_GRID_CELL_EDITABLE_CLASS,
  REQUIREMENT_GRID_CELL_PAD_CLASS,
  REQUIREMENT_GRID_COLUMN_WIDTH,
  REQUIREMENT_GRID_FALLBACK_LEADING_WIDTH,
  REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS,
  REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS,
  REQUIREMENT_GRID_TABLE_CLASS,
  RequirementGridHeader,
  RequirementGridHoverSelect,
  RequirementGridHeaderLabel,
  resolveRequirementTitleColumnWidth,
  useRequirementGridColumnResize,
  useRequirementGridScrollContainer,
} from "./requirement-grid-shared";
import { EXPANDABLE_CELL_INPUT_CLASS } from "./expandable-cell";
import { RequirementCodeInput } from "./requirement-code-input";
import { RequirementIdentifier } from "./requirement-identifier";
import {
  resolveRequirementSubformVisibility,
  SubformAddRowCells,
  SubformFilterSummaryCells,
} from "./subform-filter";
import {
  canEditRequirementContent,
  CUSTOMER_REQUIREMENT_STATUSES,
  isRequirementClosed,
  RequirementStatusCell,
} from "./requirement-status-cell";
import { copyRequirementData, createEmptyRequirementData } from "./requirement-row-data";
import {
  RequirementCreateModal,
  type TRequirementCreateContext,
  type TRequirementCreateSeed,
} from "./requirement-create-modal";
import { useProgressiveRows } from "./use-progressive-rows";
import { useRequirementAssetUpload } from "./use-requirement-asset-upload";
import { useRequirementRowAutosave } from "./use-requirement-row-autosave";
import { useRequirementTitles } from "./use-requirement-titles";
import { SubformRowHandle } from "./subform-row-handle";
import { getSubformDropEdgeClass, moveFormRow, useSubformRowDnd } from "./use-subform-row-dnd";
import { RequirementApprovalCell } from "@/components/products/requirements/approval/requirement-approval-cell";
import { RequirementBulkOperationsBar } from "@/components/requirements/requirement-bulk-operations-bar";
import {
  buildSubRowSelectionKey,
  RequirementBulkEditPanel,
  useRequirementBulkEdit,
} from "@/components/requirements/bulk-edit";
import { RequirementDataToolbar } from "@/components/requirements/requirement-data-toolbar";
import type { TRequirementSort } from "@/components/requirements/requirement-column-header-menu";
import { RequirementGridPagination } from "@/components/requirements/requirement-grid-pagination";
import { useRequirementColumnPinning, type TPinningLeafColumn } from "@/components/requirements/use-requirement-column-pinning";
import { useRequirementColumnPreferences } from "@/components/requirements/use-requirement-column-preferences";
import { useMember } from "@/hooks/store/use-member";
import { useUser } from "@/hooks/store/user";
const SKELETON_ROW_KEYS = ["one", "two", "three", "four", "five", "six", "seven"];
/** 首屏先画多少行（按估算的 tr 数）再补齐其余：行高 44px，24 行 ≈ 1056px，约一屏 */
const FIRST_PAINT_ROW_BUDGET = 24;

/**
 * 编号列默认宽：普通列宽再加上行按钮组（详情入口 + 行菜单，两枚 size-6 图标与
 * 两档 gap-1.5 ≈ 60px）。按钮组挂在编号格右侧且行内占位，不加这一截默认宽度
 * 下编号只剩二三十像素可看。
 */
const DISPLAY_ID_COLUMN_WIDTH = REQUIREMENT_GRID_COLUMN_WIDTH + 60;

type TProps = {
  workspaceSlug: string;
  /** 这批需求的归属：产品需求传 productId，项目客户需求传 projectId，标准库条目传 libraryId。附件也挂在它上面 */
  entityId: string;
  /** entityId 指的是哪种归属 —— 父项选择器要按它决定去哪个作用域检索候选行 */
  entityKind: "product" | "project_customer" | "library";
  /** 仅项目客户需求传入：批量修改状态为已关闭时使用 */
  closeReasons?: TRequirementCloseReasonDetail[];
  /**
   * 是否显示「变更 / 最后变更于」两列。只有受基线管辖的产品需求有这个概念，
   * 标准库条目创建即生效，没有「相对上一版」可言。
   */
  showApprovalColumn?: boolean;
  /** 打开这一行所在的变更单 */
  onOpenChangeRequest?: (changeRequestId: string) => void;
  /** 提交这几条需求进入评审；不传则不渲染提交入口（标准库不走审批）。changeType 传 "delete" 时开的是删除评审单 */
  onSubmitReview?: (requirementIds: string[], changeType?: TRequirementChangeType) => void;
  onWithdrawReview?: (changeRequestId: string) => void;
  readOnly?: boolean;
  /** 建 / 删按产品角色单独放行；缺省都开，只在 readOnly=false 时有意义 */
  canCreate?: boolean;
  canDelete?: boolean;
  /**
   * 新增行绑定到的需求类型。产品需求传当前视图的类型，标准库传 library.requirement_type_id。
   * 表格下方的「新增数据」因此永远挂在类型上，不会挂到标准库上。
   */
  createRequirementTypeId?: string;
  /**
   * 列显隐的存储命名空间后缀。产品需求按视图区分，否则不同类型视图会互相覆盖列配置。
   */
  columnStorageId?: string;
  /**
   * 当前需求类型的内置字段布局（顺序 + 纳入标准库），来自配置接口的 builtin_fields。
   * 不传/为 null 回退现状顺序（内置在前）。内置列与自定义列按它交叉排列。
   */
  builtinLayout?: TRequirementBuiltinFieldConfig[] | null;
  fields: TRequirementField[];
  requirements: TRequirement[];
  totalCount: number;
  totalPages: number;
  nextCursor?: string;
  prevCursor?: string;
  nextPageResults?: boolean;
  prevPageResults?: boolean;
  isLoading: boolean;
  isMutating: boolean;
  error: string | null;
  search: string;
  filters: TRequirementFilter[];
  perPage: number;
  sort?: TRequirementSort;
  onSearchChange: (value: string) => void;
  onFiltersChange: (value: TRequirementFilter[]) => void;
  onPerPageChange: (value: number) => void;
  onCursorChange: (value: string | undefined) => void;
  onSortChange?: (value: TRequirementSort) => void;
  onRefresh: () => Promise<unknown>;
  onBulkSave: (payload: TRequirementBatchSavePayload) => Promise<TRequirementBatchSaveResponse>;
  /** 打开这一行的详情抽屉。不传则编号不可点、也不渲染详情入口 */
  onOpenDetail?: (requirementId: string) => void;
  /**
   * 改需求级交付状态。走独立的状态端点、不进行内容 PATCH，所以不经 autosave；
   * 不传则状态格只读（标准库没有这一列，产品侧无写权限时也不传）。
   */
  onStatusChange?: (requirementId: string, status: TRequirementItemStatus) => void;
  /** When set, search/filter/display/edit (and bulk-edit actions) render into this host instead of the grid toolbar. */
  toolbarPortalEl?: HTMLElement | null;
  /** 页头已有独立的「添加需求」时关掉工具栏这份，避免并排两个主按钮 */
  hideToolbarAdd?: boolean;
  /** 搜索 / 筛选 / 显示改用常驻搜索框 + 带字按钮（产品需求数据页），与默认视图一致 */
  labeledToolbar?: boolean;
  /** 左侧模块树的当前选中：新建的行自动挂进该模块（null/不传 = 不挂靠） */
  createModuleId?: string | null;
  /** 当前选中模块的名字，建行弹窗右栏回显用 */
  createModuleName?: string | null;
  /** 建行弹窗标题栏下的上下文（库名 / 产品名、需求类型名）。不传只显示归属类别 */
  createModalContext?: TRequirementCreateContext;
  /** 勾选行的「移动到模块」入口；不传则不渲染该按钮 */
  onMoveToModule?: (requirementIds: string[]) => void;
  /** 产品集的需求：勾选行后批量设置使用范围 */
  onSetScope?: (requirementIds: string[]) => void;
  /** 从产品集引用的行（is_reference）的行菜单只有这一项：转为自有。不传则这些行没有行菜单 */
  onConvertReference?: (requirement: TRequirement) => void;
  /** 勾选行里有产品集引用的行时，批量条多一个「转为自有」 */
  onConvertReferences?: (requirements: TRequirement[]) => void;
  /** 单行或批量发起需求澄清（转为 Q&A）；有澄清创建权限时传 */
  onClarify?: (requirements: TRequirement[]) => void;
  /** 库 / 产品的模块树：传了筛选里才有「模块」属性 */
  filterModules?: TRequirementModule[];
  /** 页面追加的只读列（产品集页的「使用范围」、产品页的「来源」），紧跟标题列 */
  extraColumns?: TRequirementGridExtraColumn[];
  /** 跨页「选择全部 N 条」：按当前筛选拉取全部匹配需求轻量摘要 */
  onFetchAllIds?: () => Promise<import("@/services/requirement.service").TRequirementSelectionSummary[]>;
  /** 批量修改属性写入口 */
  onBulkUpdateProperties?: (payload: TRequirementBulkUpdatePayload) => Promise<TRequirementBulkUpdateResponse>;
  /** 外部筛选范围（模块 / 自有引用分段）切换时重置选区 */
  selectionResetKey?: string;
};

export type TRequirementGridExtraColumn = {
  key: string;
  label: string;
  width: number;
  sortable?: boolean;
  render: (requirement: TRequirement) => ReactNode;
};

const NO_EXTRA_COLUMNS: TRequirementGridExtraColumn[] = [];

/** 页头的「添加需求」打开建行弹窗，所以把 openCreateModal 以 addRow 这个名字露出去 */
export type TRequirementGridHandle = { addRow: () => void };

export const RequirementGrid = observer(
  forwardRef<TRequirementGridHandle, TProps>(function RequirementGrid(props, ref) {
    const {
      workspaceSlug,
      entityId,
      entityKind,
      closeReasons,
      showApprovalColumn: showApprovalColumnProp = false,
      onOpenChangeRequest,
      onSubmitReview,
      onWithdrawReview,
      readOnly = false,
      canCreate = true,
      canDelete = true,
      createRequirementTypeId,
      columnStorageId,
      builtinLayout = null,
      fields,
      requirements,
      totalCount,
      nextCursor,
      prevCursor,
      nextPageResults,
      prevPageResults,
      isLoading,
      isMutating,
      error,
      search,
      filters,
      perPage,
      sort,
      onSearchChange,
      onFiltersChange,
      onPerPageChange,
      onCursorChange,
      onSortChange,
      onRefresh,
      onBulkSave,
      onOpenDetail,
      onStatusChange,
      toolbarPortalEl,
      hideToolbarAdd = false,
      labeledToolbar = false,
      createModuleId = null,
      createModuleName = null,
      createModalContext,
      onMoveToModule,
      onSetScope,
      onConvertReference,
      onConvertReferences,
      onClarify,
      filterModules,
      extraColumns = NO_EXTRA_COLUMNS,
      onFetchAllIds,
      onBulkUpdateProperties,
      selectionResetKey,
    } = props;
    const { t } = useTranslation();
    const { data: currentUser } = useUser();
    const {
      workspace: { workspaceMemberMap },
    } = useMember();
    const defaultAssigneeId = resolveDefaultRequirementAssigneeId(
      entityKind,
      currentUser?.id,
      workspaceMemberMap?.[workspaceSlug]
    );
    const [searchInput, setSearchInput] = useState(search);
    const [isSearchOpen, setIsSearchOpen] = useState(() => search.trim().length > 0);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const storageKey = `requirement:columns:${workspaceSlug}:${entityId}${columnStorageId ? `:${columnStorageId}` : ""}`;
    const prefScopeKey = columnStorageId ? `${entityKind}:type:${columnStorageId}` : `${entityKind}:${entityId}`;
    // 内置属性列（不含 title）：顺序与库可见性按类型布局解析；标准库藏掉未纳入的列
    const allBuiltinEntries = useMemo(
      () => resolveBuiltinColumns(entityKind, builtinLayout),
      [entityKind, builtinLayout]
    );
    // 父项列存的是 UUID，只读态要换成标题；页内命中不发请求，跨页父项攒成一次批量取
    const parentTitles = useRequirementTitles({
      workspaceSlug,
      entityKind,
      entityId,
      knownRows: requirements,
      parentIds: useMemo(() => requirements.map((item) => item.parent_id), [requirements]),
    });
    const resolveParentTitle = useCallback((parentId: string) => parentTitles[parentId], [parentTitles]);
    // 父项只能在同一归属内选：产品需求找同产品，项目客户需求找同项目，标准库找同库
    const parentScope = useMemo(
      () =>
        entityKind === "product"
          ? { workspaceSlug, productId: entityId }
          : entityKind === "project_customer"
            ? { workspaceSlug, projectCustomerId: entityId }
            : { workspaceSlug, libraryId: entityId },
      [entityKind, workspaceSlug, entityId]
    );
    const {
      hiddenIds: hiddenFieldIds,
      pinnedIds,
      setHiddenIds: setHiddenFieldIds,
      setPinnedIds,
    } = useRequirementColumnPreferences({
      workspaceSlug,
      scopeKey: prefScopeKey,
      legacyHiddenStorageKey: storageKey,
    });
    /**
     * 「显示」里关掉的内置列、附加列与自定义字段共用 hiddenFieldIds：内置列与附加列用 key
     * （display_id / title / module / source / scope …），自定义字段用 UUID，不会撞。
     */
    const builtinEntries = useMemo(
      () => allBuiltinEntries.filter((entry) => !hiddenFieldIds.includes(entry.key)),
      [allBuiltinEntries, hiddenFieldIds]
    );
    const showApprovalColumn = showApprovalColumnProp && !hiddenFieldIds.includes("approval");
    const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);
    /** 行 / 子表单菜单 portal 宿主，避免 sticky 标题列把菜单盖住 */
    const [menuPortalEl, setMenuPortalEl] = useState<HTMLDivElement | null>(null);
    const activeFields = useMemo(() => fields.filter((field) => field.is_active), [fields]);
    /**
     * 已有行「改一格存一格」。原先是「点编辑 -> 攒草稿 -> 点保存更改」，整套暂存
     * （含离开页面拦截）随之退休。
     */
    const autosave = useRequirementRowAutosave({
      requirements,
      onSave: onBulkSave,
    });
    /** 打开建行弹窗；带 seed 表示复制行或插到指定位置。只在类型有必填字段时才用，见 addRow */
    const [createSeed, setCreateSeed] = useState<TRequirementCreateSeed | null>(null);
    /** 刚建出来的行：让光标自动落到它的标题上 */
    const [focusRowId, setFocusRowId] = useState<string | null>(null);
    const [isCreatingRow, setIsCreatingRow] = useState(false);
    /** 待确认删除的行。删除是即时的，没有撤销，所以一律二次确认 */
    const [idsToDelete, setIdsToDelete] = useState<string[]>([]);
    /** 待确认删除的子表单行。同样是自动保存、没有撤销，理由与上面一致 */
    const [childRowToDelete, setChildRowToDelete] = useState<{
      requirementId: string;
      formId: string;
      rowId: string;
    } | null>(null);

    /**
     * 有必填字段的类型建不出空行：后端在 validate_requirement_data 里按
     * enforce_required=field.is_active 校验（serializers/requirement.py:629），
     * 空值直接 400。表底「在表格里加一行」遇到这种类型只能退回弹窗。
     *
     * 标准库不再例外：建行不带编号时服务端按「库标识-序号」补占位编号
     * （_new_library_item），空行落得了地，之后在编号格里改成正式编号即可。
     */
    const requiresCreateModal = useMemo(() => activeFields.some((field) => field.is_required), [activeFields]);

    const openCreateModal = useCallback((seed: TRequirementCreateSeed = {}) => {
      setCreateSeed(seed);
    }, []);

    /**
     * 内联新增一行：直接建出来，随后它就是一条普通的自动保存行。
     *
     * 不做「表格里的本地草稿行」—— 那需要把 保存更改 / 取消 / 离开页面提醒 整套暂存
     * 机制再请回来，而这一整套刚刚才随「改一格存一格」退休。空行落库是合法的：
     * title 允许留空（RequirementBuiltinWriteSerializer 的 allow_blank=True），
     * 自定义字段只有标了必填才拦（那种类型只能走弹窗）。
     */
    const createInlineRow = useCallback(
      async (seed: TRequirementCreateSeed = {}) => {
        if (isCreatingRow) return;
        setIsCreatingRow(true);
        try {
          const response = await onBulkSave({
            creates: [
              {
                client_id: uuidv4(),
                data: seed.data ?? createEmptyRequirementData(activeFields),
                builtin: seed.builtin ?? { ...createEmptyBuiltinValues(), assignee_id: defaultAssigneeId },
                ...(createRequirementTypeId ? { requirement_type_id: createRequirementTypeId } : {}),
                ...(seed.beforeId ? { before_id: seed.beforeId } : {}),
                ...(seed.afterId ? { after_id: seed.afterId } : {}),
                ...(createModuleId ? { module_id: createModuleId } : {}),
              },
            ],
            updates: [],
            deletes: [],
          });
          const created = response.created?.[0]?.requirement;
          if (created) setFocusRowId(created.id);
        } catch (requestError) {
          const payload = requestError as { error?: string; detail?: string };
          setToast({
            type: TOAST_TYPE.ERROR,
            title: t("error"),
            message: payload?.error ?? payload?.detail ?? t("workspace_products.requirements.toast.failed"),
          });
        } finally {
          setIsCreatingRow(false);
        }
      },
      [activeFields, createModuleId, createRequirementTypeId, defaultAssigneeId, isCreatingRow, onBulkSave, t]
    );

    /** 行菜单插入 / 复制：有必填就弹窗，没有就内联 */
    const addRow = useCallback(
      async (seed: TRequirementCreateSeed = {}) => {
        if (requiresCreateModal) {
          openCreateModal(seed);
          return;
        }
        await createInlineRow(seed);
      },
      [createInlineRow, openCreateModal, requiresCreateModal]
    );

    // 页头「添加需求」一律开弹窗，不再跟表底虚线按钮抢同一条内联路径
    useImperativeHandle(ref, () => ({ addRow: () => openCreateModal() }), [openCreateModal]);

    const scheduleSearchChange = useCallback(
      (value: string) => {
        if (searchTimer.current) clearTimeout(searchTimer.current);
        searchTimer.current = setTimeout(() => onSearchChange(value), 300);
      },
      [onSearchChange]
    );

    const clearSearch = useCallback(() => {
      setSearchInput("");
      if (searchTimer.current) clearTimeout(searchTimer.current);
      onSearchChange("");
      setIsSearchOpen(false);
    }, [onSearchChange]);

    const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter") {
        const trimmedQuery = searchInput.trim();
        setSearchInput(trimmedQuery);
        if (searchTimer.current) clearTimeout(searchTimer.current);
        onSearchChange(trimmedQuery);
        return;
      }
      if (event.key === "Escape") {
        if (searchInput.trim() !== "") {
          clearSearch();
        } else {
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

    const filtersSignature = useMemo(() => JSON.stringify(filters), [filters]);

    const canSubmitReviewByIdRef = useRef<Map<string, boolean>>(new Map());
    const deletableByIdRef = useRef<Map<string, boolean>>(new Map());
    const referenceByIdRef = useRef<Map<string, boolean>>(new Map());
    const versionByIdRef = useRef<Map<string, number>>(new Map());
    for (const item of requirements) {
      canSubmitReviewByIdRef.current.set(item.id, Boolean(item.can_submit_review));
      deletableByIdRef.current.set(item.id, !item.is_locked && !item.is_reference && item.approved_version === null);
      referenceByIdRef.current.set(item.id, Boolean(item.is_reference));
      versionByIdRef.current.set(item.id, item.version);
    }

    const bulkEdit = useRequirementBulkEdit({
      requirements,
      selectedIds,
      onSelectIds: setSelectedIds,
      onClearSelection: () => setSelectedIds([]),
      customFields: activeFields,
      onFetchAllIds,
      onSelectAllLoaded: (items) => {
        for (const item of items) {
          canSubmitReviewByIdRef.current.set(item.id, item.can_submit_review);
          deletableByIdRef.current.set(item.id, item.deletable);
          referenceByIdRef.current.set(item.id, item.is_reference);
          versionByIdRef.current.set(item.id, item.version);
        }
      },
      onBulkUpdate: onBulkUpdateProperties,
    });

    const { clearSubRowSelection } = bulkEdit;
    const [expandedSubforms, setExpandedSubforms] = useState<Set<string>>(() => new Set());
    const [pinnedSubRowIds, setPinnedSubRowIds] = useState<Set<string>>(() => new Set());
    const toggleExpandSubform = useCallback((requirementId: string, formId: string) => {
      const expandKey = `${requirementId}:${formId}`;
      setExpandedSubforms((prev) => {
        const next = new Set(prev);
        if (next.has(expandKey)) next.delete(expandKey);
        else next.add(expandKey);
        return next;
      });
    }, []);
    useEffect(() => {
      setSelectedIds([]);
      clearSubRowSelection();
      setExpandedSubforms(new Set());
      setPinnedSubRowIds(new Set());
    }, [search, filtersSignature, selectionResetKey, clearSubRowSelection]);

    // Preserve configured root-field order; only filter visibility / inactive children.
    const expandedActiveFields = useMemo(
      () =>
        expandFieldsForDisplay(activeFields, {
          includeActionsColumn: true,
          actionsLabel: t("requirement_fields.fields.actions"),
        }),
      [activeFields, t]
    );
    const rawFormById = useMemo(
      () => new Map(activeFields.filter((field) => field.field_type === "form").map((field) => [field.id, field])),
      [activeFields]
    );
    const visibleRootFields = useMemo(
      () =>
        expandedActiveFields
          .filter((field) => !hiddenFieldIds.includes(field.id))
          .map((field) =>
            field.field_type === "form"
              ? Object.assign({}, field, {
                  children: field.children.filter((child) => child.is_active && !hiddenFieldIds.includes(child.id)),
                })
              : field
          ),
      [expandedActiveFields, hiddenFieldIds]
    );
    const customFilterFields = useMemo(() => collectRequirementGridFilterFields(activeFields), [activeFields]);
    const { configs: filterConfigs, areAllConfigsInitialized } = useRequirementGridFiltersConfig({
      workspaceSlug,
      entityKind,
      builtinColumns: allBuiltinEntries,
      customFields: customFilterFields,
      modules: filterModules,
    });
    const filter = useRequirementGridFilter({
      areAllConfigsInitialized,
      configs: filterConfigs,
      initialFilters: filters,
      instanceKey: `${workspaceSlug}:${entityId}:${columnStorageId ?? entityKind}`,
      onFiltersChange,
    });
    const displayColumns = useMemo(
      () => [
        { id: "display_id", name: t("requirements.identifier.column") },
        ...(entityKind === "product"
          ? [{ id: "source_display_id", name: t("requirements.identifier.source_column") }]
          : []),
        ...(entityKind === "product" || entityKind === "project_customer"
          ? [{ id: "module", name: t("requirement_modules.column") }]
          : []),
        { id: "title", name: t("requirement_fields.builtin.title") },
        ...extraColumns.map((column) => ({ id: column.key, name: column.label })),
        ...(showApprovalColumnProp ? [{ id: "approval", name: t("requirement_approval.column") }] : []),
        ...allBuiltinEntries.map((entry) => ({ id: entry.key, name: t(entry.column.labelKey) })),
        ...expandedActiveFields.flatMap((field) =>
          field.field_type === "form"
            ? [
                { id: field.id, name: field.name },
                ...field.children
                  .filter((child) => child.is_active && !isParsedActionsColumn(child))
                  .map((child) => ({ id: child.id, name: `${field.name} / ${child.name}`, parentId: field.id })),
              ]
            : [{ id: field.id, name: field.name }]
        ),
      ],
      [allBuiltinEntries, entityKind, expandedActiveFields, extraColumns, showApprovalColumnProp, t]
    );
    const toggleDisplayColumn = (id: string) =>
      setHiddenFieldIds((current) => {
        if (current.includes(id)) return current.filter((item) => item !== id);
        const next = [...current, id];
        const hasVisibleRoot = displayColumns.some((column) => !column.parentId && !next.includes(column.id));
        return hasVisibleRoot ? next : current;
      });
    const formFields = visibleRootFields.filter((field) => field.field_type === "form");
    /** 当前页每个子表单下所有可编辑子记录的有序选择键（仅收集当前可见子行，避免批量操作误伤筛选隐藏行） */
    const selectableSubRowKeysByForm = useMemo(() => {
      const map: Record<string, string[]> = {};
      if (readOnly) return map;
      for (const form of formFields) {
        map[form.id] = [];
      }
      for (const req of requirements) {
        if (!canEditRequirementContent(req, true)) continue;
        const localData = autosave.getRow(req.id)?.data ?? req.data ?? {};
        const subformVis = resolveRequirementSubformVisibility({
          requirementId: req.id,
          data: localData,
          formFields,
          filters,
          expandedFormKeys: expandedSubforms,
          pinnedSubRowIds,
        });
        for (const form of formFields) {
          const vis = subformVis.get(form.id);
          for (const sr of vis?.visibleRows ?? []) {
            map[form.id].push(buildSubRowSelectionKey(req.id, sr.id));
          }
        }
      }
      return map;
    }, [autosave, expandedSubforms, filters, formFields, pinnedSubRowIds, readOnly, requirements]);
    // 子表单每组末尾的操作沟槽：只读视图里没有可点的东西，收起来
    const showActionGutter = !readOnly;

    /**
     * 列宽与列序：编号在最左并左固定，勾选框折进它；产品页再插模块列，标题接着
     * 左固定并吃掉剩余宽度，行操作折进标题列；来源编号与审批是结构列紧随其后。
     * 之后是**统一列流**：内置属性列与自定义字段列按类型布局的 sort_order 交叉排列
     * （描述不再特殊置顶 —— 它跟着布局走，缺省布局下仍紧跟审批列）。
     */
    const titleColumn = REQUIREMENT_BUILTIN_TITLE_COLUMN;
    const orderedColumns = useMemo(
      () =>
        mergeBuiltinAndFields(entityKind, builtinLayout, visibleRootFields).filter(
          (descriptor) => descriptor.kind !== "builtin" || !hiddenFieldIds.includes(descriptor.entry.key)
        ),
      [entityKind, builtinLayout, visibleRootFields, hiddenFieldIds]
    );
    const { setScrollContainer, containerWidth } = useRequirementGridScrollContainer();
    const { getWidth, startResize } = useRequirementGridColumnResize();

    const showDisplayIdColumn = !hiddenFieldIds.includes("display_id");
    /** 产品需求才有来源标准库编号；项目客户需求与标准库条目没有 */
    const showSourceColumn = entityKind === "product" && !hiddenFieldIds.includes("source_display_id");
    /** 标准库左侧已有模块树，网格不再重复一列；产品与项目客户需求类型视图仍展示 */
    const showModuleColumn =
      (entityKind === "product" || entityKind === "project_customer") && !hiddenFieldIds.includes("module");
    const showTitleColumn = !hiddenFieldIds.includes("title");
    const showFallbackLeadingColumn = !showDisplayIdColumn && !showModuleColumn && !showTitleColumn;
    const visibleExtraColumns = useMemo(
      () => extraColumns.filter((column) => !hiddenFieldIds.includes(column.key)),
      [extraColumns, hiddenFieldIds]
    );

    const showSelectColumn = !readOnly;
    const leadingActionHost: "display_id" | "module" | "title" | "fallback" = showDisplayIdColumn
      ? "display_id"
      : showModuleColumn
        ? "module"
        : showTitleColumn
          ? "title"
          : "fallback";
    const selectHost = showSelectColumn ? leadingActionHost : null;
    const fallbackLeadingWidth = showFallbackLeadingColumn ? REQUIREMENT_GRID_FALLBACK_LEADING_WIDTH : 0;

    const defaultNonTitleColumnsWidth = useMemo(
      () =>
        fallbackLeadingWidth +
        (showDisplayIdColumn ? DISPLAY_ID_COLUMN_WIDTH : 0) + // 编号（含行按钮组）
        (showModuleColumn ? REQUIREMENT_GRID_COLUMN_WIDTH : 0) +
        (showSourceColumn ? REQUIREMENT_GRID_COLUMN_WIDTH : 0) +
        (showApprovalColumn ? REQUIREMENT_GRID_COLUMN_WIDTH : 0) +
        visibleExtraColumns.reduce((sum, column) => sum + column.width, 0) +
        builtinEntries.reduce((sum, entry) => sum + getRequirementColumnWidth(entry.key), 0) +
        visibleRootFields.reduce((sum, field) => {
          if (field.field_type !== "form" || !field.children.length) return sum + REQUIREMENT_GRID_COLUMN_WIDTH;
          return (
            sum +
            field.children.reduce(
              (acc, child) => acc + getSubformColumnDefaultWidth(child, REQUIREMENT_GRID_COLUMN_WIDTH),
              0
            ) +
            (showActionGutter ? FORM_ROW_NUMBER_COLUMN_WIDTH : 0)
          );
        }, 0),
      [
        builtinEntries,
        fallbackLeadingWidth,
        showActionGutter,
        showApprovalColumn,
        showDisplayIdColumn,
        showModuleColumn,
        showSourceColumn,
        visibleExtraColumns,
        visibleRootFields,
      ]
    );
    const defaultTitleColumnWidth = resolveRequirementTitleColumnWidth(containerWidth, defaultNonTitleColumnsWidth);
    const columnSnapshot = useMemo(() => {
      const snapshot: Record<string, number> = {};
      if (showTitleColumn) snapshot.title = defaultTitleColumnWidth;
      if (showDisplayIdColumn) snapshot.display_id = DISPLAY_ID_COLUMN_WIDTH;
      if (showModuleColumn) snapshot.module_name = REQUIREMENT_GRID_COLUMN_WIDTH;
      if (showSourceColumn) snapshot.source_display_id = REQUIREMENT_GRID_COLUMN_WIDTH;
      if (showApprovalColumn) snapshot.approval = REQUIREMENT_GRID_COLUMN_WIDTH;
      builtinEntries.forEach((entry) => {
        snapshot[entry.key] = getRequirementColumnWidth(entry.key);
      });
      visibleRootFields.forEach((field) => {
        if (field.field_type !== "form" || !field.children.length) {
          snapshot[field.id] = REQUIREMENT_GRID_COLUMN_WIDTH;
          return;
        }
        field.children.forEach((child) => {
          snapshot[child.id] = getSubformColumnDefaultWidth(child, REQUIREMENT_GRID_COLUMN_WIDTH);
        });
      });
      return snapshot;
    }, [
      builtinEntries,
      defaultTitleColumnWidth,
      showApprovalColumn,
      showDisplayIdColumn,
      showModuleColumn,
      showSourceColumn,
      showTitleColumn,
      visibleRootFields,
    ]);
    const titleColumnWidth = showTitleColumn ? getWidth("title", defaultTitleColumnWidth) : 0;
    const displayIdWidth = showDisplayIdColumn ? getWidth("display_id", DISPLAY_ID_COLUMN_WIDTH) : 0;
    const moduleColumnWidth = showModuleColumn ? getWidth("module_name", REQUIREMENT_GRID_COLUMN_WIDTH) : 0;
    const gutterWidth = visibleRootFields.reduce((sum, field) => {
      if (field.field_type === "form" && field.children.length && showActionGutter) {
        return sum + FORM_ROW_NUMBER_COLUMN_WIDTH;
      }
      return sum;
    }, 0);
    const nonTitleColumnsWidth =
      fallbackLeadingWidth +
      Object.entries(columnSnapshot)
        .filter(([key]) => key !== "title")
        .reduce((sum, [key, defaultWidth]) => sum + getWidth(key, defaultWidth), 0) +
      gutterWidth +
      // 页面追加的列是定宽的，不进可拖宽的 columnSnapshot
      visibleExtraColumns.reduce((sum, column) => sum + column.width, 0);
    const tableWidth = titleColumnWidth + nonTitleColumnsWidth;

    const leafColumns = useMemo<TPinningLeafColumn[]>(() => {
      const cols: TPinningLeafColumn[] = [];
      if (showFallbackLeadingColumn) cols.push({ id: "fallback", width: fallbackLeadingWidth, pinnable: false });
      if (showDisplayIdColumn) {
        cols.push({ id: "display_id", label: t("requirements.identifier.column"), width: displayIdWidth });
      }
      if (showSourceColumn) {
        cols.push({
          id: "source_display_id",
          label: t("requirements.identifier.source_column"),
          width: getWidth("source_display_id", REQUIREMENT_GRID_COLUMN_WIDTH),
        });
      }
      if (showModuleColumn) {
        cols.push({ id: "module", label: t("requirement_modules.column"), width: moduleColumnWidth });
      }
      if (showTitleColumn) {
        cols.push({
          id: "title",
          label: t(titleColumn?.labelKey ?? "requirement_fields.builtin.title"),
          width: titleColumnWidth,
        });
      }
      visibleExtraColumns.forEach((column) => {
        cols.push({ id: column.key, label: column.label, width: column.width });
      });
      if (showApprovalColumn) {
        cols.push({
          id: "approval",
          label: t("requirement_approval.column"),
          width: getWidth("approval", REQUIREMENT_GRID_COLUMN_WIDTH),
        });
      }
      orderedColumns.forEach((orderedColumn) => {
        if (orderedColumn.kind === "builtin") {
          const entry = orderedColumn.entry;
          cols.push({
            id: entry.key,
            label: t(entry.column.labelKey),
            width: getWidth(entry.key, getRequirementColumnWidth(entry.key)),
          });
          return;
        }
        const field = orderedColumn.field;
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
            width: getWidth(child.id, getSubformColumnDefaultWidth(child, REQUIREMENT_GRID_COLUMN_WIDTH)),
          });
        });
      });
      return cols;
    }, [
      displayIdWidth,
      fallbackLeadingWidth,
      getWidth,
      moduleColumnWidth,
      orderedColumns,
      showActionGutter,
      showApprovalColumn,
      showDisplayIdColumn,
      showFallbackLeadingColumn,
      showModuleColumn,
      showSourceColumn,
      showTitleColumn,
      t,
      titleColumn?.labelKey,
      titleColumnWidth,
      visibleExtraColumns,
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

    // Column count for the trailing "add record" affordance row; mirrors the header's column math.
    const totalColumnCount = useMemo(
      () =>
        (showFallbackLeadingColumn ? 1 : 0) +
        (showDisplayIdColumn ? 1 : 0) + // 编号列
        (showModuleColumn ? 1 : 0) +
        (showTitleColumn ? 1 : 0) + // 标题列
        (showSourceColumn ? 1 : 0) + // 标准库编号
        (showApprovalColumn ? 1 : 0) + // 审批态
        visibleExtraColumns.length +
        builtinEntries.length +
        visibleRootFields.reduce(
          (sum, field) =>
            sum + (field.field_type === "form" ? getFormColumnCount(field, false, showActionGutter) : 1),
          0
        ),
      [
        builtinEntries.length,
        showActionGutter,
        showApprovalColumn,
        showDisplayIdColumn,
        showFallbackLeadingColumn,
        showModuleColumn,
        showSourceColumn,
        showTitleColumn,
        visibleExtraColumns.length,
        visibleRootFields,
      ]
    );

    /*
     * 不登记「待提交资源」：单元格改动即时落库，传完就已经有归属了，没有「取消编辑
     * 要把孤儿删掉」这一步。弹窗建行仍要清理，那套逻辑在弹窗自己里。
     */
    const uploadAsset = useRequirementAssetUpload({ workspaceSlug, entityId });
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
      form: TRequirementField;
    } | null>(null);
    const [fileDragTargetKey, setFileDragTargetKey] = useState<string | null>(null);

    const triggerGridFormUpload = (requirementId: string, form: TRequirementField) => {
      const rawForm = rawFormById.get(form.id) ?? form;
      setPendingGridFileTarget({ requirementId, form: rawForm });
      gridFileInputRef.current?.click();
    };

    const handleGridFilesUpload = async (requirementId: string, rawForm: TRequirementField, files: File[]) => {
      if (files.length === 0) return;
      const currentData =
        autosave.getRow(requirementId)?.data ??
        requirements.find((r) => r.id === requirementId)?.data ??
        {};
      await uploadFilesToFormRows({
        files,
        form: rawForm,
        existingRows: getFormRows(currentData, rawForm.id),
        entityId,
        fallbackUpload: uploadAsset,
        applyRows: (updater, meta) => {
          if (filters.length > 0 && meta?.affectedRowIds.length) {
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

    const setRootValue = (requirementId: string, fieldId: string, value: TRequirementValue) => {
      autosave.updateData(requirementId, (data) => ({ ...data, [fieldId]: value }));
    };

    const setChildValue = (
      requirementId: string,
      formId: string,
      rowId: string,
      childId: string,
      value: TRequirementValue
    ) => {
      if (filters.length > 0) {
        setPinnedSubRowIds((prev) => (prev.has(rowId) ? prev : new Set(prev).add(rowId)));
      }
      autosave.updateData(requirementId, (data) => {
        const rows = getFormRows(data, formId).map((row) =>
          row.id === rowId ? Object.assign({}, row, { values: { ...row.values, [childId]: value } }) : row
        );
        return { ...data, [formId]: rows };
      });
    };

    const insertFormRow = (
      requirementId: string,
      form: TRequirementField,
      anchor?: { beforeRowId?: string; afterRowId?: string }
    ) => {
      const newRowId = uuidv4();
      if (filters.length > 0) {
        setPinnedSubRowIds((prev) => new Set(prev).add(newRowId));
      }
      autosave.updateData(requirementId, (data) => {
        const rows = [...getFormRows(data, form.id)];
        const row: TRequirementFormRow = {
          id: newRowId,
          values: createEmptyRequirementData(form.children),
        };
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

    const deleteFormRow = (requirementId: string, formId: string, rowId: string) => {
      autosave.updateData(requirementId, (data) => {
        return {
          ...data,
          [formId]: getFormRows(data, formId).filter((row) => row.id !== rowId),
        };
      });
    };

    /** 子表单行确认删除后才真正落地，弹窗关闭方式与 confirmDelete 一致 */
    const confirmDeleteFormRow = () => {
      if (!childRowToDelete) return;
      deleteFormRow(childRowToDelete.requirementId, childRowToDelete.formId, childRowToDelete.rowId);
      setChildRowToDelete(null);
    };

    /**
     * 子表单行拖拽重排。groupId 是 `${需求id}:${子表单id}` —— 网格里多个子表单并排共用同一批
     * <tr>，拖的是「某个子表单在这一带里的第几行」，不是整行，所以作用域必须带上需求 id。
     */
    const { getRowRef, getDropRef, isDragging, dropEdgeOf } = useSubformRowDnd({
      onReorder: ({ groupId, sourceRowId, targetRowId, edge }) => {
        const [requirementId, formId] = groupId.split(":");
        const current = autosave.getRow(requirementId);
        if (!current) return;
        const rows = getFormRows(current.data, formId);
        const next = moveFormRow(rows, sourceRowId, targetRowId, edge);
        // 落在相邻那条边上等于没动。moveFormRow 原样返回，这里就别发保存了 —— 一次空保存
        // 也会 bump version，还可能跟并发编辑撞 409
        if (next === rows) return;
        autosave.updateData(requirementId, (data) => ({ ...data, [formId]: next }));
      },
    });

    /**
     * 删除是即时的、没有撤销（原先是暂存 + 保存更改，有反悔余地），所以一律二次确认。
     * 走的仍是 bulk_save 的 deletes —— 它带 version，能挡住「别人刚改过这一行」。
     */
    const confirmDelete = async () => {
      const targets = idsToDelete
        .map((id) => ({ id, version: autosave.getRow(id)?.version ?? versionByIdRef.current.get(id) }))
        .filter((item): item is { id: string; version: number } => typeof item.version === "number");
      if (!targets.length) return;
      try {
        // onBulkSave 内部对 deletes 已经重拉过一次，这里不用再来一遍
        await onBulkSave({ creates: [], updates: [], deletes: targets });
        setSelectedIds((current) => current.filter((id) => !idsToDelete.includes(id)));
        setIdsToDelete([]);
      } catch (requestError) {
        const payload = requestError as { code?: string; error?: string; conflicts?: { reason?: string }[] };
        // 冲突里混着「已通过审批」的行时，真实原因是要走删除评审，别用「数据过期」的话术误导
        const needsApproval =
          payload?.code === "REQUIREMENT_BATCH_CONFLICT" &&
          payload?.conflicts?.some((conflict) => conflict.reason === "needs_approval");
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("error"),
          message: needsApproval
            ? t("workspace_products.requirements.toast.delete_needs_review")
            : payload?.code === "REQUIREMENT_BATCH_CONFLICT"
              ? t("requirement_grid.data.conflict")
              : (payload?.error ?? t("workspace_products.requirements.toast.failed")),
        });
        setIdsToDelete([]);
      }
    };

    /**
     * 行操作菜单。「插入 / 复制」不再往表格里插一行草稿，而是带着锚点打开建行弹窗
     * —— 后端建行强制校验必填字段，空草稿行在服务端落不了地（见 RequirementCreateModal）。
     *
     * portal 出滚动容器：编号列 sticky 会自建层叠上下文，菜单留在格内会被下面几行盖住。
     */
    const renderRowActionMenu = (requirement: TRequirement, isRowEditable: boolean) => {
      const addableForms = isRowEditable ? formFields.filter((form) => form.children.length > 0) : [];
      const canClarifyRow = Boolean(onClarify && requirement.status !== "closed" && !requirement.is_reference);
      // 从产品集引用的行：插入 / 复制 / 提审 / 删除 / 发起澄清都不归本产品，行菜单只有「转为自有」（同总览表格）
      if (requirement.is_reference) {
        if (!onConvertReference) return null;
        return (
          <div className="flex justify-center">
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
          </div>
        );
      }
      return (
      <div className="flex justify-center">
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
          {addableForms.map((form) => {
            const rawForm = rawFormById.get(form.id) ?? form;
            const fileDriven = isFileDrivenForm(rawForm);
            return (
              <CustomMenu.MenuItem
                key={`add-child-${form.id}`}
                onClick={() =>
                  fileDriven ? triggerGridFormUpload(requirement.id, rawForm) : insertFormRow(requirement.id, rawForm)
                }
              >
                <MenuRowLabel icon={Plus} label={t("requirement_grid.data.add_form_child", { name: form.name })} />
              </CustomMenu.MenuItem>
            );
          })}
          <CustomMenu.MenuItem onClick={() => void addRow({ beforeId: requirement.id })}>
            <MenuRowLabel icon={ArrowUpToLine} label={t("requirement_grid.data.insert_above")} />
          </CustomMenu.MenuItem>
          <CustomMenu.MenuItem onClick={() => void addRow({ afterId: requirement.id })}>
            <MenuRowLabel icon={ArrowDownToLine} label={t("requirement_grid.data.insert_below")} />
          </CustomMenu.MenuItem>
          <CustomMenu.MenuItem
            onClick={() =>
              void addRow({
                // copyRequirementData 会给子表单每行重新分配 UUID，否则新旧两行的表单行 ID 会撞
                data: copyRequirementData(autosave.getRow(requirement.id)?.data ?? requirement.data, activeFields),
                builtin: autosave.getRow(requirement.id)?.builtin,
                afterId: requirement.id,
              })
            }
          >
            <MenuRowLabel icon={Copy} label={t("requirement_grid.data.copy")} />
          </CustomMenu.MenuItem>
          {onOpenDetail && (
            <CustomMenu.MenuItem onClick={() => onOpenDetail(requirement.id)}>
              <MenuRowLabel icon={Maximize2} label={t("requirement_detail.open")} />
            </CustomMenu.MenuItem>
          )}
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
          {/* 评审中的行不能删；已通过审批的删除要走评审，所以文案变成「申请删除」。
              草稿直删看 canDelete，申请删除看有没有提评审入口 */}
          {!requirement.is_locked &&
            !requirement.is_reference &&
            (requirement.approved_version !== null ? Boolean(onSubmitReview) : canDelete) && (
            <CustomMenu.MenuItem
              onClick={() => {
                if (requirement.approved_version !== null && onSubmitReview) {
                  onSubmitReview([requirement.id], "delete");
                  return;
                }
                setIdsToDelete([requirement.id]);
              }}
            >
              <MenuRowLabel
                icon={Trash2}
                label={requirement.approved_version !== null ? t("requirement_approval.request_delete") : t("delete")}
                tone="danger"
              />
            </CustomMenu.MenuItem>
          )}
        </CustomMenu>
      </div>
      );
    };

    const renderRequirementRows = (requirement: TRequirement) => {
      const key = requirement.id;
      const localRow = autosave.getRow(key);
      const saveState = autosave.getSaveState(key);
      // 本地值优先：正在保存中的改动还没回到 requirements 里
      const data = localRow?.data ?? requirement.data ?? {};
      const builtin = localRow?.builtin ?? pickBuiltinValues(requirement);
      const isConflicted = Boolean(saveState.error);
      /**
       * 评审中 / 已关闭的行落回只读渲染器，零新增渲染路径。is_locked 以服务端为准 —— 从
       * pending_change_request_id 反推会漏掉权限这一维；closed 由 canEditRequirementContent 合流。
       */
      const isRowEditable = canEditRequirementContent(requirement, !readOnly);
      const subformVisByForm = resolveRequirementSubformVisibility({
        requirementId: key,
        data,
        formFields,
        filters,
        expandedFormKeys: expandedSubforms,
        pinnedSubRowIds,
      });
      /*
       * 一条需求占多少行，由各子表单当前可见数据行 + 可选的筛选摘要行 + 可编辑时的底部「添加行」决定。
       */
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
      /*
       * 行底色：评审中（锁定）、已关闭（灰化）、保存失败、正常。锁色优先于关闭灰化 ——
       * 评审中是更强的「不可动」信号。原先还有「已改动 / 已删除」两种暂存态的着色 ——
       * 改动现在即时落库，删除即时执行，都不再有「停在表格里等保存」的中间状态。
       */
      const rowStateClass = requirement.is_locked
        ? // 评审中的行：删除待审用危险色，其余用警示色，都压低透明度表示「不可动」
          requirement.pending_change_type === "delete"
          ? "bg-danger-subtle/25 opacity-70"
          : "bg-warning-subtle/20 opacity-80"
        : isRequirementClosed(requirement)
          ? // 已关闭：内容只读、退场；状态格仍可点（重开），所以只压透明度不改底色
            "bg-surface-1 opacity-60 group-hover/requirement:bg-layer-transparent-hover"
          : isConflicted
            ? "bg-danger-subtle/25"
            : "bg-surface-1 group-hover/requirement:bg-layer-transparent-hover";
      const groupCellClass = "transition-colors duration-150 motion-reduce:transition-none";
      const pinnedRowTone: TPinnedBodyTone = requirement.is_locked
        ? requirement.pending_change_type === "delete"
          ? "danger"
          : "warning"
        : isRequirementClosed(requirement)
          ? "default"
          : isConflicted
            ? "danger"
            : "default";
      const showActionButtonsAlways = leadingActionHost === "fallback";
      const rowActionButtons = (
        <>
          {/* 行按钮组：可编辑时详情入口不劫持编号/标题点击 —— 它们归内联编辑 */}
          {onOpenDetail && (
            <button
              type="button"
              onClick={() => onOpenDetail(requirement.id)}
              title={t("requirement_detail.open")}
              className={cn(
                "grid size-6 shrink-0 place-items-center rounded text-tertiary transition-opacity hover:bg-layer-transparent-hover hover:text-primary focus-visible:opacity-100",
                !showActionButtonsAlways && "opacity-0 group-hover:opacity-100"
              )}
            >
              <Maximize2 className="size-3.5" />
            </button>
          )}
          {!readOnly && (
            <span
              className={cn(
                "shrink-0 transition-opacity focus-within:opacity-100",
                !showActionButtonsAlways && "opacity-0 group-hover:opacity-100"
              )}
            >
              {renderRowActionMenu(requirement, isRowEditable)}
            </span>
          )}
        </>
      );
      const rowSelectCheckbox = (
        <RequirementGridHoverSelect
          checked={selectedIds.includes(requirement.id)}
          onChange={() =>
            setSelectedIds((current) =>
              current.includes(requirement.id)
                ? current.filter((id) => id !== requirement.id)
                : [...current, requirement.id]
            )
          }
          ariaLabel={t("requirement_grid.data.select_row")}
          hoverGroup="requirement"
        />
      );
      const saveErrorMessage = saveState.error
        ? saveState.error === "version_conflict" || saveState.error === "in_review" || saveState.error === "closed"
          ? t("requirement_grid.data.conflict")
          : saveState.error
        : null;
      const saveConflictBadge = saveErrorMessage ? (
        <Tooltip tooltipContent={saveErrorMessage}>
          <span
            className="grid size-5 shrink-0 place-items-center text-danger-primary"
            aria-label={saveErrorMessage}
          >
            <AlertCircle className="size-3.5" />
          </span>
        </Tooltip>
      ) : null;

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
                {/*
                编号 / 模块 / 标题默认不固定，按用户固定偏好动态 sticky。勾选与行按钮组
                （详情入口 + 行菜单）顺延挂在最左可见首列上。
              */}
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
                        {saveConflictBadge}
                        {rowActionButtons}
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
                        <span className="flex min-w-0 flex-1 items-center">
                          {entityKind === "library" && isRowEditable ? (
                            // 库条目编号手填可改：blur/回车提交自动保存，空值还原；
                            // 重复由服务端查重后走行级 saveState 错误展示。开详情走本格右侧图标
                            <RequirementCodeInput
                              value={localRow?.code ?? requirement.code ?? ""}
                              onCommit={(code) => autosave.updateCode(key, code)}
                              className={EXPANDABLE_CELL_INPUT_CLASS}
                              placeholder={t("requirements.identifier.code_placeholder")}
                            />
                          ) : requirement.display_id ? (
                            onOpenDetail ? (
                              <button
                                type="button"
                                onClick={() => onOpenDetail(requirement.id)}
                                className="min-w-0 truncate text-left hover:text-accent-primary"
                              >
                                <RequirementIdentifier displayId={requirement.display_id} size="md" />
                              </button>
                            ) : (
                              <RequirementIdentifier displayId={requirement.display_id} size="md" />
                            )
                          ) : (
                            <span className="text-placeholder">—</span>
                          )}
                        </span>
                        {!showTitleColumn && leadingActionHost === "display_id" && saveConflictBadge}
                        {leadingActionHost === "display_id" && rowActionButtons}
                      </div>
                      {selectHost === "display_id" && rowSelectCheckbox}
                    </td>
                  );
                })()}
                {isFirstRow && showSourceColumn && (() => {
                  const pin = pinning.getColumnPinState("source_display_id");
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
                      {requirement.source_display_id ? (
                        <RequirementIdentifier displayId={requirement.source_display_id} size="md" />
                      ) : (
                        <span className="text-placeholder">—</span>
                      )}
                    </td>
                  );
                })()}
                {/* 模块列：产品页紧跟标准库编号，只读展示（挂靠走左侧树 / 批量移动） */}
                {showModuleColumn && isFirstRow && (() => {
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
                      style={getPinnedCellStyle(pin, {
                        width: moduleColumnWidth,
                        minWidth: moduleColumnWidth,
                        maxWidth: moduleColumnWidth,
                      })}
                    >
                      <div
                        className={cn(
                          "flex h-full w-full min-w-0 items-center gap-1.5",
                          selectHost === "module" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : "px-page-x"
                        )}
                      >
                        <span className="min-w-0 flex-1 truncate" title={requirement.module_name ?? undefined}>
                          {requirement.module_name ?? null}
                        </span>
                        {!showTitleColumn && leadingActionHost === "module" && saveConflictBadge}
                        {leadingActionHost === "module" && rowActionButtons}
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
                      style={getPinnedCellStyle(pin, {
                        width: titleColumnWidth,
                        minWidth: titleColumnWidth,
                        maxWidth: titleColumnWidth,
                      })}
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
                              // 刚内联建出来的行：光标直接落在标题上，接着就能敲
                              autoFocus={key === focusRowId}
                            />
                          ) : onOpenDetail ? (
                            // 只读行点标题开详情；可编辑行标题留给内联改字，详情走右侧小图标
                            <button
                              type="button"
                              onClick={() => onOpenDetail(requirement.id)}
                              className="block w-full truncate text-left hover:text-accent-primary"
                            >
                              <BuiltinCellValue columnKey="title" values={builtin} />
                            </button>
                          ) : (
                            <span className="block truncate">
                              <BuiltinCellValue columnKey="title" values={builtin} />
                            </span>
                          )}
                        </span>

                        {/* 这一行存失败了就把原因挂在标题格上，别让人以为已经存下去了 */}
                        {saveConflictBadge}
                        {leadingActionHost === "title" && rowActionButtons}
                      </div>
                      {selectHost === "title" && rowSelectCheckbox}
                    </td>
                  );
                })()}
                {/* 附加列（如来源 / 使用范围）：跟着整组行 rowSpan */}
                {isFirstRow &&
                  visibleExtraColumns.map((column) => {
                    const pin = pinning.getColumnPinState(column.key);
                    return (
                      <td
                        key={column.key}
                        rowSpan={totalRows}
                        className={cn(
                          REQUIREMENT_GRID_BODY_CELL_CLASS,
                          groupCellClass,
                          getPinnedBodyClass(pin, { tone: pinnedRowTone })
                        )}
                        style={getPinnedCellStyle(pin)}
                      >
                        {column.render(requirement)}
                      </td>
                    );
                  })}
                {isFirstRow && showApprovalColumn && (() => {
                  const pin = pinning.getColumnPinState("approval");
                  return (
                    <td
                      rowSpan={totalRows}
                      className={cn(
                        REQUIREMENT_GRID_BODY_CELL_CLASS,
                        groupCellClass,
                        "duration-700",
                        getPinnedBodyClass(pin, { tone: pinnedRowTone }),
                        bulkEdit.isCellFlashed(requirement.id, "approval") && "!bg-success-subtle"
                      )}
                      style={getPinnedCellStyle(pin)}
                    >
                      <RequirementApprovalCell requirement={requirement} onOpenChangeRequest={onOpenChangeRequest} />
                    </td>
                  );
                })()}
                {/* 统一列流：内置属性列与自定义字段列按类型布局交叉；内置列永远是单列，跟着整组行 rowSpan */}
                {orderedColumns.flatMap((orderedColumn) => {
                  if (orderedColumn.kind === "builtin") {
                    if (!isFirstRow) return [];
                    const column = orderedColumn.entry;
                    const pin = pinning.getColumnPinState(column.key);
                    const cellEditable = isRowEditable && column.key !== "status";
                    return [
                      <td
                        key={column.key}
                        rowSpan={totalRows}
                        /*
                         * 编辑控件铺满整格，内边距由控件自己给（见 FIELD_INPUT_CLASS.grid）；
                         * hover / 焦点画在格子上，rowSpan 撑高时才不会只亮中间一截。
                         * 状态格例外：它自己就是个带下拉的胶囊，不需要整格反馈。
                         */
                        className={cn(
                          REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
                          groupCellClass,
                          "duration-700",
                          cellEditable && REQUIREMENT_GRID_CELL_EDITABLE_CLASS,
                          getPinnedBodyClass(pin, { tone: pinnedRowTone, editable: cellEditable }),
                          bulkEdit.isCellFlashed(requirement.id, column.key) && "!bg-success-subtle"
                        )}
                        style={getPinnedCellStyle(pin)}
                      >
                        {column.key === "status" ? (
                          /*
                           * 状态格绕开 readOnly/is_locked/closed 的行级只读判定：closed 行要能
                           * 重开、评审中也能改状态，只看页面级写权限（onStatusChange 有没有传）。
                           * 读 requirement.status 而不是 autosave 的 builtin.status —— dirty 行的
                           * 本地副本会停在旧值上，状态端点的结果只回灌到 requirements。
                           */
                          <div className={REQUIREMENT_GRID_CELL_PAD_CLASS}>
                            <RequirementStatusCell
                              status={requirement.status}
                              allowedStatuses={
                                entityKind === "project_customer" ? CUSTOMER_REQUIREMENT_STATUSES : undefined
                              }
                              disabledStatuses={
                                entityKind === "project_customer" && requirement.is_locked ? ["closed"] : undefined
                              }
                              onChange={
                                // 从产品集引用的行整条只读（状态也跟随产品集）
                                !readOnly && onStatusChange && !requirement.is_reference
                                  ? (status) => onStatusChange(requirement.id, status)
                                  : undefined
                              }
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
                            <BuiltinCellValue
                              columnKey={column.key}
                              values={builtin}
                              resolveParentTitle={resolveParentTitle}
                            />
                          </div>
                        )}
                      </td>,
                    ];
                  }
                  const field = orderedColumn.field;
                  if (field.field_type !== "form") {
                    if (!isFirstRow) return [];
                    const pin = pinning.getColumnPinState(field.id);
                    return [
                      <td
                        key={field.id}
                        rowSpan={totalRows}
                        /* 编辑控件铺满整格；hover / 焦点画在格子上，rowSpan 撑高时才画得满 */
                        className={cn(
                          REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
                          groupCellClass,
                          "duration-700",
                          isRowEditable && REQUIREMENT_GRID_CELL_EDITABLE_CLASS,
                          getPinnedBodyClass(pin, { tone: pinnedRowTone, editable: isRowEditable }),
                          bulkEdit.isCellFlashed(requirement.id, field.id) && "!bg-success-subtle"
                        )}
                        style={getPinnedCellStyle(pin)}
                      >
                        {isRowEditable ? (
                          <LeafEditor
                            field={field}
                            value={data[field.id]}
                            siblings={data}
                            workspaceSlug={workspaceSlug}
                            entityId={entityId}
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
                        onAdd={() => (fileDriven ? triggerGridFormUpload(key, rawForm) : insertFormRow(key, rawForm))}
                        onDropFiles={
                          fileDriven ? (files) => void handleGridFilesUpload(key, rawForm, files) : undefined
                        }
                      />,
                    ];
                  }
                  const row = visibleFormRows[rowIndex];
                  const originalRowIndex = row ? (formVis?.originalIndexById.get(row.id) ?? rowIndex) : rowIndex;
                  const isUnmatchedSubRow = Boolean(
                    row && formVis?.hasActiveFilter && formVis.isExpanded && !formVis.matchedRowIds.has(row.id)
                  );
                  const isSubRowChecked = Boolean(row && bulkEdit.isSubRowSelected(form.id, key, row.id));
                  const subRowSelectedTintClass = isSubRowChecked
                    ? "bg-accent-primary/[0.06]"
                    : isUnmatchedSubRow
                      ? "bg-layer-1/60 text-tertiary opacity-70"
                      : "";
                  const subRowPinnedTone: TPinnedBodyTone = isSubRowChecked ? "selected" : pinnedRowTone;
                  const isRowDraggable = Boolean(row) && isRowEditable && showActionGutter;
                  const dragGroupId = `${key}:${form.id}`;
                  const dragRowKey = `${dragGroupId}:${row?.id ?? ""}`;
                  // 指示线画在本组每一格上：拖的是这一组的行，不是整条 <tr>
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
                            void handleGridFilesUpload(key, rawForm, files);
                          }
                        },
                      }
                    : {};
                  const childCells = form.children.map((child) => {
                    const dataFieldId = getSubformColumnDataFieldId(child);
                    const isActionsCol = isParsedActionsColumn(child);
                    const currentValue = row?.values[dataFieldId];
                    const isChildFlashed = Boolean(
                      row && !isActionsCol && bulkEdit.isSubformCellFlashed(key, form.id, row.id, dataFieldId)
                    );
                    const childPin = pinning.getColumnPinState(child.id);
                    const childEditable = Boolean(row && isRowEditable && !isActionsCol);
                    return (
                      <td
                        key={`${form.id}-${child.id}`}
                        /* 整组单元格都接放置，落点范围跟测试步骤那张表一样是整行，不是编号那一格 */
                        ref={isRowDraggable ? getDropRef(`${dragRowKey}#${child.id}`, dragPayload) : undefined}
                        {...fileCellDragProps}
                        /* 编辑控件铺满整格；hover / 焦点画在格子上（见 FIELD_INPUT_CLASS.grid） */
                        className={cn(
                          REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
                          groupCellClass,
                          "duration-700",
                          childEditable && REQUIREMENT_GRID_CELL_EDITABLE_CLASS,
                          !childPin.isPinned && subRowSelectedTintClass,
                          getPinnedBodyClass(childPin, { tone: subRowPinnedTone, editable: childEditable }),
                          isUnmatchedSubRow && childPin.isPinned && "opacity-70",
                          isChildFlashed && "!bg-success-subtle",
                          isFileDropHighlight && "!bg-accent-subtle/40",
                          dragCellClass
                        )}
                        style={getPinnedCellStyle(childPin)}
                      >
                        {row ? (
                          isActionsCol ? (
                            <div className={REQUIREMENT_GRID_CELL_PAD_CLASS}>
                              <RequirementParsedAttachmentActionsCell
                                value={currentValue}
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
                              value={currentValue}
                              siblings={row.values}
                              workspaceSlug={workspaceSlug}
                              entityId={entityId}
                              onChange={(value) => setChildValue(key, form.id, row.id, dataFieldId, value)}
                              onUpload={uploadAsset}
                              deferTextCommit
                            />
                          ) : (
                            <div className={REQUIREMENT_GRID_CELL_PAD_CLASS}>
                              <LeafValue
                                field={child}
                                value={currentValue}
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
                  const formHasSelection =
                    bulkEdit.selectedSubRows?.formId === form.id && bulkEdit.selectedSubRows.keys.length > 0;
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
                      /*
                       * 用 FLUSH 变体自己给内边距：带 px-page-x 的那个常量在这么窄的格子里会把
                       * 内容盒挤没（左右各 1.35rem），编号被顶出去再被 overflow-hidden 切掉。
                       * twMerge 认不出 px-page-x 属于 px 组，后面补 px-1 也盖不住它。
                       */
                      className={cn(
                        REQUIREMENT_GRID_BODY_CELL_FLUSH_CLASS,
                        "relative px-1 text-center tabular-nums",
                        isRowDraggable && "cursor-grab active:cursor-grabbing",
                        !rowNumPin.isPinned && subRowSelectedTintClass,
                        groupCellClass,
                        getPinnedBodyClass(rowNumPin, { tone: subRowPinnedTone }),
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
                          selectable={!readOnly}
                          checked={isSubRowChecked}
                          forceShowSelect={formHasSelection}
                          selectDisabled={!isRowEditable}
                          selectLabel={t("requirement_grid.bulk_edit.select_subrow")}
                          onSelectChange={(shiftKey) =>
                            bulkEdit.toggleSubRow(
                              form.id,
                              key,
                              row.id,
                              selectableSubRowKeysByForm[form.id] ?? [],
                              shiftKey
                            )
                          }
                          actions={rowActionMenu}
                        />
                      )}
                    </td>
                  );
                  return [handleCell, ...childCells];
                })}
                {/* 行操作与撤销删除都折进了标题格，不再单独占一列 */}
              </tr>
            );
          })}
        </tbody>
      );
    };

    // 行永远来自服务端列表 —— 表格里不再有只存在于前端的草稿行。
    // 首屏只画约一屏，其余在 transition 里补齐（见 useProgressiveRows）；权重按子表单展开后的
    // 行数估，用服务端的 data 就够（与上面渲染用的本地值最多差一两行）
    const visibleRequirements = useProgressiveRows(requirements, {
      budget: FIRST_PAINT_ROW_BUDGET,
      weigh: (requirement) => Math.max(1, getMaxFormRows(requirement.data ?? {}, formFields)),
    });
    const rowGroups = visibleRequirements.map((requirement) => renderRequirementRows(requirement));
    const selectableRequirementIds = requirements.map((requirement) => requirement.id);
    const currentPageOffset = getCurrentPageOffset(prevCursor, nextCursor, prevPageResults, nextPageResults);
    const showSelectionActions = !readOnly && selectedIds.length > 0;
    /** 可提交的选中行。撤回不做批量 —— 撤回作用在变更单上，一个选区可能跨多张单 */
    const submittableSelectedIds = useMemo(
      () => selectedIds.filter((id) => canSubmitReviewByIdRef.current.get(id)),
      [requirements, selectedIds]
    );
    /** 只有从未通过审批的草稿能直接删；已确认的走「申请删除」评审 */
    const deletableSelectedIds = useMemo(
      () => selectedIds.filter((id) => deletableByIdRef.current.get(id) && versionByIdRef.current.has(id)),
      [requirements, selectedIds]
    );
    // 引用行的模块归产品集，后端整批拒绝：「移动到模块」只带本产品自己的行
    const movableSelectedIds = useMemo(
      () => selectedIds.filter((id) => !referenceByIdRef.current.get(id)),
      [requirements, selectedIds]
    );
    /** 选中的产品集引用行（转换确认框要列出编号和标题） */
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
    const useExternalToolbar = Boolean(toolbarPortalEl);

    const toolbarActions: ReactNode = (
      <>
        {labeledToolbar ? (
          <RequirementDataToolbar
            search={search}
            onSearchChange={onSearchChange}
            searchPlaceholder={t("requirement_grid.data.search")}
            filter={filter}
            displayColumns={displayColumns}
            hiddenIds={hiddenFieldIds}
            onToggleDisplay={toggleDisplayColumn}
            pinnableColumns={pinning.pinnableOptions}
            pinnedIds={pinning.activePinnedIds}
            onTogglePin={pinning.togglePinColumn}
            onClearPinned={pinning.clearPinnedColumns}
          />
        ) : (
          <>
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
                  aria-label={t("requirement_grid.data.search")}
                />
              )}
              <div
                className={cn(
                  "ml-auto box-border flex h-7 w-0 items-center justify-start gap-1 overflow-hidden rounded-md border border-transparent bg-surface-1 text-placeholder opacity-0 transition-[width] ease-linear",
                  {
                    "w-30 border-subtle px-2.5 opacity-100 md:w-64": isSearchOpen,
                  }
                )}
              >
                <SearchIcon className="h-3.5 w-3.5" />
                <input
                  ref={searchInputRef}
                  className="w-full max-w-[234px] border-none bg-transparent text-13 text-primary placeholder:text-placeholder focus:outline-none"
                  placeholder={t("requirement_grid.data.search")}
                  value={searchInput}
                  onChange={(event) => {
                    const value = event.target.value;
                    setSearchInput(value);
                    scheduleSearchChange(value);
                  }}
                  onKeyDown={handleSearchKeyDown}
                />
                {isSearchOpen && (
                  <button type="button" className="grid place-items-center" onClick={clearSearch}>
                    <CloseIcon className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
            <FiltersToggle filter={filter} />
            <FiltersDropdown title={t("common.display")} placement="bottom-end">
              <RequirementDisplayProperties
                columns={displayColumns}
                hiddenIds={hiddenFieldIds}
                onToggle={toggleDisplayColumn}
                pinnableColumns={pinning.pinnableOptions}
                pinnedIds={pinning.activePinnedIds}
                onTogglePin={pinning.togglePinColumn}
                onClearPinned={pinning.clearPinnedColumns}
              />
            </FiltersDropdown>
          </>
        )}
        {/* 单元格已经常驻可编辑，不再有「进入编辑态」这一步；这里改成新增入口 */}
        {!readOnly && canCreate && !hideToolbarAdd && (
          <Button variant="primary" size="lg" onClick={() => openCreateModal()} disabled={isLoading}>
            {t("requirement_grid.data.add")}
          </Button>
        )}
      </>
    );

    return (
      <div className="relative flex min-h-0 flex-1 flex-col bg-surface-1">
        <div ref={setMenuPortalEl} className="requirement-grid-menu-portal" />
        {useExternalToolbar &&
          toolbarPortalEl &&
          createPortal(<div className="flex min-w-0 items-center gap-2">{toolbarActions}</div>, toolbarPortalEl)}
        {!useExternalToolbar && (
          <div className="relative z-20 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-subtle bg-surface-1 px-4 py-2.5">
            <div className="ml-auto flex flex-wrap items-center gap-2">{toolbarActions}</div>
          </div>
        )}

        <FiltersRow filter={filter} />

        <div
          ref={setScrollContainer}
          className="horizontal-scrollbar vertical-scrollbar scrollbar-lg min-h-0 min-w-0 flex-1 overflow-auto bg-surface-1"
        >
          {/*
          只有手上一行都没有时才让骨架屏顶掉表格。后台重拉（删除、新增、搜索、翻页、
          审批）时留着旧行：骨架只有 min-w-[960px]，比表格窄得多，一旦换上去浏览器就会
          把滚动容器的 scrollLeft 夹到 0，且表格回来后不会还原 —— 表现就是「一操作就闪
          一下并跳回最左」。切类型视图时 store 会先清空行，所以那里仍然走骨架屏。
        */}
          {isLoading && !requirements.length ? (
            <div className="min-w-[960px] p-4">
              <Loader>
                <Loader.Item height="72px" />
                {SKELETON_ROW_KEYS.map((key) => (
                  <Loader.Item key={key} height="52px" />
                ))}
              </Loader>
            </div>
          ) : error ? (
            <div className="flex min-h-72 items-center justify-center p-6 text-center">
              <div>
                <p className="text-13 font-medium text-primary">
                  {t("workspace_templates.requirement_types.error.title")}
                </p>
                <p className="mt-1 text-12 text-secondary">{error}</p>
                <Button className="mt-3" variant="secondary" onClick={() => void onRefresh()}>
                  {t("retry")}
                </Button>
              </div>
            </div>
          ) : activeFields.length === 0 ? (
            <div className="flex min-h-72 items-center justify-center p-6 text-center">
              <div>
                <Columns3 className="mx-auto size-8 text-placeholder" />
                <p className="mt-2 text-13 font-medium text-primary">{t("requirement_grid.data.no_fields")}</p>
                <p className="mt-1 text-12 text-secondary">{t("requirement_grid.data.no_fields_description")}</p>
              </div>
            </div>
          ) : requirements.length === 0 ? (
            <div className="flex min-h-72 items-center justify-center p-6 text-center">
              <div>
                <Plus className="mx-auto size-8 text-placeholder" />
                <p className="mt-2 text-13 font-medium text-primary">{t("requirement_grid.data.empty")}</p>
                {!readOnly && (
                  <Button className="mt-3" variant="primary" onClick={() => openCreateModal()}>
                    {t("requirement_grid.data.add")}
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <table className={REQUIREMENT_GRID_TABLE_CLASS} style={{ width: tableWidth }}>
              <colgroup>
                {showFallbackLeadingColumn && <col style={{ width: fallbackLeadingWidth }} />}
                {showDisplayIdColumn && <col style={{ width: displayIdWidth }} />}
                {showSourceColumn && (
                  <col style={{ width: getWidth("source_display_id", REQUIREMENT_GRID_COLUMN_WIDTH) }} />
                )}
                {showModuleColumn && <col style={{ width: moduleColumnWidth }} />}
                {showTitleColumn && <col style={{ width: titleColumnWidth }} />}
                {visibleExtraColumns.map((column) => (
                  <col key={column.key} style={{ width: column.width }} />
                ))}
                {showApprovalColumn && <col style={{ width: getWidth("approval", REQUIREMENT_GRID_COLUMN_WIDTH) }} />}
                {orderedColumns.flatMap((orderedColumn) => {
                  if (orderedColumn.kind === "builtin") {
                    const column = orderedColumn.entry;
                    return [
                      <col
                        key={column.key}
                        style={{ width: getWidth(column.key, getRequirementColumnWidth(column.key)) }}
                      />,
                    ];
                  }
                  const field = orderedColumn.field;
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
              </colgroup>
              <RequirementGridHeader
                rootFields={visibleRootFields}
                showActionGutter={false}
                showFormRowNumber={showActionGutter}
                pinning={pinning}
                sort={sort}
                onSortChange={onSortChange}
                renderFormRowNumberHeader={
                  !readOnly
                    ? (formField) => {
                        const pageKeys = selectableSubRowKeysByForm[formField.id] ?? [];
                        const selectedForForm =
                          bulkEdit.selectedSubRows?.formId === formField.id ? bulkEdit.selectedSubRows.keys : [];
                        const allFormSelected =
                          pageKeys.length > 0 && pageKeys.every((k) => selectedForForm.includes(k));
                        const someFormSelected = !allFormSelected && pageKeys.some((k) => selectedForForm.includes(k));
                        const hasAnySelected = allFormSelected || someFormSelected;
                        if (!pageKeys.length) {
                          return <span>{t("requirement_grid.data.row_number")}</span>;
                        }
                        return (
                          <span className="relative inline-flex h-5 w-full items-center justify-center">
                            <span
                              className={cn(
                                "transition-opacity",
                                hasAnySelected ? "opacity-0" : "group-hover/subnum-header:opacity-0"
                              )}
                            >
                              {t("requirement_grid.data.row_number")}
                            </span>
                            <span
                              className={cn(
                                "absolute inset-0 grid place-items-center transition-opacity",
                                hasAnySelected
                                  ? "pointer-events-auto opacity-100"
                                  : "pointer-events-none opacity-0 group-hover/subnum-header:pointer-events-auto group-hover/subnum-header:opacity-100"
                              )}
                            >
                              <Checkbox
                                className="size-3.5 !outline-none"
                                iconClassName="size-3"
                                checked={allFormSelected}
                                indeterminate={someFormSelected}
                                aria-label={t("requirement_grid.bulk_edit.select_all_subrows")}
                                onChange={() => bulkEdit.toggleAllSubRowsInForm(formField.id, pageKeys)}
                              />
                            </span>
                          </span>
                        );
                      }
                    : undefined
                }
                /*
                 * 编号 / 模块 / 标题默认不固定，按用户固定偏好动态 sticky；
                 * 全选勾选顺延叠在最左可见首列上，三列全隐藏时由兜底操作槽承载。
                 */
                leadingHeaders={(() => {
                  const headerSelectCheckbox = (
                    <RequirementGridHoverSelect
                      checked={
                        selectableRequirementIds.length > 0 &&
                        selectableRequirementIds.every((requirementId) => selectedIds.includes(requirementId))
                      }
                      indeterminate={
                        selectedIds.length > 0 &&
                        !selectableRequirementIds.every((id) => selectedIds.includes(id))
                      }
                      disabled={!selectableRequirementIds.length}
                      onChange={() => {
                        const visibleSet = new Set(selectableRequirementIds);
                        setSelectedIds((current) =>
                          selectableRequirementIds.length > 0 &&
                          selectableRequirementIds.every((id) => current.includes(id))
                            ? current.filter((id) => !visibleSet.has(id))
                            : Array.from(new Set([...current, ...selectableRequirementIds]))
                        );
                      }}
                      ariaLabel={t("requirement_grid.data.select_all")}
                      hoverGroup="header"
                      forceVisible={selectedIds.length > 0}
                    />
                  );
                  return [
                    ...(showFallbackLeadingColumn
                      ? [
                          {
                            key: "fallback-leading",
                            pinId: "fallback",
                            className: cn("group/header relative", REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS),
                            style: {
                              width: fallbackLeadingWidth,
                              minWidth: fallbackLeadingWidth,
                              maxWidth: fallbackLeadingWidth,
                            },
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
                            className: cn("group/header relative", REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS),
                            style: {
                              width: displayIdWidth,
                              minWidth: displayIdWidth,
                              maxWidth: displayIdWidth,
                            },
                            onResize: (event: ReactMouseEvent<HTMLDivElement>) =>
                              startResize("display_id", columnSnapshot, event),
                            flush: selectHost === "display_id",
                            triggerClassName:
                              selectHost === "display_id" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : undefined,
                            overlay: selectHost === "display_id" ? headerSelectCheckbox : undefined,
                            content: (
                              <RequirementGridHeaderLabel icon={Hash} label={t("requirements.identifier.column")} />
                            ),
                          },
                        ]
                      : []),
                    ...(showSourceColumn
                      ? [
                          {
                            key: "source-display-id",
                            pinId: "source_display_id",
                            className: cn("group/header relative", REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS),
                            onResize: (event: ReactMouseEvent<HTMLDivElement>) =>
                              startResize("source_display_id", columnSnapshot, event),
                            content: (
                              <RequirementGridHeaderLabel
                                icon={BookMarked}
                                label={t("requirements.identifier.source_column")}
                              />
                            ),
                          },
                        ]
                      : []),
                    ...(showModuleColumn
                      ? [
                          {
                            key: "module-name",
                            pinId: "module",
                            className: cn("group/header relative", REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS),
                            style: {
                              width: moduleColumnWidth,
                              minWidth: moduleColumnWidth,
                              maxWidth: moduleColumnWidth,
                            },
                            onResize: (event: ReactMouseEvent<HTMLDivElement>) =>
                              startResize("module_name", columnSnapshot, event),
                            flush: selectHost === "module",
                            triggerClassName:
                              selectHost === "module" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : undefined,
                            overlay: selectHost === "module" ? headerSelectCheckbox : undefined,
                            content: (
                              <RequirementGridHeaderLabel
                                icon={FolderOpenDot}
                                label={t("requirement_modules.column")}
                              />
                            ),
                          },
                        ]
                      : []),
                    ...(showTitleColumn
                      ? [
                          {
                            key: "title",
                            pinId: "title",
                            className: cn("group/header relative", REQUIREMENT_GRID_HEADER_CELL_FLUSH_CLASS),
                            style: {
                              width: titleColumnWidth,
                              minWidth: titleColumnWidth,
                              maxWidth: titleColumnWidth,
                            },
                            onResize: (event: ReactMouseEvent<HTMLDivElement>) =>
                              startResize("title", columnSnapshot, event),
                            flush: selectHost === "title",
                            triggerClassName:
                              selectHost === "title" ? REQUIREMENT_GRID_SELECT_HOST_PAD_CLASS : undefined,
                            overlay: selectHost === "title" ? headerSelectCheckbox : undefined,
                            content: (
                              <RequirementGridHeaderLabel
                                icon={titleColumn?.icon}
                                label={t(titleColumn?.labelKey ?? "requirement_fields.builtin.title")}
                              />
                            ),
                          },
                        ]
                      : []),
                  ];
                })()}
                builtinHeaders={[
                  ...visibleExtraColumns.map((column) => ({
                    key: `extra-${column.key}`,
                    pinId: column.key,
                    sortKey: column.sortable ? column.key : (false as const),
                    content: <RequirementGridHeaderLabel label={column.label} />,
                  })),
                  // 审批紧跟标题簇 —— 每行都要扫一眼，不能放到要横滚才看得见的地方
                  ...(showApprovalColumn
                    ? [
                        {
                          key: "approval-state",
                          pinId: "approval",
                          className: "text-center",
                          content: (
                            <RequirementGridHeaderLabel icon={ShieldCheck} label={t("requirement_approval.column")} />
                          ),
                          onResize: (event: ReactMouseEvent<HTMLDivElement>) =>
                            startResize("approval", columnSnapshot, event),
                        },
                      ]
                    : []),
                ]}
                orderedColumns={orderedColumns.map((orderedColumn) =>
                  orderedColumn.kind === "builtin"
                    ? {
                        kind: "builtin" as const,
                        header: {
                          key: orderedColumn.entry.key,
                          content: (
                            <RequirementGridHeaderLabel
                              icon={orderedColumn.entry.column.icon}
                              label={t(orderedColumn.entry.column.labelKey)}
                            />
                          ),
                          onResize: (event: ReactMouseEvent<HTMLDivElement>) =>
                            startResize(orderedColumn.entry.key, columnSnapshot, event),
                        },
                      }
                    : orderedColumn
                )}
                onFieldResize={(fieldId, event) => startResize(fieldId, columnSnapshot, event)}
              />
              {rowGroups}
              {!readOnly && canCreate && requirements.length > 0 && (
                <tbody>
                  <tr>
                    {/*
                      整行横跨所有列，但按钮内容靠左 —— 表格宽于视口时居中的文案会
                      飘到屏幕外，只有横滚才看得见「新增记录」在哪。
                    */}
                    <td colSpan={totalColumnCount} className="border-b border-subtle px-3 py-2">
                      <button
                        type="button"
                        onClick={() =>
                          void (requiresCreateModal ? openCreateModal() : createInlineRow())
                        }
                        disabled={isCreatingRow}
                        className="inline-flex h-8 w-full items-center justify-start gap-1.5 rounded-md border border-dashed border-subtle px-page-x text-13 font-medium text-accent-primary transition-colors duration-150 hover:border-accent-subtle hover:bg-accent-subtle motion-reduce:transition-none"
                      >
                        <Plus className="size-3.5" />
                        {t("requirement_grid.data.add")}
                      </button>
                    </td>
                  </tr>
                </tbody>
              )}
            </table>
          )}
        </div>

        <div className="relative shrink-0">
          {!readOnly && bulkEdit.activeSubformInfo ? (
            <RequirementBulkOperationsBar
              selectedCount={bulkEdit.activeSubformInfo.selectedCount}
              selectedLabelOverride={t("requirement_grid.bulk_edit.subrow_selected_count", {
                count: bulkEdit.activeSubformInfo.selectedCount,
              })}
              subformBadge={bulkEdit.activeSubformInfo.formField.name}
              disabled={isMutating || bulkEdit.isSubmitting}
              onClearSelection={bulkEdit.clearSubRowSelection}
              isEditPanelOpen={bulkEdit.isPanelOpen}
              onToggleEditPanel={onBulkUpdateProperties ? bulkEdit.togglePanel : undefined}
              editPanel={
                onBulkUpdateProperties ? (
                  <RequirementBulkEditPanel
                    key={`subrow:${bulkEdit.activeSubformInfo.formField.id}`}
                    entityKind={entityKind}
                    selectedCount={bulkEdit.activeSubformInfo.selectedCount}
                    knownRows={null}
                    subformRowMode={{
                      formField: bulkEdit.activeSubformInfo.formField,
                      selectedSubRows: bulkEdit.activeSubformInfo.resolvedSubRows,
                      touchedRequirementCount: bulkEdit.activeSubformInfo.touchedRequirementCount,
                      onApplySubRows: (values) => void bulkEdit.applySubformRowsUpdate(values),
                    }}
                    submitting={bulkEdit.isSubmitting}
                    onCancel={() => bulkEdit.setIsPanelOpen(false)}
                    onApply={bulkEdit.requestApply}
                  />
                ) : undefined
              }
              deleteCount={bulkEdit.activeSubformInfo.selectedCount}
              deleteLabelOverride={t("requirement_grid.bulk_edit.delete_subrows")}
              onDelete={onBulkUpdateProperties ? bulkEdit.requestDeleteSelectedSubRows : undefined}
            />
          ) : (
            showSelectionActions && (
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
                      key="requirement"
                      entityKind={entityKind}
                      selectedCount={selectedIds.length}
                      knownRows={bulkEdit.knownRows}
                      builtinLayout={builtinLayout}
                      typeName={createModalContext?.typeName}
                      customFields={activeFields}
                      closeReasons={closeReasons}
                      submitting={bulkEdit.isSubmitting}
                      onCancel={() => bulkEdit.setIsPanelOpen(false)}
                      onApply={bulkEdit.requestApply}
                    />
                  ) : undefined
                }
                submitReviewCount={submittableSelectedIds.length}
                onSubmitReview={onSubmitReview ? () => onSubmitReview(submittableSelectedIds) : undefined}
                deleteCount={deletableSelectedIds.length}
                onDelete={canDelete ? () => setIdsToDelete(deletableSelectedIds) : undefined}
                onMoveToModule={
                  onMoveToModule && movableSelectedIds.length > 0
                    ? () => onMoveToModule(movableSelectedIds)
                    : undefined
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
              />
            )
          )}
          <RequirementGridPagination
            totalCount={totalCount}
            perPage={perPage}
            pageIndex={currentPageOffset}
            onPageChange={(pageIndex) => onCursorChange(pageIndex <= 0 ? undefined : `${perPage}:${pageIndex}:0`)}
            onPerPageChange={onPerPageChange}
          />
        </div>

        <AlertModalCore
          isOpen={bulkEdit.isConfirmingSubRowDelete && bulkEdit.activeSubformInfo !== null}
          isSubmitting={bulkEdit.isSubmitting}
          handleClose={bulkEdit.cancelDeleteSelectedSubRows}
          handleSubmit={() => void bulkEdit.confirmDeleteSelectedSubRows()}
          title={t("requirement_grid.bulk_edit.delete_subrows_title", {
            count: bulkEdit.activeSubformInfo?.selectedCount ?? 0,
            name: bulkEdit.activeSubformInfo?.formField.name ?? "",
          })}
          content={t("requirement_grid.bulk_edit.delete_subrows_desc", {
            count: bulkEdit.activeSubformInfo?.selectedCount ?? 0,
            name: bulkEdit.activeSubformInfo?.formField.name ?? "",
          })}
          primaryButtonText={{ default: t("delete"), loading: t("deleting") }}
          secondaryButtonText={t("cancel")}
        />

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

        <RequirementCreateModal
          isOpen={createSeed !== null}
          workspaceSlug={workspaceSlug}
          entityId={entityId}
          entityKind={entityKind}
          requirementTypeId={createRequirementTypeId}
          builtinLayout={builtinLayout}
          fields={activeFields}
          context={createModalContext}
          seed={createSeed ?? undefined}
          moduleId={createModuleId}
          moduleName={createModuleName}
          onClose={() => setCreateSeed(null)}
          // onBulkSave 内部对 creates 已经重拉过一次，这里不用再来一遍
          onSave={onBulkSave}
          onUpload={uploadAsset}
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
          // AlertModalCore 的按钮默认是英文硬编码
          primaryButtonText={{ default: t("delete"), loading: t("deleting") }}
          secondaryButtonText={t("cancel")}
        />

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
              void handleGridFilesUpload(target.requirementId, target.form, picked);
            }
          }}
        />

        {subformConflictModal}

        <AlertModalCore
          isOpen={childRowToDelete !== null}
          isSubmitting={isMutating}
          handleClose={() => setChildRowToDelete(null)}
          handleSubmit={confirmDeleteFormRow}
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
                      requirements.find((r) => r.id === childRowToDelete.requirementId)?.data ??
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
      </div>
    );
  })
);
