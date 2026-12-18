import { useCallback, useMemo } from "react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";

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
  isPinned: boolean;
  left?: number;
  /** 当前列是否位于某一段连续固定列的右边缘（横滚时显示右投影） */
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
  containerWidth: number;
};

/** 固定列总宽上限占视口宽度的比例：至少留出约 28% 给横向滚动区 */
const MAX_PINNED_WIDTH_RATIO = 0.72;
const MIN_PINNED_WIDTH_BUDGET = 240;

/**
 * 通用需求表格「单列 / 多列独立固定」引擎：
 * - 不连带固定前面未选中的列，也不改变表格原始列序；
 * - 横向滚动时，仅被用户固定的列按原顺序依次吸在视口左侧（left = 左侧所有已固定列宽之和），
 *   其余未固定列正常滚出视野；
 * - 支持子表单父分组表头按任意连续/不连续固定子列自动拆段。
 */
export const useRequirementColumnPinning = ({
  leafColumns,
  pinnedIds,
  onPinnedIdsChange,
  containerWidth,
}: TUseRequirementColumnPinningParams) => {
  const { t } = useTranslation();

  const maxPinnedWidth = useMemo(
    () =>
      containerWidth > 0
        ? Math.max(MIN_PINNED_WIDTH_BUDGET, Math.floor(containerWidth * MAX_PINNED_WIDTH_RATIO))
        : Number.POSITIVE_INFINITY,
    [containerWidth]
  );

  const layout = useMemo(() => {
    const requestedSet = new Set(pinnedIds);
    const leftById = new Map<string, number>();
    const indexById = new Map<string, number>();
    const columnById = new Map<string, TPinningLeafColumn>();
    const pinnableOptions: { id: string; label: string }[] = [];
    const activePinnedIds: string[] = [];

    let pinnedOffset = 0;
    leafColumns.forEach((col, index) => {
      indexById.set(col.id, index);
      columnById.set(col.id, col);
      const isPinnable = col.pinnable !== false;
      if (isPinnable && col.label) {
        pinnableOptions.push({ id: col.id, label: col.label });
      }
      if (isPinnable && requestedSet.has(col.id)) {
        leftById.set(col.id, pinnedOffset);
        pinnedOffset += col.width;
        activePinnedIds.push(col.id);
      }
    });

    return {
      leftById,
      indexById,
      columnById,
      pinnableOptions,
      activePinnedIds,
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
      const nextCol = leafColumns[index + 1];
      const isNextPinned = nextCol ? layout.leftById.has(nextCol.id) : false;
      return {
        isPinned,
        left,
        isPinnedEdge: isPinned && !isNextPinned,
        isPinnable,
      };
    },
    [layout, leafColumns]
  );

  /**
   * 按子表单内部叶子列的固定状态合并连续段，供二级表头第一行分组头拆段渲染。
   * 例如子表单有 10 列、只固定第 3 列时，自动拆成「前 2 列滚动 + 第 3 列 sticky + 后 7 列滚动」。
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
          // 优先在右侧未固定段淡显分组名，滚到后面时依然看得清所属子表单
          const hasPinnedBefore = cursor - seg.colSpan > 0;
          if (hasPinnedBefore) {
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
      if (pinnedIds.includes(columnId)) {
        onPinnedIdsChange(pinnedIds.filter((id) => id !== columnId));
        return;
      }
      const targetCol = layout.columnById.get(columnId);
      if (!targetCol || targetCol.pinnable === false) return;
      if (layout.pinnedTotalWidth + targetCol.width > maxPinnedWidth) {
        setToast({
          type: TOAST_TYPE.INFO,
          title: t("requirement_grid.display.pin_too_wide"),
        });
        return;
      }
      onPinnedIdsChange([...pinnedIds, columnId]);
    },
    [layout.columnById, layout.pinnedTotalWidth, maxPinnedWidth, onPinnedIdsChange, pinnedIds, t]
  );

  const clearPinnedColumns = useCallback(() => {
    if (pinnedIds.length > 0) onPinnedIdsChange([]);
  }, [onPinnedIdsChange, pinnedIds.length]);

  return {
    activePinnedIds: layout.activePinnedIds,
    pinnedTotalWidth: layout.pinnedTotalWidth,
    pinnableOptions: layout.pinnableOptions,
    getColumnPinState,
    getGroupPinSegments,
    togglePinColumn,
    clearPinnedColumns,
  };
};

export type TRequirementColumnPinning = ReturnType<typeof useRequirementColumnPinning>;
