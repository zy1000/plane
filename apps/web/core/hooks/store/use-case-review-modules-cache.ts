import type { TReviewListOption } from "@/services/qa/review.service";

export type TReviewModuleNode = {
  id: string;
  name: string;
  review_count?: number;
  is_default?: boolean;
  repository?: string;
  parent?: string | null;
  children?: TReviewModuleNode[];
};

export type TReviewModulePathItem = {
  id: string;
  name: string;
};

export type TReviewMeta = {
  id: string;
  name: string;
  module_id: string | null;
  module_path: TReviewModulePathItem[];
};

type TReviewTreeSnapshot = {
  modules: TReviewModuleNode[];
  allTotal?: number;
  unassignedTotal?: number;
};

// 跨页内存缓存：评审列表 ↔ 评审详情切换及详情下拉切评审时首帧同步命中，消除目录出现延迟与跳动
const reviewTreeCache = new Map<string, TReviewTreeSnapshot>();
const reviewListCache = new Map<string, TReviewListOption[]>();
const reviewMetaCache = new Map<string, TReviewMeta>();

const REVIEW_TREE_STORAGE_PREFIX = "qa:review-modules:";
const REVIEW_META_STORAGE_PREFIX = "qa:review-meta:";

const readSessionJson = <T,>(key: string): T | null => {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
};

const writeSessionJson = (key: string, value: unknown) => {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {}
};

export const makeReviewScopeKey = (workspaceSlug?: string, productId?: string): string | null =>
  workspaceSlug && productId ? `${workspaceSlug}:${productId}` : null;

/** 从评审模块树中回溯从根到目标模块的有序路径（含自身）；找不到返回 null */
export const findReviewModuleAncestors = (
  list: TReviewModuleNode[],
  targetId: string | null | undefined,
  trail: TReviewModulePathItem[] = []
): TReviewModulePathItem[] | null => {
  if (!targetId) return null;
  const target = String(targetId);
  for (const item of list || []) {
    const next = [...trail, { id: String(item.id), name: String(item.name || "-") }];
    if (String(item.id) === target) return next;
    if (item.children?.length) {
      const hit = findReviewModuleAncestors(item.children, target, next);
      if (hit) return hit;
    }
  }
  return null;
};

export const extractReviewModuleId = (record: any): string | null => {
  const raw = record?.module_id ?? record?.module ?? null;
  if (!raw) return null;
  if (typeof raw === "object") return raw.id ? String(raw.id) : null;
  return String(raw);
};

export const getCachedReviewTree = (scopeKey: string | null): TReviewTreeSnapshot | null =>
  scopeKey ? (reviewTreeCache.get(scopeKey) ?? null) : null;

export const readStoredReviewTree = (scopeKey: string | null): TReviewTreeSnapshot | null => {
  if (!scopeKey) return null;
  const stored = readSessionJson<TReviewTreeSnapshot>(`${REVIEW_TREE_STORAGE_PREFIX}${scopeKey}`);
  if (stored) reviewTreeCache.set(scopeKey, stored);
  return stored;
};

export const writeReviewTreeCache = (scopeKey: string | null, patch: Partial<TReviewTreeSnapshot>) => {
  if (!scopeKey) return;
  const prev = reviewTreeCache.get(scopeKey) ?? { modules: [] };
  const next: TReviewTreeSnapshot = { ...prev, ...patch };
  reviewTreeCache.set(scopeKey, next);
  writeSessionJson(`${REVIEW_TREE_STORAGE_PREFIX}${scopeKey}`, next);
};

export const getCachedReviewList = (scopeKey: string | null): TReviewListOption[] | null =>
  scopeKey ? (reviewListCache.get(scopeKey) ?? null) : null;

export const writeReviewListCache = (scopeKey: string | null, list: TReviewListOption[]) => {
  if (scopeKey) reviewListCache.set(scopeKey, list);
  primeReviewMetaCache(
    list.map((item) => ({
      id: String(item.id),
      name: String(item.name || "-"),
      module_id: item.module_id ? String(item.module_id) : null,
      module_path: Array.isArray(item.module_path) ? item.module_path : [],
    }))
  );
};

export const invalidateReviewListCache = (scopeKey: string | null) => {
  if (scopeKey) reviewListCache.delete(scopeKey);
};

export const getCachedReviewMeta = (reviewId: string | null | undefined): TReviewMeta | null =>
  reviewId ? (reviewMetaCache.get(String(reviewId)) ?? null) : null;

export const readStoredReviewMeta = (reviewId: string | null | undefined): TReviewMeta | null => {
  if (!reviewId) return null;
  const key = String(reviewId);
  const stored = readSessionJson<TReviewMeta>(`${REVIEW_META_STORAGE_PREFIX}${key}`);
  if (stored) reviewMetaCache.set(key, stored);
  return stored;
};

export const primeReviewMetaCache = (records: Array<TReviewMeta | null | undefined>, options: { persist?: boolean } = {}) => {
  for (const record of records) {
    if (!record?.id) continue;
    const id = String(record.id);
    const meta: TReviewMeta = {
      id,
      name: String(record.name || "-"),
      module_id: record.module_id ? String(record.module_id) : null,
      module_path: Array.isArray(record.module_path) ? record.module_path : [],
    };
    reviewMetaCache.set(id, meta);
    if (options.persist) writeSessionJson(`${REVIEW_META_STORAGE_PREFIX}${id}`, meta);
  }
};
