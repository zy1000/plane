import { useCallback, useState } from "react";
import type { IWorkspaceMember } from "@plane/types";

/**
 * 成员表格的批量勾选状态（跨页、跨视角保留；实际生效范围与当前可见且可编辑成员求交集）。
 * 表头勾选框只作用于当前页可编辑成员，自动跳过工作区所有者与已停用成员。
 */
export const useMemberSelection = (
  visibleMembers: IWorkspaceMember[],
  pageMembers: IWorkspaceMember[],
  isSelectable: (member: IWorkspaceMember) => boolean
) => {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const isSelected = useCallback((userId: string) => selectedIds.has(userId), [selectedIds]);

  const selectableVisible = visibleMembers.filter(isSelectable);
  const selectedMemberIds = selectableVisible.map((m) => m.member.id).filter((id) => selectedIds.has(id));

  const pageSelectableIds = pageMembers.filter(isSelectable).map((m) => m.member.id);
  const pageSelectedCount = pageSelectableIds.filter((id) => selectedIds.has(id)).length;

  const toggleMember = useCallback((userId: string, checked: boolean) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(userId);
      else next.delete(userId);
      return next;
    });
  }, []);

  const togglePage = useCallback(
    (checked: boolean) => {
      setSelectedIds((current) => {
        const next = new Set(current);
        for (const id of pageSelectableIds) {
          if (checked) next.add(id);
          else next.delete(id);
        }
        return next;
      });
    },
    [pageSelectableIds]
  );

  const clear = useCallback(() => setSelectedIds(new Set()), []);

  return {
    selectedMemberIds,
    selectedCount: selectedMemberIds.length,
    isSelected,
    toggleMember,
    togglePage,
    clear,
    pageSelectable: pageSelectableIds.length > 0,
    pageChecked: pageSelectableIds.length > 0 && pageSelectedCount === pageSelectableIds.length,
    pageIndeterminate: pageSelectedCount > 0 && pageSelectedCount < pageSelectableIds.length,
  };
};
