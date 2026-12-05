import { useCallback } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "@plane/i18n";
import type { TDataDictionary, TDataDictionaryItem, TDataDictionaryUsageEntity } from "@plane/types";
import { Checkbox, Sortable } from "@plane/ui";
import { cn } from "@plane/utils";
import type { TDictionaryUsageMap } from "@/hooks/store/use-dictionary-usage";
import { DictionaryItemForm } from "./dictionary-item-form";
import type { TDictionaryItemFormValue } from "./dictionary-item-form";
import { DictionaryItemRow } from "./dictionary-item-row";
import type { TDictionaryInsertAnchor, TDictionaryInsertPlacement } from "./dictionary-item-row";
import { ITEM_ROW_CLASS, getItemRowStyle } from "./dictionary-items-grid";
import type { TDictionaryItemTableLayout } from "./dictionary-items-grid";
import { DictionaryItemsPagination } from "./dictionary-items-pagination";
import type { TDictionaryItemSelection } from "./use-dictionary-item-selection";
import { PAGE_SIZE_OPTIONS } from "./use-dictionary-items-view";

type Props = {
  dictionary: TDataDictionary;
  layout: TDictionaryItemTableLayout;
  pageItems: TDataDictionaryItem[];
  pageOffset: number;
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  editingId: string | null;
  isAdding: boolean;
  addFocusToken: number;
  /** 正在某一行上方 / 下方插入新值；表单就渲染在那一行旁边 */
  insertAnchor: TDictionaryInsertAnchor | null;
  /** 换一行开始插入时变化：插入表单重新挂载、清空草稿 */
  insertSession: number;
  /** 连续插入时变化：表单跟着挪到刚插入的值下面，重新聚焦 */
  insertFocusToken: number;
  highlightId: string | null;
  /** 新增行默认的分类（正在按某个分类筛选时就是它） */
  defaultCategoryId: string | null;
  selection: TDictionaryItemSelection;
  /** 勾选后的悬浮批量操作条 */
  bulkBar?: ReactNode;
  usage: TDictionaryUsageMap | null;
  usageEntity: TDataDictionaryUsageEntity;
  usageLoading: boolean;
  usageError: boolean;
  isLabelTaken: (label: string, exceptId?: string) => boolean;
  onStartEdit: (item: TDataDictionaryItem) => void;
  onCancelEdit: () => void;
  onSaveEdit: (item: TDataDictionaryItem, value: TDictionaryItemFormValue) => Promise<unknown>;
  onDelete: (item: TDataDictionaryItem) => void;
  onCreate: (value: TDictionaryItemFormValue) => Promise<unknown>;
  onCancelAdd: () => void;
  /** 不传 = 当前排序下不能插入（只在手动顺序下给） */
  onStartInsert?: (item: TDataDictionaryItem, placement: TDictionaryInsertPlacement) => void;
  onInsert: (value: TDictionaryItemFormValue) => Promise<unknown>;
  onCancelInsert: () => void;
  /** 调整顺序时当页拖完的顺序；调用方负责 splice 回整字典草稿 */
  onPageReorder: (pageOrdered: TDataDictionaryItem[], moved: TDataDictionaryItem) => void;
};

const I18N = "workspace_settings.settings.data_dictionaries";
// 模块级常量：Sortable 的 effect 依赖它，每次渲染新建会重订阅
const keyExtractor = (item: TDataDictionaryItem) => item.id;

/**
 * 值表格：div + CSS grid（Sortable 给每项包一层 div 并插 DropIndicator，放不进 tbody）。
 * 卡片高度跟内容走，超出可用高度时卡片内滚动、表头 sticky；只有一页时不出分页。
 */
