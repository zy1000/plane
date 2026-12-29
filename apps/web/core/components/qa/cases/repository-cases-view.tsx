"use client";

import { useParams, useRouter, useSearchParams } from "next/navigation";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { PageHead } from "@/components/core/page-title";
import { Col, Dropdown, Modal, Row, Tag } from "antd";
import { PaginationBar } from "@/components/common/pagination-bar";
import { TableExternalLink } from "@/components/common/table-external-link";
import { ShareAltOutlined } from "@ant-design/icons";
import { Copy, FolderInput, FolderPlus, ListPlus, PackageCheck, Pencil, Trash2, Users } from "lucide-react";
import {
  PRODUCT_TEST_CASE_CREATE_PERMISSION_KEY,
  PRODUCT_TEST_CASE_DELETE_PERMISSION_KEY,
  PRODUCT_TEST_CASE_EDIT_PERMISSION_KEY,
  PRODUCT_TEST_CASE_EXPORT_PERMISSION_KEY,
  PRODUCT_TEST_CASE_MODULE_MANAGE_PERMISSION_KEY,
} from "@plane/constants";
import { Button } from "@plane/propel/button";
import type { TProductSet } from "@plane/types";
import {
  prependUnassignedNode,
  MODULE_TREE_ROOT_KEY,
  ModuleTreePanel,
  UNASSIGNED_MODULE_KEY,
  type TBulkModuleItem,
  type TModuleTreeEditing,
  type TModuleTreeMenuItem,
  type TModuleTreeNode,
  type TModuleTreeProps,
} from "@/components/qa/module-tree";
import { CaseService, type TCaseBulkUpdatePayload } from "@/services/qa/case.service";
import type { TScopeProductGroup } from "@/components/qa/shared/testhub/project-case-scope";
import { useCaseModuleMove } from "./use-case-module-move";
import { findModuleById } from "./case-tree-utils";
import { CasesSearchInput } from "./cases-search";
import { CaseModuleService } from "@/services/qa";
import { useQueryParams } from "@/hooks/use-query-params";
import { useMember } from "@/hooks/store/use-member";
import { useProductPermissions } from "@/hooks/store/use-product-permissions";
import { CaseService as ReviewApiService } from "@/services/qa/review.service";
import {
  formatDateTime,
  globalEnums,
} from "@/components/qa/shared/testhub/util";
import { tmCaseBasePath } from "@/components/qa/shared/testhub/route-helpers";
import { ChevronDownIcon } from "@plane/propel/icons";
import { isProjectPermissionError } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import {
  qaCaseSetToastError,
  qaCaseSetToastErrorFromAxios,
  qaCaseSetToastSuccess,
  qaCaseSetToastWarning,
} from "@/utils/qa-case-error";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { useTemplatePermissions } from "@/components/template-management/permissions";
import { FiltersRow } from "@/components/rich-filters/filters-row";
import { FiltersToggle } from "@/components/rich-filters/filters-toggle";
import { CasesDisplayFilters, DEFAULT_CASE_DISPLAY_PROPERTIES } from "./cases-display-filters";
import type { TCaseDisplayProperties } from "./cases-display-filters";
import { CasesTable } from "./cases-table";
import { CasePriorityBadge } from "@/components/qa/shared/case-priority-badge";
import { CasesBulkEditPanel } from "./cases-bulk-edit-panel";
import { CasesBulkOperationsBar } from "./cases-bulk-operations-bar";
import { useCasesBulkEdit } from "./use-cases-bulk-edit";
import type { TCaseInlinePatch, TCaseTableRecord } from "./cases-table";
import { casesExpressionToQueryParams } from "./filters/expression-to-query";
import type { TCasesFilterQueryParams } from "./filters/expression-to-query";
import { useCasesFilter } from "./filters/use-cases-filter";
import { useCasesFiltersConfig } from "./filters/use-cases-filters-config";
import type { TCaseFilterExpression } from "./filters/types";
import { CaseScopeCell } from "./product-set/case-scope-cell";
import type { TScopeCaseTarget } from "./product-set/case-scope-modal";
import type { TConvertCaseTarget } from "./product-set/convert-cases-modal";

// 重型弹窗改为按需懒加载：首屏不打包、不挂载富文本编辑器 / 详情抽屉 / 导入导出等重依赖
const CreateCaseModal = lazy(() => import("./create-modal").then((m) => ({ default: m.CreateCaseModal })));
const ImportCaseModal = lazy(() => import("./import-modal").then((m) => ({ default: m.ImportCaseModal })));
const ImportFromTemplateModal = lazy(() =>
  import("./import-from-template-modal").then((m) => ({ default: m.ImportFromTemplateModal }))
);
const UpdateModal = lazy(() => import("./update-modal"));
const MoveCaseModal = lazy(() => import("./move-modal").then((m) => ({ default: m.MoveCaseModal })));
const CopyCaseModal = lazy(() => import("./copy-modal").then((m) => ({ default: m.CopyCaseModal })));
const CopyModuleModal = lazy(() => import("./copy-module-modal").then((m) => ({ default: m.CopyModuleModal })));
const ModulePickerModal = lazy(() => import("./module-picker-modal").then((m) => ({ default: m.ModulePickerModal })));
const MoveModuleToRepositoryModal = lazy(() =>
  import("./move-module-to-repository-modal").then((m) => ({ default: m.MoveModuleToRepositoryModal }))
);
const ModuleBulkCreateModal = lazy(() =>
  import("@/components/qa/module-tree/module-bulk-create-modal").then((m) => ({ default: m.ModuleBulkCreateModal }))
);
const CaseScopeModal = lazy(() =>
  import("./product-set/case-scope-modal").then((m) => ({ default: m.CaseScopeModal }))
);
const CaseBulkScopeModal = lazy(() =>
  import("./product-set/case-bulk-scope-modal").then((m) => ({ default: m.CaseBulkScopeModal }))
);
const ConvertCasesModal = lazy(() =>
  import("./product-set/convert-cases-modal").then((m) => ({ default: m.ConvertCasesModal }))
);

type TCreator = {
  display_name?: string;
};

type TModule = {
  name?: string;
};

type TLabel =
  | {
      id?: string;
      name?: string;
    }
  | string;

type TestCase = {
  id: string;
  code?: string;
  name: string;
  latest_execution_plan_id?: string | null;
  latest_execution_project_id?: string | null;
  latest_execution_result?: string;
  review?: string;
  remark?: string;
  state?: number;
  type?: number;
  priority?: number;
  module?: TModule;
  assignee?: {
    id?: string;
    display_name?: string;
    first_name?: string;
    last_name?: string;
    avatar?: string;
    avatar_url?: string;
  };
  created_at?: string;
  updated_at?: string;
  created_by?: TCreator;
  repository?: string;
  labels?: TLabel[];
  is_reference?: boolean;
  scope_product_ids?: string[];
};

type TestCaseResponse = {
  count: number;
  data: TestCase[];
};

type TCasesFilters = {
  search?: string;
} & TCasesFilterQueryParams;

const caseService = new CaseService();
const caseModuleService = new CaseModuleService();
const reviewService = new ReviewApiService();
type TReviewEnumsMap = Record<string, Record<string, { label: string; color: string }>>;
const reviewEnumsCache = new Map<string, TReviewEnumsMap>();
const reviewEnumsInFlight = new Map<string, Promise<TReviewEnumsMap>>();

const getCachedReviewEnums = (workspaceSlug: string): Promise<TReviewEnumsMap> => {
  const cached = reviewEnumsCache.get(workspaceSlug);
  if (cached) return Promise.resolve(cached);
  const inflight = reviewEnumsInFlight.get(workspaceSlug);
  if (inflight) return inflight;
  const promise = reviewService
    .getReviewEnums(workspaceSlug)
    .then((data) => {
      const value = data || {};
      reviewEnumsCache.set(workspaceSlug, value);
      return value;
    })
    .finally(() => {
      reviewEnumsInFlight.delete(workspaceSlug);
    });
  reviewEnumsInFlight.set(workspaceSlug, promise);
  return promise;
};

const EMPTY_CASE_FILTER_EXPRESSION: TCaseFilterExpression = {};
const treeNodesFind = (nodes: TModuleTreeNode[], key: string): TModuleTreeNode | undefined => {
  for (const node of nodes) {
    if (node.key === key) return node;
    const found = treeNodesFind(node.children ?? [], key);
    if (found) return found;
  }
  return undefined;
};
// 删除走 DELETE ?id__in=，跨页全选上千条时分批发，避免 URL 超长
const DELETE_BATCH_SIZE = 100;
/** 批量转为自有一次最多几条（与后端 CONVERT_MAX 一致） */
const CONVERT_MAX = 200;
/** 按 id 补取用例时每批几条（列表接口每页上限 100） */
const FETCH_BATCH_SIZE = 100;

