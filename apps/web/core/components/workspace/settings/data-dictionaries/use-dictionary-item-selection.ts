import { useCallback, useState } from "react";
import type { TDataDictionaryItem } from "@plane/types";

/**
 * 值表格的勾选（批量设置分类 / 批量删除用）：跨页、跨搜索保留。
 * 结果按当前 items 求交集：选中的值被删掉后自动不算选中，不用 effect 清理。
 * 表头勾选框只管当前页。被引用的值也能勾（要能批量设置分类），批量删除时由后端跳过。
 */
export const useDictionaryItemSelection = (items: TDataDictionaryItem[], pageItems: TDataDictionaryItem[]) => {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const isSelected = (item: TDataDictionaryItem) => selectedIds.has(item.id);
  const selectedItems = items.filter(isSelected);
  const pageIds = pageItems.map((item) => item.id);
  const pageSelectedCount = pageIds.filter((id) => selectedIds.has(id)).length;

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
      for (const id of pageIds) {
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
    toggleItem,
    togglePage,
    clear,
    pageSelectable: pageIds.length > 0,
    pageChecked: pageIds.length > 0 && pageSelectedCount === pageIds.length,
    pageIndeterminate: pageSelectedCount > 0 && pageSelectedCount < pageIds.length,
  };
};

export type TDictionaryItemSelection = ReturnType<typeof useDictionaryItemSelection>;
