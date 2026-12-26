"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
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
  onChange: (moduleId: string | null) => Promise<void> | void;
  onClose?: () => void;
};

/**
 * 用例库列表「所属模块」列的原地切换器：
 * - 只读 / 产品集引用库时退化为纯文本展示；
 * - 可编辑时点击弹出带搜索的目录树，点选目标目录或「未归类」立刻保存。
 */
export function RepositoryModuleInlineSelect({ modules, value, pathMap, disabled = false, onChange, onClose }: TProps) {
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

  if (disabled) {
    if (!path) return <span className="text-placeholder">—</span>;
    return (
      <span
        className="inline-block max-w-full truncate rounded-sm bg-layer-1 px-1.5 py-0.5 align-middle text-12 text-secondary"
        title={path}
      >
        {path}
      </span>
    );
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
        title={path ? `${path}（点击切换目录）` : "点击选择所属目录"}
        className={cn(
          "group/mod inline-flex max-w-full cursor-pointer items-center gap-1 rounded-sm px-1.5 py-0.5 text-left align-middle text-12 transition-colors",
          path
            ? "bg-layer-1 text-secondary hover:bg-layer-1-hover hover:text-primary"
            : "text-placeholder hover:bg-layer-1 hover:text-secondary",
          open && "bg-accent-subtle text-accent-primary",
          saving && "cursor-wait opacity-60"
        )}
      >
        <span className="min-w-0 truncate">{path ?? UNASSIGNED_MODULE_LABEL}</span>
        <ChevronDown className="size-3 shrink-0 opacity-60 transition-opacity group-hover/mod:opacity-100" />
      </button>
    </Popover>
  );
}
