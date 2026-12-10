import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { cn } from "@plane/utils";
import { FilterHeader, FiltersDropdown } from "@/components/issues/issue-layouts/filters";
import type { TListDisplay } from "./use-list-display-properties";

type Props<K extends string> = {
  /** 可开关的列，顺序即面板里的顺序；label 是 i18n key */
  columns: { key: K; label: string }[];
  display: TListDisplay<K>;
};

/** 产品管理两个页签页头的「显示」：勾选要显示的列，样式照项目列表的显示面板 */
export function ListDisplayDropdown<K extends string>({ columns, display }: Props<K>) {
  const { t } = useTranslation();
  const { displayProperties, toggleDisplayProperty } = display;
  const [isPropertiesOpen, setIsPropertiesOpen] = useState(true);

  return (
    <FiltersDropdown
      miniIcon={<SlidersHorizontal className="size-3.5" />}
      title={t("common.display")}
      placement="bottom-end"
    >
      <div className="vertical-scrollbar relative scrollbar-sm h-full w-full overflow-hidden overflow-y-auto px-2.5">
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
      </div>
    </FiltersDropdown>
  );
}
