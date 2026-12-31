import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { FilterHeader, FilterOption, FiltersDropdown } from "@/components/issues/issue-layouts/filters";
import type { TCustomerRequirementLeftGroupBy } from "@/types/customer-requirement";
import { cx } from "../constants";

export type TCustomerTableColumnDef = {
  id: string;
  label: string;
  locked?: boolean;
};

export const CUSTOMER_TABLE_COLUMNS: TCustomerTableColumnDef[] = [
  { id: "code", label: "编号", locked: true },
  { id: "title", label: "标题", locked: true },
  { id: "module", label: "所属模块" },
  { id: "category", label: "需求分类" },
  { id: "source", label: "来源" },
  { id: "lifecycle", label: "生命周期" },
  { id: "consensus", label: "需求分析" },
  { id: "acceptance", label: "验收标准" },
  { id: "implementation", label: "实现进度" },
  { id: "approval", label: "审批状态" },
  { id: "priority", label: "优先级" },
  { id: "assignee", label: "负责人" },
  { id: "target_date", label: "期望完成日期" },
  { id: "clarifications", label: "需求澄清" },
  { id: "actions", label: "操作", locked: true },
];

type TProps = {
  leftGroupBy: TCustomerRequirementLeftGroupBy;
  onChangeLeftGroupBy: (next: TCustomerRequirementLeftGroupBy) => void;
  showSummaryCards: boolean;
  onToggleSummaryCards: () => void;
  hiddenColumns: string[];
  onToggleColumn: (colId: string) => void;
};

/**
 * 客户需求工具栏「显示」下拉菜单：
 * 1. 左侧树分组维度切换（按模块 / 按需求分类）
 * 2. 顶部汇总统计卡片显隐开关
 * 3. 列表表格显示属性列显隐开关
 */
export function CustomerDisplayDropdown({
  leftGroupBy,
  onChangeLeftGroupBy,
  showSummaryCards,
  onToggleSummaryCards,
  hiddenColumns,
  onToggleColumn,
}: TProps) {
  const [groupOpen, setGroupOpen] = useState(true);
  const [layoutOpen, setLayoutOpen] = useState(true);
  const [colsOpen, setColsOpen] = useState(true);

  const visibleUnlockedCount = CUSTOMER_TABLE_COLUMNS.filter(
    (c) => !c.locked && !hiddenColumns.includes(c.id)
  ).length;

  return (
    <FiltersDropdown
      title="显示"
      placement="bottom-end"
      menuButton={
        <span className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-subtle bg-surface-1 px-2.5 text-13 font-medium whitespace-nowrap text-secondary transition-colors hover:border-strong hover:bg-layer-1-hover hover:text-primary">
          <span>显示</span>
          <ChevronDown className="size-3.5 text-placeholder" />
        </span>
      }
    >
      <div className="vertical-scrollbar scrollbar-sm h-full w-full divide-y divide-subtle-1 overflow-y-auto px-2.5">
        {/* 1. 左侧树分组维度 */}
        <div className="py-2">
          <FilterHeader
            title="左侧分组"
            isPreviewEnabled={groupOpen}
            handleIsPreviewEnabled={() => setGroupOpen((v) => !v)}
          />
          {groupOpen && (
            <div className="mt-1 flex flex-col gap-0.5">
              <FilterOption
                isChecked={leftGroupBy === "module"}
                onClick={() => onChangeLeftGroupBy("module")}
                title="按模块（保留模块树）"
                multiple={false}
              />
              <FilterOption
                isChecked={leftGroupBy === "category"}
                onClick={() => onChangeLeftGroupBy("category")}
                title="按需求分类"
                multiple={false}
              />
            </div>
          )}
        </div>

        {/* 2. 汇总统计卡显隐 */}
        <div className="py-2">
          <FilterHeader
            title="页面区块"
            isPreviewEnabled={layoutOpen}
            handleIsPreviewEnabled={() => setLayoutOpen((v) => !v)}
          />
          {layoutOpen && (
            <div className="mt-1 flex flex-col gap-0.5">
              <FilterOption
                isChecked={showSummaryCards}
                onClick={onToggleSummaryCards}
                title="显示汇总统计卡片"
                multiple
              />
            </div>
          )}
        </div>

        {/* 3. 显示属性胶囊 */}
        <div className="py-2">
          <FilterHeader
            title="显示属性"
            isPreviewEnabled={colsOpen}
            handleIsPreviewEnabled={() => setColsOpen((v) => !v)}
          />
          {colsOpen && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {CUSTOMER_TABLE_COLUMNS.map((col) => {
                const isVisible = col.locked || !hiddenColumns.includes(col.id);
                const isDisabled = Boolean(
                  col.locked || (!col.locked && isVisible && visibleUnlockedCount <= 1)
                );
                return (
                  <button
                    key={col.id}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => !isDisabled && onToggleColumn(col.id)}
                    className={cx(
                      "rounded-md border px-2 py-0.5 text-12 font-medium transition-all",
                      isVisible
                        ? "border-accent-subtle bg-accent-subtle text-accent-primary"
                        : "border-subtle text-secondary hover:bg-layer-1",
                      isDisabled && "cursor-not-allowed opacity-55"
                    )}
                  >
                    {col.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </FiltersDropdown>
  );
}
