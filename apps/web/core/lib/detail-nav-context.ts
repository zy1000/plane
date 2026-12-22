/**
 * 详情页跨路由导航上下文（内存 + sessionStorage）。
 *
 * 当用户从列表页或抽屉「在独立页打开」进入详情页时，把当前筛选/搜索/排序后的有序条目暂存起来，
 * 独立页优先沿用这份顺序和位置计数；直链进入或上下文过期/越界时，回落到后端 adjacent 接口。
 */

export type TDetailNavItem = {
  id: string;
  identifier?: string;
  title?: string;
  href?: string;
  projectId?: string;
  isArchived?: boolean;
};

export type TDetailNavListContext = {
  key: string;
  items: TDetailNavItem[];
  totalCount?: number;
  baseOffset?: number;
  savedAt: number;
};

const STORAGE_PREFIX = "pms:detail-nav:";
const CONTEXT_TTL_MS = 30 * 60 * 1000;
const MAX_PERSISTED_ITEMS = 500;

const memoryStore = new Map<string, TDetailNavListContext>();

export const detailNavKeys = {
  workItem: (workspaceSlug: string, projectId?: string) =>
    projectId ? `work-item:${workspaceSlug}:${projectId}` : `work-item:${workspaceSlug}`,
  productRequirement: (workspaceSlug: string, productId: string) =>
    `product-req:${workspaceSlug}:${productId}`,
  customerRequirement: (workspaceSlug: string, projectId: string) =>
    `customer-req:${workspaceSlug}:${projectId}`,
  libraryRequirement: (workspaceSlug: string, libraryId: string) =>
    `library-req:${workspaceSlug}:${libraryId}`,
  clarification: (workspaceSlug: string, kind: "project" | "product", scopeId: string) =>
    `clarification:${workspaceSlug}:${kind}:${scopeId}`,
  risk: (workspaceSlug: string, projectId: string) => `risk:${workspaceSlug}:${projectId}`,
};

export function saveDetailNavContext(context: Omit<TDetailNavListContext, "savedAt">): void {
  const payload: TDetailNavListContext = {
    ...context,
    items: context.items.slice(0, MAX_PERSISTED_ITEMS),
    savedAt: Date.now(),
  };
  memoryStore.set(context.key, payload);
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(`${STORAGE_PREFIX}${context.key}`, JSON.stringify(payload));
  } catch {
    // 隐私模式或存储配额不足时保留内存态即可
  }
}

export function loadDetailNavContext(key: string | null | undefined): TDetailNavListContext | null {
  if (!key) return null;
  const now = Date.now();
  const cached = memoryStore.get(key);
  if (cached) {
    if (now - cached.savedAt <= CONTEXT_TTL_MS) return cached;
    memoryStore.delete(key);
  }
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(`${STORAGE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TDetailNavListContext;
    if (!parsed || !Array.isArray(parsed.items) || now - (parsed.savedAt ?? 0) > CONTEXT_TTL_MS) {
      window.sessionStorage.removeItem(`${STORAGE_PREFIX}${key}`);
      return null;
    }
    memoryStore.set(key, parsed);
    return parsed;
  } catch {
    return null;
  }
}
