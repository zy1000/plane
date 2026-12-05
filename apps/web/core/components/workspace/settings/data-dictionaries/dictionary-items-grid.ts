import type { CSSProperties } from "react";

/** 值表格有哪些列：表头 / 数据行 / 行内表单共用，按权限、字典内容和是否在调整顺序决定 */
export type TDictionaryItemTableLayout = {
  /** 有维护权限且不在调整顺序：最前面是勾选列 */
  selectable: boolean;
  /** 调整顺序模式：最前面是拖柄列，没有勾选列和操作列 */
  sorting: boolean;
  /** 字典有分类才显示分类列 */
  showCategory: boolean;
  /** 字典值会被产品 / 项目引用才显示引用列 */
  showUsage: boolean;
  /** 有维护权限且不在调整顺序：最后是操作列 */
  showActions: boolean;
};

export const ITEM_ROW_CLASS = "grid items-center gap-3 px-4";

/** 列模板：勾选或拖柄 · 序号 · 值 · 分类 · 引用 · 添加时间 · 操作 */
export const getItemRowStyle = (layout: TDictionaryItemTableLayout): CSSProperties => {
  const columns = [
    layout.sorting ? "20px" : layout.selectable ? "16px" : null,
    "48px",
    "minmax(0,1fr)",
    layout.showCategory ? "140px" : null,
    layout.showUsage ? "96px" : null,
    "112px",
    layout.showActions ? "136px" : null,
  ].filter(Boolean);
  return { gridTemplateColumns: columns.join(" ") };
};

/** 行内表单的输入区从值列开始一直铺到最后一列 */
export const getFormFieldStyle = (layout: TDictionaryItemTableLayout): CSSProperties => ({
  gridColumn: `${layout.sorting || layout.selectable ? 3 : 2} / -1`,
});
