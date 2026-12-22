import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Loader2 } from "lucide-react";
import { Tooltip } from "@plane/propel/tooltip";
import { AlertModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import type { TDetailNavDirection, TDetailRecordNavController } from "@/hooks/use-detail-record-navigation";
import type { TDetailNavItem } from "@/lib/detail-nav-context";

type TDetailRecordNavigatorProps = {
  controller: TDetailRecordNavController | null | undefined;
  /** 是否存在未保存的编辑内容；为 true 时切换前弹确认框 */
  hasUnsavedChanges?: boolean;
  /** 确认放弃修改时执行（如退出编辑态并重置草稿） */
  onDiscardChanges?: () => void;
  /** 无上一条/下一条且无位置计数时隐藏（避免孤立入口占空间），默认 true */
  hideWhenEmpty?: boolean;
  /** 是否在左侧渲染一条极淡细竖线，默认 true */
  showDivider?: boolean;
  /** 是否启用键盘 ↑ / ↓ 快捷键，默认 true */
  enableKeyboard?: boolean;
  /** 多层抽屉叠加时，仅最顶层活跃视图响应快捷键，默认 true */
  isActive?: boolean;
  className?: string;
};

function formatTargetTooltip(direction: TDetailNavDirection, target: TDetailNavItem | null, hasDirection: boolean) {
  const label = direction === "prev" ? "上一条" : "下一条";
  const keyHint = direction === "prev" ? "↑" : "↓";
  if (!hasDirection) {
    return direction === "prev" ? "已是第一条" : "已是最后一条";
  }
  if (!target) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <span>{label}</span>
        <kbd className="rounded border border-current/20 px-1 py-0.5 text-[10px] leading-none font-medium opacity-80">
          {keyHint}
        </kbd>
      </span>
    );
  }
  const summary = [target.identifier, target.title].filter(Boolean).join(" ").trim();
  const truncated = summary.length > 36 ? `${summary.slice(0, 36)}…` : summary;
  return (
    <span className="inline-flex max-w-[300px] items-center gap-1.5">
      <span className="truncate">{truncated ? `${label} · ${truncated}` : label}</span>
      <kbd className="shrink-0 rounded border border-current/20 px-1 py-0.5 text-[10px] leading-none font-medium opacity-80">
        {keyHint}
      </kbd>
    </span>
  );
}

function isEditableFocusTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if (target.isContentEditable) return true;
  if (target.closest(".tiptap, [contenteditable='true'], [role='textbox'], [role='combobox']")) return true;
  return false;
}

/**
 * 详情页顶栏轻量无框「上一条 / 下一条」切换器（统一服务工作项、需求、风险抽屉与独立全页）。
 *
 * 锚定在顶栏右侧固定端，计数置于左侧，确保连续翻阅不同状态/权限记录时按钮物理坐标不漂移。
 */
