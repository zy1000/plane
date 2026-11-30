import { useCallback, useState } from "react";
import type { TDataDictionaryItem } from "@plane/types";

/**
 * 值表格的勾选（批量删除用）：跨页、跨搜索保留。
 * 结果按当前 items 和 isSelectable 求交集：选中的值被删掉、或引用数据回来后发现它被引用，都自动不算选中，不用 effect 清理。
 * 表头勾选框只管当前页里可勾的值。
 */
export const useDictionaryItemSelection = (
  items: TDataDictionaryItem[],
  pageItems: TDataDictionaryItem[],
  isSelectable: (item: TDataDictionaryItem) => boolean
) => {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const isSelected = (item: TDataDictionaryItem) => selectedIds.has(item.id) && isSelectable(item);
  const selectedItems = items.filter(isSelected);
  const selectablePageIds = pageItems.filter(isSelectable).map((item) => item.id);
  const pageSelectedCount = selectablePageIds.filter((id) => selectedIds.has(id)).length;

  const toggleItem = useCallback((item: TDataDictionaryItem, checked: boolean) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(item.id);
      else next.delete(item.id);
      return next;
    });
  }, []);

  const togglePage = (checked: boolean) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const id of selectablePageIds) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  const clear = useCallback(() => setSelectedIds(new Set()), []);

  return {
    selectedItems,
    isSelected,
    isSelectable,
    toggleItem,
    togglePage,
    clear,
    pageSelectable: selectablePageIds.length > 0,
    pageChecked: selectablePageIds.length > 0 && pageSelectedCount === selectablePageIds.length,
    pageIndeterminate: pageSelectedCount > 0 && pageSelectedCount < selectablePageIds.length,
  };
};

export type TDictionaryItemSelection = ReturnType<typeof useDictionaryItemSelection>;
