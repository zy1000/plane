import { useState } from "react";
import { observer } from "mobx-react";
import { PROJECT_DISPLAY_PROPERTIES, PROJECT_ORDER_BY_OPTIONS } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TProjectDisplayFilters, TProjectDisplayProperties, TProjectOrderByOptions } from "@plane/types";
import { ToggleSwitch } from "@plane/ui";
import { cn } from "@plane/utils";
import { FilterHeader, FilterOption, FiltersDropdown } from "@/components/issues/issue-layouts/filters";

const I18N = "workspace_projects";

/** 排序面板里选一个键时的默认方向；表头点击可再翻转 */
const DEFAULT_ORDER_DIRECTION: Record<string, "asc" | "desc"> = {
  sort_order: "asc",
  name: "asc",
  created_at: "desc",
  start_date: "asc",
  end_date: "asc",
  members_length: "desc",
};

export const toOrderBy = (key: string, direction: "asc" | "desc"): TProjectOrderByOptions =>
  (direction === "desc" ? `-${key}` : key) as TProjectOrderByOptions;

export const parseOrderBy = (orderBy: TProjectOrderByOptions | undefined) => {
  const value = orderBy ?? "-created_at";
  const isDescending = value.startsWith("-");
  return { key: isDescending ? value.slice(1) : value, direction: isDescending ? ("desc" as const) : ("asc" as const) };
};

type Props = {
  displayFilters: TProjectDisplayFilters;
  displayProperties: TProjectDisplayProperties;
  /** 归档独立页不显示「显示已归档项目」开关 */
  showArchivedToggle?: boolean;
  onDisplayFiltersChange: (patch: TProjectDisplayFilters) => void;
  onDisplayPropertiesChange: (patch: Partial<TProjectDisplayProperties>) => void;
};

/**
 * 项目列表工具栏的「显示」面板：显示属性 / 排序方式 / 显示已归档项目开关。
 * 不传 miniIcon：脱离 AppHeader 的 @container 后，仅传 title 才会始终渲染「显示」文字按钮。
 */
export const ProjectDisplayDropdown = observer(function ProjectDisplayDropdown(props: Props) {
  const {
    displayFilters,
    displayProperties,
    showArchivedToggle = true,
    onDisplayFiltersChange,
    onDisplayPropertiesChange,
  } = props;
  const { t } = useTranslation();
  const [isPropertiesOpen, setIsPropertiesOpen] = useState(true);
  const [isOrderOpen, setIsOrderOpen] = useState(true);
  const { key: orderKey } = parseOrderBy(displayFilters.order_by);

  return (
    <FiltersDropdown title={t(`${I18N}.display.label`)} placement="bottom-end">
      <div className="vertical-scrollbar relative scrollbar-sm h-full w-full divide-y divide-subtle-1 overflow-hidden overflow-y-auto px-2.5">
        <div className="py-2">
          <FilterHeader
            title={t(`${I18N}.display.properties`)}
            isPreviewEnabled={isPropertiesOpen}
            handleIsPreviewEnabled={() => setIsPropertiesOpen((open) => !open)}
          />
          {isPropertiesOpen && (
            <div className="mt-1 flex flex-wrap items-center gap-2">
              {PROJECT_DISPLAY_PROPERTIES.map((property) => {
                const isActive = displayProperties[property.key];
                return (
                  <button
                    key={property.key}
                    type="button"
                    className={cn(
                      "rounded-sm border px-2 py-0.5 text-11 transition-all",
                      isActive ? "border-accent-strong bg-accent-primary text-on-color" : "border-subtle hover:bg-layer-1"
                    )}
                    onClick={() => onDisplayPropertiesChange({ [property.key]: !isActive })}
                  >
                    {t(property.i18n_label)}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="py-2">
          <FilterHeader
            title={t(`${I18N}.display.order_by`)}
            isPreviewEnabled={isOrderOpen}
            handleIsPreviewEnabled={() => setIsOrderOpen((open) => !open)}
          />
          {isOrderOpen &&
            PROJECT_ORDER_BY_OPTIONS.map((option) => (
              <FilterOption
                key={option.key}
                isChecked={orderKey === option.key}
                title={t(option.i18n_label)}
                multiple={false}
                onClick={() =>
                  onDisplayFiltersChange({ order_by: toOrderBy(option.key, DEFAULT_ORDER_DIRECTION[option.key] ?? "asc") })
                }
              />
            ))}
        </div>

        {showArchivedToggle && (
          <div className="flex items-center justify-between gap-2 py-2.5">
            <span className="text-12 font-medium text-secondary">{t(`${I18N}.scope.show_archived_projects`)}</span>
            <ToggleSwitch
              value={Boolean(displayFilters.show_archived_projects)}
              onChange={(checked) => onDisplayFiltersChange({ show_archived_projects: checked })}
              size="sm"
            />
          </div>
        )}
      </div>
    </FiltersDropdown>
  );
});
