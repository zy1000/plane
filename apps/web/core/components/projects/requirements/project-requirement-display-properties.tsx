import { useMemo, useState } from "react";
import { useTranslation } from "@plane/i18n";
import { FilterHeader } from "@/components/issues/issue-layouts/filters";
import { REQUIREMENT_BUILTIN_COLUMNS } from "@/components/requirements/requirement-builtin-fields";
import { COLUMN_LABEL_KEYS, TOGGLEABLE_COLUMNS, type TProjectRequirementColumnKey } from "./project-requirements-columns";

type TProps = {
  hiddenColumns: TProjectRequirementColumnKey[];
  onToggle: (key: TProjectRequirementColumnKey) => void;
  /** 单产品视图不渲染所属产品列，显示面板同步不列该项 */
  showProductColumn?: boolean;
  pinnableColumns?: { id: string; label: string }[];
  pinnedIds?: string[];
  onTogglePin?: (id: string) => void;
  onClearPinned?: () => void;
};

export const ProjectRequirementDisplayProperties = ({
  hiddenColumns,
  onToggle,
  showProductColumn = true,
  pinnableColumns,
  pinnedIds = [],
  onTogglePin,
  onClearPinned,
}: TProps) => {
  const { t } = useTranslation();
  const [previewEnabled, setPreviewEnabled] = useState(true);
  const [pinPreviewEnabled, setPinPreviewEnabled] = useState(true);

  const builtinByKey = useMemo(
    () => Object.fromEntries(REQUIREMENT_BUILTIN_COLUMNS.map((column) => [column.key, column])),
    []
  );
  const availableColumns = useMemo(
    () => (showProductColumn ? TOGGLEABLE_COLUMNS : TOGGLEABLE_COLUMNS.filter((key) => key !== "product")),
    [showProductColumn]
  );
  const visibleCount = availableColumns.filter((key) => !hiddenColumns.includes(key)).length;
  const showPinSection = Boolean(pinnableColumns && onTogglePin);
  const activePinnedColumns = pinnableColumns
    ? pinnableColumns.filter((column) => pinnedIds.includes(column.id))
    : [];
  const activePinnedCount = activePinnedColumns.length;
  const pinnedEdgeId = activePinnedColumns[activePinnedColumns.length - 1]?.id ?? null;

  return (
    <div className="divide-y divide-subtle-1">
      <div className={showPinSection ? "pb-2.5" : undefined}>
        <FilterHeader
          title={t("issue.display.properties.label")}
          isPreviewEnabled={previewEnabled}
          handleIsPreviewEnabled={() => setPreviewEnabled((value) => !value)}
        />
        {previewEnabled && (
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {availableColumns.map((key) => {
              const own = COLUMN_LABEL_KEYS[key];
              const builtin = builtinByKey[key];
              const label = own ? t(own) : builtin ? t(builtin.labelKey) : key;
              const isVisible = !hiddenColumns.includes(key);
              const isLastVisible = isVisible && visibleCount <= 1;
              return (
                <button
                  key={key}
                  type="button"
                  disabled={isLastVisible}
                  title={isLastVisible ? t("requirement_grid.display.min_one_column") : undefined}
                  className={`rounded-sm border px-2 py-0.5 text-11 transition-all ${
                    isVisible
                      ? "border-accent-strong bg-accent-primary text-on-color"
                      : "border-subtle hover:bg-layer-1"
                  } ${isLastVisible ? "cursor-not-allowed opacity-60" : ""}`}
                  onClick={() => !isLastVisible && onToggle(key)}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {showPinSection && pinnableColumns && onTogglePin && (
        <div className="pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <FilterHeader
                title={
                  activePinnedCount > 0
                    ? `${t("requirement_grid.display.pin_section")} (${activePinnedCount})`
                    : t("requirement_grid.display.pin_section")
                }
                isPreviewEnabled={pinPreviewEnabled}
                handleIsPreviewEnabled={() => setPinPreviewEnabled((value) => !value)}
              />
            </div>
            {activePinnedCount > 0 && onClearPinned && (
              <button
                type="button"
                onClick={onClearPinned}
                className="shrink-0 text-11 font-medium text-accent-primary hover:underline"
              >
                {t("requirement_grid.display.unpin_all")}
              </button>
            )}
          </div>
          {pinPreviewEnabled && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {pinnableColumns.map((column) => {
                const isPinned = pinnedIds.includes(column.id);
                const isEdge = column.id === pinnedEdgeId;
                return (
                  <button
                    key={column.id}
                    type="button"
                    title={isEdge ? t("requirement_grid.display.unpin_column") : t("requirement_grid.display.pin_to_column")}
                    className={`rounded-sm border px-2 py-0.5 text-11 transition-all ${
                      isPinned
                        ? "border-accent-strong bg-accent-primary text-on-color"
                        : "border-subtle hover:bg-layer-1"
                    }`}
                    onClick={() => onTogglePin(column.id)}
                  >
                    {column.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
