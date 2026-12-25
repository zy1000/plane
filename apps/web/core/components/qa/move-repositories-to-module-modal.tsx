"use client";

import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { message } from "antd";
import { AppModal as Modal } from "@/components/common/app-modal";
import { Button } from "@plane/propel/button";
import {
  ModuleTree,
  UNASSIGNED_MODULE_KEY,
  UNASSIGNED_MODULE_LABEL,
  UnassignedModuleIcon,
  collectBranchKeys,
  type TModuleTreeNode,
} from "@/components/qa/module-tree";
import type { TCaseRepositoryModule } from "@/services/qa/repository.service";

const toTreeNodes = (list: TCaseRepositoryModule[]): TModuleTreeNode[] =>
  list.map((node) => ({
    key: node.id,
    label: node.name,
    children: toTreeNodes(node.children ?? []),
  }));

type TProps = {
  open: boolean;
  modules: TCaseRepositoryModule[];
  selectedCount: number;
  onCancel: () => void;
  onConfirm: (targetModuleId: string | null) => Promise<void>;
};

/**
 * 批量将选中的用例库移动到目标目录（选「未归类」等于移出目录）。
 */
export function MoveRepositoriesToModuleModal({ open, modules, selectedCount, onCancel, onConfirm }: TProps) {
  /** undefined = 尚未选择；null = 移至「未归类」 */
  const [target, setTarget] = useState<string | null | undefined>(undefined);
  const [query, setQuery] = useState("");
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const treeNodes = useMemo(() => toTreeNodes(modules), [modules]);

  useEffect(() => {
    if (!open) return;
    setTarget(undefined);
    setQuery("");
    setExpandedKeys(collectBranchKeys(treeNodes));
  }, [open, treeNodes]);

  const handleSubmit = async () => {
    if (target === undefined) {
      message.warning("请先选择目标目录");
      return;
    }
    setSubmitting(true);
    try {
      await onConfirm(target);
      onCancel();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      title={`移动 ${selectedCount} 个用例库到目录`}
      onCancel={() => {
        if (!submitting) onCancel();
      }}
      destroyOnHidden
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" size="lg" disabled={submitting} onClick={onCancel}>
            取消
          </Button>
          <Button variant="primary" size="lg" loading={submitting} onClick={() => void handleSubmit()}>
            确定
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-2.5 pt-1">
        <div className="flex items-center gap-2 rounded-md border border-subtle bg-surface-1 px-2.5 py-1.5 focus-within:border-accent-strong">
          <Search className="size-3.5 shrink-0 text-placeholder" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索目录名称"
            className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
          />
        </div>
        <div className="vertical-scrollbar scrollbar-sm h-[340px] overflow-y-auto rounded-md border border-subtle p-1.5">
          <ModuleTree
            root={{
              key: UNASSIGNED_MODULE_KEY,
              label: `${UNASSIGNED_MODULE_LABEL}（移出目录）`,
              icon: <UnassignedModuleIcon />,
            }}
            nodes={treeNodes}
            selectedKey={target === undefined ? "" : (target ?? UNASSIGNED_MODULE_KEY)}
            onSelect={(key) => setTarget(key === UNASSIGNED_MODULE_KEY ? null : key)}
            expandedKeys={expandedKeys}
            onExpandedKeysChange={setExpandedKeys}
            query={query}
          />
        </div>
      </div>
    </Modal>
  );
}
