import { useMemo } from "react";
import type { ReactNode } from "react";
import { ChevronDownIcon, CloseIcon } from "@plane/propel/icons";
import type { TDataDictionary, TDataDictionaryItemLite } from "@plane/types";
import { CustomSearchSelect } from "@plane/ui";
import { cn } from "@plane/utils";
import { DictionaryColorDot, DictionaryValueTag, resolveDictionaryItemColor } from "@/components/data-dictionaries";

type Props = {
  dictionary?: TDataDictionary;
  value: string | null;
  onChange: (itemId: string | null) => void;
  disabled?: boolean;
  placeholder?: string;
  hasError?: boolean;
  /** 字典列表还没回来时用调用方自带的 *_detail 兜住当前值（含颜色与所属字典的彩色开关） */
  fallbackItem?: TDataDictionaryItemLite | null;
  isLoading?: boolean;
  className?: string;
  buttonClassName?: string;
  /** 未选值时占位文字的样式（属性行出错时占位要变红） */
  placeholderClassName?: string;
  /** 属性行式的幽灵按钮不画下拉箭头 */
  hideChevron?: boolean;
  /** 外层触发按钮的样式（如属性行里去掉它自带的悬停底色，由 buttonClassName 自己出悬停） */
  triggerClassName?: string;
  tabIndex?: number;
  /** 选中值后面跟的标记（如项目页里代号旁的「本项目」） */
  valueSuffix?: ReactNode;
  /** 传了就在有值时显示清除按钮；按钮放在触发按钮外面（不能嵌套 button），绝对定位在下拉箭头左边 */
  onClear?: () => void;
  clearLabel?: string;
};

export function DictionaryItemSelect(props: Props) {
  const {
    dictionary,
    value,
    onChange,
    disabled = false,
    placeholder = "",
    hasError = false,
    fallbackItem,
    isLoading = false,
    className,
    buttonClassName,
    placeholderClassName,
    hideChevron = false,
    triggerClassName,
    tabIndex,
    valueSuffix,
    onClear,
    clearLabel,
  } = props;
  const items = dictionary?.items;

  const options = useMemo(
    () =>
      items?.map((item) => {
        const color = resolveDictionaryItemColor(item, dictionary);
        return {
          value: item.id,
          query: item.label,
          content: color ? (
            <span className="flex min-w-0 items-center gap-2">
              <DictionaryColorDot color={color} size="sm" />
              <span className="truncate">{item.label}</span>
            </span>
          ) : (
            <span className="truncate">{item.label}</span>
          ),
        };
      }),
    [items, dictionary]
  );

  const selectedItem = value ? (items?.find((item) => item.id === value) ?? fallbackItem ?? null) : null;
  const showClear = Boolean(onClear && selectedItem && !disabled);

  const select = (
    <CustomSearchSelect
      value={value}
      onChange={(itemId: string | null) => onChange(itemId ?? null)}
      // options 为 undefined 时下拉内显示 Loading
      options={isLoading ? undefined : (options ?? [])}
      disabled={disabled}
      className={cn("h-full w-full", className)}
      customButtonClassName={cn("h-full rounded-md", triggerClassName)}
      tabIndex={tabIndex}
      optionsClassName="w-[min(20rem,calc(100vw-2rem))]"
      customButton={
        <div
          className={cn(
            "flex h-full w-full items-center justify-between gap-1.5 rounded-md border-[0.5px] border-strong px-2 text-left",
            disabled && "cursor-not-allowed text-secondary",
            hasError && "border-danger-strong",
            buttonClassName
          )}
        >
          <span
            className={cn(
              "flex min-w-0 flex-1 items-center gap-2",
              !selectedItem && cn("text-placeholder", placeholderClassName)
            )}
          >
            {selectedItem ? (
              <>
                <DictionaryValueTag
                  label={selectedItem.label}
                  color={resolveDictionaryItemColor(selectedItem, dictionary)}
                />
                {valueSuffix}
              </>
            ) : (
              <span className="truncate">{placeholder}</span>
            )}
          </span>
          {/* 给外面的清除按钮让出位置 */}
          {showClear && <span className="w-6 shrink-0" aria-hidden="true" />}
          {!hideChevron && <ChevronDownIcon className="size-3 shrink-0 text-secondary" aria-hidden="true" />}
        </div>
      }
    />
  );

  if (!onClear) return select;
  return (
    <div className="relative h-full w-full">
      {select}
      {showClear && (
        <button
          type="button"
          onClick={onClear}
          aria-label={clearLabel}
          className={cn(
            "absolute top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-sm text-placeholder hover:bg-layer-transparent-hover hover:text-primary",
            hideChevron ? "right-1.5" : "right-6"
          )}
        >
          <CloseIcon className="size-3.5" />
        </button>
      )}
    </div>
  );
}
