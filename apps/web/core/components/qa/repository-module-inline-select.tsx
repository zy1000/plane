"use client";

import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Popover } from "antd";
import { cn } from "@plane/utils";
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
  modules: TCaseRepositoryModule[];
  value: string | null;
  pathMap: Map<string, string>;
  disabled?: boolean;
  isEditing?: boolean;
  onChange: (moduleId: string | null) => Promise<void> | void;
  onClose?: () => void;
};

/**
 * 用例库列表「所属模块」列的原地切换器：
 * - 常态与只读态统一以无底色纯文本展示目录路径，未归类展示占位符「—」；
 * - 配合外层 HoverEditableCell 点击右侧编辑图标后弹出带搜索的目录树，点选目标目录或「未归类」立刻保存。
 */
export function RepositoryModuleInlineSelect({
  modules,
  value,
  pathMap,
  disabled = false,
  isEditing,
  onChange,
  onClose,
}: TProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);

  const treeNodes = useMemo(() => toTreeNodes(modules), [modules]);
  const path = value ? pathMap.get(value) : undefined;

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setExpandedKeys(collectBranchKeys(treeNodes));
  }, [open, treeNodes]);

  useEffect(() => {
    if (isEditing === false && open) {
      setOpen(false);
    }
  }, [isEditing, open]);

  const displayContent = path ? (
    <span className="block min-w-0 truncate text-13 text-secondary" title={path}>
      {path}
    </span>
  ) : (
    <span className="text-placeholder">—</span>
  );

  if (disabled) {
    return displayContent;
  }

  const handleSelect = async (key: string) => {
    const nextModuleId = key === UNASSIGNED_MODULE_KEY ? null : key;
    setOpen(false);
    onClose?.();
    if ((value ?? null) === nextModuleId) return;
    setSaving(true);
    try {
      await onChange(nextModuleId);
    } finally {
      setSaving(false);
    }
  };

  const content = (
    <div className="w-[260px]" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-1.5 border-b border-subtle pb-2">
        <Search className="size-3.5 shrink-0 text-placeholder" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索目录名称"
          className="h-6 min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
        />
      </div>
      <div className="vertical-scrollbar scrollbar-sm mt-1.5 max-h-[260px] overflow-y-auto">
        <ModuleTree
          root={{
            key: UNASSIGNED_MODULE_KEY,
            label: UNASSIGNED_MODULE_LABEL,
            icon: <UnassignedModuleIcon />,
          }}
          nodes={treeNodes}
          selectedKey={value ?? UNASSIGNED_MODULE_KEY}
          onSelect={(key) => void handleSelect(key)}
          expandedKeys={expandedKeys}
          onExpandedKeysChange={setExpandedKeys}
          query={query}
        />
      </div>
    </div>
  );

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!saving) {
          setOpen(next);
          if (!next) onClose?.();
        }
      }}
      trigger="click"
      placement="bottomLeft"
      arrow={false}
      destroyOnHidden
      styles={{ body: { padding: "10px 10px 8px" } }}
      content={content}
    >
      <button
        type="button"
        disabled={saving}
        onClick={(e) => e.stopPropagation()}
        className={cn(
          "flex h-full w-full min-w-0 cursor-pointer items-center bg-transparent p-0 text-left",
          saving && "cursor-wait opacity-60"
        )}
      >
        {displayContent}
      </button>
    </Popover>
  );
}
