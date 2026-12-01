import { useEffect, useMemo, useState } from "react";
import type { TRequirementModule } from "@plane/types";
import { MODULE_TREE_ROOT_KEY, ModuleTree, collectBranchKeys, type TModuleTreeNode } from "@/components/qa/module-tree";
import { CustomerRequirementDialog } from "./modal-parts";

const toTreeNodes = (list: TRequirementModule[]): TModuleTreeNode[] =>
  list.map((node) => ({ key: node.id, label: node.name, children: toTreeNodes(node.children ?? []) }));

/**
 * 批量设置模块：在一棵模块树里选一个，把勾选的需求都归过去。
 * 第一行「未归类」可选，等于不挂模块。
 */
export const CustomerRequirementSetModuleModal = ({
  isOpen,
  count,
  modules,
  isSubmitting,
  error,
  onClose,
  onSubmit,
}: {
  isOpen: boolean;
  /** 已勾选的需求数 */
  count: number;
  modules: TRequirementModule[];
  isSubmitting: boolean;
  error?: string | null;
  onClose: () => void;
  /** null = 设为未归类 */
  onSubmit: (moduleId: string | null) => void;
}) => {
  /** undefined = 还没选；null = 选了「未归类」 */
  const [target, setTarget] = useState<string | null | undefined>(undefined);
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);
  const treeNodes = useMemo(() => toTreeNodes(modules), [modules]);

  // 每次打开清掉上次的选择，并全部展开
  useEffect(() => {
    if (!isOpen) return;
    setTarget(undefined);
    setExpandedKeys(collectBranchKeys(treeNodes));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  return (
    <CustomerRequirementDialog
      isOpen={isOpen}
      title="设置模块"
      isSubmitting={isSubmitting}
      canSubmit={target !== undefined}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        if (target !== undefined) onSubmit(target);
      }}
      bodyClassName="gap-3.5"
    >
      <p className="text-14 text-secondary">已选择 {count} 条需求</p>
      <div className="h-[320px] overflow-y-auto rounded-[10px] border border-subtle p-1.5">
        <ModuleTree
          root={{ label: "未归类" }}
          nodes={treeNodes}
          selectedKey={target === undefined ? "" : (target ?? MODULE_TREE_ROOT_KEY)}
          onSelect={(key) => setTarget(key === MODULE_TREE_ROOT_KEY ? null : key)}
          expandedKeys={expandedKeys}
          onExpandedKeysChange={setExpandedKeys}
        />
      </div>
    </CustomerRequirementDialog>
  );
};
