/**
 * 「关联客户需求」表格弹窗：样式与「添加工作项」弹窗同一套（页签 + 多选筛选 + 排序 + 分页 + 跨页选择）。
 * 工作项详情、研发需求详情共用；候选 = 本项目未关闭、尚未关联到对方的客户需求。
 */
import { useMemo, useRef, useState } from "react";
import { observer } from "mobx-react";
import {
  ArrowDown,
  ArrowUp,
  CircleDot,
  ClipboardCheck,
  FileText,
  FolderTree,
  Inbox,
  Search,
  SearchX,
  SignalHigh,
  SquareCheckBig,
  User,
  X,
} from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Avatar, Checkbox, EModalPosition, EModalWidth, Loader, ModalCore } from "@plane/ui";
import { cn, getFileURL } from "@plane/utils";
import type { TMultiFilterOption } from "@/components/common/multi-select-filter-chip";
import { MultiSelectFilterChip } from "@/components/common/multi-select-filter-chip";
import {
  PickerAssignees,
  PickerModalHeader,
  PickerTabButton,
  WorkItemPickerFooter,
  WorkItemPickerPager,
  WorkItemPickerSortMenu,
} from "@/components/core/modals/add-work-items-modal";
import { DictionaryValueTag, resolveDictionaryItemColor } from "@/components/data-dictionaries";
import { useMember } from "@/hooks/store/use-member";
import type { TCustomerRequirement } from "@/types/customer-requirement";
import { CUSTOMER_REQUIREMENT_REVIEW_STATUSES, CUSTOMER_REQUIREMENT_STATUSES } from "@/types/customer-requirement";
import {
  CUSTOMER_REQUIREMENT_REVIEW_LABEL,
  CUSTOMER_REQUIREMENT_STATUS_LABEL,
  CustomerRequirementReviewBadge,
  CustomerRequirementStatusBadge,
} from "./constants";
import type {
  TCustomerRequirementPicker,
  TCustomerRequirementPickerOrderBy,
  TCustomerRequirementPickerSort,
} from "./use-customer-requirement-picker";
import { CUSTOMER_REQUIREMENT_PICKER_PAGE_SIZE, useCustomerRequirementPicker } from "./use-customer-requirement-picker";

const SORT_FIELDS: TCustomerRequirementPickerOrderBy[] = ["created_at", "sequence_id", "updated_at"];
const GRID = "grid-cols-[1rem_7rem_minmax(0,1fr)_9rem_5.5rem_4.75rem_5rem_8rem]";

type Props = {
  workspaceSlug: string | undefined;
  projectId: string | undefined;
  isOpen: boolean;
  /** 对象行：关联到哪个工作项 / 研发需求（编号 + 标题）；新建时还没有对象，不传 */
  targetLabel?: string;
  targetKind: "issue" | "requirement";
  /** 已经关联着的客户需求，不进候选 */
  excludeIds: string[];
  onClose: () => void;
  /** 第二个参数是选中的整行：新建弹窗要靠它显示「已选」（编号 + 标题） */
  onSubmit: (customerRequirementIds: string[], rows: TCustomerRequirement[]) => Promise<void>;
};

