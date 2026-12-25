"use client";

import { useMemo, useState } from "react";
import { ArrowDownToLine, ArrowUpToLine, ChevronRight, MoreHorizontal, Trash2 } from "lucide-react";
import { v4 as uuidv4 } from "uuid";
import { useLocalStorage } from "@plane/hooks";
import { useTranslation } from "@plane/i18n";
import type {
  TRequirementAssetRef,
  TRequirementData,
  TRequirementField,
  TRequirementFormRow,
  TRequirementValue,
} from "@plane/types";
import { AlertModalCore, CustomMenu } from "@plane/ui";
import { cn } from "@plane/utils";
import {
  getFormRows,
  isBlankFormRow,
  LeafEditor,
  LeafValue,
  MenuRowLabel,
} from "@/components/requirements/requirement-grid-shared";
import { SubformRowHandle } from "@/components/requirements/subform-row-handle";
import {
  getSubformDropEdgeClass,
  moveFormRow,
  useSubformRowDnd,
} from "@/components/requirements/use-subform-row-dnd";

/**
 * 子表单区：一个需求类型可以定义任意多个 form 字段。
 *
 * 每个 form 单独成块并不难，难的是「四五个子表单一路铺下来，子需求和变更轨迹被顶到
 * 几屏之外」。所以全部收进这一个区里：顶部一排索引胶囊给跳转与总量，下面每块各自
 * 折叠。只有一个子表单时索引胶囊不出现，退化成朴素的一块表格，不白加一层。
 */
type TProps = {
  /** 已按 sort_order 排好的 form 字段 */
  forms: TRequirementField[];
  data: TRequirementData;
  workspaceSlug: string;
  /** 这份子表单区的作用域 id（拖拽分组的命名空间），同时是内联资源的默认归属 */
  entityId: string;
  /**
   * 富文本内联资源的归属方：产品或标准库 id。详情页的 entityId 是需求 id（要与盖在
   * 上面的建行弹窗区分开），但后端只认产品/标准库，所以归属方得单独给。
   */
  assetEntityId?: string;
  readOnly: boolean;
  /** 默认展开几块：抽屉 1、整页 2 —— 版面宽窄不同，能一眼看到的量也不同 */
  defaultOpenCount: number;
  /**
   * 空表单是否也进默认展开。只读详情关掉（展开一块「暂无数据」白占版面）；
   * 可编辑时要开 —— 没行也得看见表头和「添加行」，否则空表单等于没法填。
   */
  defaultOpenEmpty?: boolean;
  /** 折叠态的存储命名空间，按需求类型区分 */
  storageKey: string;
  onChange: (data: TRequirementData) => void;
  onUpload: (file: globalThis.File, imageOnly: boolean) => Promise<TRequirementAssetRef>;
};

