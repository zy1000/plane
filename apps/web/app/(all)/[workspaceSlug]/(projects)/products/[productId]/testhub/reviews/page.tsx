"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { useSearchParams } from "react-router";
import { useCaseBasePath } from "@/components/qa/shared/testhub/use-case-base-path";
import {
  ProjectReviewScopeTree,
  type TReviewScopeModuleTree,
} from "@/components/qa/shared/testhub/project-review-scope-tree";
import { tmProjectProductBasePath } from "@/components/qa/shared/testhub/route-helpers";
import {
  PRODUCT_CASE_REVIEW_CREATE_PERMISSION_KEY,
  PRODUCT_CASE_REVIEW_DELETE_PERMISSION_KEY,
  PRODUCT_CASE_REVIEW_EDIT_PERMISSION_KEY,
  PRODUCT_CASE_REVIEW_VIEW_PERMISSION_KEY,
} from "@plane/constants";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PageHead } from "@/components/core/page-title";
import { Modal, Pagination } from "antd";
import { FolderPlus, ListPlus, Pencil, Trash2 } from "lucide-react";
import styles from "./reviews.module.css";
import { CaseService } from "@/services/qa/review.service";
import {
  MODULE_TREE_ROOT_KEY,
  ModuleBulkCreateModal,
  ModuleTreePanel,
  UNASSIGNED_MODULE_KEY,
  UNASSIGNED_MODULE_LABEL,
  collectAncestorKeys,
  prependUnassignedNode,
  type TBulkModuleItem,
  type TModuleTreeDropEvent,
  type TModuleTreeEditing,
  type TModuleTreeMenuItem,
  type TModuleTreeNode,
} from "@/components/qa/module-tree";
import CreateReviewModal from "@/components/qa/review/CreateReviewModal";
import { DEFAULT_REVIEW_DISPLAY_PROPERTIES } from "@/components/qa/review/reviews-display-filters";
import { ReviewsTable } from "@/components/qa/review/reviews-table";
import type { TReviewTableRecord } from "@/components/qa/review/reviews-table";
import { useAppRouter } from "@/hooks/use-app-router";
import {
  extractReviewModuleId,
  findReviewModuleAncestors,
  getCachedReviewTree,
  invalidateReviewListCache,
  makeReviewScopeKey,
  primeReviewMetaCache,
  readStoredReviewTree,
  writeReviewTreeCache,
} from "@/hooks/store/use-case-review-modules-cache";
import { useProductPermissions } from "@/hooks/store/use-product-permissions";
import { useTestHub } from "@/components/qa/shared/testhub/testhub-context";
import { useTranslation } from "@plane/i18n";
import { qaCaseErrorContent, qaCaseSetToastError, qaCaseSetToastSuccess } from "@/utils/qa-case-error";

type ReviewModule = {
  id: string;
  name: string;
  review_count?: number;
  is_default?: boolean;
  repository?: string;
  parent?: string | null;
  children?: ReviewModule[];
};

type ReviewItem = {
  id: string;
  name: string;
  case_count?: number;
  state?: string;
  pass_rate?: any;
  mode?: string;
  assignees?: string[];
  created_by?: string | null;
  module_name?: string;
  started_at?: string | null;
  ended_at?: string | null;
  created_at?: string;
  module_id?: string | null;
};

const initialReviews: ReviewItem[] = [];
type TReviewFilters = {
  search?: string;
};

const getNodeCount = (module: any) => {
  const count = module?.review_count ?? module?.count ?? module?.total;
  return typeof count === "number" ? count : undefined;
};

const findModuleById = (list: ReviewModule[], id: string): ReviewModule | null => {
  for (const item of list || []) {
    if (String(item.id) === id) return item;
    const child = findModuleById(item.children || [], id);
    if (child) return child;
  }
  return null;
};

const hasDescendant = (node: ReviewModule, targetId: string): boolean => {
  for (const child of node.children || []) {
    if (String(child.id) === targetId) return true;
    if (hasDescendant(child, targetId)) return true;
  }
  return false;
};