export function DetailRecordNavigator(props: TDetailRecordNavigatorProps) {
  const {
    controller,
    hasUnsavedChanges = false,
    onDiscardChanges,
    hideWhenEmpty = true,
    showDivider = true,
    enableKeyboard = true,
    isActive = true,
    className,
  } = props;

  const [pendingDirection, setPendingDirection] = useState<TDetailNavDirection | null>(null);
  const lastDirectionRef = useRef<TDetailNavDirection>("next");
  if (pendingDirection) lastDirectionRef.current = pendingDirection;

  const isLoading = Boolean(controller?.loadingDirection);
  const hasPrev = Boolean(controller?.hasPrev);
  const hasNext = Boolean(controller?.hasNext);
  const positionLabel = controller?.positionLabel;

  const isEmpty = !controller || (!hasPrev && !hasNext && !positionLabel && !isLoading);

  const triggerDirection = useCallback(
    (direction: TDetailNavDirection) => {
      if (!controller || controller.loadingDirection) return;
      if (direction === "prev" && !controller.hasPrev) return;
      if (direction === "next" && !controller.hasNext) return;

      if (hasUnsavedChanges) {
        setPendingDirection(direction);
        return;
      }
      if (direction === "prev") controller.onPrev();
      else controller.onNext();
    },
    [controller, hasUnsavedChanges]
  );

  const handleConfirmDiscard = useCallback(() => {
    const dir = pendingDirection;
    setPendingDirection(null);
    onDiscardChanges?.();
    if (!controller || !dir) return;
    if (dir === "prev") controller.onPrev();
    else controller.onNext();
  }, [controller, onDiscardChanges, pendingDirection]);

  useEffect(() => {
    if (!enableKeyboard || !isActive || isEmpty) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      if (pendingDirection !== null) return;
      if (isEditableFocusTarget(event.target) || isEditableFocusTarget(document.activeElement)) return;
      // 有弹窗打开时不抢键盘方向键
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;

      const direction: TDetailNavDirection = event.key === "ArrowUp" ? "prev" : "next";
      if (direction === "prev" && !hasPrev) return;
      if (direction === "next" && !hasNext) return;

      event.preventDefault();
      triggerDirection(direction);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [enableKeyboard, hasNext, hasPrev, isActive, isEmpty, pendingDirection, triggerDirection]);

  if (hideWhenEmpty && isEmpty) return null;

  const isPrevLoading = controller?.loadingDirection === "prev";
  const isNextLoading = controller?.loadingDirection === "next";

  return (
    <>
      {showDivider && <span className="mx-0.5 h-3.5 shrink-0 border-l border-subtle" aria-hidden="true" />}
      <div className={cn("inline-flex shrink-0 items-center gap-1", className)} aria-label="记录切换">
        {positionLabel && (
          <span className="mr-0.5 text-12 text-placeholder tabular-nums select-none">{positionLabel}</span>
        )}
        <div className="inline-flex items-center gap-0.5">
          <Tooltip tooltipContent={formatTargetTooltip("prev", controller?.prevItem ?? null, hasPrev)}>
            <button
              type="button"
              disabled={!hasPrev || isLoading}
              aria-label="上一条"
              onClick={() => triggerDirection("prev")}
              className={cn(
                "grid h-[26px] w-[26px] place-items-center rounded-md text-tertiary transition-colors",
                !hasPrev || isLoading
                  ? isPrevLoading
                    ? "cursor-progress opacity-100"
                    : "cursor-not-allowed opacity-30"
                  : "hover:bg-layer-1 hover:text-primary active:bg-layer-1-hover"
              )}
            >
              {isPrevLoading ? (
                <Loader2 className="size-3.5 animate-spin text-accent-primary" />
              ) : (
                <ChevronUp className="size-4" strokeWidth={1.65} />
              )}
            </button>
          </Tooltip>
          <Tooltip tooltipContent={formatTargetTooltip("next", controller?.nextItem ?? null, hasNext)}>
            <button
              type="button"
              disabled={!hasNext || isLoading}
              aria-label="下一条"
              onClick={() => triggerDirection("next")}
              className={cn(
                "grid h-[26px] w-[26px] place-items-center rounded-md text-tertiary transition-colors",
                !hasNext || isLoading
                  ? isNextLoading
                    ? "cursor-progress opacity-100"
                    : "cursor-not-allowed opacity-30"
                  : "hover:bg-layer-1 hover:text-primary active:bg-layer-1-hover"
              )}
            >
              {isNextLoading ? (
                <Loader2 className="size-3.5 animate-spin text-accent-primary" />
              ) : (
                <ChevronDown className="size-4" strokeWidth={1.65} />
              )}
            </button>
          </Tooltip>
        </div>
      </div>

      <AlertModalCore
        isOpen={pendingDirection !== null}
        variant="primary"
        isSubmitting={false}
        title="存在未保存的修改"
        content={
          lastDirectionRef.current === "prev"
            ? "切换至上一条记录后，当前未保存的编辑内容将会丢失，是否继续？"
            : "切换至下一条记录后，当前未保存的编辑内容将会丢失，是否继续？"
        }
        primaryButtonText={{ default: "放弃并切换", loading: "放弃并切换" }}
        secondaryButtonText="继续编辑"
        handleClose={() => setPendingDirection(null)}
        handleSubmit={handleConfirmDiscard}
      />
    </>
  );
}
