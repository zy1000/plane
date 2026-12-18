import { useRef } from "react";
import { Checkbox } from "@plane/ui";
import { cn } from "@plane/utils";

type TProps = {
  index: number;
  label: string;
  draggable?: boolean;
  selectable?: boolean;
  checked?: boolean;
  selectDisabled?: boolean;
  selectLabel?: string;
  onSelectChange?: (shiftKey: boolean) => void;
};

/**
 * 子表单行首。显示序号（兼拖拽把手），可编辑网格下支持单独勾选单条子表单记录。
 */
export function SubformRowHandle({
  index,
  label,
  draggable = true,
  selectable = false,
  checked = false,
  selectDisabled = false,
  selectLabel,
  onSelectChange,
}: TProps) {
  const shiftKeyRef = useRef(false);

  if (!selectable) {
    if (!draggable) {
      return (
        <span className="absolute inset-0 grid place-items-center text-body-xs-regular text-tertiary tabular-nums">
          {index}
        </span>
      );
    }
    return (
      <span
        title={label}
        aria-label={label}
        className={cn(
          "absolute inset-0 grid cursor-grab place-items-center select-none",
          "text-body-xs-regular text-tertiary tabular-nums active:cursor-grabbing"
        )}
      >
        {index}
      </span>
    );
  }

  return (
    <span
      title={draggable ? label : undefined}
      aria-label={draggable ? label : undefined}
      className={cn(
        "absolute inset-0 flex items-center justify-center gap-1.5 px-1.5 select-none",
        draggable && "cursor-grab active:cursor-grabbing"
      )}
    >
      <span
        className="grid shrink-0 place-items-center"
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
      <span className="min-w-[14px] text-right text-body-xs-regular text-tertiary tabular-nums">{index}</span>
    </span>
  );
}
