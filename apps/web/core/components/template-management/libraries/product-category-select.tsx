import { Tags } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { ChevronDownIcon } from "@plane/propel/icons";
import type { TProductCategory } from "@plane/types";
import { CustomSearchSelect } from "@plane/ui";
import { cn } from "@plane/utils";

/** 「不选择」的哨兵值：CustomSearchSelect 的空串 / null 不好区分「没选」和「选了不选择」 */
const NONE = "__none__";

const FIELD_BOX = "flex h-9 w-full items-center justify-between gap-2 rounded-md border bg-surface-1 px-3 text-left text-13";

type TSelectProps = {
  categories: TProductCategory[];
  value: string | null;
  onChange: (categoryId: string | null) => void;
  disabled?: boolean;
  hasError?: boolean;
  /** 浮层额外类名：放进 antd 弹窗（z-index 1000）时要抬高层级 */
  optionsClassName?: string;
};

/** 标准库 / 模板用例库选产品模板（非必填、可改，只用于导入配对）：首项「不选择」，可搜索 */
export function ProductCategorySelect({
  categories,
  value,
  onChange,
  disabled = false,
  hasError = false,
  optionsClassName,
}: TSelectProps) {
  const { t } = useTranslation();
  const selected = categories.find((category) => category.id === value) ?? null;

  const options = [
    {
      value: NONE,
      query: t("product_categories.picker.none"),
      content: <span className="truncate text-13 text-secondary">{t("product_categories.picker.none")}</span>,
    },
    ...categories.map((category) => ({
      value: category.id,
      query: category.name,
      content: (
        <span className="flex w-full items-center gap-2">
          <Tags className="size-3.5 shrink-0 text-accent-primary" strokeWidth={1.75} />
          <span className="min-w-0 flex-1 truncate text-13">{category.name}</span>
        </span>
      ),
    })),
  ];

  return (
    <CustomSearchSelect
      value={value ?? NONE}
      onChange={(next: string) => onChange(next === NONE ? null : next)}
      options={options}
      disabled={disabled}
      className="w-full"
      customButtonClassName="w-full rounded-md"
      optionsClassName={cn("w-72", optionsClassName)}
      noResultsMessage={t("product_categories.picker.empty")}
      customButton={
        <div
          className={cn(
            FIELD_BOX,
            hasError ? "border-danger-primary" : "border-subtle",
            disabled && "cursor-not-allowed opacity-60"
          )}
        >
          {selected ? (
            <span className="flex min-w-0 items-center gap-2">
              <Tags className="size-3.5 shrink-0 text-accent-primary" strokeWidth={1.75} />
              <span className="truncate text-primary">{selected.name}</span>
            </span>
          ) : (
            <span className="text-placeholder">{t("product_categories.picker.none")}</span>
          )}
          <ChevronDownIcon className="size-3.5 shrink-0 text-secondary" />
        </div>
      }
    />
  );
}
