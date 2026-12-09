"use client";

import { Folder } from "lucide-react";
import type { TModuleTreeNode } from "./types";

/** 「未归类」节点的默认 key，同时也是列表 / 筛选接口里 module_id 的取值（后端 UNASSIGNED_MODULE_ID） */
export const UNASSIGNED_MODULE_KEY = "none";
export const UNASSIGNED_MODULE_LABEL = "未归类";

/** 虚线文件夹：和真实模块的实线文件夹区分开，树节点与筛选选项共用 */
export const UnassignedModuleIcon = ({ className = "size-3.5" }: { className?: string }) => (
  <Folder className={className} strokeDasharray="3.2 2.6" />
);

/**
 * 在模块列表最前面（紧跟树头「全部」）放「未归类」虚拟节点（module 为空的条目）。
 * 只要有未归类的数据就出现，一个模块都没有时也出现；计数为 0 时不出现。
 * keepWhenEmpty（通常传「当前正选中它」）时保留，免得选中项凭空消失。
 */
export const prependUnassignedNode = (
  nodes: TModuleTreeNode[],
  count: number | undefined,
  options: { key?: string; keepWhenEmpty?: boolean } = {}
): TModuleTreeNode[] => {
  const key = options.key ?? UNASSIGNED_MODULE_KEY;
  if (!options.keepWhenEmpty && !count) return nodes;
  return [
    {
      key,
      label: UNASSIGNED_MODULE_LABEL,
      count: count ?? 0,
      icon: <UnassignedModuleIcon />,
      muted: true,
      virtual: true,
    },
    ...nodes,
  ];
};
