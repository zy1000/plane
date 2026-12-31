import { useState } from "react";
import { ChevronsLeft, ChevronsRight } from "lucide-react";
import type { TDataDictionaryItemLite } from "@plane/types";
import { ModuleTreeResizeHandle, useModuleTreeResize } from "@/components/qa/module-tree/module-tree-resizer";
import { cx } from "../constants";

type TProps = {
  categories: TDataDictionaryItemLite[];
  categoryCounts: Record<string, number>;
  selectedCategoryId: string;
  onSelect: (categoryId: string) => void;
};

/**
 * 客户需求列表左侧「按需求分类」分组侧边栏（对齐原型 .mod-tree 尺寸、字号与选中态）。
 */
export function CustomerCategorySidebar({
  categories,
  categoryCounts,
  selectedCategoryId,
  onSelect,
}: TProps) {
  const [collapsed, setCollapsed] = useState(false);
  const { width, startResize } = useModuleTreeResize({
    storageKey: "customer_category_tree_width",
    defaultWidth: 204,
  });

  const totalCount = categoryCounts.all ?? 0;
  const unassignedCount = categoryCounts.__unassigned__ ?? 0;

  const items: { id: string; label: string; count: number }[] = [
    { id: "all", label: "全部客户需求", count: totalCount },
    ...categories.map((cat) => ({
      id: cat.id,
      label: cat.label,
      count: categoryCounts[cat.id] ?? 0,
    })),
    ...(unassignedCount > 0 || selectedCategoryId === "__unassigned__"
      ? [{ id: "__unassigned__", label: "未分类", count: unassignedCount }]
      : []),
  ];

  const activeLabel = items.find((it) => it.id === selectedCategoryId)?.label ?? "全部客户需求";

  if (collapsed) {
    return (
      <aside className="flex w-9 shrink-0 flex-col items-center border-r border-[rgba(15,23,42,0.11)] bg-surface-1 py-2.5 select-none dark:border-subtle">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          title="展开需求分类"
          className="grid size-6 place-items-center rounded-[5px] text-[#64748b] transition-colors hover:bg-layer-1 hover:text-primary"
        >
          <ChevronsRight className="size-3.5" />
        </button>
        <span className="mt-3 text-12 font-medium tracking-widest text-[#64748b] [writing-mode:vertical-rl]">
          {activeLabel}
        </span>
      </aside>
    );
  }

  return (
    <aside
      style={{ width }}
      className="relative flex shrink-0 flex-col border-r border-[rgba(15,23,42,0.11)] bg-surface-1 select-none dark:border-subtle"
    >
      <div className="flex h-[44px] shrink-0 items-center justify-between border-b border-[rgba(15,23,42,0.065)] px-3 dark:border-subtle-1">
        <span className="text-12 font-semibold text-[#334155] dark:text-secondary">需求分类</span>
        <button
          type="button"
          onClick={() => setCollapsed(true)}
          title="收起分类树"
          className="grid size-6 place-items-center rounded-[5px] text-[#64748b] transition-colors hover:bg-layer-1 hover:text-primary"
        >
          <ChevronsLeft className="size-3.5" />
        </button>
      </div>

      <div className="vertical-scrollbar scrollbar-sm flex flex-1 flex-col gap-[2px] overflow-y-auto p-2">
        {items.map((item) => {
          const isActive = selectedCategoryId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              className={cx(
                "flex w-full items-center justify-between gap-2 rounded-[7px] px-[9px] py-[7px] text-left text-12 transition-colors",
                isActive
                  ? "bg-[#eaf4fc] font-semibold text-[#0062a8] dark:bg-accent-subtle dark:text-accent-primary"
                  : "text-[#334155] hover:bg-[#f3f7fc] hover:text-[#0f172a] dark:text-secondary dark:hover:bg-layer-1"
              )}
            >
              <span className="truncate">{item.label}</span>
              <span
                className={cx(
                  "shrink-0 text-11 tabular-nums",
                  isActive ? "font-semibold text-[#0062a8] dark:text-accent-primary" : "text-[#94a3b8]"
                )}
              >
                {item.count}
              </span>
            </button>
          );
        })}
      </div>

      <ModuleTreeResizeHandle onMouseDown={startResize} />
    </aside>
  );
}
