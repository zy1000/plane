import { GripVertical } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Tooltip } from "@plane/propel/tooltip";
import type { TDataDictionaryCategory, TDataDictionaryItem, TDataDictionaryItemUsage } from "@plane/types";
import { Checkbox, CustomMenu, Loader } from "@plane/ui";
import { cn, renderFormattedDate } from "@plane/utils";
import { DictionaryValueTag, resolveDictionaryItemColor } from "@/components/data-dictionaries";
import { DictionaryItemForm } from "./dictionary-item-form";
import type { TDictionaryItemFormValue } from "./dictionary-item-form";
import { ITEM_ROW_CLASS, getItemRowStyle } from "./dictionary-items-grid";
import type { TDictionaryItemTableLayout } from "./dictionary-items-grid";

/** 在某一行的上方 / 下方插入新值 */
export type TDictionaryInsertPlacement = "above" | "below";
export type TDictionaryInsertAnchor = { itemId: string; placement: TDictionaryInsertPlacement };

type Props = {
  item: TDataDictionaryItem;
  rowNumber: number;
  layout: TDictionaryItemTableLayout;
  /** 该字典的分类：显示所属分类名，行内编辑时选分类 */
  categories: TDataDictionaryCategory[];
  isColored: boolean;
  isEditing: boolean;
  isHighlighted: boolean;
  /** 批量操作（设置分类 / 删除）的勾选 */
  isSelected: boolean;
  onToggleSelect: (item: TDataDictionaryItem, checked: boolean) => void;
  usage: TDataDictionaryItemUsage | undefined;
  usageLoading: boolean;
  usageError: boolean;
  isLabelTaken: (label: string, exceptId: string) => boolean;
  onStartEdit: (item: TDataDictionaryItem) => void;
  onCancelEdit: () => void;
  onSaveEdit: (item: TDataDictionaryItem, value: TDictionaryItemFormValue) => Promise<unknown>;
  onDelete: (item: TDataDictionaryItem) => void;
  /** 只在手动顺序下提供：其它排序下「上方 / 下方」没有意义 */
  onStartInsert?: (item: TDataDictionaryItem, placement: TDictionaryInsertPlacement) => void;
};

const I18N = "workspace_settings.settings.data_dictionaries";
const TEXT_BUTTON =
  "rounded text-13 whitespace-nowrap hover:underline focus-visible:outline-2 focus-visible:outline-accent-strong";

