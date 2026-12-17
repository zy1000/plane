import type { TDevModeCustomerRequirementModuleNode } from "@plane/types";
import type { TModuleTreeNode } from "@/components/qa/module-tree/types";

export type TAnnotatedCustomerModuleNode = TDevModeCustomerRequirementModuleNode & {
  depth: number;
  parentPath: string;
  fullPath: string;
  descendantCount: number;
  children: TAnnotatedCustomerModuleNode[];
};

export type TVisibleCustomerModuleRow = {
  node: TAnnotatedCustomerModuleNode;
  isExpanded: boolean;
};

/** 为模块树补充深度、上级路径、完整路径、后代总数及 id 索引 */
export function annotateCustomerModuleTree(roots: TDevModeCustomerRequirementModuleNode[]) {
  const byId = new Map<string, TAnnotatedCustomerModuleNode>();

  const walk = (nodes: TDevModeCustomerRequirementModuleNode[], depth: number, ancestors: string[]) =>
    nodes.map((item) => {
      const parentPath = ancestors.join(" / ");
      const nextAncestors = [...ancestors, item.name];
      const children = walk(item.children ?? [], depth + 1, nextAncestors);
      const descendantCount = children.reduce((sum, child) => sum + 1 + child.descendantCount, 0);
      const annotated: TAnnotatedCustomerModuleNode = {
        ...item,
        depth,
        parentPath,
        fullPath: nextAncestors.join(" / "),
        descendantCount,
        children,
      };
      byId.set(annotated.id, annotated);
      return annotated;
    });

  const annotatedRoots = walk(roots, 0, []);
  return { roots: annotatedRoots, byId };
}

/** 按展开状态或搜索关键字把模块树拉平为表格可见行（搜索命中子节点时自动展开并携带父链） */
export function flattenVisibleCustomerModules(
  roots: TAnnotatedCustomerModuleNode[],
  expandedIds: Set<string>,
  query: string
): TVisibleCustomerModuleRow[] {
  const keyword = query.trim().toLowerCase();

  if (keyword) {
    const includeIds = new Set<string>();
    const scan = (node: TAnnotatedCustomerModuleNode, ancestorIds: string[]) => {
      if (node.name.toLowerCase().includes(keyword)) {
        includeIds.add(node.id);
        ancestorIds.forEach((id) => includeIds.add(id));
      }
      node.children.forEach((child) => scan(child, [...ancestorIds, node.id]));
    };
    roots.forEach((root) => scan(root, []));

    const rows: TVisibleCustomerModuleRow[] = [];
    const collect = (nodes: TAnnotatedCustomerModuleNode[]) => {
      for (const node of nodes) {
        if (!includeIds.has(node.id)) continue;
        rows.push({ node, isExpanded: true });
        collect(node.children);
      }
    };
    collect(roots);
    return rows;
  }

  const rows: TVisibleCustomerModuleRow[] = [];
  const walk = (nodes: TAnnotatedCustomerModuleNode[]) => {
    for (const node of nodes) {
      const isExpanded = expandedIds.has(node.id);
      rows.push({ node, isExpanded });
      if (isExpanded && node.children.length > 0) {
        walk(node.children);
      }
    }
  };
  walk(roots);
  return rows;
}

/** 取节点自身及所有子孙的 id 集合（换父与拖拽时用于防环） */
export function collectDescendantIds(byId: Map<string, TAnnotatedCustomerModuleNode>, rootId: string): Set<string> {
  const result = new Set<string>([rootId]);
  const stack = [rootId];
  while (stack.length > 0) {
    const current = byId.get(stack.pop() as string);
    if (!current) continue;
    for (const child of current.children) {
      if (!result.has(child.id)) {
        result.add(child.id);
        stack.push(child.id);
      }
    }
  }
  return result;
}

const LEVEL_LABELS = ["一级", "二级", "三级", "四级", "五级", "六级", "七级", "八级", "九级", "十级"];

export function formatModuleLevel(depth: number): string {
  return LEVEL_LABELS[depth] ?? `${depth + 1}级`;
}

export function summarizeModuleLevels(byId: Map<string, TAnnotatedCustomerModuleNode>) {
  let lv1 = 0;
  let lv2 = 0;
  let lv3Plus = 0;
  for (const node of byId.values()) {
    if (node.depth === 0) lv1 += 1;
    else if (node.depth === 1) lv2 += 1;
    else lv3Plus += 1;
  }
  return { total: byId.size, lv1, lv2, lv3Plus };
}

/** 转为共用批量新建弹窗 `ModuleBulkCreateModal` 所需的树节点格式 */
export function toBulkTreeNodes(nodes: TDevModeCustomerRequirementModuleNode[]): TModuleTreeNode[] {
  return nodes.map((node) => ({
    key: node.id,
    label: node.name,
    children: toBulkTreeNodes(node.children ?? []),
  }));
}
