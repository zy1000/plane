import { useMemo } from "react";
import { ChevronDownIcon } from "@plane/propel/icons";
import type { TDataDictionary, TDataDictionaryItemLite } from "@plane/types";
import { CustomSearchSelect } from "@plane/ui";
import { cn } from "@plane/utils";
import { DictionaryColorDot, DictionaryValueTag, resolveDictionaryItemColor } from "@/components/data-dictionaries";

type Props = {
  dictionary?: TDataDictionary | null;
  value: string[];
  onChange: (itemIds: string[]) => void;
  fallbackItems?: TDataDictionaryItemLite[];
  disabled?: boolean;
  placeholder?: string;
  hasError?: boolean;
  isLoading?: boolean;
  className?: string;
  buttonClassName?: string;
  hideChevron?: boolean;
  triggerClassName?: string;
};

/**
 * 数据字典多选下拉：基于 @plane/ui 的 CustomSearchSelect(multiple)，用于「产品类别」等多选字典场景。
 */
export function DictionaryMultiItemSelect(props: Props) {
  const {
    dictionary,
    value,
    onChange,
    fallbackItems = [],
    disabled = false,
    placeholder = "未设置",
    hasError = false,
    isLoading = false,
    className,
    buttonClassName,
    hideChevron = false,
    triggerClassName,
  } = props;
  const items = dictionary?.items;

  const options = useMemo(
    () =>
      items?.map((item) => {
        const color = resolveDictionaryItemColor(item, dictionary ?? undefined);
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

  const selectedItems = useMemo(() => {
    const byId = new Map<string, TDataDictionaryItemLite>();
    fallbackItems.forEach((item) => byId.set(item.id, item));
    items?.forEach((item) =>
      byId.set(item.id, {
        id: item.id,
        label: item.label,
        dictionary: item.dictionary,
        color: item.color,
        is_colored: dictionary?.is_colored ?? false,
      })
    );
    return value.map((id) => byId.get(id)).filter((item): item is TDataDictionaryItemLite => Boolean(item));
  }, [value, items, fallbackItems, dictionary?.is_colored]);

  return (
    <CustomSearchSelect
      multiple
      value={value}
      onChange={(next: string[] | null) => onChange(Array.isArray(next) ? next : [])}
      options={isLoading ? undefined : (options ?? [])}
      disabled={disabled}
      className={cn("w-full", className)}
      customButtonClassName={cn("w-full rounded-md", triggerClassName)}
      optionsClassName="w-[min(22rem,calc(100vw-2rem))]"
      customButton={
        <div
          className={cn(
            "flex min-h-8 w-full items-center justify-between gap-1.5 rounded-md border-[0.5px] border-strong px-2 py-1 text-left",
            disabled && "cursor-not-allowed text-secondary",
            hasError && "border-danger-strong",
            buttonClassName
          )}
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
            {selectedItems.length > 0 ? (
              selectedItems.map((item) => (
                <DictionaryValueTag
                  key={item.id}
                  label={item.label}
                  color={resolveDictionaryItemColor(item, dictionary ?? undefined)}
                />
              ))
            ) : (
              <span className="truncate text-13 text-placeholder">{placeholder}</span>
            )}
          </div>
          {!hideChevron && <ChevronDownIcon className="size-3 shrink-0 text-secondary" aria-hidden="true" />}
        </div>
      }
    />
  );
}
