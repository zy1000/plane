"use client";

import type { ReactNode } from "react";
import { Check, Copy, FolderInput, Layers, SlidersHorizontal, Trash2 } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { cn } from "@plane/utils";
import { BulkOperationsBar } from "@/components/common/bulk-operations-bar";

type TProps = {
  selectedCount: number;
  selectedLabelOverride?: string;
  /** 子表单记录行选区时展示所属子表单名徽章 */
  subformBadge?: string;
  /** 当前筛选条件下的总条数；大于 selectedCount 且传入 onSelectAll 时显示「选择全部 N 条」 */
  totalCount?: number;
  isSelectingAll?: boolean;
  onSelectAll?: () => void;
  disabled?: boolean;
  onClearSelection: () => void;
  /** 批量修改属性浮层面板及其开关 */
  isEditPanelOpen?: boolean;
  onToggleEditPanel?: () => void;
  editPanel?: ReactNode;
  /** 可提交评审的数量；为 0 或不传则不显示提交按钮 */
  submitReviewCount?: number;
  onSubmitReview?: () => void;
  /** 可直接删除的数量；不传则按 selectedCount 计 */
  deleteCount?: number;
  deleteLabelOverride?: string;
  onDelete?: () => void;
  onMoveToModule?: () => void;
  /** 产品集的需求：批量设置使用范围 */
  onSetScope?: () => void;
  /** 选中行里从产品集引用的条数；为 0 或不传则不显示「转为自有」 */
  convertCount?: number;
  onConvertReferences?: () => void;
  /** 选中行里可发起澄清（未关闭）的条数；为 0 或不传则不显示「发起澄清」 */
  clarifyCount?: number;
  onClarify?: () => void;
  className?: string;
};

/**
 * 需求网格勾选后的批量操作浮条：沿用工作项 / 用例的浅色浮条（common/bulk-operations-bar）。
 *
 * 支持跨页「选择全部 N 条」、修改属性浮层面板、提交评审、移动模块、设置使用范围、转为自有与删除。
 * 调用方须把本组件放进分页行的 relative 容器里（absolute bottom-full 贴在分页顶上）。
 */
export function RequirementBulkOperationsBar(props: TProps) {
  const {
    selectedCount,
    selectedLabelOverride,
    subformBadge,
    totalCount = 0,
    isSelectingAll = false,
    onSelectAll,
    disabled = false,
    onClearSelection,
    isEditPanelOpen = false,
    onToggleEditPanel,
    editPanel,
    submitReviewCount = 0,
    onSubmitReview,
    deleteCount,
    deleteLabelOverride,
    onDelete,
    onMoveToModule,
    onSetScope,
    convertCount = 0,
    onConvertReferences,
    clarifyCount = 0,
    onClarify,
    className,
  } = props;
  const { t } = useTranslation();
  const effectiveDeleteCount = deleteCount ?? selectedCount;

  return (
    <BulkOperationsBar
      selectedCount={selectedCount}
      selectedLabel={
        selectedLabelOverride ?? t("requirement_grid.data.selected_count", { count: selectedCount })
      }
      onClearSelection={onClearSelection}
      className={className}
    >
      {subformBadge && (
        <>
          <span className="rounded bg-accent-subtle px-1.5 py-0.5 text-11 font-semibold text-accent-primary">
            {subformBadge}
          </span>
          <span className="mx-0.5 h-4 border-l border-subtle" aria-hidden />
        </>
      )}
      {onSelectAll && selectedCount < totalCount && (
        <>
          <Button
            variant="link"
            size="lg"
            className="px-1 no-underline"
            disabled={disabled}
            loading={isSelectingAll}
            onClick={onSelectAll}
          >
            {t("requirement_grid.bulk_edit.select_all", { count: totalCount })}
          </Button>
          <span className="mx-0.5 h-4 border-l border-subtle" aria-hidden />
        </>
      )}
      {onToggleEditPanel && (
        <div className="relative">
          <Button
            variant="ghost"
            size="lg"
            disabled={disabled}
            className={cn("text-accent-primary", isEditPanelOpen && "bg-accent-subtle")}
            onClick={onToggleEditPanel}
            aria-expanded={isEditPanelOpen}
          >
            <SlidersHorizontal className="size-3.5" />
            {t("requirement_grid.bulk_edit.action")}
          </Button>
          {isEditPanelOpen && editPanel && (
            <div className="absolute bottom-full left-1/2 mb-3.5 -translate-x-1/2">{editPanel}</div>
          )}
        </div>
      )}
      {onSubmitReview && submitReviewCount > 0 && (
        <Button
          variant="ghost"
          size="lg"
          disabled={disabled}
          onClick={onSubmitReview}
          title={t("requirement_approval.submit_review")}
        >
          <Check className="size-3.5" />
          评审
        </Button>
      )}
      {onMoveToModule && (
        <Button
          variant="ghost"
          size="lg"
          disabled={disabled}
          onClick={onMoveToModule}
          title={t("requirement_modules.move_to_module")}
        >
          <FolderInput className="size-3.5" />
          移动
        </Button>
      )}
      {onSetScope && (
        <Button
          variant="ghost"
          size="lg"
          disabled={disabled}
          onClick={onSetScope}
          title={t("workspace_product_sets.requirements.bulk_scope")}
        >
          <Layers className="size-3.5" />
          范围
        </Button>
      )}
      {onConvertReferences && convertCount > 0 && (
        <Button
          variant="ghost"
          size="lg"
          disabled={disabled}
          onClick={onConvertReferences}
          title={`把选中的 ${convertCount} 条产品集引用需求转为本产品自有`}
        >
          <Copy className="size-3.5" />
          转为自有
        </Button>
      )}
      {onClarify && clarifyCount > 0 && (
        <Button
          variant="ghost"
          size="lg"
          className="text-accent-primary"
          disabled={disabled}
          onClick={onClarify}
          title={`基于选中的 ${clarifyCount} 条需求发起需求澄清`}
        >
          发起澄清
        </Button>
      )}
      {onDelete && (
        <>
          <span className="mx-0.5 h-4 border-l border-subtle" aria-hidden />
          <Button
            variant="ghost"
            size="lg"
            className="text-danger-primary"
            disabled={disabled || effectiveDeleteCount === 0}
            onClick={onDelete}
          >
            <Trash2 className="size-3.5" />
            {deleteLabelOverride ?? t("delete")}
          </Button>
        </>
      )}
    </BulkOperationsBar>
  );
}