export function DictionaryItemsTable(props: Props) {
  const {
    dictionary,
    layout,
    pageItems,
    pageOffset,
    total,
    page,
    pageCount,
    pageSize,
    onPageChange,
    onPageSizeChange,
    editingId,
    isAdding,
    addFocusToken,
    insertAnchor,
    insertSession,
    insertFocusToken,
    highlightId,
    defaultCategoryId,
    selection,
    bulkBar,
    usage,
    usageEntity,
    usageLoading,
    usageError,
    isLabelTaken,
    onStartEdit,
    onCancelEdit,
    onSaveEdit,
    onDelete,
    onCreate,
    onCancelAdd,
    onStartInsert,
    onInsert,
    onCancelInsert,
    onPageReorder,
  } = props;
  const { t } = useTranslation();
  // 按最小页长判断而不是 pageCount > 1：调大每页条数后只剩一页时，分页条还得在，才能调回去
  const hasPagination = total > PAGE_SIZE_OPTIONS[0];

  const handleReorder = useCallback(
    (data: TDataDictionaryItem[], movedItem?: TDataDictionaryItem) => {
      if (!movedItem) return;
      onPageReorder(data, movedItem);
    },
    [onPageReorder]
  );

  const renderRow = (item: TDataDictionaryItem, index: number) => (
    <DictionaryItemRow
      key={item.id}
      item={item}
      rowNumber={pageOffset + index + 1}
      layout={layout}
      categories={dictionary.categories}
      isColored={dictionary.is_colored}
      isEditing={editingId === item.id}
      isHighlighted={highlightId === item.id}
      isSelected={selection.isSelected(item)}
      onToggleSelect={selection.toggleItem}
      usage={usage?.get(item.id)}
      usageLoading={usageLoading}
      usageError={usageError}
      isLabelTaken={isLabelTaken}
      onStartEdit={onStartEdit}
      onCancelEdit={onCancelEdit}
      onSaveEdit={onSaveEdit}
      onDelete={onDelete}
      onStartInsert={onStartInsert}
    />
  );

  const renderBody = () => {
    if (pageItems.length === 0) {
      if (isAdding) return null;
      return (
        <p className="border-t border-subtle px-4 py-12 text-center text-13 text-placeholder">
          {t(dictionary.items.length === 0 ? `${I18N}.detail.no_values` : `${I18N}.table.no_match`)}
        </p>
      );
    }
    if (layout.sorting) {
      return (
        <Sortable
          id={`dictionary-items-${dictionary.id}`}
          data={pageItems}
          keyExtractor={keyExtractor}
          onChange={handleReorder}
          render={renderRow}
        />
      );
    }
    if (!insertAnchor) return pageItems.map(renderRow);
    const insertForm = (
      <DictionaryItemForm
        key={`__insert__${insertSession}`}
        mode="create"
        layout={layout}
        initialLabel=""
        initialColor=""
        initialCategoryId={defaultCategoryId}
        categories={dictionary.categories}
        showColor={dictionary.is_colored}
        isLabelTaken={(label) => isLabelTaken(label)}
        onSubmit={onInsert}
        onCancel={onCancelInsert}
        focusToken={insertFocusToken}
      />
    );
    return pageItems.flatMap((item, index) => {
      const row = renderRow(item, index);
      if (item.id !== insertAnchor.itemId) return [row];
      return insertAnchor.placement === "above" ? [insertForm, row] : [row, insertForm];
    });
  };

  const usageLabel =
    usageEntity === "product"
      ? t(`${I18N}.table.col_usage_products`)
      : usageEntity === "project"
        ? t(`${I18N}.table.col_usage_projects`)
        : t(`${I18N}.table.col_usage`);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-subtle bg-surface-1">
        <div className="vertical-scrollbar scrollbar-sm min-h-0 overflow-auto">
          <div role="table" className="flex min-w-[720px] flex-col">
            <div
              role="row"
              style={getItemRowStyle(layout)}
              className={cn(ITEM_ROW_CLASS, "sticky top-0 z-10 h-10 bg-surface-2 text-13 font-medium text-secondary")}
            >
              {layout.sorting ? (
                <span />
              ) : (
                layout.selectable && (
                  <span className="flex items-center">
                    <Checkbox
                      className="size-3.5"
                      iconClassName="size-3"
                      checked={selection.pageChecked}
                      indeterminate={selection.pageIndeterminate}
                      disabled={!selection.pageSelectable}
                      aria-label={t(`${I18N}.table.select_page`)}
                      onChange={(event) => selection.togglePage(event.target.checked)}
                    />
                  </span>
                )
              )}
              <span>{t(`${I18N}.table.col_index`)}</span>
              <span>{t(`${I18N}.table.col_value`)}</span>
              {layout.showCategory && <span>{t(`${I18N}.table.col_category`)}</span>}
              {layout.showUsage && <span>{usageLabel}</span>}
              <span>{t(`${I18N}.table.col_created`)}</span>
              {layout.showActions && <span className="text-right">{t(`${I18N}.table.col_actions`)}</span>}
            </div>
            {isAdding && (
              <DictionaryItemForm
                key="__new__"
                mode="create"
                layout={layout}
                initialLabel=""
                initialColor=""
                initialCategoryId={defaultCategoryId}
                categories={dictionary.categories}
                showColor={dictionary.is_colored}
                isLabelTaken={(label) => isLabelTaken(label)}
                onSubmit={onCreate}
                onCancel={onCancelAdd}
                focusToken={addFocusToken}
              />
            )}
            {renderBody()}
          </div>
        </div>
      </div>
      {/* relative：悬浮批量条用 absolute bottom-full 贴在这一行顶上；没有分页时这一行沉到底部，浮条就浮在页面底部 */}
      <div className={cn("relative shrink-0", !hasPagination && "mt-auto")}>
        {bulkBar}
        {hasPagination && (
          <DictionaryItemsPagination
            className="border-t-0 bg-transparent px-0 pt-3 pb-0 text-13"
            total={total}
            page={page}
            pageCount={pageCount}
            pageSize={pageSize}
            pageSizeOptions={PAGE_SIZE_OPTIONS}
            onPageChange={onPageChange}
            onPageSizeChange={onPageSizeChange}
          />
        )}
      </div>
    </div>
  );
}
