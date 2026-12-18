"use client";

import { CaseRepositoryIcon } from "./case-repository-icon";
import type { TModuleTreeNode } from "./types";
import { UNASSIGNED_MODULE_LABEL, UnassignedModuleIcon } from "./unassigned-node";

/**
 * 把后端「root → 用例库 → 全部模块 → 模块 → 子模块」的树转成模块树节点（计划详情页 / 评审详情页共用）。
 * 根节点由树的固定首行承担，这里只返回用例库这一级起的节点；
 * 「全部模块」（repository_modules_all）这一层被拍平，子模块直接挂在用例库下；
 * 用例库下的「未归类」（repository_unassigned）后端排在「全部模块」前面，拍平后就是用例库下第一行，转成虚拟节点。
 */
export const buildRepositoryModuleNodes = (tree: any, getKey: (node: any) => string): TModuleTreeNode[] => {
  if (!tree) return [];
  const build = (node: any): TModuleTreeNode => {
    const kind = String(node?.kind || "");
    const children: any[] = Array.isArray(node?.children) ? node.children : [];
    const visibleChildren = children.flatMap((child) =>
      String(child?.kind || "") === "repository_modules_all"
        ? Array.isArray(child?.children)
          ? child.children
          : []
        : [child]
    );
    const isRepository = kind === "repository";
    if (kind === "repository_unassigned") {
      return {
        key: getKey(node),
        label: UNASSIGNED_MODULE_LABEL,
        count: typeof node?.count === "number" ? node.count : undefined,
        icon: <UnassignedModuleIcon />,
        muted: true,
        virtual: true,
      };
    }
    return {
      key: getKey(node),
      label: String(node?.name ?? "-"),
      count: typeof node?.count === "number" ? node.count : undefined,
      icon: isRepository ? <CaseRepositoryIcon /> : undefined,
      children: visibleChildren.map(build),
    };
  };
  const topLevel: any[] = Array.isArray(tree?.children) ? tree.children : [];
  return topLevel.map(build);
};

/** 按 key 找节点文字，收起成窄条时竖排显示用 */
export const findModuleTreeLabel = (nodes: TModuleTreeNode[], key: string): string | undefined => {
  for (const node of nodes) {
    if (node.key === key) return node.label;
    const found = findModuleTreeLabel(node.children ?? [], key);
    if (found) return found;
  }
  return undefined;
};
