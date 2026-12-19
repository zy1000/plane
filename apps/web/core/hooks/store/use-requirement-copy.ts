import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TRequirement, TRequirementModule, TRequirementModuleTreeResponse } from "@plane/types";
import {
  buildSourceModulePathMap,
  findImportTargetModulePath,
  IMPORT_TARGET_UNASSIGNED,
  normalizeImportTargetModules,
  type TImportTargetModuleNode,
} from "@/components/common/import-target-module-panel";
import {
  requirementCopyService,
  type TCopyCandidateProduct,
  type TCopyCandidatesResponse,
  type TRequirementCopyAssigneeMode,
  type TRequirementCopyPlacementMode,
  type TRequirementCopyResponse,
} from "@/services/requirement-copy.service";
import { RequirementService, type TRequirementSelectionSummary } from "@/services/requirement.service";

const requirementService = new RequirementService();

export const COPY_UNASSIGNED_NODE = "UNASSIGNED";
export const COPY_ALL_NODE = "ALL";
export const COPY_REFERENCED_GROUP_NODE = "__product_set_group__";
export const COPY_PAGE_SIZE = 8;

const CANDIDATES_TTL_MS = 30_000;
const candidatesCache = new Map<string, { data: TCopyCandidatesResponse; ts: number }>();
const candidatesInFlight = new Map<string, Promise<TCopyCandidatesResponse>>();

const candidatesKey = (workspaceSlug: string, productId: string) => `${workspaceSlug}:${productId}`;

/** 供工具栏「导入」区域 hover / focus 预热候选来源产品列表 */
export function prefetchRequirementCopyCandidates(workspaceSlug: string, productId: string): void {
  if (!workspaceSlug || !productId) return;
  const key = candidatesKey(workspaceSlug, productId);
  const cached = candidatesCache.get(key);
  if (cached && Date.now() - cached.ts < CANDIDATES_TTL_MS) return;
  if (candidatesInFlight.has(key)) return;
  const promise = requirementCopyService
    .getCandidates(workspaceSlug, productId)
    .then((data) => {
      candidatesCache.set(key, { data, ts: Date.now() });
      return data;
    })
    .finally(() => {
      candidatesInFlight.delete(key);
    });
  candidatesInFlight.set(key, promise);
  void promise.catch(() => undefined);
}

async function fetchCandidatesCached(workspaceSlug: string, productId: string): Promise<TCopyCandidatesResponse> {
  const key = candidatesKey(workspaceSlug, productId);
  const cached = candidatesCache.get(key);
  if (cached && Date.now() - cached.ts < CANDIDATES_TTL_MS) return cached.data;
  const inflight = candidatesInFlight.get(key);
  if (inflight) return inflight;
  const promise = requirementCopyService
    .getCandidates(workspaceSlug, productId)
    .then((data) => {
      candidatesCache.set(key, { data, ts: Date.now() });
      return data;
    })
    .finally(() => {
      candidatesInFlight.delete(key);
    });
  candidatesInFlight.set(key, promise);
  return promise;
}

export type TCopyCheckState = "unchecked" | "indeterminate" | "checked";

export type TCopySourceModuleNode = {
  id: string;
  name: string;
  locked?: boolean;
  isReferenced?: boolean;
  isVirtualGroup?: boolean;
  itemIds: string[];
  children: TCopySourceModuleNode[];
};

export type TCopyPreviewChildNode = {
  key: string;
  name: string;
  isExisting: boolean;
  directCount: number;
  totalCount: number;
  children: TCopyPreviewChildNode[];
};

export type TCopyAutoPreviewRootNode = {
  key: string;
  name: string;
  isExisting: boolean;
  locked?: boolean;
  directCount: number;
  totalCount: number;
  children: TCopyPreviewChildNode[];
};

export type TCopyAutoMatchPreview = {
  roots: TCopyAutoPreviewRootNode[];
  unassignedCount: number;
  hasUnmatchedRoot: boolean;
  existingSubCount: number;
  newDirCount: number;
  totalCount: number;
};

export type TCopyManualPreview = {
  isUnassigned: boolean;
  targetLabel: string;
  totalCount: number;
};

export type TCopySelectedGroup = {
  key: string;
  product: TCopyCandidateProduct;
  modulePathLabel: string;
  itemIds: string[];
};

type TAutoPreviewBucket = {
  name: string;
  isExisting: boolean;
  locked?: boolean;
  existingTargetNode: TImportTargetModuleNode | null;
  directCount: number;
  totalCount: number;
  children: Map<string, TAutoPreviewBucket>;
};