/** 左栏交给调用方画时拿到的模块树：数据、行内编辑、菜单、拖拽仍由本组件管 */
export type TCaseModuleTreeSlot = {
  repositoryId: string | null;
  /** 本库的模块树是否已至少成功加载一次，避免切库首帧空列表覆盖缓存 */
  modulesLoaded: boolean;
  tree: Omit<TModuleTreeProps, "root" | "query" | "baseDepth" | "className">;
  /** 库内用例总数（树里「全部」那一行的计数） */
  allTotal?: number;
  onAddRoot?: () => void;
  onBulkAdd?: () => void;
  /** 左栏跨库移动模块涉及当前库时调用，刷新模块树与右侧列表 */
  onReload?: () => Promise<void>;
};

export type TRepositoryCasesViewProps = {
  workspaceSlug: string;
  productId?: string; // 产品模式必传（2026-11 起用例归产品）；模板模式不传
  repositoryId: string | null; // 页面在 URL/sessionStorage 解析完成前可能为 null，组件按原页面行为处理空态
  repositoryName?: string;
  /** 传了则表格多一列「所属产品」（项目入口用；产品入口每行都是同一个产品，不传） */
  productName?: string;
  mode?: "product" | "template";
  /** 传了则左栏整块交给调用方（项目入口的「产品 › 用例库 › 模块」一棵树），不再渲染默认的模块树面板 */
  renderTree?: (slot: TCaseModuleTreeSlot) => ReactNode;
  /** 由外部托管本库用例模块的展开节点（项目入口跨库保留展开层级用） */
  expandedModuleKeys?: string[];
  onExpandedModuleKeysChange?: (keys: string[]) => void;
  toolbarPortalEl?: HTMLElement | null; // 传入后搜索/筛选/操作按钮挂到页头右侧
  onAllTotalChange?: (total: number | undefined) => void; // 库内用例总数变化时通知外壳（产品页的实体栏显示）
  /** 「从模板导入」空态里的「设置产品模板」按钮（产品入口传；项目入口不传则不显示按钮） */
  onSetProductTemplate?: () => void;
  /** 项目入口传：新建用例 / 从模板导入时所属产品 / 测试库可改（关联产品及各自用例库），建好或导入后 onCreated 刷新树上的库计数 */
  createScope?: { groups: TScopeProductGroup[]; onCreated?: () => void };
  /** 模块移动到其他用例库成功后的回调（项目二级页用于刷新各库用例计数） */
  onExternalModuleMoved?: () => void;
  /*
   * 产品集相关（后端 utils/case_product_scope.py）：
   * - setMembers：当前产品是产品集 → 名称后多「使用范围」列，可单条点开改、勾选后批量设置；
   * - referenceProductId：当前产品属于某个产品集时传本产品 id，模块树 / 计数请求带上它（引用的库凭本产品权限读、只数引用的用例）；
   * - reference：打开的是产品集的库（引用）→ 只读，行操作和批量条只有「转为自有」。
   */
  setMembers?: TProductSet["products"];
  referenceProductId?: string;
  reference?: { productIdentifier: string; productSetName: string } | null;
};

