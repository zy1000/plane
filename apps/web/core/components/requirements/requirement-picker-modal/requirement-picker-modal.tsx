/**
 * 「关联研发需求」表格弹窗：样式与「添加工作项」弹窗同一套（页签 + 多选筛选 + 排序 + 分页 + 跨页选择）。
 * 用在客户需求详情（排除已关联到这条客户需求的）和工作项详情「关联需求」（排除已关联到这个工作项的）。
 */
import { useMemo, useRef, useState } from "react";
import { observer } from "mobx-react";
import { ArrowDown, ArrowUp, CircleDot, FileText, Inbox, Package, Search, SearchX, SignalHigh, User, UserRound, X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { PriorityIcon } from "@plane/propel/icons";
import type { TIssuePriorities, TProjectRequirement } from "@plane/types";
import { REQUIREMENT_STATUSES } from "@plane/types";
import { Avatar, Checkbox, EModalPosition, EModalWidth, Loader, ModalCore } from "@plane/ui";
import { cn, getFileURL } from "@plane/utils";
import type { TMultiFilterOption } from "@/components/common/multi-select-filter-chip";
import { MultiSelectFilterChip } from "@/components/common/multi-select-filter-chip";
import { PaginationBar } from "@/components/common/pagination-bar";
import {
  PickerAssignees,
  PickerModalHeader,
  PickerTabButton,
  WorkItemPickerFooter,
  WorkItemPickerSortMenu,
} from "@/components/core/modals/add-work-items-modal";
import { ProductChip } from "@/components/products/product-chip";
import { PRODUCT_TOOLTIP_CLASSNAME, ProductTooltipContent } from "@/components/products/product-display";
import { RequirementStatusCell } from "@/components/requirements/requirement-status-cell";
import { useMember } from "@/hooks/store/use-member";
import { useProjectProduct } from "@/hooks/store/use-project-product";
import type {
  TRequirementPicker,
  TRequirementPickerExclude,
  TRequirementPickerOrderBy,
  TRequirementPickerSort,
} from "./use-requirement-picker";
import { useRequirementPicker } from "./use-requirement-picker";

const PICKER_I18N = "work_item_picker";
const PRIORITY_KEYS: TIssuePriorities[] = ["urgent", "high", "medium", "low", "none"];
const SORT_FIELDS: TRequirementPickerOrderBy[] = ["priority", "sequence_id", "created_at", "updated_at"];
const GRID = "grid-cols-[1rem_7.5rem_minmax(0,1fr)_6rem_5rem_9rem_12rem]";

type Props = {
  workspaceSlug: string | undefined;
  projectId: string | undefined;
  isOpen: boolean;
  /** 对象行：关联到哪条（编号 + 标题）；icon 区分是客户需求还是工作项 */
  targetLabel?: string;
  targetKind?: "customer_requirement" | "issue";
  exclude: TRequirementPickerExclude;
  onClose: () => void;
  /** 第二个参数是选中的整行：新建弹窗要靠它显示「已选」（编号 + 标题） */
  onSubmit: (requirementIds: string[], rows: TProjectRequirement[]) => Promise<void>;
};

const SortHead = (props: {
  label: string;
  field?: TRequirementPickerOrderBy;
  sort?: TRequirementPickerSort;
  onSort?: (field: TRequirementPickerOrderBy) => void;
}) => {
  const { label, field, sort, onSort } = props;
  if (!field || !onSort) return <span className="truncate">{label}</span>;
  const active = sort?.orderBy === field;
  const Arrow = sort?.order === "asc" ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      className={cn(
        "flex min-w-0 items-center gap-1 hover:text-secondary",
        active && "font-semibold text-accent-primary hover:text-accent-primary"
      )}
      onClick={() => onSort(field)}
    >
      <span className="truncate">{label}</span>
      {active && <Arrow className="size-3 shrink-0" />}
    </button>
  );
};