function serializePreviewChildren(
  map: Map<string, TAutoPreviewBucket>,
  prefix: string
): TCopyPreviewChildNode[] {
  return Array.from(map.values()).map((bucket) => {
    const key = `${prefix}/${bucket.name}`;
    return {
      key,
      name: bucket.name,
      isExisting: bucket.isExisting,
      directCount: bucket.directCount,
      totalCount: bucket.totalCount,
      children: serializePreviewChildren(bucket.children, key),
    };
  });
}

/**
 * 纯函数：按「按原目录同名对位」计算导入后目标目录预览树（与后端 requirement_copy.py 同口径）。
 * - 若目标产品受控（isTargetRootLocked=true），首段不在目标一级模块中的源路径归入未归类并标记 hasUnmatchedRoot；
 * - 若目标产品不受控（isTargetRootLocked=false），缺失的一级模块也会在根级新建（标 isExisting=false）。
 */
export function computeCopyAutoMatchPreview({
  targetModules,
  isTargetRootLocked,
  pickedPaths,
}: {
  targetModules: TImportTargetModuleNode[];
  isTargetRootLocked: boolean;
  pickedPaths: string[][];
}): TCopyAutoMatchPreview {
  const targetRootByName = new Map<string, TImportTargetModuleNode>();
  targetModules.forEach((mod) => targetRootByName.set(mod.name, mod));

  const rootBuckets = new Map<string, TAutoPreviewBucket>();
  let unassignedDirect = 0;
  let unassignedUnmatchedRoot = 0;
  let existingSubCount = 0;
  let newDirCount = 0;

  for (const srcPath of pickedPaths) {
    if (!srcPath.length) {
      unassignedDirect += 1;
      continue;
    }
    const rootName = srcPath[0];
    const matchedRoot = targetRootByName.get(rootName) ?? null;
    if (isTargetRootLocked && !matchedRoot) {
      unassignedUnmatchedRoot += 1;
      continue;
    }
    let rootBucket = rootBuckets.get(rootName);
    if (!rootBucket) {
      if (!matchedRoot) newDirCount += 1;
      rootBucket = {
        name: rootName,
        isExisting: Boolean(matchedRoot),
        locked: isTargetRootLocked && Boolean(matchedRoot),
        existingTargetNode: matchedRoot,
        directCount: 0,
        totalCount: 0,
        children: new Map(),
      };
      rootBuckets.set(rootName, rootBucket);
    }
    rootBucket.totalCount += 1;

    if (srcPath.length === 1) {
      rootBucket.directCount += 1;
      continue;
    }

    let curBucket = rootBucket;
    let curTargetChildren = matchedRoot?.children ?? [];
    for (let i = 1; i < srcPath.length; i += 1) {
      const seg = srcPath[i];
      let nextBucket = curBucket.children.get(seg);
      if (!nextBucket) {
        const existChild = curTargetChildren.find((c) => c.name === seg) ?? null;
        if (existChild) existingSubCount += 1;
        else newDirCount += 1;
        nextBucket = {
          name: seg,
          isExisting: Boolean(existChild),
          existingTargetNode: existChild,
          directCount: 0,
          totalCount: 0,
          children: new Map(),
        };
        curBucket.children.set(seg, nextBucket);
      }
      curBucket = nextBucket;
      curBucket.totalCount += 1;
      curTargetChildren = curBucket.existingTargetNode?.children ?? [];
    }
    curBucket.directCount += 1;
  }

  const roots: TCopyAutoPreviewRootNode[] = Array.from(rootBuckets.values()).map((bucket) => ({
    key: bucket.name,
    name: bucket.name,
    isExisting: bucket.isExisting,
    locked: bucket.locked,
    directCount: bucket.directCount,
    totalCount: bucket.totalCount,
    children: serializePreviewChildren(bucket.children, bucket.name),
  }));

  return {
    roots,
    unassignedCount: unassignedDirect + unassignedUnmatchedRoot,
    hasUnmatchedRoot: unassignedUnmatchedRoot > 0,
    existingSubCount,
    newDirCount,
    totalCount: pickedPaths.length,
  };
}

/** 纯函数：按「放入指定模块」计算平铺落位预览 */
export function computeCopyManualPreview({
  targetModules,
  selectedTarget,
  totalCount,
  unassignedLabel,
}: {
  targetModules: TImportTargetModuleNode[];
  selectedTarget: string | null;
  totalCount: number;
  unassignedLabel: string;
}): TCopyManualPreview | null {
  if (!selectedTarget) return null;
  const isUnassigned = selectedTarget === IMPORT_TARGET_UNASSIGNED;
  if (isUnassigned) {
    return {
      isUnassigned: true,
      targetLabel: unassignedLabel,
      totalCount,
    };
  }
  const found = findImportTargetModulePath(targetModules, selectedTarget);
  return {
    isUnassigned: false,
    targetLabel: found ? found.pathNames.join(" / ") : "",
    totalCount,
  };
}

