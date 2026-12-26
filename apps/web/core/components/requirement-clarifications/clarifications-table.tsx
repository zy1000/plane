import { useMemo } from "react";
import type { ReactNode } from "react";
import { useParams } from "react-router";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@plane/propel/table";
import type { IUserLite, TDataDictionary, TRequirementClarification, TRequirementClarificationStatus } from "@plane/types";
import { Avatar, AvatarGroup, Checkbox, CustomMenu, Loader } from "@plane/ui";
import { cn, getFileURL } from "@plane/utils";
import { BulkOperationsBar } from "@/components/common/bulk-operations-bar";
import { ResizableTableHead, useColumnWidths } from "@/components/common/resizable-table-head";
import { TableExternalLink } from "@/components/common/table-external-link";
import { handleTableRowClick } from "@/helpers/table-interaction";
import { DictionaryValueTag, resolveDictionaryItemColor } from "@/components/data-dictionaries";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { RequirementGridPagination } from "@/components/requirements/requirement-grid-pagination";
import {
  CLARIFICATION_COLUMNS,
  DEFAULT_CLARIFICATION_COLUMN_WIDTHS,
  type TClarificationColumnKey,
} from "./columns";
import {
  CLARIFICATION_FIELD_LABELS,
  CLARIFICATION_STATUSES,
  CLARIFICATION_STATUS_LABEL,
  ClarificationStatusBadge,
} from "./constants";

type Props = {
  items: TRequirementClarification[];
  isLoading: boolean;
  storageKey: string;
  projectId?: string;
  productCategoryDictionary: TDataDictionary | null;
  hiddenColumns: string[];
  selectedIds: string[];
  onSelectionChange: (ids: string[]) => void;
  pageIndex: number;
  perPage: number;
  onPageChange: (page: number) => void;
  onPerPageChange: (perPage: number) => void;
  canEdit: boolean;
  canDelete: boolean;
  onOpenDetail: (id: string, editMode?: boolean) => void;
  onDeleteOne: (item: TRequirementClarification) => void;
  onBulkStatus: (status: TRequirementClarificationStatus) => void;
  onBulkAssignee: (assigneeId: string) => void;
  onBulkDelete: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
};

const UserCell = ({ user }: { user: IUserLite | null }) => {
  if (!user) return <span className="text-placeholder">—</span>;
  return (
    <span className="inline-flex max-w-full items-center gap-1.5">
      <Avatar name={user.display_name} src={getFileURL(user.avatar_url ?? "")} showTooltip={false} size="sm" />
      <span className="truncate text-13 text-primary">{user.display_name}</span>
    </span>
  );
};

const UsersCell = ({ users }: { users: IUserLite[] }) => {
  if (!users.length) return <span className="text-placeholder">—</span>;
  if (users.length === 1) return <UserCell user={users[0]} />;
  const names = users.map((u) => u.display_name).join("、");
  return (
    <span className="inline-flex max-w-full items-center gap-1.5" title={names}>
      <AvatarGroup max={2} showTooltip={false}>
        {users.map((u) => (
          <Avatar key={u.id} name={u.display_name} src={getFileURL(u.avatar_url ?? "")} showTooltip={false} size="sm" />
        ))}
      </AvatarGroup>
      <span className="truncate text-13 text-primary">{names}</span>
    </span>
  );
};

