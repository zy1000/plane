import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { EPageAccess } from "@plane/types";
import type { TPage } from "@plane/types";
import { translatePageError } from "@/components/documents/page-errors";
import { useFavorite } from "@/hooks/store/use-favorite";
import { ProjectPageService } from "@/services/page";

const pageService = new ProjectPageService();

export type TDocumentTreeNode = TPage & {
  id: string;
  children: TDocumentTreeNode[];
};

function buildTree(items: TPage[], access: EPageAccess): TDocumentTreeNode[] {
  const scoped = items.filter((item): item is TPage & { id: string } => Boolean(item.id) && (item.access ?? 0) === access);
  const byId = new Map<string, TDocumentTreeNode>();
  scoped.forEach((item) => {
    byId.set(item.id, { ...item, children: [] });
  });

  const roots: TDocumentTreeNode[] = [];
  scoped.forEach((item) => {
    const node = byId.get(item.id)!;
    const parentId = item.parent ? String(item.parent) : null;
    if (parentId && byId.has(parentId)) {
      byId.get(parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  });

  const sortRecursive = (list: TDocumentTreeNode[]) => {
    list.sort((a, b) => (a.sort_order ?? 65535) - (b.sort_order ?? 65535));
    list.forEach((n) => sortRecursive(n.children));
  };
  sortRecursive(roots);
  return roots;
}

export function collectDescendantIds(nodes: TPage[], rootId: string): string[] {
  const result: string[] = [];
  const stack = [rootId];
  while (stack.length > 0) {
    const curr = stack.pop()!;
    nodes.forEach((item) => {
      if (item.id && item.parent === curr) {
        result.push(item.id);
        stack.push(item.id);
      }
    });
  }
  return result;
}

export function buildAncestorChain(nodes: TPage[], target?: TPage | null): TPage[] {
  if (!target) return [];
  const byId = new Map<string, TPage>();
  nodes.forEach((n) => {
    if (n.id) byId.set(n.id, n);
  });
  const chain: TPage[] = [];
  let curr: TPage | undefined = target;
  const visited = new Set<string>();
  while (curr?.parent) {
    const pid = String(curr.parent);
    if (visited.has(pid)) break;
    visited.add(pid);
    const parent = byId.get(pid);
    if (!parent) break;
    chain.unshift(parent);
    curr = parent;
  }
  return chain;
}

export const useProjectDocuments = (workspaceSlug?: string, projectId?: string) => {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const [nodes, setNodes] = useState<TPage[]>([]);
  const [archivedCount, setArchivedCount] = useState<number>(0);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const { addFavorite, removeFavoriteFromStore } = useFavorite();

  const fetchTree = useCallback(async () => {
    if (!workspaceSlug || !projectId) return;
    setIsLoading(true);
    setError(null);
    try {
      const [list, summary] = await Promise.all([
        pageService.fetchAll(workspaceSlug, projectId),
        pageService.fetchSummary(workspaceSlug, projectId).catch(() => null),
      ]);
      setNodes(Array.isArray(list) ? list : []);
      if (summary) {
        setArchivedCount(summary.archived_pages ?? 0);
      }
    } catch (err: any) {
      setError(translatePageError(tRef.current, err, tRef.current("project_page.toasts.load_tree_failed")));
    } finally {
      setIsLoading(false);
    }
  }, [workspaceSlug, projectId]);

  useEffect(() => {
    void fetchTree();
  }, [fetchTree]);

  const publicTree = useMemo(() => buildTree(nodes, EPageAccess.PUBLIC), [nodes]);
  const privateTree = useMemo(() => buildTree(nodes, EPageAccess.PRIVATE), [nodes]);

  const publicDocCount = useMemo(
    () => nodes.filter((n) => (n.access ?? 0) === EPageAccess.PUBLIC && !n.is_folder).length,
    [nodes]
  );
  const privateDocCount = useMemo(
    () => nodes.filter((n) => (n.access ?? 0) === EPageAccess.PRIVATE && !n.is_folder).length,
    [nodes]
  );

  const getNodeById = useCallback(
    (id?: string | null) => {
      if (!id) return undefined;
      return nodes.find((n) => n.id === id);
    },
    [nodes]
  );

  const updateLocalTitle = useCallback((pageId: string, name: string) => {
    setNodes((prev) => prev.map((n) => (n.id === pageId ? { ...n, name } : n)));
  }, []);

  const createDocument = useCallback(
    async (params?: {
      parent?: string | null;
      access?: EPageAccess;
      name?: string;
      description_html?: string;
      silent?: boolean;
    }): Promise<TPage | null> => {
      if (!workspaceSlug || !projectId) return null;
      try {
        const created = await pageService.create(workspaceSlug, projectId, {
          name: params?.name ?? "",
          parent: params?.parent ?? null,
          access: params?.access ?? EPageAccess.PUBLIC,
          is_folder: false,
          ...(params?.description_html ? { description_html: params.description_html } : {}),
        });
        setNodes((prev) => [...prev, created]);
        return created;
      } catch (err: any) {
        if (!params?.silent) {
          setToast({
            type: TOAST_TYPE.ERROR,
            title: tRef.current("project_page.toasts.create_failed"),
            message: translatePageError(tRef.current, err, "请检查当前项目权限后重试"),
          });
        }
        return null;
      }
    },
    [workspaceSlug, projectId]
  );

  const createFolder = useCallback(
    async (params: { parent?: string | null; access: EPageAccess; name: string }): Promise<TPage | null> => {
      if (!workspaceSlug || !projectId) return null;
      try {
        const created = await pageService.create(workspaceSlug, projectId, {
          name: params.name.trim(),
          parent: params.parent ?? null,
          access: params.access,
          is_folder: true,
        });
        setNodes((prev) => [...prev, created]);
        setToast({ type: TOAST_TYPE.SUCCESS, title: `已新建文件夹「${params.name.trim()}」` });
        return created;
      } catch (err: any) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: "新建文件夹失败",
          message: translatePageError(tRef.current, err, "请稍后重试"),
        });
        return null;
      }
    },
    [workspaceSlug, projectId]
  );

  const renameNode = useCallback(
    async (pageId: string, name: string): Promise<boolean> => {
      if (!workspaceSlug || !projectId) return false;
      const trimmed = name.trim();
      try {
        const updated = await pageService.update(workspaceSlug, projectId, pageId, { name: trimmed });
        setNodes((prev) => prev.map((n) => (n.id === pageId ? { ...n, ...updated, name: trimmed } : n)));
        return true;
      } catch (err: any) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: "重命名失败",
          message: translatePageError(tRef.current, err, "请稍后重试"),
        });
        return false;
      }
    },
    [workspaceSlug, projectId]
  );

  const moveTreeNode = useCallback(
    async (pageId: string, targetParentId: string | null, sortOrder: number): Promise<boolean> => {
      if (!workspaceSlug || !projectId) return false;
      let snapshot: TPage[] = [];
      setNodes((prev) => {
        snapshot = prev;
        return prev.map((n) =>
          n.id === pageId ? { ...n, parent: targetParentId, sort_order: sortOrder } : n
        );
      });

      try {
        const updated = await pageService.moveNode(workspaceSlug, projectId, pageId, {
          parent: targetParentId,
          sort_order: sortOrder,
        });
        setNodes((prev) => prev.map((n) => (n.id === pageId ? { ...n, ...updated } : n)));
        // 松手即存，成功不弹打扰提示
        return true;
      } catch (err: any) {
        setNodes(snapshot);
        setToast({
          type: TOAST_TYPE.ERROR,
          title: "调整目录顺序失败",
          message: translatePageError(tRef.current, err, "已回滚至原位置"),
        });
        return false;
      }
    },
    [workspaceSlug, projectId]
  );

  const toggleLock = useCallback(
    async (pageId: string, nextLocked: boolean): Promise<boolean> => {
      if (!workspaceSlug || !projectId) return false;
      try {
        if (nextLocked) {
          await pageService.lock(workspaceSlug, projectId, pageId);
        } else {
          await pageService.unlock(workspaceSlug, projectId, pageId);
        }
        setNodes((prev) => prev.map((n) => (n.id === pageId ? { ...n, is_locked: nextLocked } : n)));
        setToast({
          type: TOAST_TYPE.SUCCESS,
          title: nextLocked ? tRef.current("project_page.toasts.locked") : tRef.current("project_page.toasts.unlocked"),
        });
        return true;
      } catch (err: any) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: nextLocked
            ? tRef.current("project_page.toasts.lock_failed")
            : tRef.current("project_page.toasts.unlock_failed"),
          message: translatePageError(tRef.current, err, "请稍后重试"),
        });
        return false;
      }
    },
    [workspaceSlug, projectId]
  );

  const changeAccess = useCallback(
    async (pageId: string, nextAccess: EPageAccess): Promise<boolean> => {
      if (!workspaceSlug || !projectId) return false;
      try {
        const res = await pageService.updateAccess(workspaceSlug, projectId, pageId, { access: nextAccess });
        const affectedSet = new Set(res?.affected_ids ?? [pageId, ...collectDescendantIds(nodes, pageId)]);
        setNodes((prev) =>
          prev.map((n) => {
            if (!n.id || !affectedSet.has(n.id)) return n;
            return {
              ...n,
              access: nextAccess,
              parent: n.id === pageId ? null : n.parent,
            };
          })
        );
        setToast({
          type: TOAST_TYPE.SUCCESS,
          title:
            nextAccess === EPageAccess.PUBLIC
              ? tRef.current("project_page.toasts.moved_public")
              : tRef.current("project_page.toasts.moved_private"),
        });
        return true;
      } catch (err: any) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: "变更可见范围失败",
          message: translatePageError(tRef.current, err, "仅创建人或项目管理员可变更可见范围"),
        });
        return false;
      }
    },
    [workspaceSlug, projectId, nodes]
  );

  const duplicateDocument = useCallback(
    async (pageId: string): Promise<TPage | null> => {
      if (!workspaceSlug || !projectId) return null;
      try {
        const duplicated = await pageService.duplicate(workspaceSlug, projectId, pageId);
        setNodes((prev) => [...prev, duplicated]);
        setToast({ type: TOAST_TYPE.SUCCESS, title: tRef.current("project_page.toasts.duplicated") });
        return duplicated;
      } catch (err: any) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: tRef.current("project_page.toasts.duplicate_failed"),
          message: translatePageError(tRef.current, err, "请稍后重试"),
        });
        return null;
      }
    },
    [workspaceSlug, projectId]
  );

  const archiveNode = useCallback(
    async (pageId: string): Promise<string[]> => {
      if (!workspaceSlug || !projectId) return [];
      try {
        const res = await pageService.archive(workspaceSlug, projectId, pageId);
        const affected = res?.affected_ids ?? [pageId, ...collectDescendantIds(nodes, pageId)];
        const affectedSet = new Set(affected);
        setNodes((prev) => prev.filter((n) => !n.id || !affectedSet.has(n.id)));
        setArchivedCount((c) => c + affected.length);
        void pageService
          .fetchSummary(workspaceSlug, projectId)
          .then((summary) => {
            if (summary && typeof summary.archived_pages === "number") {
              setArchivedCount(summary.archived_pages);
            }
          })
          .catch(() => {});
        affected.forEach((id) => removeFavoriteFromStore(id));
        setToast({
          type: TOAST_TYPE.SUCCESS,
          title: affected.length > 1 ? `已将该项及其下 ${affected.length - 1} 个子项移入回收站` : "已移入回收站",
        });
        return affected;
      } catch (err: any) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: "删除失败",
          message: translatePageError(tRef.current, err, "请先解锁后再删除"),
        });
        return [];
      }
    },
    [workspaceSlug, projectId, nodes, removeFavoriteFromStore]
  );

  const restoreArchivedNode = useCallback(
    async (pageId: string): Promise<boolean> => {
      if (!workspaceSlug || !projectId) return false;
      try {
        await pageService.restore(workspaceSlug, projectId, pageId);
        await fetchTree();
        setToast({ type: TOAST_TYPE.SUCCESS, title: "已从回收站恢复至目录" });
        return true;
      } catch (err: any) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: "恢复失败",
          message: translatePageError(tRef.current, err, "请稍后重试"),
        });
        return false;
      }
    },
    [workspaceSlug, projectId, fetchTree]
  );

  const deleteArchivedNodePermanently = useCallback(
    async (pageId: string): Promise<boolean> => {
      if (!workspaceSlug || !projectId) return false;
      try {
        await pageService.remove(workspaceSlug, projectId, pageId);
        setArchivedCount((c) => Math.max(0, c - 1));
        setToast({ type: TOAST_TYPE.SUCCESS, title: "已彻底删除" });
        return true;
      } catch (err: any) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: "彻底删除失败",
          message: translatePageError(tRef.current, err, "请稍后重试"),
        });
        return false;
      }
    },
    [workspaceSlug, projectId]
  );

  const toggleFavorite = useCallback(
    async (page: TPage): Promise<boolean> => {
      if (!workspaceSlug || !projectId || !page.id || page.is_folder) return false;
      const nextFav = !page.is_favorite;
      setNodes((prev) => prev.map((n) => (n.id === page.id ? { ...n, is_favorite: nextFav } : n)));
      try {
        if (nextFav) {
          await addFavorite(workspaceSlug, {
            entity_type: "page",
            entity_identifier: page.id,
            project_id: projectId,
            entity_data: { name: page.name || tRef.current("project_page.untitled") },
          });
        } else {
          await pageService.removeFromFavorites(workspaceSlug, projectId, page.id);
          removeFavoriteFromStore(page.id);
        }
        setToast({
          type: TOAST_TYPE.SUCCESS,
          title: nextFav ? "已添加至收藏夹" : "已取消收藏",
        });
        return true;
      } catch {
        setNodes((prev) => prev.map((n) => (n.id === page.id ? { ...n, is_favorite: !nextFav } : n)));
        setToast({ type: TOAST_TYPE.ERROR, title: "更新收藏状态失败" });
        return false;
      }
    },
    [workspaceSlug, projectId, addFavorite, removeFavoriteFromStore]
  );

  const updateViewProps = useCallback(
    async (pageId: string, fullWidth: boolean) => {
      if (!workspaceSlug || !projectId) return;
      setNodes((prev) =>
        prev.map((n) =>
          n.id === pageId ? { ...n, view_props: { ...(n.view_props ?? {}), full_width: fullWidth } } : n
        )
      );
      try {
        await pageService.update(workspaceSlug, projectId, pageId, {
          view_props: { full_width: fullWidth },
        });
      } catch {
        // 视图宽度偏好保存失败不阻断阅读
      }
    },
    [workspaceSlug, projectId]
  );

  const appendNode = useCallback((page: TPage) => {
    if (!page?.id) return;
    setNodes((prev) => (prev.some((n) => n.id === page.id) ? prev : [...prev, page]));
  }, []);

  return {
    nodes,
    publicTree,
    privateTree,
    publicDocCount,
    privateDocCount,
    archivedCount,
    isLoading,
    error,
    fetchTree,
    getNodeById,
    appendNode,
    updateLocalTitle,
    createDocument,
    createFolder,
    renameNode,
    moveTreeNode,
    toggleLock,
    changeAccess,
    duplicateDocument,
    archiveNode,
    restoreArchivedNode,
    deleteArchivedNodePermanently,
    toggleFavorite,
    updateViewProps,
  };
};
