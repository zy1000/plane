/**
 * 「关联需求澄清」选择器弹窗：供研发需求详情和客户需求详情共用。
 *
 * 复用统一选择器骨架（PickerModalHeader / PickerTabButton / MultiSelectFilterChip / WorkItemPickerFooter），
 * 候选集由后端按目标需求作用域直接返回（已自动剔除已关联项）。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { CircleDot, FileText, Inbox, Search, SearchX, User, UserRound, X } from "lucide-react";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TRequirementClarification } from "@plane/types";
import { Avatar, Checkbox, EModalPosition, EModalWidth, Loader, ModalCore } from "@plane/ui";
import { cn, getFileURL } from "@plane/utils";
import type { TMultiFilterOption } from "@/components/common/multi-select-filter-chip";
import { MultiSelectFilterChip } from "@/components/common/multi-select-filter-chip";
import { PaginationBar } from "@/components/common/pagination-bar";
import {
  PickerModalHeader,
  PickerTabButton,
  WorkItemPickerFooter,
} from "@/components/core/modals/add-work-items-modal";
import { getClarificationError } from "@/hooks/store/use-requirement-clarifications";
import { RequirementClarificationService } from "@/services/requirement-clarification.service";
import { clarificationMatchesKeyword } from "./clarifications-toolbar";
import {
  CLARIFICATION_FIELD_LABELS,
  CLARIFICATION_STATUSES,
  CLARIFICATION_STATUS_LABEL,
  ClarificationStatusBadge,
} from "./constants";

const service = new RequirementClarificationService();
const DEFAULT_PAGE_SIZE = 20;
const GRID = "grid-cols-[1rem_7.5rem_minmax(0,1fr)_5.5rem_6.75rem_9.5rem_8.5rem]";

export type TClarificationPickerMode =
  | { kind: "dev_requirement"; productId: string; requirementId: string; projectId?: string }
  | { kind: "customer_requirement"; projectId: string; customerRequirementId: string };

type TProps = {
  workspaceSlug: string;
  isOpen: boolean;
  mode: TClarificationPickerMode;
  targetLabel?: string;
  onClose: () => void;
  onSubmit: (clarificationIds: string[], rows: TRequirementClarification[]) => Promise<void>;
  /** 传了则在页签行右侧常驻「新建需求澄清」主按钮 */
  onCreateNew?: () => void;
};

const PickerTable = ({
  rows,
  isSelected,
  onToggle,
  headSelection,
  onToggleHead,
}: {
  rows: TRequirementClarification[];
  isSelected: (id: string) => boolean;
  onToggle: (row: TRequirementClarification) => void;
  headSelection: "none" | "some" | "all";
  onToggleHead: () => void;
}) => (
  <div role="table" className="min-w-[54rem]">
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
        aria-label="全选"
        onChange={onToggleHead}
      />
      <span>{CLARIFICATION_FIELD_LABELS.code}</span>
      <span>{CLARIFICATION_FIELD_LABELS.question}</span>
      <span>来源</span>
      <span>{CLARIFICATION_FIELD_LABELS.status}</span>
      <span>{CLARIFICATION_FIELD_LABELS.assignee}</span>
      <span>{CLARIFICATION_FIELD_LABELS.open_date}</span>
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
          <span className="font-mono truncate text-12 font-medium text-tertiary">{row.code}</span>
          <span className="min-w-0 truncate text-14 text-primary" title={row.question_stripped}>
            {row.question_stripped || "—"}
          </span>
          <span className="inline-flex w-fit rounded border border-subtle bg-layer-1 px-1.5 py-0.5 text-11 text-secondary">
            {row.scope_type === "product" ? "产品创建" : "项目创建"}
          </span>
          <ClarificationStatusBadge status={row.status} />
          <span className="flex min-w-0 items-center gap-1.5">
            {row.assignee_detail ? (
              <>
                <Avatar
                  name={row.assignee_detail.display_name}
                  src={getFileURL(row.assignee_detail.avatar_url ?? "")}
                  showTooltip={false}
                  size="sm"
                />
                <span className="truncate text-13 text-secondary">{row.assignee_detail.display_name}</span>
              </>
            ) : (
              <span className="text-placeholder">—</span>
            )}
          </span>
          <span className="text-12 text-tertiary tabular-nums">{row.open_date}</span>
        </label>
      );
    })}
  </div>
);