export function getCopyCheckState(pickedCount: number, totalCount: number): TCopyCheckState {
  if (totalCount === 0 || pickedCount === 0) return "unchecked";
  if (pickedCount >= totalCount) return "checked";
  return "indeterminate";
}

function buildSourceModuleNodes(
  modules: TRequirementModule[],
  idsByModule: Map<string, string[]>,
  isReferenced = false
): TCopySourceModuleNode[] {
  const result: TCopySourceModuleNode[] = [];
  for (const mod of modules) {
    const children = buildSourceModuleNodes(mod.children ?? [], idsByModule, isReferenced);
    const directIds = idsByModule.get(mod.id) ?? [];
    const childIds = children.flatMap((c) => c.itemIds);
    const itemIds = [...directIds, ...childIds];
    if (itemIds.length > 0) {
      result.push({
        id: mod.id,
        name: mod.name,
        locked: mod.locked,
        isReferenced,
        itemIds,
        children,
      });
    }
  }
  return result;
}

function extractApiError(error: unknown, fallback: string): string {
  if (!error) return fallback;
  if (typeof error === "string") return error;
  const obj = error as Record<string, unknown>;
  if (typeof obj.error === "string" && obj.error) return obj.error;
  if (typeof obj.detail === "string" && obj.detail) return obj.detail;
  for (const val of Object.values(obj)) {
    if (typeof val === "string" && val) return val;
    if (Array.isArray(val) && typeof val[0] === "string" && val[0]) return val[0];
  }
  return fallback;
}

export type TUseRequirementCopyParams = {
  isOpen: boolean;
  workspaceSlug: string;
  productId: string;
  productTemplateId?: string | null;
  isTargetRootLocked: boolean;
  targetModules: TRequirementModule[];
  defaultTargetModuleId: string | null;
  unassignedLabel: string;
  onCopied?: (response: TRequirementCopyResponse) => void | Promise<void>;
  onClose: () => void;
};