const normalizeReviewsResponse = (response: unknown): { count: number; data: ReviewItem[] } => {
  const responseRecord = response as { count?: unknown; data?: unknown; results?: unknown; total_count?: unknown };
  const data = Array.isArray(response)
    ? response
    : Array.isArray(responseRecord?.data)
      ? responseRecord.data
      : Array.isArray(responseRecord?.results)
        ? responseRecord.results
        : [];
  const rawCount = responseRecord?.count ?? responseRecord?.total_count ?? data.length;

  return {
    count: Number(rawCount || 0),
    data: data as ReviewItem[],
  };
};

export default function ReviewsPage() {
  const { t } = useTranslation();
  // 项目入口（…/projects/:projectId/testhub/products/:productId/reviews）同用这个页面，多一个 projectId
  const { workspaceSlug, productId, projectId } = useParams<{
    workspaceSlug: string;
    productId: string;
    projectId?: string;
  }>();
  const caseBase = useCaseBasePath();
  const [searchParams, setSearchParams] = useSearchParams();
  const router = useAppRouter();
  const urlModuleId = searchParams.get("moduleId") || null;
  const scopeKey = makeReviewScopeKey(workspaceSlug, productId);
  const initialTreeSnapshot = getCachedReviewTree(scopeKey);
  const repositoryIdFromUrl = searchParams.get("repositoryId");
  const repositoryId =
    repositoryIdFromUrl || (typeof window !== "undefined" ? sessionStorage.getItem("selectedRepositoryId") : null);
  const repositoryKey = repositoryId ? String(repositoryId) : "all";
  // 按产品关联项目的项目权限并集控制用例评审列表与模块树（后端评审模块树统一走 project.case_review.edit）
  const { fetched: permissionsFetched, hasPermission } = useProductPermissions(workspaceSlug, productId);
  const canViewReviews = permissionsFetched && hasPermission(PRODUCT_CASE_REVIEW_VIEW_PERMISSION_KEY);
  const canCreateReview = permissionsFetched && hasPermission(PRODUCT_CASE_REVIEW_CREATE_PERMISSION_KEY);
  const canEditReview = permissionsFetched && hasPermission(PRODUCT_CASE_REVIEW_EDIT_PERMISSION_KEY);
  const canDeleteReview = permissionsFetched && hasPermission(PRODUCT_CASE_REVIEW_DELETE_PERMISSION_KEY);
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(urlModuleId);
  const syncedModuleRef = useRef<string | null>(urlModuleId);
  useEffect(() => {
    selectedModuleIdRef.current = selectedModuleId;
  }, [selectedModuleId]);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(20);
  const [modules, setModules] = useState<ReviewModule[]>(() => initialTreeSnapshot?.modules ?? []);
  const [modulesLoaded, setModulesLoaded] = useState<boolean>(() => Boolean(initialTreeSnapshot));
  // 树的行内编辑态（新建 / 重命名），同一时间只有一个
  const [editing, setEditing] = useState<TModuleTreeEditing>(null);
  /** 批量新建弹窗：undefined = 关；null = 顶级；string = 上级模块 */
  const [bulkParent, setBulkParent] = useState<string | null | undefined>(undefined);
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);
  const [reviews, setReviews] = useState<ReviewItem[]>(initialReviews);
  const [total, setTotal] = useState<number>(0);
  const [allTotal, setAllTotal] = useState<number | undefined>(() => initialTreeSnapshot?.allTotal);
  // 未归类（module 为空）的评审数，树里「未归类」节点用
  const [unassignedTotal, setUnassignedTotal] = useState<number | undefined>(() => initialTreeSnapshot?.unassignedTotal);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [reviewEnums, setReviewEnums] = useState<Record<string, Record<string, { label: string; color: string }>>>({});
  const [filters, setFilters] = useState<TReviewFilters>({});
  const caseService = useMemo(() => new CaseService(), []);
  const [createReviewOpen, setCreateReviewOpen] = useState<boolean>(false);
  const [createReviewInitialValues, setCreateReviewInitialValues] = useState<any | undefined>(undefined);
  const selectedModuleIdRef = useRef<string | null>(null);
  const { registerOpenNewReviewModal, registerReviewSearch, setReviewSearchValue } = useTestHub();
  const handleOpenCreateReview = useCallback(() => {
    if (!canCreateReview) return;
    const currentModuleId = selectedModuleIdRef.current;
    setCreateReviewInitialValues(
      currentModuleId && currentModuleId !== UNASSIGNED_MODULE_KEY ? { module_id: currentModuleId } : undefined
    );
    setCreateReviewOpen(true);
  }, [canCreateReview]);

  useEffect(() => {
    registerOpenNewReviewModal(handleOpenCreateReview);
  }, [handleOpenCreateReview, registerOpenNewReviewModal]);
  const [editOpen, setEditOpen] = useState<boolean>(false);
  const [editReview, setEditReview] = useState<any>(null);

  // review_count 已是子树累计，兜底只加一级模块 + 未归类
  const modulesTotalReviews = useMemo(
    () => (modules || []).reduce((acc, n) => acc + Number(n?.review_count || 0), 0) + Number(unassignedTotal || 0),
    [modules, unassignedTotal]
  );
  const totalReviews = typeof allTotal === "number" ? allTotal : modulesTotalReviews;

  useEffect(() => {
    if (!workspaceSlug) return;
    const storedTree = getCachedReviewTree(scopeKey) ?? readStoredReviewTree(scopeKey);
    if (storedTree) {
      setModules(storedTree.modules);
      if (storedTree.allTotal !== undefined) setAllTotal(storedTree.allTotal);
      if (storedTree.unassignedTotal !== undefined) setUnassignedTotal(storedTree.unassignedTotal);
      setModulesLoaded(true);
    }
    try {
      if (repositoryIdFromUrl) sessionStorage.setItem("selectedRepositoryId", repositoryIdFromUrl);
    } catch {}
    fetchModules();
    fetchEnums();
    fetchAllReviewsTotal();
    const storageKey = `reviews_name_filter_${workspaceSlug}_${repositoryKey}`;
    const savedName = sessionStorage.getItem(storageKey) || "";
    const initFilters: TReviewFilters = savedName ? { search: savedName } : {};
    setFilters(initFilters);
    setReviewSearchValue(initFilters.search || "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceSlug, repositoryKey]);

  const fetchModules = async () => {
    if (!workspaceSlug || !productId) return;
    try {
      const data: ReviewModule[] = await caseService.getReviewModules(workspaceSlug as string, productId as string);
      const nextModules = Array.isArray(data) ? data : [];
      setModules(nextModules);
      setModulesLoaded(true);
      writeReviewTreeCache(scopeKey, { modules: nextModules });
    } catch {
      setModulesLoaded(true);
    }
  };

  const fetchEnums = async () => {
    if (!workspaceSlug) return;
    try {
      const data = await caseService.getReviewEnums(workspaceSlug as string);
      setReviewEnums(data || {});
    } catch {}
  };

  const fetchAllReviewsTotal = async () => {
    if (!workspaceSlug || !productId) return;
    try {
      const [res, unassignedRes] = await Promise.all([
        caseService.getReviews(workspaceSlug as string, productId as string, { page: 1, page_size: 1 }),
        caseService.getReviews(workspaceSlug as string, productId as string, {
          page: 1,
          page_size: 1,
          module_id: UNASSIGNED_MODULE_KEY,
        }),
      ]);
      const nextAll = Number(res?.count || 0);
      const nextUnassigned = Number(unassignedRes?.count || 0);
      setAllTotal(nextAll);
      setUnassignedTotal(nextUnassigned);
      writeReviewTreeCache(scopeKey, { allTotal: nextAll, unassignedTotal: nextUnassigned });
    } catch {
      setAllTotal(undefined);
      setUnassignedTotal(undefined);
    }
  };

  const fetchReviews = useCallback(
    async (
      page: number,
      size: number,
      moduleId: string | null,
      extraFilters: TReviewFilters = {}
    ) => {
      if (!workspaceSlug || !productId) return;
      setLoading(true);
      setError("");
      try {
        const params: any = { page, page_size: size };
        if (moduleId) params.module_id = moduleId;
        if (extraFilters?.search) params.name__icontains = extraFilters.search;

        const res = await caseService.getReviews(workspaceSlug as string, productId as string, params);
        const normalizedResponse = normalizeReviewsResponse(res);
        setReviews(normalizedResponse.data);
        setTotal(normalizedResponse.count);
      } catch (e: unknown) {
        const fallback = "加载失败";
        setError(qaCaseErrorContent(e, t, fallback));
        qaCaseSetToastError(e, t, fallback);
      } finally {
        setLoading(false);
      }
    },
    [caseService, productId, t, workspaceSlug]
  );

  const handleAddUnderNode = (parentId: string) => {
    if (!canEditReview) return;
    setEditing({ kind: "create", parentKey: parentId });
    if (parentId !== MODULE_TREE_ROOT_KEY)
      setExpandedKeys((prev) => (prev.includes(parentId) ? prev : [...prev, parentId]));
  };

  const handleCreateCommit = async (parentId: string, inputValue: string) => {
    setEditing(null);
    if (!canEditReview) return;
    const name = inputValue.trim();
    if (!name || !workspaceSlug || !productId) return;
    const payload: any = { name, product: productId };
    if (parentId !== MODULE_TREE_ROOT_KEY) payload.parent = parentId;
    try {
      await caseService.createReviewModule(workspaceSlug as string, payload);
      await fetchModules();
      await fetchAllReviewsTotal();
    } catch (e: unknown) {
      qaCaseSetToastError(e, t, "创建评审模块失败");
    }
  };

  const handleBulkCreate = async (parent: string | null, items: TBulkModuleItem[]) => {
    const result = await caseService.bulkCreateReviewModules(workspaceSlug as string, {
      product: productId as string,
      parent,
      items,
    });
    await fetchModules();
    return result;
  };

  const startRenameNode = (moduleId: string, currentName: string) => {
    if (!canEditReview) return;
    setEditing({ kind: "rename", key: moduleId, initialValue: currentName });
  };

  const handleRenameCommit = async (moduleId: string, inputValue: string) => {
    setEditing(null);
    if (!canEditReview) return;
    const name = inputValue.trim();
    if (!name || !workspaceSlug) return;
    try {
      await caseService.updateReviewModule(workspaceSlug as string, moduleId, { name });
      invalidateReviewListCache(scopeKey);
      await fetchModules();
    } catch (e: unknown) {
      qaCaseSetToastError(e, t, "重命名评审模块失败");
    }
  };

  const handleEditCommit = (value: string) => {
    if (!editing) return;
    if (editing.kind === "create") void handleCreateCommit(editing.parentKey, value);
    else void handleRenameCommit(editing.key, value);
  };

  const confirmDeleteModule = (module: ReviewModule) => {
    if (!canEditReview) return;
    Modal.confirm({
      title: "确认删除",
      content: "删除该评审模块将不可恢复，是否继续？",
      okText: "删除",
      cancelText: "取消",
      okButtonProps: { danger: true },
      onOk: async () => {
        if (!workspaceSlug || !module?.id) return;
        try {
          const willRemoveSelected =
            selectedModuleId !== null &&
            (selectedModuleId === module.id || hasDescendant(module, selectedModuleId));
          await caseService.deleteReviewModule(workspaceSlug as string, { ids: [module.id] });
          invalidateReviewListCache(scopeKey);
          if (willRemoveSelected) applySelectedModule(null);
          await fetchModules();
          await fetchAllReviewsTotal();
        } catch (e: unknown) {
          qaCaseSetToastError(e, t, "删除评审模块失败");
        }
      },
    });
  };

  const confirmDeleteReview = (review: ReviewItem) => {
    if (!canDeleteReview) return;
    Modal.confirm({
      title: "确认删除",
      content: "删除该评审将不可恢复，是否继续？",
      okText: "删除",
      cancelText: "取消",
      okButtonProps: { danger: true },
      onOk: async () => {
        if (!workspaceSlug || !review?.id) return;
        try {
          await caseService.deleteReview(workspaceSlug as string, productId as string, { ids: [review.id] });
          invalidateReviewListCache(scopeKey);
          await fetchReviews(currentPage, pageSize, selectedModuleId, filters);
          await fetchModules();
          await fetchAllReviewsTotal();
          qaCaseSetToastSuccess("评审已删除");
        } catch (e: unknown) {
          qaCaseSetToastError(e, t, "删除评审失败");
        }
      },
    });
  };

  const treeNodes = useMemo<TModuleTreeNode[]>(() => {
    const build = (list: ReviewModule[]): TModuleTreeNode[] =>
      (list || []).map((m) => ({
        key: String(m.id),
        label: String(m.name || "-"),
        count: getNodeCount(m),
        children: build(m.children || []),
      }));
    return prependUnassignedNode(build(modules), unassignedTotal, {
      keepWhenEmpty: selectedModuleId === UNASSIGNED_MODULE_KEY,
    });
  }, [modules, unassignedTotal, selectedModuleId]);

  const getMenuItems = (node: TModuleTreeNode): TModuleTreeMenuItem[] => {
    const module = findModuleById(modules, node.key);
    if (!module) return [];
    const items: TModuleTreeMenuItem[] = [
      {
        key: "add",
        label: "添加子模块",
        icon: <FolderPlus className="size-3.5" strokeWidth={1.75} />,
        disabled: !canEditReview,
        onClick: () => handleAddUnderNode(node.key),
      },
      {
        key: "bulk-add",
        label: "批量添加子模块",
        icon: <ListPlus className="size-3.5" strokeWidth={1.75} />,
        disabled: !canEditReview,
        onClick: () => setBulkParent(node.key),
      },
    ];
    if (!module.is_default) {
      items.push(
        {
          key: "rename",
          label: "重命名",
          icon: <Pencil className="size-3.5" strokeWidth={1.75} />,
          disabled: !canEditReview,
          onClick: () => startRenameNode(node.key, node.label),
        },
        {
          key: "delete",
          label: "删除",
          icon: <Trash2 className="size-3.5" strokeWidth={1.75} />,
          danger: true,
          disabled: !canEditReview,
          onClick: () => confirmDeleteModule(module),
        }
      );
    }
    return items;
  };

  const applySelectedModule = useCallback(
    (nextModuleId: string | null) => {
      syncedModuleRef.current = nextModuleId;
      setSelectedModuleId(nextModuleId);
      setCurrentPage(1);
      const next = new URLSearchParams(searchParams);
      if (nextModuleId) next.set("moduleId", nextModuleId);
      else next.delete("moduleId");
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  // 浏览器前进/后退或点击顶部「用例评审」页签改变 ?moduleId= 时同步左树选中项
  useEffect(() => {
    if (urlModuleId === syncedModuleRef.current) return;
    syncedModuleRef.current = urlModuleId;
    setSelectedModuleId(urlModuleId);
    setCurrentPage(1);
  }, [urlModuleId]);

  // 选中项（如从评审详情面包屑跳回深层文件夹）藏在收起的分支里时自动展开所有祖先
  const lastExpandedTargetRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedModuleId) {
      lastExpandedTargetRef.current = null;
      return;
    }
    if (lastExpandedTargetRef.current === selectedModuleId || treeNodes.length === 0) return;
    const ancestors = collectAncestorKeys(treeNodes, selectedModuleId);
    if (ancestors === null) return;
    lastExpandedTargetRef.current = selectedModuleId;
    if (ancestors.length) setExpandedKeys((prev) => Array.from(new Set([...prev, ...ancestors])));
  }, [selectedModuleId, treeNodes]);

  // URL 带入的 moduleId 已失效（如文件夹被删除）时自动退回「全部评审」
  useEffect(() => {
    if (!modulesLoaded || !selectedModuleId || selectedModuleId === UNASSIGNED_MODULE_KEY) return;
    if (!findModuleById(modules, selectedModuleId)) {
      applySelectedModule(null);
    }
  }, [applySelectedModule, modules, modulesLoaded, selectedModuleId]);

  const handleTreeSelect = (key: string) => {
    const nextModuleId = key === MODULE_TREE_ROOT_KEY ? null : key;
    if (nextModuleId === selectedModuleId) return;
    applySelectedModule(nextModuleId);
    fetchModules();
  };

  // 评审模块树只支持换父级：拖到节点上成为其子模块，拖到「全部评审」上回到一级
  const handleTreeDrop = async ({ dragKey, targetKey, position }: TModuleTreeDropEvent) => {
    if (!canEditReview || !workspaceSlug || position !== "into") return;
    const dragModule = findModuleById(modules, dragKey);
    if (!dragModule) return;
    if (targetKey !== MODULE_TREE_ROOT_KEY && hasDescendant(dragModule, targetKey)) return;
    const newParent = targetKey === MODULE_TREE_ROOT_KEY ? null : targetKey;
    try {
      await caseService.updateReviewModule(workspaceSlug as string, dragKey, { parent: newParent });
      invalidateReviewListCache(scopeKey);
      if (newParent) setExpandedKeys((prev) => (prev.includes(newParent) ? prev : [...prev, newParent]));
      await fetchModules();
      await fetchAllReviewsTotal();
    } catch (e: unknown) {
      qaCaseSetToastError(e, t, "移动评审模块失败");
    }
  };

  const selectedModuleName =
    selectedModuleId === UNASSIGNED_MODULE_KEY
      ? UNASSIGNED_MODULE_LABEL
      : selectedModuleId
        ? findModuleById(modules, selectedModuleId)?.name
        : undefined;

  useEffect(() => {
    void fetchReviews(currentPage, pageSize, selectedModuleId, filters);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedModuleId, currentPage, pageSize, filters]);

  const totalForCurrent = useMemo(() => {
    return total;
  }, [total]);

  const handlePaginationChange = (page: number, size?: number) => {
    const nextSize = size || pageSize;
    if (nextSize !== pageSize) {
      setPageSize(nextSize);
      if (currentPage !== 1) setCurrentPage(1);
      return;
    }
    if (page !== currentPage) setCurrentPage(page);
  };

  const handlePageSizeChange = (_current: number, size: number) => {
    if (size !== pageSize) setPageSize(size);
    if (currentPage !== 1) setCurrentPage(1);
  };

  // 列表与模块树就绪时预热共享元信息缓存，进入详情页时首帧即可渲染文件夹面包屑
  useEffect(() => {
    if (!reviews.length) return;
    primeReviewMetaCache(
      reviews.map((item) => {
        const modId = extractReviewModuleId(item);
        return {
          id: String(item.id),
          name: String(item.name || "-"),
          module_id: modId,
          module_path: modId ? (findReviewModuleAncestors(modules, modId) ?? []) : [],
        };
      })
    );
  }, [modules, reviews]);

  const handleOpenReview = (record: TReviewTableRecord) => {
    const modId = extractReviewModuleId(record);
    primeReviewMetaCache(
      [
        {
          id: String(record.id),
          name: String(record.name || "-"),
          module_id: modId,
          module_path: modId ? (findReviewModuleAncestors(modules, modId) ?? []) : [],
        },
      ],
      { persist: true }
    );
    try {
      sessionStorage.setItem("selectedReviewName", record.name || "");
    } catch {}
    router.push(`${caseBase}/caseManagementReviewDetail?review_id=${record.id}`);
  };

  const handleEditReview = (record: TReviewTableRecord) => {
    if (!canEditReview) return;
    setEditReview({
      id: record.id,
      name: record.name,
      description: (record as any)?.description ?? "",
      module_id: (record as any)?.module ?? record.module_id ?? null,
      started_at: record.started_at ?? null,
      ended_at: record.ended_at ?? null,
      cases: (record as any)?.cases ?? [],
      case_count: record.case_count ?? undefined,
    });
    setEditOpen(true);
  };

  const handleReviewSearch = (query: string) => {
    const nextFilters: TReviewFilters = { ...filters, search: query.trim() || undefined };
    setFilters(nextFilters);
    setReviewSearchValue(query.trim() || "");
    const storageKey = `reviews_name_filter_${workspaceSlug}_${repositoryKey}`;
    try {
      sessionStorage.setItem(storageKey, nextFilters.search || "");
    } catch {}
    setCurrentPage(1);
  };

  useEffect(() => {
    registerReviewSearch(handleReviewSearch);
  }, [handleReviewSearch, registerReviewSearch]);

  const moduleTreeProps: TReviewScopeModuleTree = {
    nodes: treeNodes,
    selectedKey: selectedModuleId ?? MODULE_TREE_ROOT_KEY,
    onSelect: handleTreeSelect,
    expandedKeys,
    onExpandedKeysChange: setExpandedKeys,
    editing,
    onEditCommit: handleEditCommit,
    onEditCancel: () => setEditing(null),
    getMenuItems,
    dragMode: canEditReview ? "reparent" : "none",
    onDrop: handleTreeDrop,
  };
  const handleAddRoot = canEditReview ? () => handleAddUnderNode(MODULE_TREE_ROOT_KEY) : undefined;
  const handleBulkAdd = canEditReview
    ? () => setBulkParent(selectedModuleId && selectedModuleId !== UNASSIGNED_MODULE_KEY ? selectedModuleId : null)
    : undefined;

  if (permissionsFetched && !canViewReviews) {
    return <NotAuthorizedView section="general" isProjectView className="h-auto" />;
  }

  return (
    <div className={styles.container}>
      <PageHead title="评审" />
      <div className={styles.split}>
        {projectId ? (
          // 项目入口：左栏是「产品 › 评审模块」一棵树，当前产品那一行就是「全部评审」
          <ProjectReviewScopeTree
            workspaceSlug={workspaceSlug}
            projectId={projectId}
            productId={productId}
            tree={moduleTreeProps}
            allTotal={totalReviews}
            onAddRoot={handleAddRoot}
            onBulkAdd={handleBulkAdd}
            onSelectProduct={(nextProductId) =>
              router.push(`${tmProjectProductBasePath(workspaceSlug, projectId, nextProductId)}/reviews`)
            }
          />
        ) : (
          <ModuleTreePanel
            root={{ label: "全部评审", count: totalReviews }}
            {...moduleTreeProps}
            onAddRoot={handleAddRoot}
            onBulkAdd={handleBulkAdd}
            railLabel={selectedModuleName || "全部评审"}
          />
        )}
        <div className={`${styles.right} overflow-hidden !py-0`}>
          <div className="flex h-full flex-col overflow-hidden">
            <div className="min-h-0 flex-1 overflow-hidden">
              {error ? (
                <div className="m-3 rounded-md border border-danger-subtle bg-danger-subtle p-4">
                  <div className="text-sm text-danger-primary">{error}</div>
                </div>
              ) : (
                <div className="flex h-full flex-col overflow-hidden">
                  <div className="relative min-w-0 flex-1 overflow-hidden px-0">
                    <ReviewsTable
                      canDelete={canDeleteReview}
                      canEdit={canEditReview}
                      displayProperties={DEFAULT_REVIEW_DISPLAY_PROPERTIES}
                      loading={loading}
                      onDelete={(record) => confirmDeleteReview(record as ReviewItem)}
                      onEdit={handleEditReview}
                      onOpen={handleOpenReview}
                      reviewEnums={reviewEnums}
                      reviews={reviews as TReviewTableRecord[]}
                    />
                  </div>
                  <div className="flex flex-shrink-0 items-center justify-between border-t border-subtle bg-surface-1 px-4 py-3">
                    <div className="flex items-center gap-4 text-sm">
                      <span className="text-secondary">
                        {totalForCurrent > 0
                          ? `第 ${(currentPage - 1) * pageSize + 1}-${Math.min(
                              currentPage * pageSize,
                              totalForCurrent
                            )} 条，共 ${totalForCurrent} 条`
                          : ""}
                      </span>
                    </div>
                    <Pagination
                      simple
                      current={currentPage}
                      pageSize={pageSize}
                      total={totalForCurrent}
                      showSizeChanger
                      pageSizeOptions={["10", "20", "50", "100"]}
                      onChange={handlePaginationChange}
                      onShowSizeChange={handlePageSizeChange}
                      size="small"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
          <style
            dangerouslySetInnerHTML={{
              __html: `
              .testhub-reviews-table-scroll{
                scrollbar-gutter: stable;
              }

            `,
            }}
          />
        </div>
        {canCreateReview && (
          <CreateReviewModal
            open={createReviewOpen}
            initialValues={createReviewInitialValues}
            onClose={() => {
              invalidateReviewListCache(scopeKey);
              fetchReviews(currentPage, pageSize, selectedModuleId, filters);
              fetchModules();
              fetchAllReviewsTotal();
              setCreateReviewOpen(false);
              setCreateReviewInitialValues(undefined);
            }}
          />
        )}
        {canEditReview && editOpen && (
          <CreateReviewModal
            open={editOpen}
            mode="edit"
            initialValues={editReview || undefined}
            onClose={() => {
              invalidateReviewListCache(scopeKey);
              fetchReviews(currentPage, pageSize, selectedModuleId, filters);
              fetchModules();
              fetchAllReviewsTotal();
              setEditOpen(false);
              setEditReview(null);
            }}
          />
        )}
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
      </div>
    </div>
  );
}
