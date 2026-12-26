import type { MouseEvent, ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PencilLine } from "lucide-react";
import { cn } from "@plane/utils";

export type HoverEditableCellContext = {
  isEditing: boolean;
  closeEditing: () => void;
};

export type HoverEditableCellProps = {
  /** 是否允许编辑；false 时只读展示，不出现编辑图标，点击整格自然冒泡至行详情 */
  canEdit?: boolean;
  /** 可选受控编辑态 */
  isEditing?: boolean;
  onEditingChange?: (editing: boolean) => void;
  /** 点击铅笔图标时由外部接管（例如打开弹窗），不进入内置自动展开流程 */
  onTriggerClick?: () => void;
  /** 支持函数形式以接收 { isEditing, closeEditing }，或直接传入子节点 */
  children: ReactNode | ((ctx: HoverEditableCellContext) => ReactNode);
  className?: string;
  contentClassName?: string;
  editLabel?: string;
  /** 自动触发内部控件展开时的 DOM 查询选择器 */
  triggerSelector?: string;
  /** 是否隐藏编辑图标按钮右侧预留间距（紧凑单元格可选） */
  compactPadding?: boolean;
};

/**
 * 列表可编辑单元格统一交互容器：
 * 1. 常态下内容区 pointer-events-none，点击单元格任意位置平滑冒泡触发整行进详情；
 * 2. 鼠标移入可编辑单元格时右侧浮现编辑图标（PencilLine），点击图标进入激活编辑态并一键展开内部选择器/输入框；
 * 3. 编辑器关闭（onClose）或按 Esc 后恢复干净只读态。
 */