export function useRequirementCopy({
  isOpen,
  workspaceSlug,
  productId,
  productTemplateId = null,
  isTargetRootLocked,
  targetModules,
  defaultTargetModuleId,
  unassignedLabel,
  onCopied,
  onClose,
}: TUseRequirementCopyParams) {
  // 候选产品池
  const [candidates, setCandidates] = useState<TCopyCandidateProduct[]>([]);
  const [typeNameById, setTypeNameById] = useState<Map<string, string>>(() => new Map());
  const [isLoadingCandidates, setIsLoadingCandidates] = useState(false);

  // 来源产品按需缓存：模块树 + 轻量条目索引 + 已拉取行明细
  const [moduleTreeByProduct, setModuleTreeByProduct] = useState<Map<string, TRequirementModuleTreeResponse>>(
    () => new Map()
  );
  const [itemsIndexByProduct, setItemsIndexByProduct] = useState<Map<string, TRequirementSelectionSummary[]>>(
    () => new Map()
  );
  const [rowCacheByProduct, setRowCacheByProduct] = useState<Map<string, Map<string, TRequirement>>>(() => new Map());
  const [loadingSourceProductId, setLoadingSourceProductId] = useState<string | null>(null);
  const loadingSourceRef = useRef<Set<string>>(new Set());

  // 浏览与视图状态
  const [view, setView] = useState<"browse" | "selected">("browse");
  const [sourceProductId, setSourceProductId] = useState<string>("");
  const [activeTreeNode, setActiveTreeNode] = useState<string>(COPY_ALL_NODE);
  const [treeSearch, setTreeSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("ALL");
  const [itemSearch, setItemSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [perPage, setPerPage] = useState<number>(COPY_PAGE_SIZE);

  // 当前页列表结果 & 搜索态全选 ID
  const [pageRows, setPageRows] = useState<TRequirement[]>([]);
  const [pageTotalCount, setPageTotalCount] = useState(0);
  const [isLoadingRows, setIsLoadingRows] = useState(false);
  const [searchMatchIds, setSearchMatchIds] = useState<string[] | null>(null);
  const [isLoadingSearchIds, setIsLoadingSearchIds] = useState(false);

  // 跨产品勾选：Map<sourceProductId, Set<requirementId>>
  const [selectedByProduct, setSelectedByProduct] = useState<Map<string, Set<string>>>(() => new Map());

  // 右栏落位配置
  const [placementMode, setPlacementMode] = useState<TRequirementCopyPlacementMode>("auto");
  const [selectedTargetModule, setSelectedTargetModule] = useState<string | null>(defaultTargetModuleId);
  const [assigneeMode, setAssigneeMode] = useState<TRequirementCopyAssigneeMode>("none");
  const [assigneeId, setAssigneeId] = useState<string | null>(null);

  // 提交状态与错误
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 每次打开弹窗时重置交互态并加载候选来源产品
  useEffect(() => {
    if (!isOpen) return;
    setView("browse");
    setActiveTreeNode(COPY_ALL_NODE);
    setTreeSearch("");
    setTypeFilter("ALL");
    setItemSearch("");
    setDebouncedSearch("");
    setCursor(undefined);
    setPerPage(COPY_PAGE_SIZE);
    setPageRows([]);
    setPageTotalCount(0);
    setSearchMatchIds(null);
    setSelectedByProduct(new Map());
    setPlacementMode("auto");
    setSelectedTargetModule(defaultTargetModuleId);
    setAssigneeMode("none");
    setAssigneeId(null);
    setError(null);
    setModuleTreeByProduct(new Map());
    setItemsIndexByProduct(new Map());
    setRowCacheByProduct(new Map());
    loadingSourceRef.current.clear();

    if (!workspaceSlug || !productId) return;
    let cancelled = false;
    setIsLoadingCandidates(true);
    fetchCandidatesCached(workspaceSlug, productId)
      .then((res) => {
        if (cancelled) return;
        const products = res.products ?? [];
        // 同产品大类排前面，保持普通产品优先、编号序稳定
        const sorted = [...products].sort((a, b) => {
          const aSame = productTemplateId && a.product_template_id === productTemplateId ? 0 : 1;
          const bSame = productTemplateId && b.product_template_id === productTemplateId ? 0 : 1;
          if (aSame !== bSame) return aSame - bSame;
          return 0;
        });
        setCandidates(sorted);
        const typeMap = new Map<string, string>();
        (res.requirement_types ?? []).forEach((rt) => typeMap.set(rt.id, rt.name));
        sorted.forEach((p) => p.requirement_types.forEach((rt) => typeMap.set(rt.id, rt.name)));
        setTypeNameById(typeMap);
        setSourceProductId((prev) => (prev && sorted.some((p) => p.id === prev) ? prev : (sorted[0]?.id ?? "")));
      })
      .catch((err) => {
        if (!cancelled) setError(extractApiError(err, "加载来源产品失败，请稍后重试。"));
      })
      .finally(() => {
        if (!cancelled) setIsLoadingCandidates(false);
      });
    return () => {
      cancelled = true;
    };
  }, [defaultTargetModuleId, isOpen, productId, productTemplateId, workspaceSlug]);

  // 搜索防抖
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(itemSearch.trim());
    }, 260);
    return () => window.clearTimeout(timer);
  }, [itemSearch]);

  // 确保选中来源产品的模块树与轻量条目索引已加载
  const ensureSourceProductLoaded = useCallback(
    (pid: string) => {
      if (!workspaceSlug || !pid) return;
      if (moduleTreeByProduct.has(pid) && itemsIndexByProduct.has(pid)) return;
      if (loadingSourceRef.current.has(pid)) return;
      loadingSourceRef.current.add(pid);
      setLoadingSourceProductId(pid);
      Promise.all([
        requirementService.listRequirementModules(workspaceSlug, { kind: "product", productId: pid }),
        requirementService.listRequirementIds(workspaceSlug, pid),
      ])
        .then(([treeRes, itemsRes]) => {
          setModuleTreeByProduct((prev) => {
            const next = new Map(prev);
            next.set(pid, treeRes);
            return next;
          });
          setItemsIndexByProduct((prev) => {
            const next = new Map(prev);
            next.set(pid, itemsRes);
            return next;
          });
        })
        .catch((err) => {
          setError(extractApiError(err, "加载来源产品模块失败，请稍后重试。"));
        })
        .finally(() => {
          loadingSourceRef.current.delete(pid);
          setLoadingSourceProductId((cur) => (cur === pid ? null : cur));
        });
    },
    [itemsIndexByProduct, moduleTreeByProduct, workspaceSlug]
  );

  useEffect(() => {
    if (!isOpen || !sourceProductId) return;
    ensureSourceProductLoaded(sourceProductId);
  }, [ensureSourceProductLoaded, isOpen, sourceProductId]);

  // 切换来源产品时复位树节点、类型过滤与搜索
  const handleSelectSourceProduct = useCallback(
    (nextProductId: string) => {
      if (nextProductId === sourceProductId) return;
      setSourceProductId(nextProductId);
      setActiveTreeNode(COPY_ALL_NODE);
      setTreeSearch("");
      setTypeFilter("ALL");
      setItemSearch("");
      setDebouncedSearch("");
      setCursor(undefined);
      setPageRows([]);
      setPageTotalCount(0);
      setSearchMatchIds(null);
      setIsLoadingRows(true);
      setError(null);
    },
    [sourceProductId]
  );

  const handleSelectTreeNode = useCallback((nodeKey: string) => {
    setActiveTreeNode(nodeKey);
    setTypeFilter("ALL");
    setCursor(undefined);
  }, []);

  const handleChangeTypeFilter = useCallback((nextTypeId: string) => {
    setTypeFilter(nextTypeId);
    setCursor(undefined);
  }, []);

  const handleChangeItemSearch = useCallback((value: string) => {
    setItemSearch(value);
    setCursor(undefined);
  }, []);

  // 按产品计算模块路径映射 Map<productId, Map<moduleId, string[]>>
  const sourceModulePathByProduct = useMemo(() => {
    const out = new Map<string, Map<string, string[]>>();
    moduleTreeByProduct.forEach((treeRes, pid) => {
      const trees = [treeRes.modules];
      if (treeRes.referenced?.modules?.length) trees.push(treeRes.referenced.modules);
      out.set(pid, buildSourceModulePathMap(trees));
    });
    return out;
  }, [moduleTreeByProduct]);

  // 当前来源产品的树结构与各节点 ID 集合
  const currentSourceTreeData = useMemo(() => {
    const treeRes = sourceProductId ? moduleTreeByProduct.get(sourceProductId) : undefined;
    const indexItems = sourceProductId ? (itemsIndexByProduct.get(sourceProductId) ?? []) : [];
    const allIds = indexItems.map((item) => item.id);
    const unassignedIds: string[] = [];
    const idsByModule = new Map<string, string[]>();
    for (const item of indexItems) {
      if (!item.module_id) {
        unassignedIds.push(item.id);
      } else {
        const bucket = idsByModule.get(item.module_id);
        if (bucket) bucket.push(item.id);
        else idsByModule.set(item.module_id, [item.id]);
      }
    }
    const ownNodes = treeRes ? buildSourceModuleNodes(treeRes.modules, idsByModule, false) : [];
    const referencedNodes = treeRes?.referenced?.modules?.length
      ? buildSourceModuleNodes(treeRes.referenced.modules, idsByModule, true)
      : [];
    const referencedSetName = treeRes?.referenced?.product_set?.name ?? null;
    const referencedGroupNode: TCopySourceModuleNode | null =
      referencedNodes.length > 0
        ? {
            id: COPY_REFERENCED_GROUP_NODE,
            name: referencedSetName || "产品集",
            isReferenced: true,
            isVirtualGroup: true,
            itemIds: referencedNodes.flatMap((n) => n.itemIds),
            children: referencedNodes,
          }
        : null;
    const nodes = referencedGroupNode ? [...ownNodes, referencedGroupNode] : ownNodes;
    const nodeById = new Map<string, TCopySourceModuleNode>();
    const collect = (list: TCopySourceModuleNode[]) => {
      for (const node of list) {
        if (!node.isVirtualGroup) nodeById.set(node.id, node);
        if (node.children.length) collect(node.children);
      }
    };
    collect(nodes);

    return {
      isLoaded: Boolean(treeRes && itemsIndexByProduct.has(sourceProductId)),
      allIds,
      unassignedIds,
      nodes,
      nodeById,
      indexItems,
      referencedSetName,
    };
  }, [itemsIndexByProduct, moduleTreeByProduct, sourceProductId]);

  // 当前树节点范围内的条目索引 & 需求类型选项计数
  const activeScopeIndexItems = useMemo(() => {
    if (activeTreeNode === COPY_ALL_NODE) return currentSourceTreeData.indexItems;
    if (activeTreeNode === COPY_UNASSIGNED_NODE) {
      return currentSourceTreeData.indexItems.filter((i) => !i.module_id);
    }
    const node = currentSourceTreeData.nodeById.get(activeTreeNode);
    if (!node) return [];
    const idSet = new Set(node.itemIds);
    return currentSourceTreeData.indexItems.filter((i) => idSet.has(i.id));
  }, [activeTreeNode, currentSourceTreeData]);

  const activeTypeOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of activeScopeIndexItems) {
      if (!item.requirement_type_id) continue;
      counts.set(item.requirement_type_id, (counts.get(item.requirement_type_id) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(([id, count]) => ({
      id,
      name: typeNameById.get(id) ?? id,
      count,
    }));
  }, [activeScopeIndexItems, typeNameById]);

  // 拉取中栏当前分页需求列表
  useEffect(() => {
    if (!isOpen || view !== "browse" || !workspaceSlug || !sourceProductId) return;
    let cancelled = false;
    setIsLoadingRows(true);
    const moduleIdParam =
      activeTreeNode === COPY_ALL_NODE
        ? undefined
        : activeTreeNode === COPY_UNASSIGNED_NODE
          ? "none"
          : activeTreeNode;
    requirementService
      .listRequirements(workspaceSlug, sourceProductId, {
        cursor,
        perPage,
        search: debouncedSearch || undefined,
        requirementTypeId: typeFilter === "ALL" ? undefined : typeFilter,
        moduleId: moduleIdParam,
      })
      .then((res) => {
        if (cancelled) return;
        const rows = res.results ?? [];
        setPageRows(rows);
        setPageTotalCount(res.total_count ?? rows.length);
        // 顺手缓存行明细，切到「查看已选」时避免重复拉取
        if (rows.length > 0) {
          setRowCacheByProduct((prev) => {
            const next = new Map(prev);
            const existing = new Map(next.get(sourceProductId) ?? []);
            rows.forEach((row) => existing.set(row.id, row));
            next.set(sourceProductId, existing);
            return next;
          });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setPageRows([]);
          setPageTotalCount(0);
          setError(extractApiError(err, "加载来源需求列表失败，请稍后重试。"));
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingRows(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTreeNode, cursor, debouncedSearch, isOpen, perPage, sourceProductId, typeFilter, view, workspaceSlug]);

  // 搜索态跨页全选 ID 拉取（非搜索态直接由本地索引 O(1) 得出）
  useEffect(() => {
    if (!isOpen || view !== "browse" || !workspaceSlug || !sourceProductId || !debouncedSearch) {
      setSearchMatchIds(null);
      setIsLoadingSearchIds(false);
      return;
    }
    let cancelled = false;
    setIsLoadingSearchIds(true);
    const moduleIdParam =
      activeTreeNode === COPY_ALL_NODE
        ? undefined
        : activeTreeNode === COPY_UNASSIGNED_NODE
          ? "none"
          : activeTreeNode;
    requirementService
      .listRequirementIds(workspaceSlug, sourceProductId, {
        search: debouncedSearch,
        requirementTypeId: typeFilter === "ALL" ? undefined : typeFilter,
        moduleId: moduleIdParam,
      })
      .then((items) => {
        if (!cancelled) setSearchMatchIds(items.map((item) => item.id));
      })
      .catch(() => {
        if (!cancelled) setSearchMatchIds([]);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingSearchIds(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTreeNode, debouncedSearch, isOpen, sourceProductId, typeFilter, view, workspaceSlug]);

  // 当前中栏「全选」对应的完整跨页 ID 集合
  const scopeSelectableIds = useMemo(() => {
    if (debouncedSearch) return searchMatchIds ?? [];
    if (typeFilter === "ALL") return activeScopeIndexItems.map((i) => i.id);
    return activeScopeIndexItems.filter((i) => i.requirement_type_id === typeFilter).map((i) => i.id);
  }, [activeScopeIndexItems, debouncedSearch, searchMatchIds, typeFilter]);

  // 勾选操作
  const toggleItem = useCallback((pid: string, itemId: string) => {
    setSelectedByProduct((prev) => {
      const next = new Map(prev);
      const set = new Set(next.get(pid) ?? []);
      if (set.has(itemId)) set.delete(itemId);
      else set.add(itemId);
      if (set.size > 0) next.set(pid, set);
      else next.delete(pid);
      return next;
    });
  }, []);

  const toggleItems = useCallback((pid: string, ids: string[]) => {
    if (!ids.length) return;
    setSelectedByProduct((prev) => {
      const next = new Map(prev);
      const set = new Set(next.get(pid) ?? []);
      const allChecked = ids.every((id) => set.has(id));
      if (allChecked) ids.forEach((id) => set.delete(id));
      else ids.forEach((id) => set.add(id));
      if (set.size > 0) next.set(pid, set);
      else next.delete(pid);
      return next;
    });
  }, []);

  const removeItems = useCallback((pid: string, ids: string[]) => {
    if (!ids.length) return;
    setSelectedByProduct((prev) => {
      const existing = prev.get(pid);
      if (!existing) return prev;
      const next = new Map(prev);
      const set = new Set(existing);
      ids.forEach((id) => set.delete(id));
      if (set.size > 0) next.set(pid, set);
      else next.delete(pid);
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedByProduct(new Map());
    setView("browse");
  }, []);

  const totalSelectedCount = useMemo(() => {
    let total = 0;
    selectedByProduct.forEach((set) => {
      total += set.size;
    });
    return total;
  }, [selectedByProduct]);

  useEffect(() => {
    if (totalSelectedCount === 0 && view === "selected") {
      setView("browse");
    }
  }, [totalSelectedCount, view]);

  const isPicked = useCallback(
    (pid: string, itemId: string) => Boolean(selectedByProduct.get(pid)?.has(itemId)),
    [selectedByProduct]
  );

  const pickedCountIn = useCallback(
    (pid: string, ids: string[]) => {
      const set = selectedByProduct.get(pid);
      if (!set || !set.size) return 0;
      let count = 0;
      for (const id of ids) {
        if (set.has(id)) count += 1;
      }
      return count;
    },
    [selectedByProduct]
  );

  const pickedCountOfProduct = useCallback(
    (pid: string) => selectedByProduct.get(pid)?.size ?? 0,
    [selectedByProduct]
  );

  // 已选条目按「来源产品 + 源模块路径」分组，供「查看已选」面板与目录预览共用
  const { selectedGroups, pickedSourcePaths } = useMemo(() => {
    const groups: TCopySelectedGroup[] = [];
    const paths: string[][] = [];
    const productById = new Map(candidates.map((p) => [p.id, p]));

    selectedByProduct.forEach((pickedSet, pid) => {
      if (!pickedSet.size) return;
      const product = productById.get(pid);
      if (!product) return;
      const indexItems = itemsIndexByProduct.get(pid) ?? [];
      const modByItemId = new Map<string, string | null>();
      for (const item of indexItems) {
        modByItemId.set(item.id, item.module_id ?? null);
      }
      const pathMap = sourceModulePathByProduct.get(pid);
      const byModKey = new Map<string, TCopySelectedGroup>();

      // 保序遍历：优先按 indexItems 顺序，补兜底未在索引里的 ID
      const orderedIds: string[] = [];
      const seen = new Set<string>();
      for (const item of indexItems) {
        if (pickedSet.has(item.id)) {
          orderedIds.push(item.id);
          seen.add(item.id);
        }
      }
      pickedSet.forEach((id) => {
        if (!seen.has(id)) orderedIds.push(id);
      });

      for (const itemId of orderedIds) {
        const modId = modByItemId.get(itemId);
        const modPath = modId && pathMap ? (pathMap.get(modId) ?? []) : [];
        paths.push(modPath);
        const modLabel = modPath.length ? modPath.join(" / ") : unassignedLabel;
        const groupKey = `${pid}::${modLabel}`;
        let group = byModKey.get(groupKey);
        if (!group) {
          group = {
            key: groupKey,
            product,
            modulePathLabel: modLabel,
            itemIds: [],
          };
          byModKey.set(groupKey, group);
          groups.push(group);
        }
        group.itemIds.push(itemId);
      }
    });

    return { selectedGroups: groups, pickedSourcePaths: paths };
  }, [candidates, itemsIndexByProduct, selectedByProduct, sourceModulePathByProduct, unassignedLabel]);

  // 切到「查看已选」时按需补拉尚未进缓存的行详情（每产品分批每批 100 条）
  const [isLoadingSelectedRows, setIsLoadingSelectedRows] = useState(false);
  useEffect(() => {
    if (!isOpen || view !== "selected" || !workspaceSlug) return;
    const missingByProduct: Array<{ pid: string; ids: string[] }> = [];
    selectedByProduct.forEach((pickedSet, pid) => {
      const cache = rowCacheByProduct.get(pid);
      const missing: string[] = [];
      pickedSet.forEach((id) => {
        if (!cache?.has(id)) missing.push(id);
      });
      if (missing.length) missingByProduct.push({ pid, ids: missing });
    });
    if (!missingByProduct.length) return;

    let cancelled = false;
    setIsLoadingSelectedRows(true);
    Promise.all(
      missingByProduct.flatMap(({ pid, ids }) => {
        const chunks: Promise<{ pid: string; rows: TRequirement[] }>[] = [];
        for (let i = 0; i < ids.length; i += 100) {
          const slice = ids.slice(i, i + 100);
          chunks.push(
            requirementService
              .listRequirements(workspaceSlug, pid, { ids: slice, perPage: slice.length })
              .then((res) => ({ pid, rows: res.results ?? [] }))
          );
        }
        return chunks;
      })
    )
      .then((results) => {
        if (cancelled) return;
        setRowCacheByProduct((prev) => {
          const next = new Map(prev);
          for (const { pid, rows } of results) {
            const map = new Map(next.get(pid) ?? []);
            rows.forEach((row) => map.set(row.id, row));
            next.set(pid, map);
          }
          return next;
        });
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setIsLoadingSelectedRows(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, rowCacheByProduct, selectedByProduct, view, workspaceSlug]);

  // 目标产品模块树与目录预览
  const normalizedTargetModules = useMemo(() => normalizeImportTargetModules(targetModules), [targetModules]);

  const autoPreview = useMemo(
    () =>
      placementMode === "auto"
        ? computeCopyAutoMatchPreview({
            targetModules: normalizedTargetModules,
            isTargetRootLocked,
            pickedPaths: pickedSourcePaths,
          })
        : null,
    [isTargetRootLocked, normalizedTargetModules, pickedSourcePaths, placementMode]
  );

  const manualPreview = useMemo(
    () =>
      placementMode === "manual"
        ? computeCopyManualPreview({
            targetModules: normalizedTargetModules,
            selectedTarget: selectedTargetModule,
            totalCount: totalSelectedCount,
            unassignedLabel,
          })
        : null,
    [normalizedTargetModules, placementMode, selectedTargetModule, totalSelectedCount, unassignedLabel]
  );

  const isManualTargetMissing = placementMode === "manual" && !selectedTargetModule;
  const canSubmit = totalSelectedCount > 0 && !isManualTargetMissing && !isSubmitting;

  const handleSubmit = useCallback(async () => {
    if (!canSubmit || !workspaceSlug || !productId) return;
    const sources: Array<{ source_product_id: string; requirement_ids: string[] }> = [];
    selectedByProduct.forEach((set, pid) => {
      if (set.size > 0) {
        sources.push({ source_product_id: pid, requirement_ids: Array.from(set) });
      }
    });
    if (!sources.length) return;

    setIsSubmitting(true);
    setError(null);
    try {
      const response = await requirementCopyService.applyCopy(workspaceSlug, productId, {
        sources,
        placement_mode: placementMode,
        target_module_id:
          placementMode === "manual" && selectedTargetModule && selectedTargetModule !== IMPORT_TARGET_UNASSIGNED
            ? selectedTargetModule
            : null,
        assignee_mode: assigneeMode,
        assignee_id: assigneeMode === "specify" ? assigneeId : null,
      });
      // 失效当前产品的候选缓存（若其他产品后续再选当前产品）
      candidatesCache.clear();
      await onCopied?.(response);
      onClose();
    } catch (err) {
      setError(extractApiError(err, "导入失败，请稍后重试。"));
    } finally {
      setIsSubmitting(false);
    }
  }, [
    assigneeId,
    assigneeMode,
    canSubmit,
    onClose,
    onCopied,
    placementMode,
    productId,
    selectedByProduct,
    selectedTargetModule,
    workspaceSlug,
  ]);

  const selectedSourceProduct = useMemo(
    () => candidates.find((p) => p.id === sourceProductId) ?? null,
    [candidates, sourceProductId]
  );

  const activeModulePath = useMemo(() => {
    if (activeTreeNode === COPY_ALL_NODE) return [];
    if (activeTreeNode === COPY_UNASSIGNED_NODE) return [unassignedLabel];
    const pathMap = sourceProductId ? sourceModulePathByProduct.get(sourceProductId) : undefined;
    const modPath = pathMap?.get(activeTreeNode) ?? [];
    const node = currentSourceTreeData.nodeById.get(activeTreeNode);
    if (node?.isReferenced && currentSourceTreeData.referencedSetName && modPath.length > 0) {
      return [currentSourceTreeData.referencedSetName, ...modPath];
    }
    return modPath;
  }, [activeTreeNode, currentSourceTreeData, sourceModulePathByProduct, sourceProductId, unassignedLabel]);

  return {
    candidates,
    typeNameById,
    isLoadingCandidates,
    selectedSourceProduct,
    sourceProductId,
    onSelectSourceProduct: handleSelectSourceProduct,
    isLoadingSourceTree: loadingSourceProductId === sourceProductId && !currentSourceTreeData.isLoaded,
    currentSourceTreeData,
    sourceModulePathMap: sourceProductId ? sourceModulePathByProduct.get(sourceProductId) : undefined,
    activeTreeNode,
    activeModulePath,
    onSelectTreeNode: handleSelectTreeNode,
    treeSearch,
    onTreeSearchChange: setTreeSearch,
    view,
    setView,
    typeFilter,
    activeTypeOptions,
    onTypeFilterChange: handleChangeTypeFilter,
    itemSearch,
    debouncedSearch,
    onItemSearchChange: handleChangeItemSearch,
    cursor,
    setCursor,
    perPage,
    setPerPage,
    pageRows,
    pageTotalCount,
    isLoadingRows,
    scopeSelectableIds,
    isLoadingSearchIds,
    isPicked,
    pickedCountIn,
    pickedCountOfProduct,
    toggleItem,
    toggleItems,
    removeItems,
    clearSelection,
    totalSelectedCount,
    selectedGroups,
    rowCacheByProduct,
    isLoadingSelectedRows,
    normalizedTargetModules,
    placementMode,
    setPlacementMode,
    selectedTargetModule,
    setSelectedTargetModule,
    assigneeMode,
    setAssigneeMode,
    assigneeId,
    setAssigneeId,
    autoPreview,
    manualPreview,
    isManualTargetMissing,
    canSubmit,
    isSubmitting,
    error,
    onSubmit: handleSubmit,
  };
}