export const RequirementSubformSection = (props: TProps) => {
  const {
    forms,
    data,
    workspaceSlug,
    entityId,
    assetEntityId = entityId,
    readOnly,
    defaultOpenCount,
    defaultOpenEmpty = false,
    storageKey,
    onChange,
    onUpload,
  } = props;
  const { t } = useTranslation();
  const { storedValue: openIds, setValue: setOpenIds } = useLocalStorage<string[] | null>(storageKey, null);
  /** 行菜单 portal 宿主：表格自己会横滚，菜单挂在滚动容器里会被裁掉 */
  const [menuPortalEl, setMenuPortalEl] = useState<HTMLDivElement | null>(null);
  /** 点索引胶囊后要滚过去，滚动容器由调用方决定，所以只记 id 让 ref 回调去做 */
  const [pendingScrollId, setPendingScrollId] = useState<string | null>(null);
  /** 已存的全空行默认不展示；点「添加行」才把其中一行露出来，避免预置空格子 */
  const [visibleEmptyRowIds, setVisibleEmptyRowIds] = useState<Set<string>>(() => new Set());
  /** 待删除的子表单行；菜单点删除只是暂存，真正的过滤要等确认弹窗提交 */
  const [rowToDelete, setRowToDelete] = useState<{ form: TRequirementField; rowId: string } | null>(null);

  const rowsByForm = useMemo(
    () => Object.fromEntries(forms.map((form) => [form.id, getFormRows(data, form.id)])),
    [data, forms]
  );

  /**
   * 没存过折叠态时的缺省：按顺序展开前 N 块。
   * 只读空表单默认折叠；可编辑（含建行弹窗）靠 defaultOpenEmpty 把空表单也展开。
   */
  const defaultOpenIds = useMemo(() => {
    const candidates = defaultOpenEmpty
      ? forms
      : forms.filter((form) => (rowsByForm[form.id] ?? []).some((row) => !isBlankFormRow(row)));
    return candidates.slice(0, defaultOpenCount).map((form) => form.id);
  }, [defaultOpenCount, defaultOpenEmpty, forms, rowsByForm]);

  const effectiveOpenIds = openIds ?? defaultOpenIds;

  const toggle = (formId: string) =>
    setOpenIds(
      effectiveOpenIds.includes(formId)
        ? effectiveOpenIds.filter((id) => id !== formId)
        : [...effectiveOpenIds, formId]
    );

  const jumpTo = (formId: string) => {
    if (!effectiveOpenIds.includes(formId)) setOpenIds([...effectiveOpenIds, formId]);
    setPendingScrollId(formId);
  };

  const writeRows = (formId: string, rows: TRequirementFormRow[]) => onChange({ ...data, [formId]: rows });

  const revealEmptyRow = (rowId: string) =>
    setVisibleEmptyRowIds((prev) => (prev.has(rowId) ? prev : new Set(prev).add(rowId)));

  const addRow = (form: TRequirementField) => {
    const rows = rowsByForm[form.id] ?? [];
    const hiddenBlank = rows.find((row) => isBlankFormRow(row) && !visibleEmptyRowIds.has(row.id));
    if (hiddenBlank) {
      revealEmptyRow(hiddenBlank.id);
    } else {
      // 子行自带 UUID：复制整行需求时要靠它重新分配，撞 id 会让两行的表单行互相串写
      const id = uuidv4();
      revealEmptyRow(id);
      writeRows(form.id, [...rows, { id, values: {} }]);
    }
    if (!effectiveOpenIds.includes(form.id)) setOpenIds([...effectiveOpenIds, form.id]);
  };

  /** 在指定位置插入空行。addRow 是它的「插到末尾」特例，但还要负责展开本块，所以分开写 */
  const insertRow = (form: TRequirementField, index: number) => {
    if (index < 0) return;
    const rows = [...(rowsByForm[form.id] ?? [])];
    const id = uuidv4();
    rows.splice(index, 0, { id, values: {} });
    revealEmptyRow(id);
    writeRows(form.id, rows);
  };

  const removeRow = (form: TRequirementField, rowId: string) =>
    writeRows(
      form.id,
      (rowsByForm[form.id] ?? []).filter((row) => row.id !== rowId)
    );

  const confirmRemoveRow = () => {
    if (!rowToDelete) return;
    removeRow(rowToDelete.form, rowToDelete.rowId);
    setRowToDelete(null);
  };

  const setCell = (form: TRequirementField, rowId: string, childId: string, value: TRequirementValue) =>
    writeRows(
      form.id,
      (rowsByForm[form.id] ?? []).map((row) =>
        row.id === rowId ? { ...row, values: { ...row.values, [childId]: value } } : row
      )
    );

  /**
   * 拖拽只重排数组，写回复用 writeRows —— 保存链路与增删行完全一致。
   *
   * 作用域带上 entityId：建行弹窗盖在详情页上时，同一个需求类型的两份子表单区会同时挂着，
   * 只用 form.id 划范围的话两边的行会互为放置目标，一拖就写错记录。
   */
  const { getRowRef, getDropRef, isDragging, dropEdgeOf } = useSubformRowDnd({
    onReorder: ({ groupId, sourceRowId, targetRowId, edge }) => {
      const formId = groupId.slice(entityId.length + 1);
      const rows = rowsByForm[formId] ?? [];
      const next = moveFormRow(rows, sourceRowId, targetRowId, edge);
      // 落在相邻那条边上等于没动，别白发一次 PATCH
      if (next !== rows) writeRows(formId, next);
    },
  });

  if (!forms.length) return null;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div ref={setMenuPortalEl} />
      {forms.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {forms.map((form) => {
            const count = (rowsByForm[form.id] ?? []).filter((row) => !isBlankFormRow(row)).length;
            return (
              <button
                key={form.id}
                type="button"
                onClick={() => jumpTo(form.id)}
                className={cn(
                  "inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-caption-md-medium transition-colors",
                  "border-subtle bg-surface-1 text-secondary hover:border-accent-subtle hover:text-primary",
                  count === 0 && "text-placeholder"
                )}
              >
                <span className="max-w-40 truncate">{form.name}</span>
                <span className="text-10 font-medium tabular-nums">{count}</span>
              </button>
            );
          })}
        </div>
      )}

      {forms.map((form) => {
        const storedRows = rowsByForm[form.id] ?? [];
        const rows = storedRows.filter((row) => !isBlankFormRow(row) || visibleEmptyRowIds.has(row.id));
        const filledCount = storedRows.filter((row) => !isBlankFormRow(row)).length;
        const isOpen = effectiveOpenIds.includes(form.id);
        const columns = form.children.filter((child) => child.is_active);
        return (
          <div
            key={form.id}
            ref={(node) => {
              if (node && pendingScrollId === form.id) {
                node.scrollIntoView({ block: "nearest", behavior: "smooth" });
                setPendingScrollId(null);
              }
            }}
            className="min-w-0 overflow-hidden rounded-md border border-subtle"
          >
            {/* 标题行：表名 + 行数，右侧「添加行」+ 折叠箭头；与抽屉其它区块标题同一节奏 */}
            <div
              className={cn(
                "flex h-10 items-center gap-2 bg-surface-2 pr-1.5 pl-3",
                isOpen && "border-b border-subtle"
              )}
            >
              <button
                type="button"
                onClick={() => toggle(form.id)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left text-body-xs-semibold text-primary"
              >
                <span className="truncate">{form.name}</span>
                {form.is_required && <span className="shrink-0 text-danger-primary">*</span>}
                <span className="shrink-0 text-caption-md-regular font-normal text-tertiary">
                  {filledCount
                    ? t("requirement_detail.subform.row_count", { count: filledCount })
                    : t("requirement_detail.subform.empty")}
                </span>
              </button>
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => addRow(form)}
                  className="inline-flex h-7 shrink-0 items-center rounded-md px-2 text-body-xs-medium text-accent-primary transition-colors hover:bg-accent-subtle"
                >
                  {t("requirement_detail.subform.add_row")}
                </button>
              )}
              <button
                type="button"
                onClick={() => toggle(form.id)}
                aria-expanded={isOpen}
                aria-label={isOpen ? "收起" : "展开"}
                title={isOpen ? "收起" : "展开"}
                className="flex size-7 shrink-0 items-center justify-center rounded-md text-tertiary transition-colors hover:bg-layer-transparent-hover hover:text-secondary"
              >
                <ChevronRight className={cn("size-3.5 transition-transform duration-200", isOpen && "rotate-90")} />
              </button>
            </div>

            {isOpen && columns.length > 0 && (rows.length > 0 || !readOnly) && (
              // 列少时铺满卡片，避免两列表飘在整宽空白左边；列多时 min-w 把表撑出容器，这块自己横滚
              // 可编辑的空表也要把表头和「添加行」露出来，否则没数据就等于没入口
              <div className="horizontal-scrollbar scrollbar-sm overflow-x-auto">
                <table className="w-full min-w-full border-separate border-spacing-0 text-left">
                  <thead>
                    <tr>
                      {/* 序号与单行操作合并左吸固定，宽表横滚时仍可随时插删 */}
                      <th
                        className={cn(
                          "sticky left-0 z-[2] whitespace-nowrap border-b border-subtle bg-surface-1 px-2 py-2 text-center text-caption-md-medium text-tertiary",
                          readOnly
                            ? "w-12 min-w-12"
                            : "w-16 min-w-16 border-r shadow-[3px_0_6px_-3px_rgba(15,23,42,0.08)]"
                        )}
                      >
                        {t("requirement_detail.subform.row_number")}
                      </th>
                      {columns.map((child) => (
                        <th
                          key={child.id}
                          className="min-w-36 whitespace-nowrap border-b border-subtle bg-surface-1 px-3 py-2 text-caption-md-medium text-tertiary"
                        >
                          {child.name}
                          {child.is_required && <span className="ml-0.5 text-danger-primary">*</span>}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, index) => {
                      const rowKey = `${form.id}:${row.id}`;
                      const storedIndex = storedRows.findIndex((item) => item.id === row.id);
                      const isLastBodyRow = index === rows.length - 1;
                      const rowBottomBorder = isLastBodyRow ? "" : "border-b border-subtle";
                      // 指示线与拖动态画在每个单元格上：<tr> 在 border-separate 下吃不住阴影
                      const dragClass = readOnly
                        ? ""
                        : cn(getSubformDropEdgeClass(dropEdgeOf(rowKey)), isDragging(rowKey) && "opacity-40");
                      const dragPayload = { groupId: `${entityId}:${form.id}`, rowId: row.id, rowKey };
                      const rowActionMenu = !readOnly ? (
                        <CustomMenu
                          ariaLabel={t("requirement_detail.subform.row_actions")}
                          customButton={
                            <span className="grid size-6 place-items-center rounded text-placeholder transition-colors group-hover:text-secondary hover:bg-layer-transparent-hover hover:text-primary">
                              <MoreHorizontal className="size-3.5" />
                            </span>
                          }
                          placement="bottom-start"
                          portalElement={menuPortalEl}
                        >
                          <CustomMenu.MenuItem onClick={() => insertRow(form, storedIndex)}>
                            <MenuRowLabel
                              icon={ArrowUpToLine}
                              label={t("requirement_detail.subform.insert_above")}
                            />
                          </CustomMenu.MenuItem>
                          <CustomMenu.MenuItem onClick={() => insertRow(form, storedIndex + 1)}>
                            <MenuRowLabel
                              icon={ArrowDownToLine}
                              label={t("requirement_detail.subform.insert_below")}
                            />
                          </CustomMenu.MenuItem>
                          <CustomMenu.MenuItem onClick={() => setRowToDelete({ form, rowId: row.id })}>
                            <MenuRowLabel icon={Trash2} label={t("delete")} tone="danger" />
                          </CustomMenu.MenuItem>
                        </CustomMenu>
                      ) : undefined;
                      return (
                        <tr key={row.id} className="group">
                          <td
                            /*
                             * 可拖的是编号格本身，不是整条 <tr> —— 与网格保持同一套结构。
                             * 其余单元格只注册成放置目标，于是落点范围仍然是整行。
                             */
                            ref={readOnly ? undefined : getRowRef(rowKey, dragPayload)}
                            className={cn(
                              "sticky left-0 z-[1] bg-surface-1 px-1 py-2 text-center align-top text-body-xs-regular text-placeholder tabular-nums",
                              readOnly
                                ? "w-12 min-w-12"
                                : "w-16 min-w-16 border-r border-subtle shadow-[3px_0_6px_-3px_rgba(15,23,42,0.08)]",
                              rowBottomBorder,
                              !readOnly && "cursor-grab active:cursor-grabbing",
                              dragClass
                            )}
                          >
                            <SubformRowHandle
                              index={index + 1}
                              label={t("requirement_detail.subform.reorder_row")}
                              draggable={!readOnly}
                              actions={rowActionMenu}
                            />
                          </td>
                          {columns.map((child) => (
                            <td
                              key={child.id}
                              ref={readOnly ? undefined : getDropRef(`${rowKey}#${child.id}`, dragPayload)}
                              className={cn("px-3 py-2 align-top", rowBottomBorder, dragClass)}
                            >
                              {readOnly ? (
                                <LeafValue
                                  field={child}
                                  value={row.values?.[child.id]}
                                  siblings={row.values}
                                  workspaceSlug={workspaceSlug}
                                />
                              ) : (
                                <LeafEditor
                                  field={child}
                                  value={row.values?.[child.id]}
                                  siblings={row.values}
                                  workspaceSlug={workspaceSlug}
                                  entityId={assetEntityId}
                                  onChange={(value) => setCell(form, row.id, child.id, value)}
                                  onUpload={onUpload}
                                  deferTextCommit
                                  /*
                                   * 这张小表的格子自带 px-2.5 py-1.5、表头才 caption-sm，走不了
                                   * 主网格那套铺满整格的控件（44px 行高 + px-page-x 会把它撑坏）
                                   */
                                  variant="compact"
                                />
                              )}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                    {rows.length === 0 && !readOnly && (
                      // 「添加行」只保留表头右侧那一个入口，空态只负责引导；必填的子表说清「至少一行」
                      <tr>
                        <td
                          colSpan={columns.length + 1}
                          className="px-3 py-4 text-center text-body-xs-regular text-placeholder"
                        >
                          {t(
                            form.is_required
                              ? "requirement_detail.subform.empty_add_required"
                              : "requirement_detail.subform.empty_add"
                          )}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {isOpen && columns.length === 0 && (
              <p className="px-2.5 py-3 text-body-xs-regular text-placeholder">
                {t("requirement_detail.subform.no_fields")}
              </p>
            )}
          </div>
        );
      })}

      <AlertModalCore
        isOpen={rowToDelete !== null}
        isSubmitting={false}
        handleClose={() => setRowToDelete(null)}
        handleSubmit={confirmRemoveRow}
        title={t("requirement_detail.subform.delete_row_title")}
        content={t("requirement_detail.subform.delete_row_description")}
        primaryButtonText={{ default: t("delete"), loading: t("deleting") }}
        secondaryButtonText={t("cancel")}
      />
    </div>
  );
};
