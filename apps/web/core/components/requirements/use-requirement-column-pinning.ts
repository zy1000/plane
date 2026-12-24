import { useCallback, useMemo } from "react";

export type TPinningLeafColumn = {
  /** 叶子列 ID（内置列 key / 附加列 key / 字段 UUID / 子表单子字段 UUID / 内部不可选占位列 ID） */
  id: string;
  /** 展示给用户的列名（「显示」面板使用） */
  label?: string;
  /** 当前像素宽度（含列宽拖拽覆盖值） */
  width: number;
  /** 是否允许被用户独立固定；默认 true。行号、操作沟槽、兜底槽、末尾操作列设为 false */
  pinnable?: boolean;
};

export type TColumnPinState = {
  /** 当前列是否位于左侧固定区内（第 0 列至固定边界列之间，含结构列） */
  isPinned: boolean;
  left?: number;
  /** 当前列是否为最右侧固定边界列（常显取消固定按钮，横滚时显示右投影） */
  isPinnedEdge: boolean;
  isPinnable: boolean;
};

export type TGroupPinSegment = {
  isPinned: boolean;
  colSpan: number;
  left?: number;
  isEdge: boolean;
  showLabel: boolean;
};

type TUseRequirementColumnPinningParams = {
  leafColumns: TPinningLeafColumn[];
  pinnedIds: string[];
  onPinnedIdsChange: (nextIds: string[]) => void;
  containerWidth?: number;
};

/**
 * 通用需求表格「前缀冻结（固定到此列）」引擎：
 * - 参照 Excel / 简道云冻结列：固定某列时，将该列及其左侧全部列（含兜底槽、子表单行号等结构列）
 *   一并吸在视口左侧，不改变表格原始列序；
 * - 仅在最右侧固定边界列常显取消固定按钮，其余列（含固定区内部列与右侧列）点击直接将固定边界调整到该列；
 * - 不对固定列总宽做上限拦截，用户可自由固定任意列。
 */
