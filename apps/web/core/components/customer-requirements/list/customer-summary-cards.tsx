import { Check, ClipboardList, MessageSquareMore, PenLine, RefreshCw } from "lucide-react";
import type { TCustomerRequirementSummaryCounts } from "@plane/types";
import type { TCustomerRequirementQuickKpi } from "@/types/customer-requirement";
import { cx } from "../constants";

type TProps = {
  counts: TCustomerRequirementSummaryCounts;
  activeKpi: TCustomerRequirementQuickKpi;
  onSelectKpi: (next: TCustomerRequirementQuickKpi) => void;
};

/**
 * 客户需求列表顶部 5 张汇总统计与快捷筛选卡（统一 Plane 12px/20px 字号与语义边框）。
 */
export function CustomerSummaryCards({ counts, activeKpi, onSelectKpi }: TProps) {
  const hasAcFailed = counts.ac_failed_items > 0;
  const incompleteCount = counts.analysis_incomplete ?? 0;
  const missingSlots = counts.analysis_missing_slots ?? 0;

  const cards: {
    key: TCustomerRequirementQuickKpi;
    label: string;
    value: number;
    sub: string;
    icon: typeof ClipboardList;
    iconClassName: string;
  }[] = [
    {
      key: "all",
      label: "全部客户需求",
      value: counts.total,
      sub: `已关闭 ${counts.closed} 条`,
      icon: ClipboardList,
      iconClassName: "bg-accent-subtle text-accent-primary",
    },
    {
      key: "analysis_incomplete",
      label: "未完成需求分析",
      value: incompleteCount,
      sub:
        incompleteCount === 0
          ? "负责人已全员完成"
          : missingSlots > 0
            ? `共 ${missingSlots} 人次待填`
            : "含未指派负责人需求",
      icon: PenLine,
      iconClassName:
        incompleteCount > 0
          ? "bg-warning-subtle text-warning-primary"
          : "bg-success-subtle text-success-primary",
    },
    {
      key: "question",
      label: "分析疑问 / 待澄清",
      value: counts.question,
      sub: "需对齐确认的需求",
      icon: MessageSquareMore,
      iconClassName: "bg-warning-subtle text-warning-primary",
    },
    {
      key: "ac_open",
      label: "验收标准未闭环",
      value: counts.ac_open,
      sub: `含 ${counts.ac_failed_items} 项未通过`,
      icon: Check,
      iconClassName: hasAcFailed
        ? "bg-danger-subtle text-danger-primary"
        : "bg-success-subtle text-success-primary",
    },
    {
      key: "review",
      label: "待评审 / 变更中",
      value: counts.review,
      sub: `变更单待审 ${counts.pending_change_orders} 单`,
      icon: RefreshCw,
      iconClassName: "bg-accent-subtle text-accent-primary",
    },
  ];

  return (
    <div className="grid shrink-0 grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      {cards.map((card) => {
        const Icon = card.icon;
        const isSelected = activeKpi === card.key && card.key !== "all";
        return (
          <button
            key={card.key}
            type="button"
            onClick={() => onSelectKpi(activeKpi === card.key ? "all" : card.key)}
            className={cx(
              "flex items-center justify-between gap-2.5 rounded-[10px] border bg-surface-1 px-3.5 py-3 text-left transition-all",
              isSelected
                ? "border-accent-strong ring-2 ring-accent-subtle"
                : "border-subtle hover:border-strong"
            )}
          >
            <div className="min-w-0">
              <div className="truncate text-12 font-medium text-tertiary">{card.label}</div>
              <div className="mt-0.5 text-20 leading-[1.2] font-semibold text-primary tabular-nums">
                {card.value}
              </div>
              <div className="mt-0.5 truncate text-12 text-placeholder">{card.sub}</div>
            </div>
            <span
              className={cx(
                "inline-flex size-8 shrink-0 items-center justify-center rounded-lg",
                card.iconClassName
              )}
            >
              <Icon className="size-4" strokeWidth={2} />
            </span>
          </button>
        );
      })}
    </div>
  );
}
