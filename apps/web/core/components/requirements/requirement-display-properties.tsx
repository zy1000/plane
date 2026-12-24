import { useState } from "react";
import { useTranslation } from "@plane/i18n";
import { FilterHeader } from "@/components/issues/issue-layouts/filters";

export type TRequirementDisplayColumn = {
  id: string;
  name: string;
  /** 固定列：始终显示，不能关 */
  locked?: boolean;
  /** 所属子表单字段 ID：用于区分独立根列与子表单子列，保证至少保留一列可见 */
  parentId?: string;
};

type TProps = {
  columns: TRequirementDisplayColumn[];
  hiddenIds: string[];
  onToggle: (id: string) => void;
  /** 可固定边界的当前可见列（按表头顺序）；不传则不展示「左侧固定」分区 */
  pinnableColumns?: { id: string; label: string }[];
  pinnedIds?: string[];
  onTogglePin?: (id: string) => void;
  onClearPinned?: () => void;
};

export const RequirementDisplayProperties = ({
  columns,
  hiddenIds,
  onToggle,
  pinnableColumns,
  pinnedIds = [],
  onTogglePin,
  onClearPinned,
}: TProps) => {
  const { t } = useTranslation();
  const [previewEnabled, setPreviewEnabled] = useState(true);
  const [pinPreviewEnabled, setPinPreviewEnabled] = useState(true);

  const visibleRootCount = columns.filter(
    (column) => !column.parentId && (column.locked || !hiddenIds.includes(column.id))
  ).length;
  const showPinSection = Boolean(pinnableColumns && onTogglePin);
  const activePinnedColumns = pinnableColumns
    ? pinnableColumns.filter((column) => pinnedIds.includes(column.id))
    : [];
  const activePinnedCount = activePinnedColumns.length;
  const pinnedEdgeId = activePinnedColumns[activePinnedColumns.length - 1]?.id ?? null;

  return (
    <div className="w-full divide-y divide-subtle-1 px-2.5 py-2">
      <div className={showPinSection ? "pb-2.5" : undefined}>
        <FilterHeader
          title={t("issue.display.properties.label")}
          isPreviewEnabled={previewEnabled}
          handleIsPreviewEnabled={() => setPreviewEnabled((value) => !value)}
        />
        {previewEnabled && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {columns.map((column) => {
              const isVisible = column.locked || !hiddenIds.includes(column.id);
              const isLastVisibleRoot = !column.parentId && isVisible && visibleRootCount <= 1;
              const isDisabled = Boolean(column.locked || isLastVisibleRoot);
              return (
                <button
                  key={column.id}
                  type="button"
                  disabled={isDisabled}
                  title={
                    column.locked
                      ? t("requirement_grid.display.locked_column")
                      : isLastVisibleRoot
                        ? t("requirement_grid.display.min_one_column")
                        : undefined
                  }
                  className={`rounded-sm border px-2 py-0.5 text-11 transition-all ${
                    isVisible
                      ? "border-accent-strong bg-accent-primary text-on-color"
                      : "border-subtle hover:bg-layer-1"
                  } ${isDisabled ? "cursor-not-allowed opacity-60" : ""}`}
                  onClick={() => !isDisabled && onToggle(column.id)}
                >
                  {column.name}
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
