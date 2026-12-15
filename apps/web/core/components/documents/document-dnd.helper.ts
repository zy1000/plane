import type { EPageAccess, TPage } from "@plane/types";
import { collectDescendantIds } from "@/hooks/documents";

export type TDocumentDropPosition = "top" | "bottom" | "inside";

export const DOCUMENT_DND_MIME = "application/x-plane-doc-node";

// 跨组件共享当前正在拖拽的节点 ID，解决 HTML5 DnD dragover 阶段无法读取 dataTransfer 的限制，
// 从而支持「列表页 ⇄ 左侧目录树」以及「列表页内部」的无缝双向拖拽。
let activeDraggingDocId: string | null = null;

export function setActiveDraggingDocId(id: string | null) {
  activeDraggingDocId = id;
}

export function getActiveDraggingDocId(): string | null {
  return activeDraggingDocId;
}

export function getDocumentSiblings(allNodes: TPage[], parentId: string | null, access: EPageAccess): TPage[] {
  return allNodes
    .filter((n) => (n.parent ? String(n.parent) : null) === parentId && (n.access ?? 0) === access)
    .sort((a, b) => (a.sort_order ?? 65535) - (b.sort_order ?? 65535));
}

export function canDropDocumentNode(
  allNodes: TPage[],
  canEdit: boolean,
  dragId: string | null,
  target: TPage,
  pos: TDocumentDropPosition
): boolean {
  if (!canEdit || !dragId || !target.id || dragId === target.id) return false;
  const dragNode = allNodes.find((n) => n.id === dragId);
  if (!dragNode || dragNode.is_locked) return false;

  // 公开与私有分区严格隔离
  if ((dragNode.access ?? 0) !== (target.access ?? 0)) return false;

  // 防成环：不能拖入自身后代
  const descendants = collectDescendantIds(allNodes, dragId);
  if (descendants.includes(target.id)) return false;

  // 嵌套约束：文件夹不能挂在普通文档下面
  if (dragNode.is_folder) {
    if (pos === "inside" && !target.is_folder) return false;
    if (pos !== "inside" && target.parent) {
      const targetParent = allNodes.find((n) => n.id === String(target.parent));
      if (targetParent && !targetParent.is_folder) return false;
    }
  }
  return true;
}

export function canDropDocumentIntoParent(
  allNodes: TPage[],
  canEdit: boolean,
  dragId: string | null,
  targetParentId: string | null
): boolean {
  if (!canEdit || !dragId) return false;
  const dragNode = allNodes.find((n) => n.id === dragId);
  if (!dragNode || dragNode.is_locked) return false;

  const currentParentId = dragNode.parent ? String(dragNode.parent) : null;
  if (currentParentId === targetParentId) return false;

  if (targetParentId === null) {
    return true;
  }

  const targetParent = allNodes.find((n) => n.id === targetParentId);
  if (!targetParent) return false;
  return canDropDocumentNode(allNodes, canEdit, dragId, targetParent, "inside");
}

export function computeDocumentDropMove(
  allNodes: TPage[],
  dragId: string,
  target: TPage,
  pos: TDocumentDropPosition
): { targetParentId: string | null; sortOrder: number } | null {
  if (!target.id) return null;
  const targetAccess = (target.access ?? 0) as EPageAccess;

  if (pos === "inside") {
    const children = getDocumentSiblings(allNodes, target.id, targetAccess).filter((c) => c.id !== dragId);
    const nextOrder = children.length > 0 ? (children[children.length - 1].sort_order ?? 1000) + 1000 : 1000;
    return { targetParentId: target.id, sortOrder: nextOrder };
  }

  const parentId = target.parent ? String(target.parent) : null;
  const siblings = getDocumentSiblings(allNodes, parentId, targetAccess).filter((s) => s.id !== dragId);
  const idx = siblings.findIndex((s) => s.id === target.id);
  const targetOrder = target.sort_order ?? 1000;

  let computedOrder = targetOrder;
  if (pos === "top") {
    const prev = idx > 0 ? siblings[idx - 1] : undefined;
    computedOrder = prev ? ((prev.sort_order ?? targetOrder - 1000) + targetOrder) / 2 : targetOrder - 500;
  } else {
    const next = idx >= 0 && idx < siblings.length - 1 ? siblings[idx + 1] : undefined;
    computedOrder = next ? (targetOrder + (next.sort_order ?? targetOrder + 1000)) / 2 : targetOrder + 500;
  }

  return { targetParentId: parentId, sortOrder: computedOrder };
}

export function computeAppendToParentSortOrder(
  allNodes: TPage[],
  dragId: string,
  targetParentId: string | null
): number {
  const dragNode = allNodes.find((n) => n.id === dragId);
  const access = (dragNode?.access ?? 0) as EPageAccess;
  const children = getDocumentSiblings(allNodes, targetParentId, access).filter((c) => c.id !== dragId);
  return children.length > 0 ? (children[children.length - 1].sort_order ?? 1000) + 1000 : 1000;
}