export const useRequirementColumnPinning = ({
  leafColumns,
  pinnedIds,
  onPinnedIdsChange,
}: TUseRequirementColumnPinningParams) => {
  const layout = useMemo(() => {
    const requestedSet = new Set(pinnedIds);
    const leftById = new Map<string, number>();
    const indexById = new Map<string, number>();
    const columnById = new Map<string, TPinningLeafColumn>();
    const pinnableOptions: { id: string; label: string }[] = [];

    let pinnedEndIndex = -1;

    leafColumns.forEach((col, index) => {
      indexById.set(col.id, index);
      columnById.set(col.id, col);

      const isPinnable = col.pinnable !== false;
      if (isPinnable && col.label) {
        pinnableOptions.push({ id: col.id, label: col.label });
      }
      if (isPinnable && requestedSet.has(col.id)) {
        pinnedEndIndex = index;
      }
    });

    const activePinnedIds: string[] = [];
    let pinnedOffset = 0;
    if (pinnedEndIndex >= 0) {
      for (let i = 0; i <= pinnedEndIndex; i += 1) {
        const col = leafColumns[i];
        leftById.set(col.id, pinnedOffset);
        pinnedOffset += col.width;
        if (col.pinnable !== false) {
          activePinnedIds.push(col.id);
        }
      }
    }

    const pinnedEdgeId = pinnedEndIndex >= 0 ? leafColumns[pinnedEndIndex].id : null;

    return {
      leftById,
      indexById,
      columnById,
      pinnableOptions,
      activePinnedIds,
      pinnedEdgeId,
      pinnedEndIndex,
      pinnedTotalWidth: pinnedOffset,
    };
  }, [leafColumns, pinnedIds]);

  const getColumnPinState = useCallback(
    (columnId: string): TColumnPinState => {
      const index = layout.indexById.get(columnId);
      if (index === undefined) {
        return { isPinned: false, left: undefined, isPinnedEdge: false, isPinnable: false };
      }
      const col = layout.columnById.get(columnId);
      const isPinnable = col?.pinnable !== false;
      const left = layout.leftById.get(columnId);
      const isPinned = left !== undefined;
      return {
        isPinned,
        left,
        isPinnedEdge: isPinned && index === layout.pinnedEndIndex,
        isPinnable,
      };
    },
    [layout]
  );

  /**
   * 按子表单内部叶子列的固定状态合并连续段，供二级表头第一行分组头拆段渲染。
   * 前缀固定下，子表单最多拆为「左侧固定段 + 右侧滚动段」两段。
   */
  const getGroupPinSegments = useCallback(
    (leafIds: string[]): TGroupPinSegment[] => {
      if (!leafIds.length) return [];
      const segments: TGroupPinSegment[] = [];
      for (let i = 0; i < leafIds.length; i += 1) {
        const id = leafIds[i];
        const left = layout.leftById.get(id);
        const isPinned = left !== undefined;
        const prev = segments[segments.length - 1];
        if (prev && prev.isPinned === isPinned) {
          prev.colSpan += 1;
        } else {
          segments.push({
            isPinned,
            colSpan: 1,
            left: isPinned ? left : undefined,
            isEdge: false,
            showLabel: false,
          });
        }
      }

      const hasAnyPinned = segments.some((seg) => seg.isPinned);
      if (!hasAnyPinned) {
        segments[0].showLabel = true;
        return segments;
      }

      // 定位每段结束叶子列，用于判断固定段右边是否紧贴非固定列（显示右投影）
      let cursor = 0;
      let shownUnpinnedLabel = false;
      for (const seg of segments) {
        const endLeafId = leafIds[cursor + seg.colSpan - 1];
        cursor += seg.colSpan;
        if (seg.isPinned) {
          seg.showLabel = true;
          seg.isEdge = getColumnPinState(endLeafId).isPinnedEdge;
        } else if (!shownUnpinnedLabel && seg.colSpan >= 1) {
          // 右侧未固定段淡显分组名，滚到后面时依然看得清所属子表单；仅剩操作沟槽时不重复显示
          const hasPinnedBefore = cursor - seg.colSpan > 0;
          const isOnlyGutter = seg.colSpan === 1 && endLeafId.endsWith("::gutter");
          if (hasPinnedBefore && !isOnlyGutter) {
            seg.showLabel = true;
            shownUnpinnedLabel = true;
          }
        }
      }
      return segments;
    },
    [getColumnPinState, layout.leftById]
  );

  const togglePinColumn = useCallback(
    (columnId: string) => {
      if (layout.pinnedEdgeId === columnId) {
        onPinnedIdsChange([]);
        return;
      }
      const targetIndex = layout.indexById.get(columnId);
      if (targetIndex === undefined) return;
      const targetCol = leafColumns[targetIndex];
      if (!targetCol || targetCol.pinnable === false) return;

      const nextPinnedIds: string[] = [];
      for (let i = 0; i <= targetIndex; i += 1) {
        if (leafColumns[i].pinnable !== false) {
          nextPinnedIds.push(leafColumns[i].id);
        }
      }
      onPinnedIdsChange(nextPinnedIds);
    },
    [layout.indexById, layout.pinnedEdgeId, leafColumns, onPinnedIdsChange]
  );

  const clearPinnedColumns = useCallback(() => {
    if (pinnedIds.length > 0) onPinnedIdsChange([]);
  }, [onPinnedIdsChange, pinnedIds.length]);

  return {
    activePinnedIds: layout.activePinnedIds,
    pinnedEdgeId: layout.pinnedEdgeId,
    pinnedTotalWidth: layout.pinnedTotalWidth,
    pinnableOptions: layout.pinnableOptions,
    getColumnPinState,
    getGroupPinSegments,
    togglePinColumn,
    clearPinnedColumns,
  };
};

export type TRequirementColumnPinning = ReturnType<typeof useRequirementColumnPinning>;
