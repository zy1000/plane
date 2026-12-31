import { useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import type { ICustomSearchSelectOption } from "@plane/types";
import { CustomMenu, CustomSearchSelect } from "@plane/ui";
import { cx } from "../constants";

export type TDetailSelectOption = {
  value: string;
  label: string;
  dotColor?: string;
  disabled?: boolean;
};

type TVariant = "property" | "control" | "compact" | "pill";

type TProps = {
  value: string;
  options: TDetailSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  variant?: TVariant;
  placement?: "bottom-start" | "bottom-end";
  ariaLabel?: string;
  active?: boolean;
  /** 列表筛选栏场景：触发器贴合内容宽度，不强行占满父级 */
  inline?: boolean;
  className?: string;
  pillClassName?: string;
  menuClassName?: string;
  renderValue?: (selected: TDetailSelectOption | undefined) => ReactNode;
};

const MENU_PANEL_CLASS =
  "min-w-[160px] max-h-[280px] !overflow-y-auto rounded-lg border border-subtle bg-surface-1 p-1 shadow-raised-200";

const MENU_ITEM_BASE =
  "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-13 transition-colors";

/**
 * 客户需求详情工作台统一单选下拉（基于 CustomMenu，替换所有浏览器原生 <select>）。
 */
export function DetailSelect({
  value,
  options,
  onChange,
  placeholder = "请选择",
  disabled = false,
  variant = "control",
  placement = "bottom-start",
  ariaLabel,
  active = false,
  inline = false,
  className,
  pillClassName,
  menuClassName,
  renderValue,
}: TProps) {
  const selected = options.find((opt) => opt.value === value);
  const displayLabel = selected?.label ?? placeholder;
  const isEmpty = !selected || value === "";

  const triggerClass =
    variant === "property"
      ? cx(
          "-ml-2 flex h-8 w-[calc(100%+16px)] items-center justify-between gap-1.5 rounded-md border border-transparent bg-transparent px-2 text-left text-13 font-medium text-primary transition-colors",
          !disabled && "hover:border-subtle hover:bg-layer-1-hover",
          disabled && "cursor-default opacity-90",
          className
        )
      : variant === "compact"
        ? cx(
            "inline-flex h-7 max-w-full items-center justify-between gap-1.5 rounded-md border border-subtle bg-surface-1 px-2 text-left text-12 font-medium whitespace-nowrap text-primary transition-colors",
            !disabled && "hover:border-strong hover:bg-layer-1-hover",
            disabled && "cursor-default opacity-75",
            className
          )
        : variant === "pill"
          ? cx(
              "inline-flex h-[22px] items-center gap-1 rounded-full border px-2 text-12 font-medium whitespace-nowrap transition-colors",
              pillClassName,
              disabled && "cursor-default opacity-80",
              className
            )
          : cx(
              "inline-flex h-8 min-w-0 items-center justify-between gap-1.5 rounded-md border px-2.5 text-left text-13 font-medium transition-colors",
              inline ? "w-auto whitespace-nowrap" : "w-full",
              active
                ? "border-accent-subtle bg-accent-subtle text-accent-primary"
                : "border-subtle bg-surface-1 text-secondary hover:border-strong hover:bg-layer-1-hover hover:text-primary",
              disabled && "cursor-default opacity-70",
              className
            );

  const buttonContent = (
    <>
      <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate">
        {renderValue ? (
          renderValue(selected)
        ) : (
          <>
            {selected?.dotColor && (
              <span
                aria-hidden
                className="size-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: selected.dotColor }}
              />
            )}
            <span className={cx("truncate", isEmpty && variant === "property" && "font-normal text-placeholder")}>
              {displayLabel}
            </span>
          </>
        )}
      </span>
      {!disabled && (
        <ChevronDown
          className={cx(
            "shrink-0",
            variant === "pill" ? "size-3 opacity-80" : "size-3.5 text-placeholder"
          )}
        />
      )}
    </>
  );

  if (disabled) {
    return (
      <div className={triggerClass} aria-label={ariaLabel}>
        {buttonContent}
      </div>
    );
  }

  return (
    <CustomMenu
      placement={placement}
      closeOnSelect
      className={
        inline
          ? "inline-flex shrink-0"
          : variant === "property" || variant === "control"
            ? "w-full min-w-0"
            : "inline-flex"
      }
      customButtonClassName={triggerClass}
      optionsClassName={cx(MENU_PANEL_CLASS, menuClassName)}
      ariaLabel={ariaLabel}
      customButton={buttonContent}
    >
      {options.map((opt) => {
        const isSelected = opt.value === value;
        return (
          <CustomMenu.MenuItem
            key={opt.value}
            disabled={opt.disabled}
            onClick={() => {
              if (opt.value !== value) onChange(opt.value);
            }}
            className={cx(
              MENU_ITEM_BASE,
              isSelected
                ? "bg-accent-subtle font-semibold text-accent-primary"
                : "text-primary hover:bg-layer-1-hover"
            )}
          >
            <span className="flex min-w-0 items-center gap-2 truncate">
              {opt.dotColor && (
                <span
                  aria-hidden
                  className="size-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: opt.dotColor }}
                />
              )}
              <span className="truncate">{opt.label}</span>
            </span>
            {isSelected && <Check className="size-3.5 shrink-0 text-accent-primary" />}
          </CustomMenu.MenuItem>
        );
      })}
    </CustomMenu>
  );
}

type TMultiSelectProps = {
  values: string[];
  options: TDetailSelectOption[];
  onChange: (values: string[]) => void;
  placeholder?: string;
  emptyMessage?: string;
  disabled?: boolean;
  variant?: "property" | "control";
  placement?: "bottom-start" | "bottom-end";
  ariaLabel?: string;
  className?: string;
  /** 打开期间仅改本地草稿，关闭面板时若与原值有变才一次性回调 onChange（避免多选连点撞乐观锁 409） */
  commitOnClose?: boolean;
};

const arraysEqual = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * 客户需求工作台统一多选字典下拉（基于 CustomSearchSelect，支持搜索、空字典引导与关闭时批量提交）。
 */
export function DetailMultiSelect({
  values,
  options,
  onChange,
  placeholder = "未指定",
  emptyMessage = "暂无选项，请在「模板 › 数据字典」中维护",
  disabled = false,
  variant = "control",
  placement = "bottom-start",
  ariaLabel,
  className,
  commitOnClose = false,
}: TMultiSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>(values);
  const draftRef = useRef<string[]>(values);

  const activeValues = commitOnClose && isOpen ? draft : values;

  const optionByValue = useMemo(() => {
    const map = new Map<string, TDetailSelectOption>();
    for (const opt of options) map.set(opt.value, opt);
    return map;
  }, [options]);

  const selectedOptions = useMemo(
    () =>
      activeValues
        .map((v) => optionByValue.get(v))
        .filter((opt): opt is TDetailSelectOption => Boolean(opt)),
    [activeValues, optionByValue]
  );

  const searchOptions = useMemo<ICustomSearchSelectOption[]>(
    () =>
      options.map((opt) => ({
        value: opt.value,
        query: opt.label,
        disabled: opt.disabled,
        content: (
          <span className="flex min-w-0 items-center gap-2 text-13 text-primary">
            {opt.dotColor && (
              <span
                aria-hidden
                className="size-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: opt.dotColor }}
              />
            )}
            <span className="truncate">{opt.label}</span>
          </span>
        ),
      })),
    [options]
  );

  const fullTitle = selectedOptions.map((o) => o.label).join("、");

  const handleOpen = () => {
    draftRef.current = values;
    setDraft(values);
    setIsOpen(true);
  };

  const handleChange = (next: unknown) => {
    const nextArr = Array.isArray(next) ? next.map(String) : [];
    if (commitOnClose) {
      draftRef.current = nextArr;
      setDraft(nextArr);
    } else {
      onChange(nextArr);
    }
  };

  const handleClose = () => {
    setIsOpen(false);
    if (commitOnClose && !arraysEqual(draftRef.current, values)) {
      onChange(draftRef.current);
    }
  };

  const handleClear = () => {
    if (commitOnClose) {
      draftRef.current = [];
      setDraft([]);
    } else {
      onChange([]);
    }
  };

  const handleRemoveChip = (targetVal: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const next = activeValues.filter((v) => v !== targetVal);
    if (commitOnClose) {
      draftRef.current = next;
      setDraft(next);
      if (!isOpen) onChange(next);
    } else {
      onChange(next);
    }
  };

  const triggerClass =
    variant === "property"
      ? cx(
          "-ml-2 flex h-8 w-[calc(100%+16px)] items-center justify-between gap-1.5 rounded-md border border-transparent bg-transparent px-2 text-left text-13 font-medium text-primary transition-colors",
          !disabled && "hover:border-subtle hover:bg-layer-1-hover",
          disabled && "cursor-default opacity-90",
          className
        )
      : cx(
          "flex min-h-[33px] w-full items-center justify-between gap-1.5 rounded-[7px] border border-[rgba(15,23,42,0.11)] bg-surface-1 px-2.5 py-1 text-left text-[12.5px] text-[#0f172a] transition-colors dark:border-subtle dark:text-primary",
          !disabled && "hover:border-[rgba(15,23,42,0.19)] dark:hover:border-strong",
          disabled && "cursor-default opacity-75",
          className
        );

  const visibleChips = variant === "property" ? selectedOptions.slice(0, 2) : selectedOptions;
  const overflowCount =
    variant === "property" ? Math.max(0, selectedOptions.length - visibleChips.length) : 0;

  const buttonContent = (
    <span className="flex w-full min-w-0 items-center justify-between gap-1.5" title={fullTitle || undefined}>
      <span
        className={cx(
          "flex min-w-0 flex-1 items-center gap-1",
          variant === "property" ? "overflow-hidden" : "flex-wrap"
        )}
      >
        {selectedOptions.length === 0 ? (
          <span
            className={cx(
              "truncate",
              variant === "property"
                ? "font-normal text-placeholder"
                : "font-normal text-[#94a3b8] dark:text-placeholder"
            )}
          >
            {placeholder}
          </span>
        ) : (
          <>
            {visibleChips.map((opt) => (
              <span
                key={opt.value}
                className={cx(
                  "inline-flex min-w-0 items-center gap-1 rounded border border-subtle bg-layer-1 px-1.5 py-[1px] text-12 font-medium text-primary",
                  variant === "property" ? "max-w-[96px]" : "max-w-[180px]"
                )}
              >
                <span className="truncate">{opt.label}</span>
                {variant === "control" && !disabled && (
                  <span
                    role="button"
                    tabIndex={-1}
                    aria-label={`移除 ${opt.label}`}
                    onClick={(e) => handleRemoveChip(opt.value, e)}
                    className="inline-flex shrink-0 cursor-pointer items-center text-tertiary hover:text-primary"
                  >
                    <X className="size-3" />
                  </span>
                )}
              </span>
            ))}
            {overflowCount > 0 && (
              <span className="shrink-0 rounded bg-layer-1 px-1.5 py-[1px] text-11 font-semibold text-secondary tabular-nums">
                +{overflowCount}
              </span>
            )}
          </>
        )}
      </span>
      {!disabled && <ChevronDown className="size-3.5 shrink-0 text-placeholder" />}
    </span>
  );

  if (disabled) {
    return (
      <div className={triggerClass} aria-label={ariaLabel}>
        {buttonContent}
      </div>
    );
  }

  return (
    <CustomSearchSelect
      multiple
      value={activeValues}
      options={searchOptions}
      onChange={handleChange}
      onOpen={handleOpen}
      onClose={handleClose}
      placement={placement}
      disabled={disabled}
      searchPlaceholder="搜索..."
      noResultsMessage={options.length === 0 ? emptyMessage : "无匹配项"}
      className="w-full min-w-0"
      customButtonClassName={triggerClass}
      optionsClassName="z-[1300] min-w-[210px] text-13"
      customButton={buttonContent}
      footerOption={
        activeValues.length > 0 && options.length > 0 ? (
          <div className="mt-1.5 flex items-center justify-between border-t border-subtle-1 px-3 pt-1.5 text-12 text-tertiary">
            <span className="tabular-nums">已选 {activeValues.length} 项</span>
            <button
              type="button"
              onClick={handleClear}
              className="font-medium text-accent-primary hover:underline"
            >
              清空
            </button>
          </div>
        ) : undefined
      }
    />
  );
}
