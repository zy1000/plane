import { Pin, PinOff } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { cn } from "@plane/utils";

type TPinButtonProps = {
  /** 是否为最右侧固定边界列：仅边界列常显「取消固定」，其余列悬停显「固定到此列」 */
  isPinnedEdge: boolean;
  onClick: () => void;
  /** 跨两行表头时底对齐到第二行高度，与列名保持同一水平线 */
  alignBottom?: boolean;
};

/**
 * 表头右侧的小图钉按钮（前缀固定模式）：
 * - 最右侧固定边界列：常显主题色高亮，点击「取消固定」（取消全部固定）；
 * - 其余可固定列（含固定区内部列及右侧未固定列）：悬停表头时显现，点击「固定到此列」（固定当前列及左侧全部列）。
 * 放在列宽拖拽条（right-0 w-2）左侧，互不抢热区。
 */
export const RequirementColumnPinButton = ({ isPinnedEdge, onClick, alignBottom = false }: TPinButtonProps) => {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      onMouseDown={(event) => event.stopPropagation()}
      title={isPinnedEdge ? t("requirement_grid.display.unpin_column") : t("requirement_grid.display.pin_to_column")}
      aria-label={isPinnedEdge ? t("requirement_grid.display.unpin_column") : t("requirement_grid.display.pin_to_column")}
      className={cn(
        "absolute right-2.5 z-[2] grid size-5 place-items-center rounded transition-opacity",
        alignBottom ? "bottom-1" : "top-1/2 -translate-y-1/2",
        isPinnedEdge
          ? "bg-accent-subtle text-accent-primary opacity-100 hover:bg-accent-subtle-hover"
          : "bg-layer-1/90 text-placeholder opacity-0 group-hover/header:opacity-100 hover:bg-layer-2 hover:text-primary focus-visible:opacity-100"
      )}
    >
      {isPinnedEdge ? <PinOff className="size-3" /> : <Pin className="size-3" />}
    </button>
  );
};
