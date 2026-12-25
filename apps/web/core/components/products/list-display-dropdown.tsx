import { useState } from "react";
import { useTranslation } from "@plane/i18n";
import { cn } from "@plane/utils";
import { FilterHeader, FilterOption, FiltersDropdown } from "@/components/issues/issue-layouts/filters";
import { PRODUCT_ORDER_BY_OPTIONS } from "./product-sort";
import type { TProductOrderByOptions } from "./product-sort";
import type { TListDisplay } from "./use-list-display-properties";

export type TListOrderByOption = {
  key: string;
  i18n_label: string;
  defaultDirection: "asc" | "desc";
};

type Props<K extends string, O extends string = TProductOrderByOptions> = {
  /** 可开关的列，顺序即面板里的顺序；label 是 i18n key */
  columns: { key: K; label: string }[];
  display: TListDisplay<K>;
  /** 排序方式与可选排序项（不传 orderByOptions 时默认使用产品列表排序项） */
  orderBy?: O;
  orderByOptions?: TListOrderByOption[];
  onOrderByChange?: (orderBy: O) => void;
};

/**
 * 产品管理工具栏的「显示」面板：勾选要显示的列，并支持切换排序方式。
 * 不传 miniIcon：脱离 AppHeader 的 @container 后，仅传 title 才会始终渲染「显示」文字按钮。
 */
export function ListDisplayDropdown<K extends string, O extends string = TProductOrderByOptions>({
  columns,
  display,
  orderBy,
  orderByOptions = PRODUCT_ORDER_BY_OPTIONS,
  onOrderByChange,
}: Props<K, O>) {
  const { t } = useTranslation();
  const { displayProperties, toggleDisplayProperty } = display;
  const [isPropertiesOpen, setIsPropertiesOpen] = useState(true);
  const [isOrderOpen, setIsOrderOpen] = useState(true);
  const orderKey = orderBy ? (orderBy.startsWith("-") ? orderBy.slice(1) : orderBy) : orderByOptions[0]?.key;

  return (
    <FiltersDropdown title={t("common.display")} placement="bottom-end">
      <div className="vertical-scrollbar relative scrollbar-sm h-full w-full divide-y divide-subtle-1 overflow-hidden overflow-y-auto px-2.5">
        <div className="py-2">
          <FilterHeader
            title={t("issue.display.properties.label")}
            isPreviewEnabled={isPropertiesOpen}
            handleIsPreviewEnabled={() => setIsPropertiesOpen((open) => !open)}
          />
          {isPropertiesOpen && (
            <div className="mt-1 flex flex-wrap items-center gap-2">
              {columns.map((column) => {
                const isActive = displayProperties[column.key];
                return (
                  <button
                    key={column.key}
                    type="button"
                    className={cn(
                      "rounded-sm border px-2 py-0.5 text-11 transition-all",
                      isActive ? "border-accent-strong bg-accent-primary text-on-color" : "border-subtle hover:bg-layer-1"
                    )}
                    onClick={() => toggleDisplayProperty(column.key)}
                  >
                    {t(column.label)}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {onOrderByChange && (
          <div className="py-2">
            <FilterHeader
              title={t("workspace_products.display.order_by")}
              isPreviewEnabled={isOrderOpen}
              handleIsPreviewEnabled={() => setIsOrderOpen((open) => !open)}
            />
            {isOrderOpen &&
              orderByOptions.map((option) => (
                <FilterOption
                  key={option.key}
                  isChecked={orderKey === option.key}
                  title={t(option.i18n_label)}
                  multiple={false}
                  onClick={() =>
                    onOrderByChange((option.defaultDirection === "desc" ? `-${option.key}` : option.key) as O)
                  }
                />
              ))}
          </div>
        )}
      </div>
    </FiltersDropdown>
  );
}
