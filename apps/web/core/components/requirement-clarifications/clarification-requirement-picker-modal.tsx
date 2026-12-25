/**
 * 需求澄清统一的「关联需求」选择器弹窗：
 * - 项目侧：在同一弹窗内通过分段开关切换「研发需求 / 客户需求」，跨类型保留已选，一次提交可同时关联两类需求；
 * - 产品侧：仅展示本产品研发需求（不显示客户需求切换）。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { CircleDot, FileText, Inbox, Search, SearchX, X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type {
  TProjectRequirement,
  TRequirement,
  TRequirementClarificationScope,
  TRequirementItemStatus,
} from "@plane/types";
import { REQUIREMENT_STATUSES } from "@plane/types";
import { Checkbox, EModalPosition, EModalWidth, Loader, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import type { TMultiFilterOption } from "@/components/common/multi-select-filter-chip";
import { MultiSelectFilterChip } from "@/components/common/multi-select-filter-chip";
import { PaginationBar } from "@/components/common/pagination-bar";
import {
  PickerModalHeader,
  PickerTabButton,
  WorkItemPickerFooter,
} from "@/components/core/modals/add-work-items-modal";
import {
  CUSTOMER_REQUIREMENT_STATUS_LABEL,
  CustomerRequirementStatusBadge,
} from "@/components/customer-requirements/constants";
import { RequirementStatusCell } from "@/components/requirements/requirement-status-cell";
import { getClarificationError } from "@/hooks/store/use-requirement-clarifications";
import useDebounce from "@/hooks/use-debounce";
import { CustomerRequirementService } from "@/services/customer-requirement.service";
import { RequirementService } from "@/services/requirement.service";
import type { TCustomerRequirement, TCustomerRequirementStatus } from "@/types/customer-requirement";
import { CUSTOMER_REQUIREMENT_STATUSES } from "@/types/customer-requirement";

const requirementService = new RequirementService();
const customerRequirementService = new CustomerRequirementService();

const DEFAULT_PAGE_SIZE = 20;

export type TClarificationLinkedRequirementOption = {
  id: string;
  kind: "dev" | "customer";
  code: string;
  title: string;
  status: string;
  productName?: string | null;
};

export type TClarificationRequirementSelection = {
  devRequirements: { id: string; code: string; title: string }[];
  customerRequirements: { id: string; code: string; title: string }[];
};

type TProps = {
  workspaceSlug: string;
  scope: TRequirementClarificationScope;
  isOpen: boolean;
  targetLabel?: string;
  excludeDevRequirementIds?: string[];
  excludeCustomerRequirementIds?: string[];
  onClose: () => void;
  onSubmit: (selection: TClarificationRequirementSelection) => Promise<void> | void;
};

type TKindTab = "dev" | "customer";

const AVAILABLE_GRID = "grid-cols-[1rem_7.5rem_minmax(0,1fr)_8.5rem_6rem]";
const SELECTED_GRID = "grid-cols-[1rem_5.5rem_7.5rem_minmax(0,1fr)_6rem]";

const toDevOption = (row: TProjectRequirement | TRequirement): TClarificationLinkedRequirementOption => ({
  id: row.id,
  kind: "dev",
  code: row.display_id ?? "",
  title: row.title,
  status: row.status,
  productName: "product_name" in row ? row.product_name : null,
});

const toCustomerOption = (row: TCustomerRequirement): TClarificationLinkedRequirementOption => ({
  id: row.id,
  kind: "customer",
  code: row.code,
  title: row.title,
  status: row.status,
});

function ClarificationRequirementPickerContent(
  props: Omit<TProps, "isOpen"> & { searchInputRef: React.MutableRefObject<HTMLInputElement | null> }
) {
  const {
    workspaceSlug,
    scope,
    targetLabel,
    excludeDevRequirementIds = [],
    excludeCustomerRequirementIds = [],
    onClose,
    onSubmit,
    searchInputRef,
  } = props;
  const { t } = useTranslation();

  const supportsCustomer = scope.kind === "project";
  const projectId = scope.kind === "project" ? scope.projectId : undefined;
  const productId = scope.kind === "product" ? scope.productId : undefined;

  const [tab, setTab] = useState<"available" | "selected">("available");
  const [kind, setKind] = useState<TKindTab>("dev");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search.trim(), 250);

  const [devStatusFilter, setDevStatusFilter] = useState<string[]>([]);
  const [custStatusFilter, setCustStatusFilter] = useState<string[]>([]);
  const [devPage, setDevPage] = useState(1);
  const [custPage, setCustPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  // 研发需求数据
  const [devRows, setDevRows] = useState<TClarificationLinkedRequirementOption[]>([]);
  const [devTotal, setDevTotal] = useState(0);
  const [isDevLoading, setIsDevLoading] = useState(true);
  const [devHasError, setDevHasError] = useState(false);

  // 客户需求数据（项目侧全量拉一次缓存，切类型不重复发请求）
  const [allCustomerRows, setAllCustomerRows] = useState<TCustomerRequirement[]>([]);
  const [hasLoadedCustomer, setHasLoadedCustomer] = useState(false);
  const [isCustLoading, setIsCustLoading] = useState(false);
  const [custHasError, setCustHasError] = useState(false);

  // 跨类型已选集合
  const [selectedDevMap, setSelectedDevMap] = useState<Map<string, TClarificationLinkedRequirementOption>>(
    () => new Map()
  );
  const [selectedCustMap, setSelectedCustMap] = useState<Map<string, TClarificationLinkedRequirementOption>>(
    () => new Map()
  );
  const [isSubmitting, setIsSubmitting] = useState(false);

  const excludeDevSet = useMemo(() => new Set(excludeDevRequirementIds), [excludeDevRequirementIds]);
  const excludeCustSet = useMemo(() => new Set(excludeCustomerRequirementIds), [excludeCustomerRequirementIds]);

  // 搜索/筛选变化时重置页码
  useEffect(() => {
    setDevPage(1);
  }, [debouncedSearch, devStatusFilter]);

  useEffect(() => {
    setCustPage(1);
  }, [debouncedSearch, custStatusFilter]);

  // 加载研发需求（项目侧服务端分页；产品侧拉本产品研发需求）
  useEffect(() => {
    if (kind !== "dev") return;
    let active = true;
    setIsDevLoading(true);
    setDevHasError(false);

    if (scope.kind === "project" && projectId) {
      void requirementService
        .listProjectRequirements(workspaceSlug, projectId, {
          perPage: pageSize,
          cursor: `${pageSize}:${devPage - 1}:0`,
          search: debouncedSearch || undefined,
          searchIn: "id_title",
          status: devStatusFilter.length ? devStatusFilter.join(",") : undefined,
          excludeClosed: true,
        })
        .then((res) => {
          if (!active) return;
          const mapped = (res.results ?? []).filter((r) => !excludeDevSet.has(r.id)).map(toDevOption);
          setDevRows(mapped);
          setDevTotal(res.total_results ?? res.total_count ?? mapped.length);
        })
        .catch(() => {
          if (!active) return;
          setDevRows([]);
          setDevTotal(0);
          setDevHasError(true);
        })
        .finally(() => {
          if (active) setIsDevLoading(false);
        });
    } else if (scope.kind === "product" && productId) {
      void requirementService
        .listRequirements(workspaceSlug, productId, {
          perPage: pageSize,
          cursor: `${pageSize}:${devPage - 1}:0`,
          search: debouncedSearch || undefined,
          status: devStatusFilter.length ? devStatusFilter.join(",") : undefined,
          excludeClosed: true,
        })
        .then((res) => {
          if (!active) return;
          const mapped = (res.results ?? []).filter((r) => !excludeDevSet.has(r.id)).map(toDevOption);
          setDevRows(mapped);
          setDevTotal(res.total_count ?? res.total_results ?? mapped.length);
        })
        .catch(() => {
          if (!active) return;
          setDevRows([]);
          setDevTotal(0);
          setDevHasError(true);
        })
        .finally(() => {
          if (active) setIsDevLoading(false);
        });
    }

    return () => {
      active = false;
    };
  }, [workspaceSlug, scope.kind, projectId, productId, kind, debouncedSearch, devStatusFilter, devPage, pageSize, excludeDevSet]);

  // 项目侧按需加载客户需求
  useEffect(() => {
    if (!supportsCustomer || !projectId || kind !== "customer" || hasLoadedCustomer) return;
    let active = true;
    setIsCustLoading(true);
    setCustHasError(false);
    void customerRequirementService
      .list(workspaceSlug, projectId)
      .then((rows) => {
        if (!active) return;
        setAllCustomerRows(rows);
        setHasLoadedCustomer(true);
      })
      .catch(() => {
        if (!active) return;
        setCustHasError(true);
      })
      .finally(() => {
        if (active) setIsCustLoading(false);
      });
    return () => {
      active = false;
    };
  }, [supportsCustomer, projectId, kind, hasLoadedCustomer, workspaceSlug]);

  const filteredCustomerOptions = useMemo(() => {
    const query = debouncedSearch.toLowerCase();
    return allCustomerRows
      .filter(
        (row) =>
          row.status !== "closed" &&
          !excludeCustSet.has(row.id) &&
          (custStatusFilter.length === 0 || custStatusFilter.includes(row.status)) &&
          (!query || row.code.toLowerCase().includes(query) || row.title.toLowerCase().includes(query))
      )
      .map(toCustomerOption);
  }, [allCustomerRows, excludeCustSet, custStatusFilter, debouncedSearch]);

  // 当前可关联页签下显示的列表与总数（研发需求项目侧与产品侧均走服务端分页，客户需求走本地分页）
  const displayedAvailableRows = useMemo(() => {
    if (kind === "customer") {
      const start = (custPage - 1) * pageSize;
      return filteredCustomerOptions.slice(start, start + pageSize);
    }
    return devRows;
  }, [kind, custPage, pageSize, filteredCustomerOptions, devRows]);

  const activeAvailableTotal = kind === "customer" ? filteredCustomerOptions.length : devTotal;
  const activePage = kind === "customer" ? custPage : devPage;
  const setActivePage = kind === "customer" ? setCustPage : setDevPage;
  const isAvailableLoading = kind === "customer" ? isCustLoading : isDevLoading;
  const availableHasError = kind === "customer" ? custHasError : devHasError;

  const selectedAllRows = useMemo(
    () => [...selectedDevMap.values(), ...selectedCustMap.values()],
    [selectedDevMap, selectedCustMap]
  );
  const selectedCount = selectedDevMap.size + selectedCustMap.size;

  const isSelected = (row: TClarificationLinkedRequirementOption) =>
    row.kind === "dev" ? selectedDevMap.has(row.id) : selectedCustMap.has(row.id);

  const toggleRow = (row: TClarificationLinkedRequirementOption) => {
    if (row.kind === "dev") {
      setSelectedDevMap((curr) => {
        const next = new Map(curr);
        if (next.has(row.id)) next.delete(row.id);
        else next.set(row.id, row);
        return next;
      });
    } else {
      setSelectedCustMap((curr) => {
        const next = new Map(curr);
        if (next.has(row.id)) next.delete(row.id);
        else next.set(row.id, row);
        return next;
      });
    }
  };

  const selectedOnPageCount = displayedAvailableRows.filter((r) => isSelected(r)).length;
  const pageSelection: "none" | "some" | "all" =
    displayedAvailableRows.length === 0 || selectedOnPageCount === 0
      ? "none"
      : selectedOnPageCount === displayedAvailableRows.length
        ? "all"
        : "some";

  const togglePage = () => {
    const removing = pageSelection === "all";
    if (kind === "dev") {
      setSelectedDevMap((curr) => {
        const next = new Map(curr);
        displayedAvailableRows.forEach((row) => (removing ? next.delete(row.id) : next.set(row.id, row)));
        return next;
      });
    } else {
      setSelectedCustMap((curr) => {
        const next = new Map(curr);
        displayedAvailableRows.forEach((row) => (removing ? next.delete(row.id) : next.set(row.id, row)));
        return next;
      });
    }
  };

  const clearSelection = () => {
    setSelectedDevMap(new Map());
    setSelectedCustMap(new Map());
  };

  const devStatusOptions = useMemo<TMultiFilterOption[]>(
    () =>
      REQUIREMENT_STATUSES.filter((st) => st !== "closed").map((st) => ({
        id: st,
        label: t(`requirement_fields.statuses.${st}`),
      })),
    [t]
  );

  const custStatusOptions = useMemo<TMultiFilterOption[]>(
    () =>
      CUSTOMER_REQUIREMENT_STATUSES.filter((st) => st !== "closed").map((st) => ({
        id: st,
        label: CUSTOMER_REQUIREMENT_STATUS_LABEL[st],
      })),
    []
  );

  const activeStatusFilter = kind === "dev" ? devStatusFilter : custStatusFilter;
  const setActiveStatusFilter = kind === "dev" ? setDevStatusFilter : setCustStatusFilter;
  const hasFilters = activeStatusFilter.length > 0;

  const handleConfirm = async () => {
    if (selectedCount === 0) return;
    setIsSubmitting(true);
    try {
      await onSubmit({
        devRequirements: [...selectedDevMap.values()].map((r) => ({ id: r.id, code: r.code, title: r.title })),
        customerRequirements: [...selectedCustMap.values()].map((r) => ({ id: r.id, code: r.code, title: r.title })),
      });
      onClose();
    } catch (error) {
      setToast({ type: TOAST_TYPE.ERROR, title: "关联失败", message: getClarificationError(error) });
    } finally {
      setIsSubmitting(false);
    }
  };

  let body: React.ReactNode;
  if (tab === "selected") {
    body =
      selectedCount === 0 ? (
        <div className="grid h-full min-h-72 place-items-center text-13 text-placeholder">还没有选择需求</div>
      ) : (
        <div role="table" className="min-w-[50rem]">
          <div
            role="row"
            className={cn(
              "sticky top-0 z-[1] grid h-9.5 items-center gap-x-3 border-y border-subtle bg-layer-1 px-5 text-12 font-medium text-tertiary sm:px-7",
              SELECTED_GRID
            )}
          >
            <Checkbox checked aria-label="取消全选" onChange={clearSelection} />
            <span>类型</span>
            <span>编号</span>
            <span>标题</span>
            <span>状态</span>
          </div>
          {selectedAllRows.map((row) => (
            <label
              key={`${row.kind}:${row.id}`}
              className={cn(
                "grid h-11.5 cursor-pointer items-center gap-x-3 border-b border-subtle bg-accent-subtle px-5 text-13 hover:bg-accent-subtle-hover sm:px-7",
                SELECTED_GRID
              )}
            >
              <Checkbox checked onChange={() => toggleRow(row)} />
              <span>
                <span
                  className={cn(
                    "inline-flex rounded border px-1.5 py-0.5 text-11 font-medium",
                    row.kind === "customer"
                      ? "border-accent-subtle bg-surface-1 text-accent-primary"
                      : "border-subtle bg-surface-1 text-secondary"
                  )}
                >
                  {row.kind === "customer" ? "客户需求" : "研发需求"}
                </span>
              </span>
              <span className="font-mono truncate text-12 font-medium text-tertiary">{row.code}</span>
              <span className="min-w-0 truncate text-14 text-primary" title={row.title}>
                {row.title}
              </span>
              <span>
                {row.kind === "customer" ? (
                  <CustomerRequirementStatusBadge status={row.status as TCustomerRequirementStatus} />
                ) : (
                  <RequirementStatusCell status={row.status as TRequirementItemStatus} />
                )}
              </span>
            </label>
          ))}
        </div>
      );
  } else if (isAvailableLoading) {
    body = (
      <Loader className="space-y-2 px-5 py-3 sm:px-7">
        {Array.from({ length: 8 }, (_, index) => (
          <Loader.Item key={index} height="38px" />
        ))}
      </Loader>
    );
  } else if (availableHasError) {
    body = <div className="grid h-full min-h-72 place-items-center text-13 text-danger-primary">加载失败，请重试</div>;
  } else if (displayedAvailableRows.length === 0) {
    body = (
      <div className="flex h-full min-h-72 flex-col items-center justify-center gap-2.5 px-6 pb-10 text-center">
        <span className="mb-1.5 grid size-14 place-items-center rounded-2xl bg-layer-1 text-placeholder">
          {debouncedSearch ? <SearchX className="size-6" /> : <Inbox className="size-6" />}
        </span>
        <h3 className="text-16 font-semibold text-primary">
          {debouncedSearch
            ? `没有找到「${debouncedSearch}」`
            : kind === "customer"
              ? "没有可关联的客户需求"
              : "没有可关联的研发需求"}
        </h3>
        <p className="text-13 leading-[22px] text-tertiary">
          {hasFilters ? "请尝试放宽筛选条件" : "当前范围内暂无未关闭且未关联的候选需求"}
        </p>
      </div>
    );
  } else {
    body = (
      <div role="table" className="min-w-[50rem]">
        <div
          role="row"
          className={cn(
            "sticky top-0 z-[1] grid h-9.5 items-center gap-x-3 border-y border-subtle bg-layer-1 px-5 text-12 font-medium text-tertiary sm:px-7",
            AVAILABLE_GRID
          )}
        >
          <Checkbox
            checked={pageSelection === "all"}
            indeterminate={pageSelection === "some"}
            disabled={displayedAvailableRows.length === 0}
            aria-label="全选"
            onChange={togglePage}
          />
          <span>编号</span>
          <span>标题</span>
          <span>{kind === "dev" ? "所属产品" : "类型"}</span>
          <span>状态</span>
        </div>
        {displayedAvailableRows.map((row) => {
          const checked = isSelected(row);
          return (
            <label
              key={row.id}
              className={cn(
                "grid h-11.5 cursor-pointer items-center gap-x-3 border-b border-subtle px-5 text-13 sm:px-7",
                AVAILABLE_GRID,
                checked ? "bg-accent-subtle hover:bg-accent-subtle-hover" : "hover:bg-layer-1"
              )}
            >
              <Checkbox checked={checked} onChange={() => toggleRow(row)} />
              <span className="font-mono truncate text-12 font-medium text-tertiary">{row.code}</span>
              <span className="min-w-0 truncate text-14 text-primary" title={row.title}>
                {row.title}
              </span>
              <span className="min-w-0 truncate text-12 text-secondary">
                {kind === "dev" ? (row.productName || "本产品") : "客户需求"}
              </span>
              <span>
                {row.kind === "customer" ? (
                  <CustomerRequirementStatusBadge status={row.status as TCustomerRequirementStatus} />
                ) : (
                  <RequirementStatusCell status={row.status as TRequirementItemStatus} />
                )}
              </span>
            </label>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex h-[min(90vh,51.25rem)] min-h-0 flex-col">
      <PickerModalHeader
        title="关联需求"
        icon={targetLabel ? <FileText className="size-3.5 shrink-0 text-placeholder" /> : undefined}
        name={targetLabel}
        onClose={onClose}
      />

      <div role="tablist" className="flex h-11.5 shrink-0 items-stretch gap-3 border-b border-subtle px-5 sm:px-7">
        <PickerTabButton
          active={tab === "available"}
          label="可关联"
          count={activeAvailableTotal}
          onClick={() => setTab("available")}
        />
        <PickerTabButton
          active={tab === "selected"}
          label="已选"
          count={selectedCount}
          strong={selectedCount > 0}
          onClick={() => setTab("selected")}
        />
      </div>

      {tab === "available" ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2.5 px-5 pt-3.5 pb-3 sm:px-7">
          {supportsCustomer && (
            <div
              role="tablist"
              aria-label="需求类型"
              className="inline-flex shrink-0 items-center rounded-md bg-layer-3 p-0.5"
            >
              {(
                [
                  { key: "dev", label: "研发需求", count: selectedDevMap.size },
                  { key: "customer", label: "客户需求", count: selectedCustMap.size },
                ] as const
              ).map((item) => {
                const active = kind === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setKind(item.key)}
                    className={cn(
                      "rounded px-2.5 py-1 text-12 transition-all",
                      active
                        ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                        : "font-medium text-tertiary hover:text-primary"
                    )}
                  >
                    {item.label}
                    {item.count > 0 ? ` (${item.count})` : ""}
                  </button>
                );
              })}
            </div>
          )}

          <label className="flex h-8 w-full items-center gap-2 rounded-md border border-subtle bg-surface-1 px-2.5 focus-within:border-accent-strong sm:w-64">
            <Search className="size-3.5 shrink-0 text-placeholder" />
            <input
              ref={searchInputRef}
              value={search}
              aria-label="搜索编号或标题"
              placeholder="搜索编号或标题"
              onChange={(event) => setSearch(event.target.value)}
              className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
            />
            {search && (
              <button
                type="button"
                aria-label="清空"
                className="grid size-5 shrink-0 place-items-center rounded text-placeholder hover:text-secondary"
                onClick={() => setSearch("")}
              >
                <X className="size-3.5" />
              </button>
            )}
          </label>

          <MultiSelectFilterChip
            icon={CircleDot}
            label="状态"
            options={kind === "dev" ? devStatusOptions : custStatusOptions}
            value={activeStatusFilter}
            onChange={setActiveStatusFilter}
            searchable={false}
          />

          {hasFilters && (
            <button
              type="button"
              className="shrink-0 px-1 text-13 font-medium whitespace-nowrap text-tertiary hover:text-secondary"
              onClick={() => setActiveStatusFilter([])}
            >
              清除筛选
            </button>
          )}
        </div>
      ) : (
        <div className="flex shrink-0 items-center gap-3 px-5 pt-3.5 pb-3 text-13 text-tertiary sm:px-7">
          <span className="mr-auto">
            已选 {selectedCount} 条
            {supportsCustomer && selectedCount > 0
              ? `（研发需求 ${selectedDevMap.size} 条，客户需求 ${selectedCustMap.size} 条）`
              : ""}
          </span>
          {selectedCount > 0 && (
            <button
              type="button"
              className="font-medium text-accent-primary hover:underline"
              onClick={clearSelection}
            >
              全部移除
            </button>
          )}
        </div>
      )}

      <div className="vertical-scrollbar scrollbar-md min-h-0 flex-1 overflow-auto">{body}</div>

      {tab === "available" && (
        <PaginationBar
          current={activePage}
          pageSize={pageSize}
          total={activeAvailableTotal}
          onChange={(nextPage, nextSize) => {
            if (nextSize !== pageSize) {
              setPageSize(nextSize);
              setDevPage(1);
              setCustPage(1);
            } else {
              setActivePage(nextPage);
            }
          }}
          className="px-5 sm:px-7"
        />
      )}

      <WorkItemPickerFooter
        selectedCount={selectedCount}
        isSubmitting={isSubmitting}
        submitLabel={(count) => (count > 0 ? `关联 ${count} 项` : "关联")}
        onCancel={onClose}
        onSubmit={() => void handleConfirm()}
      />
    </div>
  );
}

export function ClarificationRequirementPickerModal(props: TProps) {
  const { isOpen, onClose, workspaceSlug } = props;
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={onClose}
      position={EModalPosition.CENTER}
      width={EModalWidth.XXXXL}
      className="rounded-2xl sm:max-w-[68rem]"
      initialFocus={searchInputRef}
    >
      {isOpen && workspaceSlug && (
        <ClarificationRequirementPickerContent {...props} searchInputRef={searchInputRef} />
      )}
    </ModalCore>
  );
}