const RequirementPickerTable = (props: {
  rows: TProjectRequirement[];
  isSelected: (id: string) => boolean;
  onToggle: (row: TProjectRequirement) => void;
  headSelection: "none" | "some" | "all";
  onToggleHead: () => void;
  sort?: TRequirementPickerSort;
  onSort?: (field: TRequirementPickerOrderBy) => void;
  dimmed?: boolean;
}) => {
  const { rows, isSelected, onToggle, headSelection, onToggleHead, sort, onSort, dimmed } = props;
  const { t } = useTranslation();

  return (
    <div role="table" className={cn("min-w-[60rem]", dimmed && "opacity-60 transition-opacity")}>
      <div
        role="row"
        className={cn(
          "sticky top-0 z-[1] grid h-9.5 items-center gap-x-3 border-y border-subtle bg-layer-1 px-5 text-12 font-medium text-tertiary sm:px-7",
          GRID
        )}
      >
        <Checkbox
          checked={headSelection === "all"}
          indeterminate={headSelection === "some"}
          disabled={rows.length === 0}
          aria-label={t("multi_select_filter.select_all")}
          onChange={onToggleHead}
        />
        <SortHead label="编号" field="sequence_id" sort={sort} onSort={onSort} />
        <SortHead label="标题" />
        <SortHead label="状态" />
        <SortHead label="优先级" field="priority" sort={sort} onSort={onSort} />
        <SortHead label="负责人" />
        <SortHead label="所属产品" />
      </div>
      {rows.map((row) => {
        const selected = isSelected(row.id);
        return (
          <label
            key={row.id}
            className={cn(
              "grid h-11.5 cursor-pointer items-center gap-x-3 border-b border-subtle px-5 text-13 sm:px-7",
              GRID,
              selected ? "bg-accent-subtle hover:bg-accent-subtle-hover" : "hover:bg-layer-1"
            )}
          >
            <Checkbox checked={selected} onChange={() => onToggle(row)} />
            <span className="font-mono truncate text-12 font-medium text-tertiary">{row.display_id ?? "—"}</span>
            <span className="min-w-0 truncate text-14 text-primary" title={row.title}>
              {row.title}
            </span>
            <span className="min-w-0">
              <RequirementStatusCell status={row.status} />
            </span>
            <span
              className={cn(
                "flex items-center gap-1.5 whitespace-nowrap",
                row.priority === "none" ? "text-placeholder" : "font-medium text-primary"
              )}
            >
              <PriorityIcon priority={row.priority} size={14} />
              {t(`${PICKER_I18N}.priorities.${row.priority ?? "none"}`)}
            </span>
            <PickerAssignees ids={row.assignee_id ? [row.assignee_id] : []} />
            <span className="min-w-0">
              <ProductChip identifier={row.product_identifier} name={row.product_name} />
            </span>
          </label>
        );
      })}
    </div>
  );
};