function ClarificationPickerContent(
  props: Omit<TProps, "isOpen"> & { searchInputRef: React.MutableRefObject<HTMLInputElement | null> }
) {
  const { workspaceSlug, mode, targetLabel, onClose, onSubmit, onCreateNew, searchInputRef } = props;
  const [candidates, setCandidates] = useState<TRequirementClarification[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);

  const [tab, setTab] = useState<"available" | "selected">("available");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [assigneeFilter, setAssigneeFilter] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [selectedMap, setSelectedMap] = useState<Map<string, TRequirementClarification>>(() => new Map());
  const [isSubmitting, setIsSubmitting] = useState(false);

  const modeKey =
    mode.kind === "dev_requirement"
      ? `dev:${mode.productId}:${mode.requirementId}:${mode.projectId ?? ""}`
      : `cr:${mode.projectId}:${mode.customerRequirementId}`;

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setHasError(false);
    const req =
      mode.kind === "dev_requirement"
        ? service.listForDevRequirement(workspaceSlug, mode.productId, mode.requirementId, {
            projectId: mode.projectId,
            candidates: true,
          })
        : service.listForCustomerRequirement(workspaceSlug, mode.projectId, mode.customerRequirementId, {
            candidates: true,
          });
    void req
      .then((rows) => {
        if (!active) return;
        setCandidates(rows);
      })
      .catch(() => {
        if (!active) return;
        setHasError(true);
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceSlug, modeKey]);

  const statusOptions = useMemo<TMultiFilterOption[]>(
    () => CLARIFICATION_STATUSES.map((st) => ({ id: st, label: CLARIFICATION_STATUS_LABEL[st] })),
    []
  );

  const assigneeOptions = useMemo<TMultiFilterOption[]>(() => {
    const map = new Map<string, TMultiFilterOption>();
    for (const row of candidates) {
      if (!row.assignee_detail || map.has(row.assignee_detail.id)) continue;
      map.set(row.assignee_detail.id, {
        id: row.assignee_detail.id,
        label: row.assignee_detail.display_name,
        icon: (
          <Avatar
            name={row.assignee_detail.display_name}
            src={getFileURL(row.assignee_detail.avatar_url ?? "")}
            size="sm"
          />
        ),
      });
    }
    return Array.from(map.values());
  }, [candidates]);

  const filtered = useMemo(
    () =>
      candidates.filter((row) => {
        if (statusFilter.length > 0 && !statusFilter.includes(row.status)) return false;
        if (assigneeFilter.length > 0 && (!row.assignee_id || !assigneeFilter.includes(row.assignee_id))) return false;
        return clarificationMatchesKeyword(row, search);
      }),
    [candidates, statusFilter, assigneeFilter, search]
  );

  useEffect(() => setPage(1), [search, statusFilter, assigneeFilter]);

  const pageRows = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, page, pageSize]);

  const selectedRows = useMemo(() => Array.from(selectedMap.values()), [selectedMap]);
  const selectedCount = selectedMap.size;
  const isSelected = (id: string) => selectedMap.has(id);

  const toggleRow = (row: TRequirementClarification) => {
    setSelectedMap((curr) => {
      const next = new Map(curr);
      if (next.has(row.id)) next.delete(row.id);
      else next.set(row.id, row);
      return next;
    });
  };

  const selectedOnPageCount = pageRows.filter((r) => selectedMap.has(r.id)).length;
  const pageSelection: "none" | "some" | "all" =
    pageRows.length === 0 || selectedOnPageCount === 0
      ? "none"
      : selectedOnPageCount === pageRows.length
        ? "all"
        : "some";

  const togglePage = () => {
    setSelectedMap((curr) => {
      const next = new Map(curr);
      if (pageSelection === "all") {
        pageRows.forEach((r) => next.delete(r.id));
      } else {
        pageRows.forEach((r) => next.set(r.id, r));
      }
      return next;
    });
  };

  const clearSelection = () => setSelectedMap(new Map());
  const hasFilters = statusFilter.length > 0 || assigneeFilter.length > 0;

  const handleSubmit = async () => {
    if (selectedCount === 0) return;
    setIsSubmitting(true);
    try {
      await onSubmit(
        selectedRows.map((r) => r.id),
        selectedRows
      );
      onClose();
    } catch (error) {
      setToast({ type: TOAST_TYPE.ERROR, title: "关联失败", message: getClarificationError(error) });
    } finally {
      setIsSubmitting(false);
    }
  };

  const TargetIcon = mode.kind === "customer_requirement" ? UserRound : FileText;

  let body: React.ReactNode;
  if (tab === "selected") {
    body =
      selectedCount === 0 ? (
        <div className="grid h-full min-h-72 place-items-center text-13 text-placeholder">还没有选择需求澄清</div>
      ) : (
        <PickerTable
          rows={selectedRows}
          isSelected={isSelected}
          onToggle={toggleRow}
          headSelection="all"
          onToggleHead={clearSelection}
        />
      );
  } else if (isLoading) {
    body = (
      <Loader className="space-y-2 px-5 py-3 sm:px-7">
        {Array.from({ length: 8 }, (_, index) => (
          <Loader.Item key={index} height="38px" />
        ))}
      </Loader>
    );
  } else if (hasError) {
    body = <div className="grid h-full min-h-72 place-items-center text-13 text-danger-primary">加载失败，请重试</div>;
  } else if (pageRows.length === 0) {
    const query = search.trim();
    body = (
      <div className="flex h-full min-h-72 flex-col items-center justify-center gap-2.5 px-6 pb-10 text-center">
        <span className="mb-1.5 grid size-14 place-items-center rounded-2xl bg-layer-1 text-placeholder">
          {query ? <SearchX className="size-6" /> : <Inbox className="size-6" />}
        </span>
        <h3 className="text-16 font-semibold text-primary">
          {query ? `没有找到「${query}」` : "没有可关联的需求澄清"}
        </h3>
        <p className="text-13 leading-[22px] text-tertiary">
          {hasFilters
            ? "请尝试放宽筛选条件"
            : onCreateNew
              ? "当前范围内暂无未关联记录，可直接点击右上角「新建需求澄清」"
              : "当前范围内所有需求澄清均已关联，或尚未创建需求澄清"}
        </p>
      </div>
    );
  } else {
    body = (
      <PickerTable
        rows={pageRows}
        isSelected={isSelected}
        onToggle={toggleRow}
        headSelection={pageSelection}
        onToggleHead={togglePage}
      />
    );
  }

  return (
    <div className="flex h-[min(90vh,51.25rem)] min-h-0 flex-col">
      <PickerModalHeader
        title="关联需求澄清"
        icon={<TargetIcon className="size-3.5 shrink-0 text-placeholder" />}
        name={targetLabel}
        onClose={onClose}
      />
      <div
        role="tablist"
        className="flex h-11.5 shrink-0 items-center justify-between gap-3 border-b border-subtle px-5 sm:px-7"
      >
        <div className="flex h-full items-stretch gap-3">
          <PickerTabButton
            active={tab === "available"}
            label="可关联"
            count={filtered.length}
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
        {onCreateNew && (
          <Button variant="primary" size="lg" onClick={onCreateNew}>
            新建需求澄清
          </Button>
        )}
      </div>

      {tab === "available" ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 px-5 pt-3.5 pb-3 sm:px-7">
          <label className="flex h-8 w-full items-center gap-2 rounded-md border border-subtle bg-surface-1 px-2.5 focus-within:border-accent-strong sm:w-64">
            <Search className="size-3.5 shrink-0 text-placeholder" />
            <input
              ref={searchInputRef}
              value={search}
              aria-label="搜索编号或问题"
              placeholder="搜索编号、问题或原始需求"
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
            label={CLARIFICATION_FIELD_LABELS.status}
            options={statusOptions}
            value={statusFilter}
            onChange={setStatusFilter}
            searchable={false}
          />
          <MultiSelectFilterChip
            icon={User}
            label={CLARIFICATION_FIELD_LABELS.assignee}
            options={assigneeOptions}
            value={assigneeFilter}
            onChange={setAssigneeFilter}
          />
          {hasFilters && (
            <button
              type="button"
              className="shrink-0 px-1 text-13 font-medium whitespace-nowrap text-tertiary hover:text-secondary"
              onClick={() => {
                setStatusFilter([]);
                setAssigneeFilter([]);
              }}
            >
              清除筛选
            </button>
          )}
        </div>
      ) : (
        <div className="flex shrink-0 items-center gap-3 px-5 pt-3.5 pb-3 text-13 text-tertiary sm:px-7">
          <span className="mr-auto">已选 {selectedCount} 条</span>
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
          current={page}
          pageSize={pageSize}
          total={filtered.length}
          onChange={(nextPage, nextSize) => {
            setPage(nextPage);
            if (nextSize !== pageSize) setPageSize(nextSize);
          }}
          className="px-5 sm:px-7"
        />
      )}

      <WorkItemPickerFooter
        selectedCount={selectedCount}
        isSubmitting={isSubmitting}
        submitLabel={(count) => (count > 0 ? `关联 ${count} 项` : "关联")}
        onCancel={onClose}
        onSubmit={() => void handleSubmit()}
      />
    </div>
  );
}

export function ClarificationPickerModal(props: TProps) {
  const { isOpen, onClose, workspaceSlug } = props;
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={onClose}
      position={EModalPosition.CENTER}
      width={EModalWidth.XXXXL}
      className="rounded-2xl sm:max-w-[70rem]"
      initialFocus={searchInputRef}
    >
      {isOpen && workspaceSlug && <ClarificationPickerContent {...props} searchInputRef={searchInputRef} />}
    </ModalCore>
  );
}
