import { type ReactNode, useRef } from "react";
import { Checkbox } from "@plane/ui";
import { cn } from "@plane/utils";

type TProps = {
  index: number;
  label: string;
  draggable?: boolean;
  selectable?: boolean;
  checked?: boolean;
  /** 同组已有勾选时为 true，保持全部行显示复选框方便连续多选 */
  forceShowSelect?: boolean;
  selectDisabled?: boolean;
  selectLabel?: string;
  onSelectChange?: (shiftKey: boolean) => void;
  /** 紧邻序号右侧的单行操作入口（如「…」菜单），与序号合并在同列中 */
  actions?: ReactNode;
};

/**
 * 子表单行首。显示序号（兼拖拽把手）；开启批量勾选时，悬停或进入选中态后
 * 序号原地切换为复选框；可选在同格右侧承载单行「…」菜单，避免再拆独立操作列。
 */
export function SubformRowHandle({
  index,
  label,
  draggable = true,
  selectable = false,
  checked = false,
  forceShowSelect = false,
  selectDisabled = false,
  selectLabel,
  onSelectChange,
  actions,
}: TProps) {
  const shiftKeyRef = useRef(false);
  const canToggleSelect = selectable && !selectDisabled;
  const showCheckboxAlways = canToggleSelect && (checked || forceShowSelect);

  const indexOrSelect = canToggleSelect ? (
    <span className="relative grid size-[22px] shrink-0 place-items-center">
      <span
        className={cn(
          "text-body-xs-regular text-tertiary tabular-nums transition-opacity",
          showCheckboxAlways ? "opacity-0" : "group-hover:opacity-0 group-focus-within:opacity-0"
        )}
      >
        {index}
      </span>
      <span
        className={cn(
          "absolute inset-0 grid place-items-center transition-opacity",
          showCheckboxAlways
            ? "pointer-events-auto opacity-100"
            : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
        )}
        onMouseDown={(event) => {
          shiftKeyRef.current = event.shiftKey;
          event.stopPropagation();
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <Checkbox
          className="size-3.5 !outline-none"
          iconClassName="size-3"
          checked={checked}
          disabled={selectDisabled}
          aria-label={selectLabel}
          onChange={() => onSelectChange?.(shiftKeyRef.current)}
        />
      </span>
    </span>
  ) : (
    <span className="grid size-[22px] shrink-0 place-items-center text-body-xs-regular text-tertiary tabular-nums">
      {index}
    </span>
  );

  if (!actions) {
    return (
      <span
        title={draggable ? label : undefined}
        aria-label={draggable ? label : undefined}
        className={cn(
          "absolute inset-0 grid place-items-center select-none",
          draggable && "cursor-grab active:cursor-grabbing"
        )}
      >
        {indexOrSelect}
      </span>
    );
  }

  return (
    <span
      title={draggable ? label : undefined}
      aria-label={draggable ? label : undefined}
      className={cn(
        "absolute inset-0 flex items-center justify-center gap-0.5 px-1 select-none",
        draggable && "cursor-grab active:cursor-grabbing"
      )}
    >
      {indexOrSelect}
      <span
        className="grid shrink-0 place-items-center"
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        {actions}
      </span>
    </span>
  );
}