const RequirementPickerToolbar = observer(function RequirementPickerToolbar(props: {
  projectId: string;
  picker: TRequirementPicker;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const { projectId, picker, searchInputRef } = props;
  const { t } = useTranslation();
  const {
    getUserDetails,
    project: { getProjectMemberIds },
  } = useMember();
  const { getProductById } = useProjectProduct();
  const memberIds = getProjectMemberIds(projectId, false) ?? [];

  const productOptions = useMemo(
    (): TMultiFilterOption[] =>
      picker.products.map((product) => {
        const detail = getProductById(product.product_id);
        return {
          id: product.product_id,
          label: product.identifier ? `${product.identifier} ${product.name}` : product.name,
          searchText:
            [product.identifier, detail?.short_name, detail?.code].filter(Boolean).join(" ") || undefined,
          tooltipContent: (
            <ProductTooltipContent
              products={{
                id: product.product_id,
                name: product.name,
                shortName: detail?.short_name,
                identifier: product.identifier,
                isSet: detail?.is_set,
                logoProps: detail?.logo_props,
              }}
            />
          ),
          tooltipClassName: PRODUCT_TOOLTIP_CLASSNAME,
        };
      }),
    [picker.products, getProductById]
  );
  const statusOptions: TMultiFilterOption[] = REQUIREMENT_STATUSES.filter((status) => status !== "closed").map(
    (status) => ({ id: status, label: t(`requirement_fields.statuses.${status}`) })
  );
  const priorityOptions: TMultiFilterOption[] = PRIORITY_KEYS.map((priority) => ({
    id: priority,
    label: t(`${PICKER_I18N}.priorities.${priority}`),
    icon: <PriorityIcon priority={priority} size={14} />,
  }));
  const assigneeOptions: TMultiFilterOption[] = memberIds.flatMap((memberId) => {
    const user = getUserDetails(memberId);
    if (!user) return [];
    return [
      {
        id: memberId,
        label: user.display_name,
        icon: <Avatar name={user.display_name} src={getFileURL(user.avatar_url ?? "")} size="sm" />,
      },
    ];
  });

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 px-5 pt-3.5 pb-3 sm:px-7">
      <label className="flex h-8 w-full items-center gap-2 rounded-md border border-subtle bg-surface-1 px-2.5 focus-within:border-accent-strong sm:w-64">
        <Search className="size-3.5 shrink-0 text-placeholder" />
        <input
          ref={searchInputRef}
          value={picker.search}
          aria-label="搜索编号或标题"
          placeholder="搜索编号或标题"
          onChange={(event) => picker.setSearch(event.target.value)}
          className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
        />
        {picker.search && (
          <button
            type="button"
            aria-label={t("common.clear")}
            className="grid size-5 shrink-0 place-items-center rounded text-placeholder hover:text-secondary"
            onClick={() => picker.setSearch("")}
          >
            <X className="size-3.5" />
          </button>
        )}
      </label>
      <MultiSelectFilterChip
        icon={Package}
        label="所属产品"
        options={productOptions}
        value={picker.filters.productIds}
        onChange={(value) => picker.setFilter("productIds", value)}
      />
      <MultiSelectFilterChip
        icon={CircleDot}
        label="状态"
        options={statusOptions}
        value={picker.filters.statuses}
        onChange={(value) => picker.setFilter("statuses", value)}
        searchable={false}
      />
      <MultiSelectFilterChip
        icon={SignalHigh}
        label="优先级"
        options={priorityOptions}
        value={picker.filters.priorities}
        onChange={(value) => picker.setFilter("priorities", value)}
        searchable={false}
      />
      <MultiSelectFilterChip
        icon={User}
        label="负责人"
        options={assigneeOptions}
        value={picker.filters.assigneeIds}
        onChange={(value) => picker.setFilter("assigneeIds", value)}
      />
      {picker.hasFilters && (
        <button
          type="button"
          className="shrink-0 px-1 text-13 font-medium whitespace-nowrap text-tertiary hover:text-secondary"
          onClick={picker.clearFilters}
        >
          清除筛选
        </button>
      )}
      <div className="ml-auto flex shrink-0 items-center">
        <WorkItemPickerSortMenu sort={picker.sort} onChange={picker.setSort} fields={SORT_FIELDS} />
      </div>
    </div>
  );
});