/** 一行字典值：操作列常显「编辑 / 插入 / 删除」；调整顺序时换成拖柄、去掉勾选和操作 */
export function DictionaryItemRow(props: Props) {
  const {
    item,
    rowNumber,
    layout,
    categories,
    isColored,
    isEditing,
    isHighlighted,
    isSelected,
    onToggleSelect,
    usage,
    usageLoading,
    usageError,
    isLabelTaken,
    onStartEdit,
    onCancelEdit,
    onSaveEdit,
    onDelete,
    onStartInsert,
  } = props;
  const { t } = useTranslation();

  if (isEditing) {
    return (
      <DictionaryItemForm
        mode="edit"
        layout={layout}
        rowNumber={rowNumber}
        initialLabel={item.label}
        initialColor={item.color}
        initialCategoryId={item.category_id}
        categories={categories}
        showColor={isColored}
        isLabelTaken={(label) => isLabelTaken(label, item.id)}
        onSubmit={(value) => onSaveEdit(item, value)}
        onCancel={onCancelEdit}
      />
    );
  }

  const blocking = usage?.blocking ?? false;
  const categoryName = item.category_id
    ? categories.find((category) => category.id === item.category_id)?.name
    : undefined;

  const renderUsage = () => {
    if (usageLoading) {
      return (
        <Loader className="flex">
          <Loader.Item height="12px" width="32px" />
        </Loader>
      );
    }
    if (usageError) return <span className="text-placeholder">{t(`${I18N}.table.usage_unavailable`)}</span>;
    const count = usage?.count ?? 0;
    return <span className={count > 0 ? "text-primary" : "text-placeholder"}>{count}</span>;
  };

  return (
    <div
      role="row"
      style={getItemRowStyle(layout)}
      className={cn(
        ITEM_ROW_CLASS,
        "h-11 border-t border-subtle bg-surface-1 text-14 transition-colors",
        !layout.sorting && "hover:bg-layer-1-hover",
        isSelected && "bg-accent-primary/5",
        isHighlighted && "bg-accent-primary/10"
      )}
      onDoubleClick={() => {
        if (layout.showActions) onStartEdit(item);
      }}
    >
      {layout.sorting ? (
        <span className="flex justify-center text-tertiary">
          <GripVertical
            data-sortable-drag-handle
            className="size-4 cursor-grab active:cursor-grabbing"
            aria-label={t(`${I18N}.detail.drag_hint`)}
          />
        </span>
      ) : (
        layout.selectable && (
          // 连点勾选框别触发整行的双击编辑
          <span className="flex items-center" onDoubleClick={(event) => event.stopPropagation()}>
            <Checkbox
              className="size-3.5"
              iconClassName="size-3"
              checked={isSelected}
              aria-label={t(`${I18N}.table.select_value`, { label: item.label })}
              onChange={(event) => onToggleSelect(item, event.target.checked)}
            />
          </span>
        )
      )}
      <span className="text-13 tabular-nums text-tertiary">{rowNumber}</span>
      <span className="min-w-0 truncate text-primary">
        <DictionaryValueTag
          label={item.label}
          color={resolveDictionaryItemColor(item, { is_colored: isColored })}
          size="md"
        />
      </span>
      {layout.showCategory && (
        <span className={cn("min-w-0 truncate text-13", categoryName ? "text-secondary" : "text-placeholder")}>
          {categoryName ?? "—"}
        </span>
      )}
      {layout.showUsage && <span className="text-13 tabular-nums">{renderUsage()}</span>}
      <span className="text-13 tabular-nums text-secondary">
        {renderFormattedDate(item.created_at, "yyyy-MM-dd")}
      </span>
      {layout.showActions && (
        // 连点操作按钮别触发整行的双击编辑
        <span
          className="flex items-center justify-end gap-4"
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <button type="button" className={cn(TEXT_BUTTON, "text-accent-primary")} onClick={() => onStartEdit(item)}>
            {t(`${I18N}.table.edit_value`)}
          </button>
          {onStartInsert && (
            <CustomMenu
              customButton={
                <span className={cn(TEXT_BUTTON, "text-accent-primary")}>{t(`${I18N}.table.insert_value`)}</span>
              }
              ariaLabel={t(`${I18N}.table.insert_value`)}
              // 默认外层是块级、按钮是行内，和旁边的文字按钮差 1px 基线
              className="flex"
              customButtonClassName="flex items-center"
              placement="bottom-end"
              closeOnSelect
            >
              <CustomMenu.MenuItem onClick={() => onStartInsert(item, "above")}>
                {t(`${I18N}.table.insert_above`)}
              </CustomMenu.MenuItem>
              <CustomMenu.MenuItem onClick={() => onStartInsert(item, "below")}>
                {t(`${I18N}.table.insert_below`)}
              </CustomMenu.MenuItem>
            </CustomMenu>
          )}
          <Tooltip disabled={!blocking} tooltipContent={t(`${I18N}.table.delete_blocked`)} position="left">
            <span className="inline-flex">
              <button
                type="button"
                disabled={blocking}
                onClick={() => onDelete(item)}
                className={cn(
                  TEXT_BUTTON,
                  "text-danger-primary disabled:cursor-not-allowed disabled:text-placeholder disabled:no-underline"
                )}
              >
                {t("delete")}
              </button>
            </span>
          </Tooltip>
        </span>
      )}
    </div>
  );
}
