import type { TFolderTreeNode } from "@/services/asset-explorer.service";

export const FILESTORE_DRAG_MIME = "application/x-filestore-items";

export const getFolderDisplayName = (folder: { name?: string | null; is_root?: boolean } | null | undefined): string => {
  if (!folder) return "全部文件";
  if (folder.is_root || folder.name === "filestore") return "全部文件";
  return folder.name || "未命名文件夹";
};

export const findFolderNode = (root: TFolderTreeNode | null, targetId: number): TFolderTreeNode | null => {
  if (!root) return null;
  if (root.id === targetId) return root;
  for (const child of root.children ?? []) {
    const found = findFolderNode(child, targetId);
    if (found) return found;
  }
  return null;
};

export const collectSubtreeFolderIds = (node: TFolderTreeNode | null, out = new Set<number>()): Set<number> => {
  if (!node) return out;
  out.add(node.id);
  for (const child of node.children ?? []) {
    collectSubtreeFolderIds(child, out);
  }
  return out;
};

export const collectDisabledMoveTargets = (root: TFolderTreeNode | null, sourceFolderIds: number[]): Set<number> => {
  const disabled = new Set<number>();
  if (!root || !sourceFolderIds.length) return disabled;
  for (const fid of sourceFolderIds) {
    const node = findFolderNode(root, fid);
    if (node) collectSubtreeFolderIds(node, disabled);
    else disabled.add(fid);
  }
  return disabled;
};

export const getAncestorFolderIds = (root: TFolderTreeNode | null, targetId: number): number[] => {
  if (!root) return [];
  const path: number[] = [];
  const dfs = (node: TFolderTreeNode): boolean => {
    path.push(node.id);
    if (node.id === targetId) return true;
    for (const child of node.children ?? []) {
      if (dfs(child)) return true;
    }
    path.pop();
    return false;
  };
  return dfs(root) ? path : [];
};

export const folderNodeMatchesQuery = (node: TFolderTreeNode, queryLower: string): boolean => {
  if (getFolderDisplayName(node).toLowerCase().includes(queryLower)) return true;
  return (node.children ?? []).some((child) => folderNodeMatchesQuery(child, queryLower));
};