const RequirementPickerContent = observer(function RequirementPickerContent(
  props: Omit<Props, "isOpen" | "workspaceSlug" | "projectId"> & {
    workspaceSlug: string;
    projectId: string;
    searchInputRef: React.MutableRefObject<HTMLInputElement | null>;
  }
) {
  const { workspaceSlug, projectId, targetLabel, targetKind, exclude, onClose, onSubmit, searchInputRef } = props;
  const picker = useRequirementPicker({ workspaceSlug, projectId, exclude });
  const [tab, setTab] = useState<"available" | "selected">("available");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const TargetIcon = targetKind === "customer_requirement" ? UserRound : FileText;

  const handleSubmit = async () => {
    if (picker.selectedCount === 0) return;
    setIsSubmitting(true);
    try {
      await onSubmit(
        picker.selectedRows.map((row) => row.id),
        picker.selectedRows
      );
      onClose();
    } catch (error) {
      // 失败留在弹窗里，选择不丢
      setToast({
        type: TOAST_TYPE.ERROR,
        title: "关联失败",
        message: (error as { error?: string } | null)?.error ?? "请稍后重试",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  let body: React.ReactNode;
  if (tab === "selected") {
    body =
      picker.selectedCount === 0 ? (
        <div className="grid h-full min-h-72 place-items-center text-13 text-placeholder">还没有选择研发需求</div>
      ) : (
        <RequirementPickerTable
          rows={picker.selectedRows}
          isSelected={picker.isSelected}
          onToggle={picker.toggleRow}
          headSelection="all"
          onToggleHead={picker.clearSelection}
        />
      );
  } else if (picker.isLoading && picker.rows.length === 0) {
    body = (
      <Loader className="space-y-2 px-5 py-3 sm:px-7">
        {Array.from({ length: 8 }, (_, index) => (
          <Loader.Item key={index} height="38px" />
        ))}
      </Loader>
    );
  } else if (picker.hasError && picker.rows.length === 0) {
    body = <div className="grid h-full min-h-72 place-items-center text-13 text-danger-primary">加载失败，请重试</div>;
  } else if (picker.rows.length === 0) {
    const query = picker.debouncedSearch;
    body = (
      <div className="flex h-full min-h-72 flex-col items-center justify-center gap-2.5 px-6 pb-10 text-center">
        <span className="mb-1.5 grid size-14 place-items-center rounded-2xl bg-layer-1 text-placeholder">
          {query ? <SearchX className="size-6" /> : <Inbox className="size-6" />}
        </span>
        <h3 className="text-16 font-semibold text-primary">
          {query ? `没有找到「${query}」` : "没有可关联的研发需求"}
        </h3>
        <p className="text-13 leading-[22px] text-tertiary">
          {picker.hasFilters
            ? "试试放宽筛选条件"
            : "候选只包含本项目「研发需求」里未关闭、尚未关联的需求"}
        </p>
      </div>
    );
  } else {
    body = (
      <RequirementPickerTable
        rows={picker.rows}
        isSelected={picker.isSelected}
        onToggle={picker.toggleRow}
        headSelection={picker.pageSelection}
        onToggleHead={picker.togglePage}
        sort={picker.sort}
        onSort={picker.toggleSortColumn}
        dimmed={picker.isLoading}
      />
    );
  }

  return (
    <div className="flex h-[min(90vh,51.25rem)] min-h-0 flex-col">
      <PickerModalHeader
        title="关联研发需求"
        icon={<TargetIcon className="size-3.5 shrink-0 text-placeholder" />}
        name={targetLabel}
        onClose={onClose}
      />
      <div role="tablist" className="flex h-11.5 shrink-0 items-stretch gap-3 border-b border-subtle px-5 sm:px-7">
        <PickerTabButton
          active={tab === "available"}
          label="可关联"
          count={picker.total}
          onClick={() => setTab("available")}
        />
        <PickerTabButton
          active={tab === "selected"}
          label="已选"
          count={picker.selectedCount}
          strong={picker.selectedCount > 0}
          onClick={() => setTab("selected")}
        />
      </div>

      {tab === "available" ? (
        <RequirementPickerToolbar projectId={projectId} picker={picker} searchInputRef={searchInputRef} />
      ) : (
        <div className="flex shrink-0 items-center gap-3 px-5 pt-3.5 pb-3 text-13 text-tertiary sm:px-7">
          <span className="mr-auto">已选 {picker.selectedCount} 条</span>
          {picker.selectedCount > 0 && (
            <button
              type="button"
              className="font-medium text-accent-primary hover:underline"
              onClick={picker.clearSelection}
            >
              全部移除
            </button>
          )}
        </div>
      )}

      <div className="vertical-scrollbar scrollbar-md min-h-0 flex-1 overflow-auto">{body}</div>

      {tab === "available" && (
        <PaginationBar
          current={picker.page}
          pageSize={picker.pageSize}
          total={picker.total}
          onPageChange={picker.setPage}
          onPageSizeChange={picker.setPageSize}
          className="px-5 sm:px-7"
        />
      )}

      <WorkItemPickerFooter
        selectedCount={picker.selectedCount}
        isSubmitting={isSubmitting}
        submitLabel={(count) => (count > 0 ? `关联 ${count} 项` : "关联")}
        onCancel={onClose}
        onSubmit={() => void handleSubmit()}
      />
    </div>
  );
});

export function RequirementPickerModal(props: Props) {
  const { isOpen, onClose, workspaceSlug, projectId } = props;
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={onClose}
      position={EModalPosition.CENTER}
      width={EModalWidth.XXXXL}
      className="rounded-2xl sm:max-w-[75rem]"
      initialFocus={searchInputRef}
    >
      {workspaceSlug && projectId && (
        <RequirementPickerContent
          {...props}
          workspaceSlug={workspaceSlug}
          projectId={projectId}
          searchInputRef={searchInputRef}
        />
      )}
    </ModalCore>
  );
}