export function HoverEditableCell({
  canEdit = true,
  isEditing: controlledEditing,
  onEditingChange,
  onTriggerClick,
  children,
  className,
  contentClassName,
  editLabel = "编辑",
  triggerSelector = "button:not(:disabled), input:not(:disabled)",
  compactPadding = false,
}: HoverEditableCellProps) {
  const [uncontrolledEditing, setUncontrolledEditing] = useState(false);
  const isEditing = controlledEditing !== undefined ? controlledEditing : uncontrolledEditing;

  const contentRef = useRef<HTMLDivElement | null>(null);
  const shouldAutoOpenRef = useRef(false);

  const setEditing = useCallback(
    (next: boolean) => {
      if (controlledEditing === undefined) setUncontrolledEditing(next);
      onEditingChange?.(next);
    },
    [controlledEditing, onEditingChange]
  );

  const closeEditing = useCallback(() => {
    shouldAutoOpenRef.current = false;
    setEditing(false);
  }, [setEditing]);

  // 切入编辑态后，自动点击/聚焦内部首个可交互控件，做到「点一次铅笔直接展开面板」
  useEffect(() => {
    if (!isEditing || !shouldAutoOpenRef.current) return;
    shouldAutoOpenRef.current = false;

    const triggerInner = () => {
      const target = contentRef.current?.querySelector<HTMLElement>(triggerSelector);
      if (!target) return false;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") {
        target.focus();
        if ("select" in target && typeof (target as HTMLInputElement).select === "function") {
          (target as HTMLInputElement).select();
        }
      } else {
        target.click();
      }
      return true;
    };

    if (!triggerInner()) {
      const rafId = requestAnimationFrame(() => {
        triggerInner();
      });
      return () => cancelAnimationFrame(rafId);
    }
    return undefined;
  }, [isEditing, triggerSelector]);

  // 激活态下按 Esc 退出编辑态
  useEffect(() => {
    if (!isEditing) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeEditing();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isEditing, closeEditing]);

  const handlePencilClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!canEdit) return;
    if (onTriggerClick) {
      onTriggerClick();
      return;
    }
    if (isEditing) {
      closeEditing();
      return;
    }
    shouldAutoOpenRef.current = true;
    setEditing(true);
  };

  const handleContainerClick = (event: MouseEvent<HTMLDivElement>) => {
    // 激活编辑态时阻止点击冒泡到整行进详情；常态下不阻止，让整行点击自然生效
    if (isEditing) {
      event.stopPropagation();
    }
  };

  const renderedChildren = typeof children === "function" ? children({ isEditing, closeEditing }) : children;

  return (
    <div
      className={cn(
        "group/edit-cell relative flex h-full w-full min-w-0 items-center transition-colors",
        canEdit && !isEditing && "hover:bg-accent-subtle/40",
        isEditing && "z-[8] bg-surface-1 ring-[1.5px] ring-inset ring-accent-strong",
        className,
        canEdit && (compactPadding ? "pr-6" : "pr-7")
      )}
      onClick={handleContainerClick}
      data-row-click-ignore={isEditing ? "true" : undefined}
    >
      <div
        ref={contentRef}
        className={cn(
          "flex h-full w-full min-w-0 items-center",
          !isEditing && "pointer-events-none",
          contentClassName
        )}
      >
        {renderedChildren}
      </div>
      {canEdit && (
        <button
          type="button"
          title={editLabel}
          aria-label={editLabel}
          data-row-click-ignore="true"
          onClick={handlePencilClick}
          className={cn(
            "absolute right-1 top-1/2 z-[2] inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded border border-transparent text-secondary transition-all",
            isEditing
              ? "pointer-events-auto opacity-100 border-accent-subtle bg-surface-1 text-accent-primary shadow-raised-100"
              : "pointer-events-none opacity-0 group-hover/edit-cell:pointer-events-auto group-hover/edit-cell:opacity-100 hover:border-accent-subtle hover:bg-surface-1 hover:text-accent-primary hover:shadow-raised-100"
          )}
        >
          <PencilLine className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

export type HoverInlineTextCellProps = {
  value: string | null | undefined;
  canEdit?: boolean;
  onSave: (nextValue: string) => Promise<void> | void;
  /** 是否允许保存为空字符串（如描述字段）；名称/标题默认为 false */
  allowEmpty?: boolean;
  maxLength?: number;
  placeholder?: string;
  renderDisplay?: () => ReactNode;
  className?: string;
  inputClassName?: string;
  editLabel?: string;
  compactPadding?: boolean;
};

/**
 * 列表文本列原地行内编辑：
 * 悬停浮现铅笔图标 → 点击切为输入框并全选 → Enter / 失焦提交，Esc 放弃。
 * 常态下完全不拦截整行点击，也不影响只读展示样式。
 */
export function HoverInlineTextCell({
  value,
  canEdit = true,
  onSave,
  allowEmpty = false,
  maxLength = 255,
  placeholder = "",
  renderDisplay,
  className,
  inputClassName,
  editLabel = "编辑",
  compactPadding = false,
}: HoverInlineTextCellProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const cancelledRef = useRef(false);
  const committedRef = useRef(false);

  const normalizedValue = (value ?? "").trim();

  const handleEditingChange = useCallback(
    (next: boolean) => {
      if (next) {
        cancelledRef.current = false;
        committedRef.current = false;
        setDraft(value ?? "");
      }
      setIsEditing(next);
    },
    [value]
  );

  const commit = useCallback(
    (rawDraft: string) => {
      if (committedRef.current) return;
      committedRef.current = true;
      setIsEditing(false);
      if (cancelledRef.current) return;
      const trimmed = rawDraft.trim();
      if (!allowEmpty && trimmed === "") return;
      if (trimmed === normalizedValue) return;
      void onSave(trimmed);
    },
    [allowEmpty, normalizedValue, onSave]
  );

  return (
    <HoverEditableCell
      canEdit={canEdit}
      isEditing={isEditing}
      onEditingChange={handleEditingChange}
      editLabel={editLabel}
      compactPadding={compactPadding}
      className={className}
      triggerSelector="input:not(:disabled)"
    >
      {isEditing ? (
        <input
          type="text"
          value={draft}
          maxLength={maxLength}
          placeholder={placeholder}
          onChange={(event) => setDraft(event.target.value)}
          onClick={(event) => event.stopPropagation()}
          onBlur={() => commit(draft)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.stopPropagation();
              commit(draft);
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              cancelledRef.current = true;
              committedRef.current = true;
              setIsEditing(false);
            }
          }}
          className={cn(
            "h-7 w-full min-w-0 border-0 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder",
            inputClassName
          )}
        />
      ) : renderDisplay ? (
        renderDisplay()
      ) : (
        <span className={cn("block w-full truncate text-13", value ? "text-primary" : "text-placeholder")} title={value ?? undefined}>
          {value || placeholder}
        </span>
      )}
    </HoverEditableCell>
  );
}