export const RepositoryCasesView = (props: TRepositoryCasesViewProps) => {
  const {
    workspaceSlug,
    repositoryId,
    repositoryName,
    productName,
    renderTree,
    expandedModuleKeys,
    onExpandedModuleKeysChange,
    toolbarPortalEl,
    onAllTotalChange,
    mode = "product",
    onSetProductTemplate,
    createScope,
    onExternalModuleMoved,
    setMembers,
    referenceProductId,
    reference,
  } = props;
  const isReference = Boolean(reference);
  // 模板模式：workspace 级模板库（走 template-case 接口）；产品模式走产品作用域用例接口
  const isTemplateMode = mode === "template";
  // product 模式必传；模板模式恒为 undefined
  const productId = isTemplateMode ? undefined : props.productId;
  const { t } = useTranslation();
  const router = useRouter();
  const searchParams = useSearchParams();
  // 项目入口（路由带 projectId）下，跳脑图等二级页时留在项目里
  const { projectId: routeProjectIdParam } = useParams();
  const routeProjectId = routeProjectIdParam ? String(routeProjectIdParam) : undefined;
  const { updateQueryParams } = useQueryParams();
  const { getUserDetails } = useMember();
  const workspaceSlugString = String(workspaceSlug || "");
  // 模板模式走工作区级模板权限（与后端 workspace.case_template.* 口径一致）；
  // 产品模式走产品关联项目并集权限（project.test_case.* / project.test_case_module.manage），引用库只读
  const { canManageCaseTemplates, canImportExportCaseTemplates } =
    useTemplatePermissions(workspaceSlugString);
  const { fetched: productPermsFetched, hasPermission: hasProductPermission } = useProductPermissions(
    isTemplateMode ? undefined : workspaceSlugString,
    isTemplateMode ? undefined : productId
  );
  // 引用的库（产品集的用例）在集内产品里只读：要改先转为自有
  const canCreateCase = isTemplateMode
    ? canManageCaseTemplates
    : !isReference && productPermsFetched && hasProductPermission(PRODUCT_TEST_CASE_CREATE_PERMISSION_KEY);
  const canEditCase = isTemplateMode
    ? canManageCaseTemplates
    : !isReference && productPermsFetched && hasProductPermission(PRODUCT_TEST_CASE_EDIT_PERMISSION_KEY);
  const canDeleteCase = isTemplateMode
    ? canManageCaseTemplates
    : !isReference && productPermsFetched && hasProductPermission(PRODUCT_TEST_CASE_DELETE_PERMISSION_KEY);
  // 全站「导入」并入「新建」；导出独立按 project.test_case.export 控制
  const canImportCase = isTemplateMode ? canImportExportCaseTemplates : canCreateCase;
  const canExportCase = isTemplateMode
    ? canImportExportCaseTemplates
    : !isReference && productPermsFetched && hasProductPermission(PRODUCT_TEST_CASE_EXPORT_PERMISSION_KEY);
  // 用例模块树管理：产品模式走独立的 project.test_case_module.manage
  const canManageCaseModules = isTemplateMode
    ? canManageCaseTemplates
    : !isReference && productPermsFetched && hasProductPermission(PRODUCT_TEST_CASE_MODULE_MANAGE_PERMISSION_KEY);
  const moduleIdFromUrl = searchParams.get("moduleId");

  const [cases, setCases] = useState<TestCase[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState<boolean>(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState<boolean>(false);
  const [isTemplateImportOpen, setIsTemplateImportOpen] = useState<boolean>(false);
  const [exportingCases, setExportingCases] = useState<boolean>(false);
  const [isUpdateModalOpen, setIsUpdateModalOpen] = useState(false);
  const [activeCase, setActiveCase] = useState<any | null>(null);
  const [isMoveModalOpen, setIsMoveModalOpen] = useState(false);
  const [isCopyModalOpen, setIsCopyModalOpen] = useState(false);
  const [selectedCaseIds, setSelectedCaseIds] = useState<string[]>([]);
  const [selectingAll, setSelectingAll] = useState(false);
  /** 产品集：改使用范围的那一条 / 批量设置的那批；引用的库：要转为自有的那些（空 = 弹窗关着） */
  const [scopeTarget, setScopeTarget] = useState<TScopeCaseTarget | null>(null);
  const [bulkScopeIds, setBulkScopeIds] = useState<string[]>([]);
  const [convertTargets, setConvertTargets] = useState<TConvertCaseTarget[]>([]);
  const [movingToRepoModule, setMovingToRepoModule] = useState<{ id: string; name: string } | null>(null);

  // 分页状态管理
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(50);
  const [total, setTotal] = useState<number>(0);
  const [ordering, setOrdering] = useState<string | undefined>(undefined);
  const [caseDisplayProperties, setCaseDisplayProperties] = useState<TCaseDisplayProperties>(() => ({
    ...DEFAULT_CASE_DISPLAY_PROPERTIES,
    // 模板用例没有评审/执行语境，默认隐藏对应列
    ...(isTemplateMode ? { review: false, last_execution_result: false } : {}),
  }));

  // 筛选状态管理
  const [filters, setFilters] = useState<TCasesFilters>({});
  const [filterExpression, setFilterExpression] = useState<TCaseFilterExpression>(EMPTY_CASE_FILTER_EXPRESSION);
  const [allTotal, setAllTotal] = useState<number | undefined>(undefined);
  /** 没挂模块的用例数，树里「未归类」节点用 */
  const [unassignedTotal, setUnassignedTotal] = useState<number>(0);
  useEffect(() => {
    onAllTotalChange?.(allTotal);
  }, [allTotal, onAllTotalChange]);

  const [reviewEnums, setReviewEnums] = useState<TReviewEnumsMap>(
    () => (workspaceSlug ? reviewEnumsCache.get(String(workspaceSlug)) : undefined) ?? {}
  );
  const caseTypeEnums = useMemo(
    () =>
      Object.entries((globalEnums.Enums as any)?.case_type || {}).reduce(
        (acc, [value, label]) => ({ ...acc, [String(value)]: String(label) }),
        {} as Record<string, string>
      ),
    [(globalEnums.Enums as any)?.case_type]
  );
  const casePriorityEnums = useMemo(
    () =>
      Object.entries((globalEnums.Enums as any)?.case_priority || {}).reduce(
        (acc, [value, label]) => ({ ...acc, [String(value)]: String(label) }),
        {} as Record<string, string>
      ),
    [(globalEnums.Enums as any)?.case_priority]
  );
  const inlineTypeOptions = useMemo(
    () => Object.entries(caseTypeEnums).map(([value, label]) => ({ value: Number(value), label })),
    [caseTypeEnums]
  );
  const inlinePriorityOptions = useMemo(() => {
    const entries = Object.entries(casePriorityEnums);
    if (entries.length > 0) return entries.map(([value, label]) => ({ value: Number(value), label }));
    return [
      { value: 0, label: "L" },
      { value: 1, label: "M" },
      { value: 2, label: "H" },
    ];
  }, [casePriorityEnums]);
  // 模块树数据（接口原样结构 + 计数）
  const [modules, setModules] = useState<any[]>([]);
  const { areAllConfigsInitialized, configs: casesFilterConfigs } = useCasesFiltersConfig({
    workspaceSlug: String(workspaceSlug || ""),
    // 用例没有项目语境：不传 projectId，维护人筛选源是工作区成员
    reviewEnums,
    caseTypeEnums,
    casePriorityEnums,
    moduleTree: modules,
  });
  // 树的行内编辑态（新建 / 重命名），同一时间只有一个
  const [editing, setEditing] = useState<TModuleTreeEditing>(null);
  /** 批量新建弹窗：undefined = 关；null = 顶级；string = 上级模块 */
  const [bulkParent, setBulkParent] = useState<string | null | undefined>(undefined);
  const [copyingModule, setCopyingModule] = useState<{ id: string; name: string } | null>(null);
  const [movingModule, setMovingModule] = useState<{ id: string; name: string } | null>(null);

  // 新增状态：选中模块（直接用 URL 参数初始化，避免首屏先查全库再切模块二次拉取）
  const initialModuleId = moduleIdFromUrl && moduleIdFromUrl !== "all" ? moduleIdFromUrl : null;
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(initialModuleId);
  const prevSelectedModuleIdRef = useRef<string | null>(initialModuleId);
  const fetchSeqRef = useRef(0);
  /** 选中「未归类」时不是真实模块：新建用例默认模块、脑图跳转等按「没选模块」处理 */
  const selectedRealModuleId = selectedModuleId === UNASSIGNED_MODULE_KEY ? null : selectedModuleId;

  useEffect(() => {
    if (!moduleIdFromUrl) return;
    if (moduleIdFromUrl === "all") setSelectedModuleId(null);
    else setSelectedModuleId(moduleIdFromUrl);
  }, [moduleIdFromUrl]);

  const selectionContextKey = useMemo(() => {
    return JSON.stringify({
      repositoryId,
      selectedModuleId,
      filters,
      filterExpression,
      ordering,
    });
  }, [repositoryId, selectedModuleId, filters, filterExpression, ordering]);
  const lastSelectionContextKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (lastSelectionContextKeyRef.current !== null && lastSelectionContextKeyRef.current !== selectionContextKey) {
      setSelectedCaseIds([]);
    }
    lastSelectionContextKeyRef.current = selectionContextKey;
  }, [selectionContextKey]);

  const [internalExpandedKeys, setInternalExpandedKeys] = useState<string[]>([]);
  const expandedKeys = expandedModuleKeys ?? internalExpandedKeys;
  const expandedKeysRef = useRef(expandedKeys);
  expandedKeysRef.current = expandedKeys;
  const setExpandedKeys = useCallback(
    (next: string[] | ((prev: string[]) => string[])) => {
      const resolved = typeof next === "function" ? next(expandedKeysRef.current) : next;
      if (onExpandedModuleKeysChange) onExpandedModuleKeysChange(resolved);
      else setInternalExpandedKeys(resolved);
    },
    [onExpandedModuleKeysChange]
  );
  const [modulesLoaded, setModulesLoaded] = useState(false);
  const moduleFetchSeqRef = useRef(0);

  const batchUpdateModuleCounts = (modules: any[], countsMap: Record<string, number>): any[] => {
    return modules.map((m) => {
      const updatedM = { ...m };
      if (m.id && countsMap[String(m.id)] !== undefined) {
        updatedM.total = countsMap[String(m.id)];
      }
      if (m.children) {
        updatedM.children = batchUpdateModuleCounts(m.children, countsMap);
      }
      return updatedM;
    });
  };

  useEffect(() => {
    if (repositoryId) {
      const resetFilters: TCasesFilters = filters.search ? { search: filters.search } : {};
      setModulesLoaded(false);
      setFilterExpression(EMPTY_CASE_FILTER_EXPRESSION);
      setFilters(resetFilters);
      fetchModules();
      fetchCases(1, pageSize, resetFilters); // 初始加载所有用例
    } else {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repositoryId]);

  useEffect(() => {
    // 模板模式不拉评审枚举：评审筛选会因 options 为空自动禁用
    if (!workspaceSlug || isTemplateMode) return;
    const slug = String(workspaceSlug);
    const cached = reviewEnumsCache.get(slug);
    if (cached) {
      setReviewEnums(cached);
      return;
    }
    let cancelled = false;
    getCachedReviewEnums(slug)
      .then((data) => {
        if (!cancelled) setReviewEnums(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [workspaceSlug, isTemplateMode]);

  // 解析 URL 参数以自动打开用例模态框
  useEffect(() => {
    const peekCase = searchParams.get("peekCase");
    if (peekCase) {
      setActiveCase({ id: peekCase });
      setIsUpdateModalOpen(true);
    }
  }, [searchParams]);

  // 新增：并发获取模块列表与计数
  const fetchModules = async () => {
    if (!workspaceSlug || !repositoryId) return;
    const seq = ++moduleFetchSeqRef.current;
    try {
      const [moduleData, countsResponse] = await Promise.all([
        caseService.getModules(workspaceSlug as string, repositoryId as string, referenceProductId),
        caseService.getModulesCount(workspaceSlug as string, repositoryId, referenceProductId),
      ]);
      if (seq !== moduleFetchSeqRef.current) return;

      // 提取 total、未归类数 none 和模块 countsMap
      const { total = 0, none = 0, ...countsMap } = countsResponse;
      setAllTotal(total);
      setUnassignedTotal(none);

      // 批量更新 moduleData 的 total
      const updatedModules = batchUpdateModuleCounts(moduleData, countsMap as Record<string, number>);

      setModules(updatedModules);
      setModulesLoaded(true);
      return updatedModules;
    } catch (err) {
      if (seq !== moduleFetchSeqRef.current) return undefined;
      console.error("获取模块或计数失败:", err);
      return undefined;
    }
  };

  // 添加：在该节点的子级末尾出现行内输入框（根 key 表示新建一级模块）
  const handleAddUnderNode = (parentId: string) => {
    if (!canManageCaseModules) return;
    if (!repositoryId) return;
    setEditing({ kind: "create", parentKey: parentId });
    if (parentId !== MODULE_TREE_ROOT_KEY)
      setExpandedKeys((prev) => (prev.includes(parentId) ? prev : [...prev, parentId]));
  };

  const handleCreateCommit = async (parentId: string, inputValue: string) => {
    setEditing(null);
    if (!canManageCaseModules) return;
    const name = inputValue.trim();
    if (!name || !workspaceSlug || !repositoryId) return;
    const payload: any = {
      name,
      repository: repositoryId,
    };
    if (parentId !== MODULE_TREE_ROOT_KEY) {
      payload.parent = parentId;
    }
    try {
      await caseService.createModules(workspaceSlug as string, payload);
      await fetchModules();
      await fetchCases(1, pageSize, filters);
    } catch (e) {
      console.error("创建模块失败:", e);
      qaCaseSetToastError(e, t, "创建模块失败");
    }
  };
  // 新增：删除确认弹窗与删除逻辑
  // 修改：仅接收模块 id，删除单个模块（及其子模块和用例）
  const confirmDeleteNode = (moduleId: string, nodeName: string) => {
    if (!canManageCaseModules) return;
    Modal.confirm({
      title: "确认删除",
      content: "将删除该模块及其所有子模块和用例，操作不可撤销。请确认是否继续？",
      okText: "删除",
      cancelText: "取消",
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          if (!workspaceSlug) return;
          await caseModuleService.deleteCaseModule(workspaceSlug as string, moduleId);
          if (selectedModuleId === moduleId) {
            setSelectedModuleId(null);
          }
          await fetchModules();
          const targetPage = selectedModuleId === moduleId ? 1 : currentPage;
          await fetchCases(targetPage, pageSize, filters);
        } catch (e) {
          console.error("删除失败:", e);
        }
      },
    });
  };

  const startRenameNode = (moduleId: string, currentName: string) => {
    if (!canManageCaseModules) return;
    setEditing({ kind: "rename", key: moduleId, initialValue: currentName });
  };

  const handleRenameCommit = async (moduleId: string, inputValue: string) => {
    setEditing(null);
    if (!canManageCaseModules) return;
    const name = inputValue.trim();
    if (!name || !workspaceSlug) return;
    try {
      await caseModuleService.updateCaseModule(workspaceSlug as string, moduleId, { name });
      await fetchModules();
    } catch (e) {
      console.error("重命名失败:", e);
      qaCaseSetToastError(e, t, "重命名失败");
    }
  };

  const handleEditCommit = (value: string) => {
    if (!editing) return;
    if (editing.kind === "create") void handleCreateCommit(editing.parentKey, value);
    else void handleRenameCommit(editing.key, value);
  };

  // 修改 fetchCases：支持 module_id 过滤
  const confirmDeleteCases = () => {
    if (!canDeleteCase) return;
    if (selectedCaseIds.length === 0) return;
    const deletingCount = selectedCaseIds.length;

    Modal.confirm({
      title: "确认删除",
      content: `确定要删除选中的 ${deletingCount} 个用例吗？操作不可撤销。`,
      okText: "删除",
      cancelText: "取消",
      okButtonProps: { danger: true },
      onOk: async () => {
        if (!workspaceSlug) return;
        if (!isTemplateMode && !productId) return;
        try {
          for (let i = 0; i < selectedCaseIds.length; i += DELETE_BATCH_SIZE) {
            const batch = selectedCaseIds.slice(i, i + DELETE_BATCH_SIZE);
            if (isTemplateMode) await caseService.deleteTemplateCases(workspaceSlugString, batch);
            else await caseService.deleteCase(workspaceSlug as string, String(productId), batch);
          }
          qaCaseSetToastSuccess("删除成功");
          setSelectedCaseIds([]);
          await fetchModules();
          const isAllOnPageDeleted = deletingCount >= cases.length;
          const targetPage = isAllOnPageDeleted && currentPage > 1 ? currentPage - 1 : currentPage;
          await fetchCases(targetPage, pageSize, filters);
        } catch (e) {
          console.error("批量删除失败:", e);
          qaCaseSetToastError(e, t, "删除失败");
        }
      },
    });
  };

  // 当前库 + 模块 + 搜索/筛选，列表分页与「选择全部」共用
  const buildCaseQueryParams = (filterParams: typeof filters) => {
    const queryParams: any = { repository_id: repositoryId };

    // 新增：如果有选中模块，添加 module_id 参数（"none" = 未归类）
    if (selectedModuleId && selectedModuleId !== "all") {
      queryParams.module_id = selectedModuleId;
    }

    // search + rich filters
    for (const [key, val] of Object.entries(filterParams)) {
      if (val !== undefined && val !== null && val !== "") {
        queryParams[key] = val;
      }
    }
    return queryParams;
  };

  const fetchCases = async (
    page: number = currentPage,
    size: number = pageSize,
    filterParams: typeof filters = filters,
    orderingParam?: string | null
  ) => {
    if (!workspaceSlug || !repositoryId) return;
    if (!isTemplateMode && !productId) return;
    const requestSeq = ++fetchSeqRef.current;
    try {
      setError(null);
      setAccessDenied(false);

      const effectiveOrdering = orderingParam === undefined ? ordering : (orderingParam ?? undefined);
      const queryParams: any = {
        page,
        page_size: size,
        fields: "lite",
        ...buildCaseQueryParams(filterParams),
      };

      if (effectiveOrdering) queryParams.ordering = effectiveOrdering;

      const response: TestCaseResponse = isTemplateMode
        ? await caseService.getTemplateCases(workspaceSlugString, queryParams)
        : await caseService.getCases(workspaceSlug as string, String(productId), queryParams);
      if (requestSeq !== fetchSeqRef.current) return;
      setCases(response?.data || []);
      setTotal(response?.count || 0); // 保留：用于当前查询的分页
      setCurrentPage(page);
      setPageSize(size);
    } catch (err) {
      if (requestSeq !== fetchSeqRef.current) return;
      console.error("获取测试用例数据失败:", err);
      if (isProjectPermissionError(err)) {
        setAccessDenied(true);
        setError(null);
      } else {
        setAccessDenied(false);
        setError("获取测试用例数据失败，请稍后重试");
      }
    } finally {
      if (requestSeq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  };

  const handleRichFiltersChange = useCallback(
    (expression: TCaseFilterExpression) => {
      const mappedQuery = casesExpressionToQueryParams(expression);
      const nextFilters: TCasesFilters = {
        ...(filters.search ? { search: filters.search } : {}),
        ...mappedQuery,
      };
      setFilterExpression(expression);
      setFilters(nextFilters);
      fetchCases(1, pageSize, nextFilters);
    },
    [fetchCases, filters.search, pageSize]
  );

  const casesFilter = useCasesFilter({
    instanceKey: `${repositoryId || "all"}-${productId || "all"}`,
    initialExpression: EMPTY_CASE_FILTER_EXPRESSION,
    areAllConfigsInitialized,
    configs: casesFilterConfigs,
    onExpressionChange: handleRichFiltersChange,
  });

  // 新增：监听模块选择变化，触发列表刷新（跳过首次挂载，避免与 [repositoryId] 双发）
  useEffect(() => {
    if (prevSelectedModuleIdRef.current === selectedModuleId) return;
    prevSelectedModuleIdRef.current = selectedModuleId;
    if (!repositoryId) return;
    // 切换模块时，从第一页开始刷新
    fetchCases(1, pageSize, filters);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedModuleId]);

  const handleTreeSelect = (key: string) => {
    const nextModuleId = key === MODULE_TREE_ROOT_KEY ? null : key;
    if (nextModuleId === selectedModuleId) return;
    setSelectedModuleId(nextModuleId);
    // 切换模块后重置选中
    setSelectedCaseIds([]);
  };

  // Helper：获取节点数量（兼容不同字段名），没有则返回 undefined 不展示
  const getNodeCount = (m: any) => {
    const c = m?.case_count ?? m?.count ?? m?.total ?? m?.cases_count;
    return typeof c === "number" ? c : undefined;
  };

  const treeNodes = useMemo<TModuleTreeNode[]>(() => {
    const build = (list: any[]): TModuleTreeNode[] =>
      (Array.isArray(list) ? list : [])
        // 引用的库只显示有引用用例的模块（计数含子模块，0 即整棵子树都没有）
        .filter((node: any) => !isReference || (getNodeCount(node) ?? 0) > 0)
        .map((node: any) => ({
          key: String(node?.id),
          label: String(node?.name ?? "-"),
          count: getNodeCount(node),
          children: build(node?.children || []),
        }));
    return prependUnassignedNode(build(modules), unassignedTotal, {
      keepWhenEmpty: selectedModuleId === UNASSIGNED_MODULE_KEY,
    });
  }, [modules, unassignedTotal, selectedModuleId, isReference]);

  const handleBulkCreate = async (parent: string | null, items: TBulkModuleItem[]) => {
    const result = await caseModuleService.bulkCreateCaseModules(workspaceSlug as string, {
      repository: repositoryId as string,
      parent,
      items,
    });
    await fetchModules();
    return result;
  };

  const getMenuItems = (node: TModuleTreeNode): TModuleTreeMenuItem[] => {
    if (!repositoryId || isReference) return [];
    const addItems: TModuleTreeMenuItem[] = [
      {
        key: "add",
        label: "添加子模块",
        icon: <FolderPlus className="size-3.5" strokeWidth={1.75} />,
        disabled: !canManageCaseModules,
        onClick: () => handleAddUnderNode(node.key),
      },
      {
        key: "bulk-add",
        label: "批量添加子模块",
        icon: <ListPlus className="size-3.5" strokeWidth={1.75} />,
        disabled: !canManageCaseModules,
        onClick: () => setBulkParent(node.key),
      },
    ];
    const copyItem: TModuleTreeMenuItem = {
      key: "copy",
      label: "复制",
      icon: <Copy className="size-3.5" strokeWidth={1.75} />,
      disabled: !canCreateCase,
      onClick: () => setCopyingModule({ id: node.key, name: node.label }),
    };
    return [
      ...addItems,
      {
        key: "rename",
        label: "重命名",
        icon: <Pencil className="size-3.5" strokeWidth={1.75} />,
        disabled: !canManageCaseModules,
        onClick: () => startRenameNode(node.key, node.label),
      },
      copyItem,
      {
        key: "move",
        label: "移动到…",
        icon: <FolderInput className="size-3.5" strokeWidth={1.75} />,
        disabled: !canManageCaseModules,
        onClick: () => setMovingModule({ id: node.key, name: node.label }),
      },
      ...(!isTemplateMode && productId
        ? [
            {
              key: "move-repo",
              label: "移动到其他用例库",
              icon: <FolderInput className="size-3.5" strokeWidth={1.75} />,
              disabled: !canManageCaseModules,
              onClick: () => setMovingToRepoModule({ id: node.key, name: node.label }),
            },
          ]
        : []),
      {
        key: "delete",
        label: "删除",
        icon: <Trash2 className="size-3.5" strokeWidth={1.75} />,
        danger: true,
        disabled: !canManageCaseModules,
        onClick: () => confirmDeleteNode(node.key, node.label),
      },
    ];
  };

  const selectedModuleName = selectedModuleId
    ? treeNodesFind(treeNodes, selectedModuleId)?.label
    : undefined;
  // 导入时「没有模块的用例」默认放到左侧选中的模块（「全部用例」「未归类」不算）
  const selectedDefaultModule =
    selectedRealModuleId && selectedModuleName ? { id: selectedRealModuleId, name: selectedModuleName } : null;

  const moduleMove = useCaseModuleMove({
    workspaceSlug: workspaceSlug as string | undefined,
    modules,
    canEdit: canManageCaseModules,
    onMoved: async (newParentId) => {
      if (newParentId) {
        setExpandedKeys((prev) => (prev.includes(newParentId) ? prev : [...prev, newParentId]));
      }
      // 选中的是祖先模块时右侧列表范围会变，一起刷新
      await fetchModules();
      await fetchCases(currentPage, pageSize, filters);
    },
  });

  const handleExternalModuleReload = async () => {
    const updatedModules = await fetchModules();
    if (
      updatedModules &&
      selectedModuleId &&
      selectedModuleId !== UNASSIGNED_MODULE_KEY &&
      !findModuleById(updatedModules, selectedModuleId)
    ) {
      // 当前选中的模块被跨库移走：自动退回全库，selectedModuleId 变更会触发重新查询第一页
      setSelectedModuleId(null);
      setSelectedCaseIds([]);
      return;
    }
    await fetchCases(currentPage, pageSize, filters);
  };

  const handlePaginationChange = (page: number, size?: number) => {
    const newPageSize = size || pageSize;
    const nextPage = newPageSize !== pageSize ? 1 : page;
    fetchCases(nextPage, newPageSize, filters);
  };

  const handleSortChange = (nextOrdering?: string) => {
    setOrdering(nextOrdering);
    fetchCases(1, pageSize, filters, nextOrdering ?? null);
  };

  const handleDisplayPropertiesUpdate = (updatedDisplayProperties: Partial<TCaseDisplayProperties>) => {
    setCaseDisplayProperties((prev) => ({ ...prev, ...updatedDisplayProperties }));
  };

  const handleRowSelectChange = (selectedKeysOnCurrentPage: string[]) => {
    const currentPageIds = (cases || []).map((item) => String(item.id));
    setSelectedCaseIds((prev) => {
      const next = new Set(prev.map((id) => String(id)));
      currentPageIds.forEach((id) => next.delete(id));
      selectedKeysOnCurrentPage.forEach((id) => next.add(id));
      return Array.from(next);
    });
  };

  const handleSelectAllCases = async () => {
    if (!workspaceSlug || !repositoryId) return;
    if (!isTemplateMode && !productId) return;
    setSelectingAll(true);
    try {
      const queryParams = { ...buildCaseQueryParams(filters), only_ids: "true" };
      const response = isTemplateMode
        ? await caseService.getTemplateCases(workspaceSlugString, queryParams)
        : await caseService.getCases(workspaceSlugString, String(productId), queryParams);
      setSelectedCaseIds((response?.data || []).map((id: string) => String(id)));
    } catch (e) {
      qaCaseSetToastError(e, t, "选择全部失败");
    } finally {
      setSelectingAll(false);
    }
  };

  const bulkEdit = useCasesBulkEdit({
    isTemplateMode,
    workspaceSlug: workspaceSlugString,
    productId,
    cases: cases as TCaseTableRecord[],
    selectedCaseIds,
    clearSelection: () => setSelectedCaseIds([]),
    onUpdated: () => fetchCases(currentPage, pageSize, filters),
  });

  const handleSetColumnWidth = (columnKey: string, width: number) => {
    setColumnWidths((prev) => ({ ...prev, [columnKey]: width }));
  };

  const handleEditCase = (record: any) => {
    if (!canEditCase) return;
    if (!record || !record.id) return;
    setActiveCase(record);
    setIsUpdateModalOpen(true);
  };

  const handleViewCase = (record: TCaseTableRecord) => {
    if (!record || !record.id) return;
    setActiveCase(record);
    setIsUpdateModalOpen(true);
  };

  const handleInlineUpdateCase = useCallback(
    async (record: TCaseTableRecord, patch: TCaseInlinePatch) => {
      if (!canEditCase || !workspaceSlugString || (!isTemplateMode && !productId)) return;
      try {
        if (patch.name !== undefined) {
          const updated = isTemplateMode
            ? await caseService.updateTemplateCase(workspaceSlugString, { id: record.id, name: patch.name })
            : await caseService.updateCase(workspaceSlugString, String(productId), { id: record.id, name: patch.name });
          setCases((prev) =>
            prev.map((item) =>
              String(item.id) === String(record.id)
                ? {
                    ...item,
                    name: updated?.name ?? patch.name ?? item.name,
                    updated_at: updated?.updated_at ?? new Date().toISOString(),
                  }
                : item
            )
          );
          return;
        }

        const payload: TCaseBulkUpdatePayload = { cases_id: [record.id] };
        if (patch.type !== undefined) payload.type = patch.type;
        if (patch.priority !== undefined) payload.priority = patch.priority;
        if (patch.assignee !== undefined) payload.assignee = patch.assignee;

        if (isTemplateMode) {
          await caseService.bulkUpdateTemplateCases(workspaceSlugString, payload);
        } else {
          await caseService.bulkUpdateCases(workspaceSlugString, String(productId), payload);
        }

        let needSilentRefresh = false;
        setCases((prev) =>
          prev.map((item) => {
            if (String(item.id) !== String(record.id)) return item;
            const next: TestCase = { ...item, updated_at: new Date().toISOString() };
            if (patch.type !== undefined) next.type = patch.type;
            if (patch.priority !== undefined) next.priority = patch.priority;
            if (patch.assignee !== undefined) {
              if (!patch.assignee) {
                next.assignee = undefined;
              } else {
                const member = getUserDetails(patch.assignee);
                if (member) {
                  next.assignee = {
                    id: member.id,
                    display_name: member.display_name,
                    first_name: member.first_name,
                    last_name: member.last_name,
                    avatar_url: member.avatar_url,
                  };
                } else {
                  next.assignee = { id: patch.assignee };
                  needSilentRefresh = true;
                }
              }
            }
            return next;
          })
        );
        if (needSilentRefresh) {
          void fetchCases(currentPage, pageSize, filters);
        }
      } catch (error) {
        qaCaseSetToastError(error, t, "保存失败");
      }
    },
    [canEditCase, currentPage, filters, getUserDetails, isTemplateMode, pageSize, productId, t, workspaceSlugString]
  );

  // --- 产品集：使用范围（本地回写那几行，不整页重拉） ---------------------------
  const applyScopeIds = (scopes: Record<string, string[]>, caseIds: string[]) => {
    const touched = new Set(caseIds.map(String));
    setCases((prev) =>
      prev.map((item) =>
        touched.has(String(item.id)) ? { ...item, scope_product_ids: scopes[String(item.id)] ?? [] } : item
      )
    );
  };

  // --- 引用的库：转为自有（批量时补齐不在当前页的行，弹窗要列编号和名称） ----------
  const openConvertForSelection = async () => {
    if (!workspaceSlug || !productId || !repositoryId) return;
    if (selectedCaseIds.length > CONVERT_MAX) {
      qaCaseSetToastWarning(`一次最多转 ${CONVERT_MAX} 条，请分批操作`);
      return;
    }
    const onPage = new Map(cases.map((item) => [String(item.id), item]));
    const missing = selectedCaseIds.filter((id) => !onPage.has(String(id)));
    // 列表接口每页最多 100 条：分批取，免得超出的部分被悄悄丢掉
    try {
      for (let i = 0; i < missing.length; i += FETCH_BATCH_SIZE) {
        const batch = missing.slice(i, i + FETCH_BATCH_SIZE);
        const response: TestCaseResponse = await caseService.getCases(workspaceSlugString, String(productId), {
          repository_id: repositoryId,
          id__in: batch.join(","),
          page_size: batch.length,
        });
        (response?.data || []).forEach((item) => onPage.set(String(item.id), item));
      }
    } catch (e) {
      qaCaseSetToastError(e, t, "获取所选用例失败");
      return;
    }
    const unresolved = selectedCaseIds.filter((id) => !onPage.has(String(id))).length;
    if (unresolved > 0) qaCaseSetToastWarning(`有 ${unresolved} 条已不在本产品的引用里，不再列入`);
    setConvertTargets(
      selectedCaseIds
        .map((id) => onPage.get(String(id)))
        .filter((item): item is TestCase => Boolean(item))
        .map((item) => ({ id: String(item.id), code: item.code, name: item.name }))
    );
  };

  const handleViewLastExecution = (record: TCaseTableRecord) => {
    const ws = String(workspaceSlug || "");
    // 最近一次执行在某个项目的计划里，跳到该项目的执行页
    const pid = String(record?.latest_execution_project_id || "");
    if (!record?.id || !record?.latest_execution_plan_id || !ws || !pid) return;
    router.push(
      `/${ws}/projects/${pid}/testhub/test-execution?case_id=${encodeURIComponent(
        String(record.id)
      )}&plan_id=${encodeURIComponent(String(record.latest_execution_plan_id))}`
    );
  };

  const handleDeleteCase = (record: any) => {
    if (!canDeleteCase) return;
    if (!record || !record.id || !workspaceSlug) return;
    if (!isTemplateMode && !productId) return;
    Modal.confirm({
      title: "确认删除用例",
      content: "删除后不可恢复，是否继续？",
      okText: "删除",
      cancelText: "取消",
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          if (isTemplateMode) await caseService.deleteTemplateCases(workspaceSlugString, String(record.id));
          else await caseService.deleteCase(String(workspaceSlug), String(productId), String(record.id));
          try {
            qaCaseSetToastSuccess("删除成功");
          } catch {}
          await fetchModules();
          const isLastItemOnPage = cases.length <= 1;
          const targetPage = isLastItemOnPage && currentPage > 1 ? currentPage - 1 : currentPage;
          await fetchCases(targetPage, pageSize, filters);
        } catch (e) {
          console.error("删除用例失败:", e);
          try {
            qaCaseSetToastError(e, t, "删除失败，请稍后重试");
          } catch {}
        }
      },
    });
  };

  // 根据全局枚举输出标签
  const getEnumLabel = (group: "case_state" | "case_type" | "case_priority", value?: number) => {
    if (value === null || value === undefined) return "-";
    const map = (globalEnums.Enums as any)?.[group] || {};
    const label = map[value] ?? map[String(value)] ?? value;
    return label;
  };

  const renderEnumTag = (
    group: "case_state" | "case_type" | "case_priority",
    value?: number,
    color: "default" | "processing" | "success" | "warning" | "magenta" = "default"
  ) => {
    const label = getEnumLabel(group, value);
    if (label === "-" || label === undefined) return <span className="text-placeholder">-</span>;
    return <Tag color={color}>{label}</Tag>;
  };

  const renderReviewTag = (value?: string) => {
    const rawColor = reviewEnums?.CaseReviewThrough_Result?.[value || ""]?.color || "default";
    const color = rawColor === "gray" ? "default" : rawColor;
    return (
      <Tag color={color} className="!inline-flex w-[55px] justify-center">
        {value || "-"}
      </Tag>
    );
  };

  const renderLastExecutionResult = (record: TCaseTableRecord) => {
    const label = record?.latest_execution_result;
    if (!label) return <span className="text-placeholder">-</span>;

    const rawColor = ((globalEnums.Enums as any)?.plan_case_result || {})[label] || "default";
    const color = rawColor === "gray" ? "default" : rawColor;
    const resultTag = (
      <Tag color={color} className="!inline-flex w-[55px] justify-center">
        {label}
      </Tag>
    );

    if (!record?.latest_execution_plan_id) return resultTag;

    return (
      <TableExternalLink
        onClick={() => handleViewLastExecution(record)}
        title="查看最近测试执行记录"
        className="text-12 font-medium"
      >
        <span>{label}</span>
      </TableExternalLink>
    );
  };

  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});

  if (accessDenied) {
    return <NotAuthorizedView section="general" isProjectView className="h-auto" />;
  }

  const useExternalToolbar = Boolean(toolbarPortalEl);
  const toolbarActions = (
    <div className="flex items-center gap-2">
      <CasesSearchInput
        disabled={!repositoryId}
        value={filters.search ?? ""}
        onSearch={(query) => {
          const nextFilters = { ...filters, search: query.trim() || undefined };
          setFilters(nextFilters);
          fetchCases(1, pageSize, nextFilters);
        }}
      />
      {repositoryId && (
        <FiltersToggle filter={casesFilter} triggerClassName="h-8 w-8" iconButtonSize="xl" />
      )}
      {repositoryId && (
        <CasesDisplayFilters
          displayProperties={caseDisplayProperties}
          ordering={ordering}
          onDisplayPropertiesChange={handleDisplayPropertiesUpdate}
          onOrderByChange={handleSortChange}
          hiddenPropertyKeys={[
            ...(isTemplateMode ? (["review", "last_execution_result"] as const) : []),
            ...(productName ? [] : (["product"] as const)),
          ]}
        />
      )}
      {/* 引用的库只读：脑图 / 新建 / 导入 / 导出都不出 */}
      {!isTemplateMode && !isReference && (
        <button
          type="button"
          onClick={() => {
            if (!repositoryId) return;
            const ws = String(workspaceSlug || "");
            const pid = String(productId || "");
            const params = new URLSearchParams();
            params.set("repositoryId", String(repositoryId));
            if (selectedRealModuleId) params.set("moduleId", String(selectedRealModuleId));
            router.push(`${tmCaseBasePath(ws, pid, routeProjectId)}/cases/mind?${params.toString()}`);
          }}
          disabled={!repositoryId}
          className="flex h-8 w-8 items-center justify-center rounded border border-subtle text-secondary hover:bg-layer-1 hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
          aria-label="脑图视图"
        >
          <ShareAltOutlined />
        </button>
      )}
      {!isReference && (
        <button
          type="button"
          onClick={() => {
            if (!repositoryId || !canCreateCase) return;
            setIsCreateModalOpen(true);
          }}
          disabled={!repositoryId || !canCreateCase}
          className="flex items-center justify-center gap-1.5 rounded bg-accent-primary px-3 py-1.5 text-xs font-medium whitespace-nowrap text-on-color transition-all hover:bg-accent-primary-hover focus:bg-accent-primary-hover focus:text-on-color disabled:cursor-not-allowed disabled:opacity-50"
        >
          新建用例
        </button>
      )}
      {isReference ? null : !isTemplateMode ? (
        <div className="inline-flex items-stretch">
          <button
            type="button"
            onClick={() => {
              if (!repositoryId || !canCreateCase) return;
              setIsTemplateImportOpen(true);
            }}
            disabled={!repositoryId || !canCreateCase}
            className="flex items-center justify-center gap-1.5 rounded-l border border-r-0 border-accent-strong bg-transparent px-3 py-1.5 text-xs font-medium whitespace-nowrap text-accent-primary transition-all hover:bg-accent-subtle focus:bg-accent-subtle-hover focus:text-accent-primary disabled:cursor-not-allowed disabled:opacity-50"
          >
            导入
          </button>
          <Dropdown
            trigger={["click"]}
            placement="bottomRight"
            menu={{
              items: [
                {
                  key: "from-file",
                  label: "从文件导入",
                  disabled: !repositoryId || !canImportCase,
                  onClick: () => {
                    if (!repositoryId || !canImportCase) return;
                    setIsImportModalOpen(true);
                  },
                },
              ],
            }}
          >
            <button
              type="button"
              disabled={!repositoryId}
              className="flex items-center justify-center rounded-r border border-accent-strong bg-transparent px-1.5 text-accent-primary transition-all hover:bg-accent-subtle focus:bg-accent-subtle-hover disabled:cursor-not-allowed disabled:opacity-50"
              aria-label="更多导入方式"
            >
              <ChevronDownIcon className="size-3.5" strokeWidth={2.5} />
            </button>
          </Dropdown>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            if (!repositoryId || !canImportCase) return;
            setIsImportModalOpen(true);
          }}
          disabled={!repositoryId || !canImportCase}
          className="flex items-center justify-center gap-1.5 rounded border border-accent-strong bg-transparent px-3 py-1.5 text-xs font-medium whitespace-nowrap text-accent-primary transition-all hover:bg-accent-subtle focus:bg-accent-subtle-hover focus:text-accent-primary disabled:cursor-not-allowed disabled:opacity-50"
        >
          导入
        </button>
      )}
      {!isReference && (
        <button
          type="button"
          onClick={async () => {
            if (!repositoryId || !canExportCase || exportingCases || !workspaceSlugString) return;
            try {
              setExportingCases(true);
              const payload: { repository_id?: string; module_id?: string; ids?: string[] } = {
                repository_id: String(repositoryId),
              };
              if (selectedModuleId) payload.module_id = String(selectedModuleId);
              if (selectedCaseIds.length > 0) payload.ids = selectedCaseIds.map(String);
              const res = await caseService.exportCases(workspaceSlugString, payload);
              const blob = res?.data as Blob;
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = `用例导出_${new Date().getTime()}.xlsx`;
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              URL.revokeObjectURL(url);
            } catch (e: unknown) {
              await qaCaseSetToastErrorFromAxios(e, t, "导出失败");
            } finally {
              setExportingCases(false);
            }
          }}
          disabled={!repositoryId || !canExportCase || exportingCases}
          className="flex items-center justify-center gap-1.5 rounded border border-accent-strong bg-transparent px-3 py-1.5 text-xs font-medium whitespace-nowrap text-accent-primary transition-all hover:bg-accent-subtle focus:bg-accent-subtle-hover focus:text-accent-primary disabled:cursor-not-allowed disabled:opacity-50"
        >
          {exportingCases ? "导出中..." : "导出"}
        </button>
      )}
    </div>
  );

  const treeSlot: TCaseModuleTreeSlot = {
    repositoryId,
    modulesLoaded,
    tree: {
      nodes: treeNodes,
      selectedKey: selectedModuleId ?? MODULE_TREE_ROOT_KEY,
      onSelect: handleTreeSelect,
      expandedKeys,
      onExpandedKeysChange: setExpandedKeys,
      editing,
      onEditCommit: handleEditCommit,
      onEditCancel: () => setEditing(null),
      getMenuItems,
      dragMode: repositoryId && canManageCaseModules ? "sort" : "none",
      onDrop: moduleMove.onDrop,
    },
    allTotal,
    onAddRoot:
      repositoryId && canManageCaseModules
        ? () => handleAddUnderNode(MODULE_TREE_ROOT_KEY)
        : undefined,
    onBulkAdd:
      repositoryId && canManageCaseModules
        ? () => setBulkParent(selectedModuleId && selectedModuleId !== UNASSIGNED_MODULE_KEY ? selectedModuleId : null)
        : undefined,
    onReload: handleExternalModuleReload,
  };

  return (
    <>
      {/* 页面标题 */}
      <PageHead title={`${isTemplateMode ? "模板用例" : "测试用例"}${repositoryName ? " - " + repositoryName : ""}`} />
      <div className="h-full w-full">
        <div className="flex h-full w-full flex-col">
          <Row wrap={false} className="flex-1 overflow-hidden pb-0" gutter={[0, 16]}>
            {renderTree ? (
              renderTree(treeSlot)
            ) : (
              <ModuleTreePanel
                root={{ label: "全部用例", count: allTotal }}
                {...treeSlot.tree}
                onAddRoot={treeSlot.onAddRoot}
                onBulkAdd={treeSlot.onBulkAdd}
                railLabel={selectedModuleName || "全部用例"}
              />
            )}
            {/* 右侧表格 */}
            <Col flex="auto" className="h-full overflow-hidden">
              <div className="flex h-full flex-col">
                {useExternalToolbar && toolbarPortalEl && createPortal(toolbarActions, toolbarPortalEl)}
                {!useExternalToolbar && (
                  <div className="flex flex-shrink-0 items-center justify-end px-3 pt-2 pb-2">{toolbarActions}</div>
                )}
                {repositoryId && <FiltersRow filter={casesFilter} />}
                <div className="min-h-0 flex-1 overflow-hidden">
                  {/* 加载/错误/空状态 */}
                  {loading && (
                    <div className="flex items-center justify-center py-12">
                      <div className="text-secondary">加载中...</div>
                    </div>
                  )}

                  {error && (
                    <div className="bg-red-50 border-red-200 mb-4 rounded-md border p-4">
                      <div className="text-red-800 text-sm">{error}</div>
                    </div>
                  )}

                  {!repositoryId && !loading && (
                    <div className="flex items-center justify-center py-12">
                      <div className="text-secondary">未找到用例库ID，请先在顶部选择一个用例库</div>
                    </div>
                  )}

                  {repositoryId && !loading && !error && (
                    <div className="flex h-full flex-col overflow-hidden">
                      <div className="relative min-w-0 flex-1 overflow-hidden px-0">
                        <CasesTable
                          canDelete={canDeleteCase}
                          canEdit={canEditCase}
                          cases={cases as TCaseTableRecord[]}
                          productName={productName}
                          selectedCaseIds={selectedCaseIds}
                          displayProperties={caseDisplayProperties}
                          columnWidths={columnWidths}
                          setColumnWidth={handleSetColumnWidth}
                          onRowSelectChange={handleRowSelectChange}
                          onViewCase={handleViewCase}
                          onEdit={handleEditCase}
                          onDelete={handleDeleteCase}
                          onInlineUpdateCase={canEditCase ? handleInlineUpdateCase : undefined}
                          typeOptions={inlineTypeOptions}
                          priorityOptions={inlinePriorityOptions}
                          renderReviewTag={renderReviewTag}
                          renderLastExecutionResult={renderLastExecutionResult}
                          renderTypeTag={(value) => renderEnumTag("case_type", value, "magenta")}
                          renderPriorityTag={(value) => <CasePriorityBadge value={value} />}
                          renderUpdatedAt={(value) => formatDateTime(value || "")}
                          flashedCells={bulkEdit.flashedCells}
                          renderScope={
                            setMembers
                              ? (record) => (
                                  <CaseScopeCell
                                    scopeProductIds={record.scope_product_ids}
                                    members={setMembers}
                                    onEdit={
                                      canEditCase
                                        ? () => setScopeTarget({ id: record.id, code: record.code, name: record.name })
                                        : undefined
                                    }
                                  />
                                )
                              : undefined
                          }
                          renderActions={
                            isReference
                              ? (record) => (
                                  <button
                                    type="button"
                                    className="text-13 font-medium whitespace-nowrap text-accent-primary hover:underline"
                                    onClick={() =>
                                      setConvertTargets([{ id: record.id, code: record.code, name: record.name }])
                                    }
                                  >
                                    转为自有
                                  </button>
                                )
                              : undefined
                          }
                        />
                      </div>
                      <PaginationBar
                        current={currentPage}
                        pageSize={pageSize}
                        total={total}
                        onChange={handlePaginationChange}
                        floatingContent={
                          <CasesBulkOperationsBar
                            selectedCount={selectedCaseIds.length}
                            total={total}
                            selectingAll={selectingAll}
                            onSelectAll={handleSelectAllCases}
                            onClearSelection={() => setSelectedCaseIds([])}
                            isEditPanelOpen={bulkEdit.isPanelOpen}
                            onToggleEditPanel={bulkEdit.togglePanel}
                            editPanel={
                              <CasesBulkEditPanel
                                workspaceSlug={workspaceSlugString}
                                repositoryId={repositoryId}
                                selectedCount={selectedCaseIds.length}
                                knownCases={bulkEdit.knownCases}
                                submitting={bulkEdit.submitting}
                                onCancel={bulkEdit.closePanel}
                                onApply={bulkEdit.apply}
                              />
                            }
                            canEdit={canEditCase}
                            canCreate={canCreateCase}
                            canDelete={canDeleteCase}
                            onMove={() => canEditCase && setIsMoveModalOpen(true)}
                            onCopy={() => canCreateCase && setIsCopyModalOpen(true)}
                            onDelete={confirmDeleteCases}
                            hideDefaultActions={isReference}
                            extraActions={
                              isReference ? (
                                <Button
                                  variant="ghost"
                                  size="lg"
                                  className="text-accent-primary"
                                  onClick={() => void openConvertForSelection()}
                                >
                                  <PackageCheck className="size-3.5" />
                                  转为自有
                                </Button>
                              ) : setMembers && canEditCase ? (
                                <Button
                                  variant="ghost"
                                  size="lg"
                                  className="text-accent-primary"
                                  onClick={() => setBulkScopeIds([...selectedCaseIds])}
                                >
                                  <Users className="size-3.5" />
                                  设置使用范围
                                </Button>
                              ) : undefined
                            }
                          />
                        }
                      />
                    </div>
                  )}
                </div>

                <style
                  dangerouslySetInnerHTML={{
                    __html: `
                      .testhub-cases-table-scroll {
                        scrollbar-gutter: stable;
                      }

                      .testhub-cases-table-scroll ::-webkit-scrollbar {
                        width: 8px;
                        height: 8px;
                      }

                      .testhub-cases-table-scroll ::-webkit-scrollbar-thumb {
                        background-color: #d9d9d9;
                        border-radius: 4px;
                      }

                      .testhub-cases-table-scroll ::-webkit-scrollbar-thumb:hover {
                        background-color: #bfbfbf;
                      }

                      .testhub-cases-table-scroll ::-webkit-scrollbar-track {
                        background: color-mix(in oklch, var(--border-subtle) 40%, transparent);
                        border-radius: 4px;
                      }
                    `,
                  }}
                />
              </div>
            </Col>
          </Row>
        </div>
      </div>

      <Suspense fallback={null}>
      {isCreateModalOpen && repositoryId && (
        <CreateCaseModal
          isOpen={isCreateModalOpen}
          handleClose={() => {
            setIsCreateModalOpen(false);
            fetchModules();
          }}
          workspaceSlug={workspaceSlug as string}
          repositoryId={repositoryId as string}
          repositoryName={repositoryName || ""}
          initialModuleId={selectedRealModuleId}
          templateMode={isTemplateMode}
          scopeGroups={createScope?.groups}
          onSuccess={async () => {
            // 新增成功后刷新当前列表与模块计数
            fetchModules();
            await fetchCases(1, pageSize, filters);
            createScope?.onCreated?.();
          }}
        />
      )}

      {isImportModalOpen && repositoryId && (
        <ImportCaseModal
          isOpen={isImportModalOpen}
          handleClose={() => setIsImportModalOpen(false)}
          workspaceSlug={workspaceSlug as string}
          repositoryId={repositoryId as string}
          targetLabel={productName ? `${productName} / ${repositoryName || ""}` : repositoryName}
          templateMode={isTemplateMode}
          defaultModule={selectedDefaultModule}
          onSuccess={async () => {
            await fetchCases(currentPage, pageSize, filters);
            await fetchModules();
            // Excel 可逐行导到别的库，树上的库计数一起刷新
            createScope?.onCreated?.();
          }}
        />
      )}
      {isTemplateImportOpen && !isTemplateMode && repositoryId && (
        <ImportFromTemplateModal
          isOpen={isTemplateImportOpen}
          handleClose={() => setIsTemplateImportOpen(false)}
          workspaceSlug={workspaceSlugString}
          targetRepositoryId={repositoryId}
          targetRepositoryName={productName ? `${productName} / ${repositoryName || ""}` : repositoryName}
          productId={productId}
          scopeGroups={createScope?.groups}
          defaultModule={selectedDefaultModule}
          onSetProductTemplate={onSetProductTemplate}
          onSuccess={() => {
            fetchModules();
            fetchCases(1, pageSize, filters);
            createScope?.onCreated?.();
          }}
        />
      )}
      {isUpdateModalOpen && activeCase?.id && (
        <UpdateModal
          open={isUpdateModalOpen}
          canEdit={canEditCase}
          templateMode={isTemplateMode}
          onClose={() => {
            setActiveCase(null);
            fetchModules();
            fetchCases(currentPage, pageSize, filters);
            setIsUpdateModalOpen(false);
            if (searchParams.get("peekCase")) {
              const updatedRoute = updateQueryParams({ paramsToRemove: ["peekCase"] });
              router.push(updatedRoute);
            }
          }}
          caseId={activeCase.id}
        />
      )}

      {setMembers && productId && scopeTarget && (
        <CaseScopeModal
          workspaceSlug={workspaceSlugString}
          productSetId={productId}
          target={scopeTarget}
          handleClose={() => setScopeTarget(null)}
          onSaved={(caseId, productIds) => applyScopeIds({ [caseId]: productIds }, [caseId])}
        />
      )}
      {setMembers && productId && bulkScopeIds.length > 0 && (
        <CaseBulkScopeModal
          workspaceSlug={workspaceSlugString}
          productSetId={productId}
          caseIds={bulkScopeIds}
          members={setMembers}
          handleClose={() => setBulkScopeIds([])}
          onSaved={(scopes) => {
            applyScopeIds(scopes, bulkScopeIds);
            setSelectedCaseIds([]);
          }}
        />
      )}
      {reference && productId && convertTargets.length > 0 && (
        <ConvertCasesModal
          workspaceSlug={workspaceSlugString}
          productId={productId}
          productIdentifier={reference.productIdentifier}
          productSetName={reference.productSetName}
          cases={convertTargets}
          handleClose={() => setConvertTargets([])}
          onConverted={() => {
            setSelectedCaseIds([]);
            fetchModules();
            fetchCases(1, pageSize, filters);
          }}
        />
      )}

      {isMoveModalOpen && repositoryId && (
        <MoveCaseModal
          isOpen={isMoveModalOpen}
          handleClose={() => setIsMoveModalOpen(false)}
          workspaceSlug={workspaceSlug as string}
          repositoryId={repositoryId}
          selectedCaseIds={selectedCaseIds}
          onSuccess={() => {
            fetchModules();
            fetchCases(1, pageSize, filters);
            setSelectedCaseIds([]);
          }}
        />
      )}

      {isCopyModalOpen && repositoryId && (
        <CopyCaseModal
          isOpen={isCopyModalOpen}
          handleClose={() => setIsCopyModalOpen(false)}
          workspaceSlug={workspaceSlug as string}
          repositoryId={repositoryId}
          repositoryQuery={isTemplateMode ? { is_template: true } : undefined}
          emptyProjectGroupLabel={isTemplateMode ? "模板库" : undefined}
          selectedCaseIds={selectedCaseIds}
          onSuccess={() => {
            fetchModules();
            fetchCases(currentPage, pageSize, filters);
            setSelectedCaseIds([]);
          }}
        />
      )}

      {copyingModule && (
        <CopyModuleModal
          isOpen={!!copyingModule}
          handleClose={() => setCopyingModule(null)}
          workspaceSlug={workspaceSlug as string}
          moduleId={copyingModule.id}
          moduleName={copyingModule.name}
          repositoryQuery={isTemplateMode ? { is_template: true } : undefined}
          emptyProjectGroupLabel={isTemplateMode ? "模板库" : undefined}
          onSuccess={() => {
            setCopyingModule(null);
            fetchModules();
          }}
        />
      )}

      {bulkParent !== undefined && repositoryId && (
        <ModuleBulkCreateModal
          isOpen={bulkParent !== undefined}
          onClose={() => setBulkParent(undefined)}
          nodes={treeNodes}
          defaultParentKey={bulkParent ?? null}
          onSubmit={handleBulkCreate}
          onCreated={(parentKey, result) =>
            setExpandedKeys((prev) => Array.from(new Set([...prev, ...(parentKey ? [parentKey] : []), ...result.ids])))
          }
        />
      )}

      {movingModule && repositoryId && (
        <ModulePickerModal
          isOpen={!!movingModule}
          title={`移动模块「${movingModule.name}」`}
          handleClose={() => setMovingModule(null)}
          workspaceSlug={workspaceSlug as string}
          repositoryId={repositoryId}
          disabledSubtreeOf={movingModule.id}
          allowRoot
          onConfirm={async (targetParentId) => {
            const moved = await moduleMove.moveModule(movingModule.id, targetParentId);
            if (moved) {
              qaCaseSetToastSuccess("移动成功");
              setMovingModule(null);
            }
          }}
        />
      )}

      {movingToRepoModule && repositoryId && productId && (
        <MoveModuleToRepositoryModal
          isOpen={Boolean(movingToRepoModule)}
          handleClose={() => setMovingToRepoModule(null)}
          workspaceSlug={workspaceSlug as string}
          productId={productId}
          currentRepositoryId={repositoryId}
          moduleId={movingToRepoModule.id}
          moduleName={movingToRepoModule.name}
          onSuccess={async () => {
            const movedRoot = treeNodesFind(treeNodes, movingToRepoModule.id);
            const selectionInMovedSubtree = Boolean(
              selectedModuleId && movedRoot && treeNodesFind([movedRoot], selectedModuleId)
            );
            setSelectedCaseIds([]);
            await fetchModules();
            if (selectionInMovedSubtree) {
              if (moduleIdFromUrl) updateQueryParams({ paramsToRemove: ["moduleId"] });
              setSelectedModuleId(null);
            } else {
              await fetchCases(1, pageSize, filters);
            }
            onExternalModuleMoved?.();
          }}
        />
      )}
      </Suspense>
    </>
  );
};
