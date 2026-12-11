import { useState } from "react";
import { useTranslation } from "@plane/i18n";
import { cn } from "@plane/utils";
import { FilterHeader, FilterOption, FiltersDropdown } from "@/components/issues/issue-layouts/filters";
import { parseProductOrderBy, PRODUCT_ORDER_BY_OPTIONS, toProductOrderBy } from "./product-sort";
import type { TProductOrderByOptions } from "./product-sort";
import type { TListDisplay } from "./use-list-display-properties";

type Props<K extends string> = {
  /** 可开关的列，顺序即面板里的顺序；label 是 i18n key */
  columns: { key: K; label: string }[];
  display: TListDisplay<K>;
  /** 仅产品页签传：排序方式 */
  orderBy?: TProductOrderByOptions;
  onOrderByChange?: (orderBy: TProductOrderByOptions) => void;
};

/**
 * 产品管理工具栏的「显示」面板：勾选要显示的列，产品页签下额外提供排序方式。
 * 不传 miniIcon：脱离 AppHeader 的 @container 后，仅传 title 才会始终渲染「显示」文字按钮。
 */
export function ListDisplayDropdown<K extends string>({ columns, display, orderBy, onOrderByChange }: Props<K>) {
  const { t } = useTranslation();
  const { displayProperties, toggleDisplayProperty } = display;
  const [isPropertiesOpen, setIsPropertiesOpen] = useState(true);
  const [isOrderOpen, setIsOrderOpen] = useState(true);
  const { key: orderKey } = parseProductOrderBy(orderBy);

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
              PRODUCT_ORDER_BY_OPTIONS.map((option) => (
                <FilterOption
                  key={option.key}
                  isChecked={orderKey === option.key}
                  title={t(option.i18n_label)}
                  multiple={false}
                  onClick={() => onOrderByChange(toProductOrderBy(option.key, option.defaultDirection))}
                />
              ))}
          </div>
        )}
      </div>
    </FiltersDropdown>
  );
}