export function ClarificationsTable(props: Props) {
  const {
    items,
    isLoading,
    storageKey,
    projectId,
    productCategoryDictionary,
    hiddenColumns,
    selectedIds,
    onSelectionChange,
    pageIndex,
    perPage,
    onPageChange,
    onPerPageChange,
    canEdit,
    canDelete,
    onOpenDetail,
    onDeleteOne,
    onBulkStatus,
    onBulkAssignee,
    onBulkDelete,
    emptyTitle = "暂无需求澄清",
    emptyDescription = "当前范围下尚未创建需求澄清记录，可通过右上角新建或导入 Excel 添加。",
  } = props;

  const { workspaceSlug } = useParams();
  const { widthOf, setWidth } = useColumnWidths(DEFAULT_CLARIFICATION_COLUMN_WIDTHS, storageKey);
  const hiddenSet = useMemo(() => new Set(hiddenColumns), [hiddenColumns]);
  const visibleColumns = useMemo(
    () => CLARIFICATION_COLUMNS.filter((col) => !hiddenSet.has(col.key)),
    [hiddenSet]
  );

  const pagedItems = useMemo(
    () => items.slice(pageIndex * perPage, (pageIndex + 1) * perPage),
    [items, pageIndex, perPage]
  );

  const showSelection = canEdit || canDelete;
  const tableMinWidth = useMemo(() => {
    const selectionWidth = showSelection ? 40 : 0;
    const actionsWidth = canEdit || canDelete ? 108 : 0;
    const colsWidth = visibleColumns.reduce((sum, col) => sum + widthOf(col.key), 0);
    return selectionWidth + widthOf("code") + colsWidth + actionsWidth;
  }, [showSelection, canEdit, canDelete, visibleColumns, widthOf]);
  const allPageSelected = pagedItems.length > 0 && pagedItems.every((row) => selectedIds.includes(row.id));

  const toggleAllOnPage = () => {
    if (allPageSelected) {
      const pageIdSet = new Set(pagedItems.map((r) => r.id));
      onSelectionChange(selectedIds.filter((id) => !pageIdSet.has(id)));
    } else {
      const merged = new Set([...selectedIds, ...pagedItems.map((r) => r.id)]);
      onSelectionChange([...merged]);
    }
  };

  const toggleOne = (id: string) => {
    if (selectedIds.includes(id)) onSelectionChange(selectedIds.filter((x) => x !== id));
    else onSelectionChange([...selectedIds, id]);
  };

  const renderCell = (row: TRequirementClarification, key: TClarificationColumnKey): ReactNode => {
    switch (key) {
      case "question":
        return (
          <span className="block truncate font-medium text-primary" title={row.question_stripped}>
            {row.question_stripped || "—"}
          </span>
        );
      case "original_requirement":
        return (
          <span className="block truncate text-secondary" title={row.original_requirement_stripped}>
            {row.original_requirement_stripped || "—"}
          </span>
        );
      case "answer":
        return row.answer_stripped ? (
          <span className="block truncate text-primary" title={row.answer_stripped}>
            {row.answer_stripped}
          </span>
        ) : (
          <span className="text-placeholder">—</span>
        );
      case "status":
        return <ClarificationStatusBadge status={row.status} />;
      case "assignee":
        return <UserCell user={row.assignee_detail} />;
      case "proposer": {
        const list = row.proposers_detail?.length
          ? row.proposers_detail
          : row.proposer_detail
            ? [row.proposer_detail]
            : [];
        return <UsersCell users={list} />;
      }
      case "open_date":
        return <span className="whitespace-nowrap text-secondary tabular-nums">{row.open_date}</span>;
      case "product_categories": {
        const list = row.product_categories_detail;
        if (!list.length) return <span className="text-placeholder">—</span>;
        return (
          <div className="flex items-center gap-1 overflow-hidden">
            <DictionaryValueTag
              label={list[0].label}
              color={resolveDictionaryItemColor(list[0], productCategoryDictionary ?? undefined)}
            />
            {list.length > 1 && (
              <span className="shrink-0 rounded bg-layer-2 px-1.5 py-0.5 text-11 text-tertiary">
                +{list.length - 1}
              </span>
            )}
          </div>
        );
      }
      case "ref_doc":
        return row.ref_doc ? (
          <span className="block truncate text-secondary" title={row.ref_doc}>
            {row.ref_doc}
          </span>
        ) : (
          <span className="text-placeholder">—</span>
        );
      case "page_section":
        return row.page_section ? (
          <span className="block truncate text-secondary" title={row.page_section}>
            {row.page_section}
          </span>
        ) : (
          <span className="text-placeholder">—</span>
        );
      case "linked_requirements": {
        const chips = [
          ...row.dev_requirements.map((r) => ({
            id: r.id,
            code: r.display_id,
            title: r.title,
            href:
              workspaceSlug && r.product_id
                ? `/${workspaceSlug}/products/${r.product_id}/requirements/${r.id}`
                : undefined,
          })),
          ...row.customer_requirements.map((r) => ({
            id: r.id,
            code: r.code,
            title: r.title,
            href:
              workspaceSlug && r.project_id
                ? `/${workspaceSlug}/projects/${r.project_id}/requirements/customer/${r.id}`
                : undefined,
          })),
        ];
        if (!chips.length) return <span className="text-placeholder">—</span>;
        const first = chips[0];
        return (
          <div className="flex items-center gap-1.5 overflow-hidden">
            {first.href ? (
              <TableExternalLink href={first.href} title={first.title || first.code} className="font-mono text-12">
                <span className="truncate">{first.code}</span>
              </TableExternalLink>
            ) : (
              <span className="truncate font-mono text-12 text-secondary" title={first.title || first.code}>
                {first.code}
              </span>
            )}
            {chips.length > 1 && (
              <span className="shrink-0 rounded bg-layer-2 px-1.5 py-0.5 text-11 text-tertiary">
                +{chips.length - 1}
              </span>
            )}
          </div>
        );
      }
      case "close_date":
        return row.close_date ? (
          <span className="whitespace-nowrap text-secondary tabular-nums">{row.close_date}</span>
        ) : (
          <span className="text-placeholder">—</span>
        );
      case "remark":
        return row.remark ? (
          <span className="block truncate text-secondary" title={row.remark}>
            {row.remark}
          </span>
        ) : (
          <span className="text-placeholder">—</span>
        );
      default:
        return null;
    }
  };

  if (isLoading) {
    return (
      <div className="flex-1 p-6">
        <Loader className="space-y-3">
          <Loader.Item height="40px" />
          <Loader.Item height="40px" />
          <Loader.Item height="40px" />
          <Loader.Item height="40px" />
        </Loader>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface-1">
      {pagedItems.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
          <h3 className="text-15 font-semibold text-primary">{emptyTitle}</h3>
          <p className="mt-1.5 text-13 text-tertiary">{emptyDescription}</p>
        </div>
      ) : (
        <div className="horizontal-scrollbar vertical-scrollbar scrollbar-lg min-h-0 min-w-0 flex-1 overflow-auto">
          <Table
            className="w-full table-fixed border-separate border-spacing-0"
            style={{ minWidth: tableMinWidth }}
            wrapperClassName="overflow-visible"
          >
            <colgroup>
              {showSelection && <col style={{ width: 40 }} />}
              <col style={visibleColumns.length > 0 ? { width: widthOf("code") } : undefined} />
              {visibleColumns.map((col, idx) => (
                <col
                  key={col.key}
                  style={idx === visibleColumns.length - 1 ? undefined : { width: widthOf(col.key) }}
                />
              ))}
              {(canEdit || canDelete) && <col style={{ width: 108 }} />}
            </colgroup>
            <TableHeader className="sticky top-0 z-10 bg-layer-1">
              <TableRow className="border-0 bg-layer-1 hover:bg-layer-1">
                {showSelection && (
                  <th className="sticky left-0 z-20 h-10 w-10 border-r border-b border-subtle bg-layer-1 px-0 text-center">
                    <div className="grid place-items-center">
                      <Checkbox checked={allPageSelected} onChange={toggleAllOnPage} className="size-3.5" />
                    </div>
                  </th>
                )}
                <ResizableTableHead
                  style={{ left: showSelection ? 40 : 0 }}
                  onResize={(w) => setWidth("code", w)}
                  minWidth={96}
                  className="sticky z-20 h-10 bg-layer-1"
                >
                  <span className="block truncate" title={CLARIFICATION_FIELD_LABELS.code}>
                    {CLARIFICATION_FIELD_LABELS.code}
                  </span>
                </ResizableTableHead>
                {visibleColumns.map((col) => (
                  <ResizableTableHead
                    key={col.key}
                    onResize={(w) => setWidth(col.key, w)}
                    minWidth={88}
                    className="h-10 bg-layer-1"
                  >
                    <span className="block truncate" title={col.label}>
                      {col.label}
                    </span>
                  </ResizableTableHead>
                ))}
                {(canEdit || canDelete) && (
                  <th className="sticky right-0 z-20 h-10 w-[108px] border-b border-subtle bg-layer-1 px-3 text-left text-13 font-medium text-secondary shadow-[-6px_0_10px_-6px_rgba(15,23,42,0.1)]">
                    操作
                  </th>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {pagedItems.map((row) => {
                const isSelected = selectedIds.includes(row.id);
                const rowBg = isSelected ? "bg-accent-subtle/40" : "bg-surface-1 group-hover/row:bg-layer-1";
                return (
                  <TableRow
                    key={row.id}
                    onClick={(event) => handleTableRowClick(event, () => onOpenDetail(row.id, false))}
                    className="group/row h-11 cursor-pointer border-0"
                  >
                    {showSelection && (
                      <TableCell
                        data-row-click-ignore="true"
                        onClick={(e) => e.stopPropagation()}
                        className={cn(
                          "sticky left-0 z-10 w-10 cursor-default border-r border-b border-subtle px-0 py-0 text-center",
                          rowBg
                        )}
                      >
                        <div className="grid place-items-center">
                          <Checkbox checked={isSelected} onChange={() => toggleOne(row.id)} className="size-3.5" />
                        </div>
                      </TableCell>
                    )}
                    <TableCell
                      style={{ left: showSelection ? 40 : 0 }}
                      className={cn(
                        "sticky z-10 overflow-hidden border-r border-b border-subtle px-3 py-0",
                        rowBg
                      )}
                    >
                      <span className="block truncate font-mono text-13 font-medium text-secondary" title={row.code}>
                        {row.code}
                      </span>
                    </TableCell>
                    {visibleColumns.map((col) => (
                      <TableCell
                        key={col.key}
                        className={cn("overflow-hidden border-r border-b border-subtle px-3 py-0 text-13", rowBg)}
                      >
                        {renderCell(row, col.key)}
                      </TableCell>
                    ))}
                    {(canEdit || canDelete) && (
                      <TableCell
                        onClick={(e) => e.stopPropagation()}
                        className={cn(
                          "sticky right-0 z-10 w-[108px] border-b border-subtle px-3 py-0 shadow-[-6px_0_10px_-6px_rgba(15,23,42,0.1)]",
                          rowBg
                        )}
                      >
                        <div className="flex items-center gap-2.5 text-13">
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => onOpenDetail(row.id, true)}
                              className="font-medium text-accent-primary hover:underline"
                            >
                              编辑
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => onDeleteOne(row)}
                              className="font-medium text-danger-primary hover:underline"
                            >
                              删除
                            </button>
                          )}
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <div className="relative shrink-0">
        {showSelection && (
          <BulkOperationsBar
            selectedCount={selectedIds.length}
            selectedLabel={`已选择 ${selectedIds.length} 项`}
            onClearSelection={() => onSelectionChange([])}
          >
            {canEdit && (
              <CustomMenu
                placement="top-start"
                closeOnSelect
                customButton={
                  <span className="inline-flex h-7 items-center rounded-md border border-subtle px-2.5 text-12 font-medium text-secondary hover:bg-layer-1 hover:text-primary">
                    修改状态
                  </span>
                }
              >
                {CLARIFICATION_STATUSES.map((st) => (
                  <CustomMenu.MenuItem key={st} onClick={() => onBulkStatus(st)}>
                    {CLARIFICATION_STATUS_LABEL[st]}
                  </CustomMenu.MenuItem>
                ))}
              </CustomMenu>
            )}
            {canEdit && (
              <MemberDropdown
                projectId={projectId}
                value={null}
                onChange={(userId) => {
                  if (typeof userId === "string" && userId) onBulkAssignee(userId);
                }}
                multiple={false}
                buttonVariant="transparent-with-text"
                placement="top-start"
                button={
                  <span className="inline-flex h-7 items-center rounded-md border border-subtle px-2.5 text-12 font-medium text-secondary hover:bg-layer-1 hover:text-primary">
                    修改负责人
                  </span>
                }
              />
            )}
            {canDelete && (
              <button
                type="button"
                onClick={onBulkDelete}
                className="inline-flex h-7 items-center rounded-md border border-danger-subtle px-2.5 text-12 font-medium text-danger-primary hover:bg-danger-subtle"
              >
                删除
              </button>
            )}
          </BulkOperationsBar>
        )}

        <RequirementGridPagination
          totalCount={items.length}
          perPage={perPage}
          pageIndex={pageIndex}
          onPageChange={onPageChange}
          onPerPageChange={(nextPerPage) => {
            onPerPageChange(nextPerPage);
            onPageChange(0);
          }}
        />
      </div>
    </div>
  );
}