const SortHead = (props: {
  label: string;
  field?: TCustomerRequirementPickerOrderBy;
  sort?: TCustomerRequirementPickerSort;
  onSort?: (field: TCustomerRequirementPickerOrderBy) => void;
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

const CustomerRequirementPickerTable = (props: {
  rows: TCustomerRequirement[];
  moduleNameById: Map<string, string>;
  isSelected: (id: string) => boolean;
  onToggle: (row: TCustomerRequirement) => void;
  headSelection: "none" | "some" | "all";
  onToggleHead: () => void;
  sort?: TCustomerRequirementPickerSort;
  onSort?: (field: TCustomerRequirementPickerOrderBy) => void;
}) => {
  const { rows, moduleNameById, isSelected, onToggle, headSelection, onToggleHead, sort, onSort } = props;
  const { t } = useTranslation();

  return (
    <div role="table" className="min-w-[60rem]">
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
        <SortHead label="模块" />
        <SortHead label="状态" />
        <SortHead label="评审" />
        <SortHead label="优先级" />
        <SortHead label="负责人" />
      </div>
      {rows.map((row) => {
        const selected = isSelected(row.id);
        const moduleName = row.module_id ? moduleNameById.get(row.module_id) : undefined;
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
            <span className="font-mono truncate text-12 font-medium text-tertiary">{row.code}</span>
            <span className="min-w-0 truncate text-14 text-primary" title={row.title}>
              {row.title}
            </span>
            <span className={cn("min-w-0 truncate", moduleName ? "text-secondary" : "text-placeholder")} title={moduleName}>
              {moduleName ?? "未归类"}
            </span>
            <CustomerRequirementStatusBadge status={row.status} />
            <span>
              <CustomerRequirementReviewBadge status={row.review_status} />
            </span>
            <span className="min-w-0">
              {row.priority_detail ? (
                <DictionaryValueTag
                  label={row.priority_detail.label}
                  color={resolveDictionaryItemColor(row.priority_detail)}
                  className="text-13"
                />
              ) : (
                <span className="text-placeholder">—</span>
              )}
            </span>
            <PickerAssignees ids={row.owner_id ? [row.owner_id] : []} />
          </label>
        );
      })}
    </div>
  );
};

const CustomerRequirementPickerToolbar = observer(function CustomerRequirementPickerToolbar(props: {
  projectId: string;
  picker: TCustomerRequirementPicker;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const { projectId, picker, searchInputRef } = props;
  const { t } = useTranslation();
  const {
    getUserDetails,
    project: { getProjectMemberIds },
  } = useMember();
  const memberIds = getProjectMemberIds(projectId, false) ?? [];

  const moduleOptions = useMemo(
    (): TMultiFilterOption[] => picker.modules.map((module) => ({ id: module.id, label: module.name })),
    [picker.modules]
  );
  const statusOptions: TMultiFilterOption[] = CUSTOMER_REQUIREMENT_STATUSES.filter((status) => status !== "closed").map(
    (status) => ({ id: status, label: CUSTOMER_REQUIREMENT_STATUS_LABEL[status] })
  );
  const reviewOptions: TMultiFilterOption[] = CUSTOMER_REQUIREMENT_REVIEW_STATUSES.map((status) => ({
    id: status,
    label: CUSTOMER_REQUIREMENT_REVIEW_LABEL[status],
  }));
  const priorityOptions: TMultiFilterOption[] = picker.priorityItems.map((item) => ({ id: item.id, label: item.label }));
  const ownerOptions: TMultiFilterOption[] = memberIds.flatMap((memberId) => {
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
        icon={FolderTree}
        label="模块"
        options={moduleOptions}
        value={picker.filters.moduleIds}
        onChange={(value) => picker.setFilter("moduleIds", value)}
        searchable={moduleOptions.length > 8}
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
        icon={ClipboardCheck}
        label="评审"
        options={reviewOptions}
        value={picker.filters.reviews}
        onChange={(value) => picker.setFilter("reviews", value)}
        searchable={false}
      />
      <MultiSelectFilterChip
        icon={SignalHigh}
        label="优先级"
        options={priorityOptions}
        value={picker.filters.priorityIds}
        onChange={(value) => picker.setFilter("priorityIds", value)}
        searchable={false}
      />
      <MultiSelectFilterChip
        icon={User}
        label="负责人"
        options={ownerOptions}
        value={picker.filters.ownerIds}
        onChange={(value) => picker.setFilter("ownerIds", value)}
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

const CustomerRequirementPickerContent = observer(function CustomerRequirementPickerContent(
  props: Omit<Props, "isOpen" | "workspaceSlug" | "projectId"> & {
    workspaceSlug: string;
    projectId: string;
    searchInputRef: React.MutableRefObject<HTMLInputElement | null>;
  }
) {
  const { workspaceSlug, projectId, targetLabel, targetKind, excludeIds, onClose, onSubmit, searchInputRef } = props;
  const picker = useCustomerRequirementPicker({ workspaceSlug, projectId, excludeIds });
  const [tab, setTab] = useState<"available" | "selected">("available");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const TargetIcon = targetKind === "issue" ? SquareCheckBig : FileText;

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

  const tableCommon = { moduleNameById: picker.moduleNameById, isSelected: picker.isSelected, onToggle: picker.toggleRow };

  let body: React.ReactNode;
  if (tab === "selected") {
    body =
      picker.selectedCount === 0 ? (
        <div className="grid h-full min-h-72 place-items-center text-13 text-placeholder">还没有选择客户需求</div>
      ) : (
        <CustomerRequirementPickerTable
          {...tableCommon}
          rows={picker.selectedRows}
          headSelection="all"
          onToggleHead={picker.clearSelection}
        />
      );
  } else if (picker.isLoading) {
    body = (
      <Loader className="space-y-2 px-5 py-3 sm:px-7">
        {Array.from({ length: 8 }, (_, index) => (
          <Loader.Item key={index} height="38px" />
        ))}
      </Loader>
    );
  } else if (picker.hasError) {
    body = <div className="grid h-full min-h-72 place-items-center text-13 text-danger-primary">加载失败，请重试</div>;
  } else if (picker.rows.length === 0) {
    const query = picker.debouncedSearch;
    body = (
      <div className="flex h-full min-h-72 flex-col items-center justify-center gap-2.5 px-6 pb-10 text-center">
        <span className="mb-1.5 grid size-14 place-items-center rounded-2xl bg-layer-1 text-placeholder">
          {query ? <SearchX className="size-6" /> : <Inbox className="size-6" />}
        </span>
        <h3 className="text-16 font-semibold text-primary">
          {query ? `没有找到「${query}」` : "没有可关联的客户需求"}
        </h3>
        <p className="text-13 leading-[22px] text-tertiary">
          {picker.hasFilters ? "试试放宽筛选条件" : "候选只包含本项目里未关闭、尚未关联的客户需求"}
        </p>
      </div>
    );
  } else {
    body = (
      <CustomerRequirementPickerTable
        {...tableCommon}
        rows={picker.rows}
        headSelection={picker.pageSelection}
        onToggleHead={picker.togglePage}
        sort={picker.sort}
        onSort={picker.toggleSortColumn}
      />
    );
  }

  return (
    <div className="flex h-[min(90vh,51.25rem)] min-h-0 flex-col">
      <PickerModalHeader
        title="关联客户需求"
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
        <CustomerRequirementPickerToolbar projectId={projectId} picker={picker} searchInputRef={searchInputRef} />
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

      <WorkItemPickerFooter
        left={
          tab === "available" && picker.total > 0 ? (
            <WorkItemPickerPager
              page={picker.page}
              pageSize={CUSTOMER_REQUIREMENT_PICKER_PAGE_SIZE}
              total={picker.total}
              onChange={picker.setPage}
            />
          ) : null
        }
        selectedCount={picker.selectedCount}
        isSubmitting={isSubmitting}
        submitLabel={(count) => (count > 0 ? `关联 ${count} 项` : "关联")}
        onCancel={onClose}
        onSubmit={() => void handleSubmit()}
      />
    </div>
  );
});

export function CustomerRequirementPickerModal(props: Props) {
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
        <CustomerRequirementPickerContent
          {...props}
          workspaceSlug={workspaceSlug}
          projectId={projectId}
          searchInputRef={searchInputRef}
        />
      )}
    </ModalCore>
  );
}
