import { useMemo, type DragEvent, type MouseEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { GripVertical } from "lucide-react";
import { Sortable } from "@plane/ui";
import { cn, renderFormattedDate } from "@plane/utils";

export type TTemplateLibraryRow = {
  id: string;
  name: string;
  description: string;
  /** 点整行进入的库详情地址 */
  href: string;
  /** 第三列：需求类型 / 产品模板的标签，空时传 null 显示「—」 */
  tag: ReactNode;
  /** 「所属模块」列的路径；空串 = 未归类。只在传了 moduleColumnLabel 时显示 */
  modulePath?: string;
  /** 两列数量：标准需求库是条目数、字段数，测试用例库是用例数、模块数 */
  counts: [number, number];
  updatedAt: string;
};

type Props = {
  rows: TTemplateLibraryRow[];
  columnLabels: { tag: string; counts: [string, string] };
  /** 传了才出「所属模块」列（标准需求库） */
  moduleColumnLabel?: string;
  /** 不传就不出「操作」列（没有管理权限） */
  onEdit?: (id: string) => void;
  onDelete?: (id: string) => void;
  /** 传了就在每行最前面常显拖动手柄，按住手柄拖动排序，松手回调新顺序（页面直接保存） */
  onReorder?: (orderedIds: string[]) => void;
  /** 按住手柄开始 / 结束拖动某一行：页面据此让左侧模块树接收拖入（把库拖进模块） */
  onRowDragStart?: (id: string) => void;
  onRowDragEnd?: () => void;
};

type TSortItem = { id: string };

// 模块级常量：Sortable 的 effect 依赖它，每次渲染新建会重订阅
const keyExtractor = (item: TSortItem) => item.id;

/** 模板中心两个资产库（标准需求库、测试用例库）的列表：同一套列，点整行进库，编辑 / 删除常显 */
export function TemplateLibraryTable({
  rows,
  columnLabels,
  moduleColumnLabel,
  onEdit,
  onDelete,
  onReorder,
  onRowDragStart,
  onRowDragEnd,
}: Props) {
  const navigate = useNavigate();
  const showActions = Boolean(onEdit || onDelete);
  const showModule = moduleColumnLabel !== undefined;
  const sortable = Boolean(onReorder);
  const columns = [
    ...(sortable ? ["16px"] : []),
    "minmax(200px,1.3fr)",
    // 多一列「所属模块」时收窄说明列的下限，1920 屏 + 两条侧栏 + 模块树下不出横向滚动
    showModule ? "minmax(180px,1.7fr)" : "minmax(220px,1.7fr)",
    "minmax(130px,0.9fr)",
    ...(showModule ? ["minmax(120px,0.9fr)"] : []),
    "88px",
    "88px",
    "120px",
    ...(showActions ? ["100px"] : []),
  ];
  const gridStyle = { gridTemplateColumns: columns.join(" ") };
  const rowClassName = cn("grid items-center gap-x-4", sortable ? "pr-5 pl-3" : "px-5");

  const stop = (event: MouseEvent) => event.stopPropagation();

  // 拖动由 Sortable 的外层包裹元素发起，dragstart 冒泡到这里时从包裹元素里找行 id；
  // 只认这种情况（拖行里的链接文字时 target 是 <a>，querySelector 找不到行，不算）
  const handleDragStart = (event: DragEvent<HTMLDivElement>) => {
    const id = (event.target as HTMLElement).querySelector?.("[data-library-row-id]")?.getAttribute("data-library-row-id");
    if (!id) return;
    // 拖拽库的 dragstart 监听挂在 document 上，比这里晚执行：手柄以外起拖会被它取消，且之后不会有 dragend。
    // 等这次事件派发完再看有没有被取消，只记真正开始的拖动，免得「正在拖」的状态一直残留
    const nativeEvent = event.nativeEvent;
    window.setTimeout(() => {
      if (!nativeEvent.defaultPrevented) onRowDragStart?.(id);
    }, 0);
  };

  // Sortable 会深比较每项数据，行里有 React 节点（标签），只把 id 交给它
  const idsKey = rows.map((row) => row.id).join(",");
  const sortItems = useMemo<TSortItem[]>(() => (idsKey ? idsKey.split(",").map((id) => ({ id })) : []), [idsKey]);
  const rowById = new Map(rows.map((row) => [row.id, row]));

  const renderRow = (row: TTemplateLibraryRow) => (
    <div
      key={row.id}
      data-library-row-id={row.id}
      className={cn(
        rowClassName,
        "h-12 cursor-pointer border-t border-subtle bg-surface-1 text-14 transition-colors hover:bg-layer-1-hover"
      )}
      style={gridStyle}
      onClick={() => navigate(row.href)}
    >
      {sortable && (
        // 只有按住手柄才拖：行本身还要能点进库
        <span
          data-sortable-drag-handle
          className="-mx-1 flex cursor-grab justify-center rounded-sm px-1 py-1.5 text-tertiary hover:bg-layer-transparent-hover hover:text-secondary active:cursor-grabbing"
          title={onRowDragStart ? "拖动可调整顺序，或拖到左侧模块上" : "拖动调整顺序"}
          onClick={stop}
        >
          <GripVertical className="size-4" aria-hidden="true" />
        </span>
      )}
      <Link to={row.href} onClick={stop} className="truncate font-medium text-primary" title={row.name}>
        {row.name}
      </Link>
      {row.description.trim() ? (
        <span className="truncate text-13 text-secondary" title={row.description}>
          {row.description}
        </span>
      ) : (
        <span className="text-placeholder">—</span>
      )}
      <span className="flex min-w-0 items-center gap-1.5">{row.tag ?? <span className="text-placeholder">—</span>}</span>
      {showModule &&
        (row.modulePath ? (
          <span className="truncate text-13 text-secondary" title={row.modulePath}>
            {row.modulePath}
          </span>
        ) : (
          <span className="text-13 text-placeholder">未归类</span>
        ))}
      {row.counts.map((value, countIndex) => (
        <span
          key={countIndex}
          className={cn("text-right tabular-nums", value > 0 ? "text-primary" : "text-placeholder")}
        >
          {value.toLocaleString()}
        </span>
      ))}
      <span className="pl-3 text-13 tabular-nums text-secondary">{renderFormattedDate(row.updatedAt, "yyyy-MM-dd")}</span>
      {showActions && (
        <span className="flex justify-end gap-4">
          {onEdit && (
            <button
              type="button"
              className="text-13 text-accent-primary hover:underline"
              onClick={(event) => {
                stop(event);
                onEdit(row.id);
              }}
            >
              编辑
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              className="text-13 text-danger-primary hover:underline"
              onClick={(event) => {
                stop(event);
                onDelete(row.id);
              }}
            >
              删除
            </button>
          )}
        </span>
      )}
    </div>
  );

  return (
    <div
      className="overflow-x-auto rounded-lg border border-subtle"
      onDragStart={handleDragStart}
      onDragEnd={() => onRowDragEnd?.()}
    >
      <div className={showModule ? "min-w-[1180px]" : "min-w-[980px]"}>
        <div className={cn(rowClassName, "h-10 bg-surface-2 text-13 font-medium text-secondary")} style={gridStyle}>
          {sortable && <span />}
          <span>名称</span>
          <span>说明</span>
          <span>{columnLabels.tag}</span>
          {showModule && <span>{moduleColumnLabel}</span>}
          <span className="text-right">{columnLabels.counts[0]}</span>
          <span className="text-right">{columnLabels.counts[1]}</span>
          <span className="pl-3">更新时间</span>
          {showActions && <span className="text-right">操作</span>}
        </div>
        {sortable ? (
          <Sortable
            id="template-library-rows"
            data={sortItems}
            keyExtractor={keyExtractor}
            onChange={(ordered) => onReorder?.(ordered.map((item) => item.id))}
            render={(item) => {
              const row = rowById.get(item.id);
              return row ? renderRow(row) : null;
            }}
          />
        ) : (
          rows.map(renderRow)
        )}
      </div>
    </div>
  );
}
