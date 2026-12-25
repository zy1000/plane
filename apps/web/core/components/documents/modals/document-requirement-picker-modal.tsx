/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { observer } from "mobx-react";
import { FileText, Inbox, Search, SearchX, X } from "lucide-react";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TProjectRequirement } from "@plane/types";
import { Checkbox, EModalPosition, EModalWidth, Loader, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import { PaginationBar } from "@/components/common/pagination-bar";
import {
  PickerModalHeader,
  PickerTabButton,
  WorkItemPickerFooter,
} from "@/components/core/modals/add-work-items-modal";
import { CustomerRequirementStatusBadge } from "@/components/customer-requirements/constants";
import { RequirementIdentifier } from "@/components/requirements/requirement-identifier";
import { RequirementStatusCell } from "@/components/requirements/requirement-status-cell";
import useDebounce from "@/hooks/use-debounce";
import { useMember } from "@/hooks/store/use-member";
import { CustomerRequirementService } from "@/services/customer-requirement.service";
import { RequirementService } from "@/services/requirement.service";
import type { TCustomerRequirement } from "@/types/customer-requirement";

const DEFAULT_PAGE_SIZE = 50;
const GRID = "grid-cols-[1rem_7.5rem_minmax(0,1fr)_6.5rem_7rem]";
const requirementService = new RequirementService();
const customerRequirementService = new CustomerRequirementService();

export type TDocumentRequirementKind = "requirement" | "customer_requirement";

export type TDocumentPickedRequirement = {
  kind: TDocumentRequirementKind;
  id: string;
  code: string;
  title: string;
  productId?: string | null;
};

type Props = {
  workspaceSlug: string | undefined;
  projectId: string | undefined;
  isOpen: boolean;
  title?: string;
  targetLabel?: string;
  canViewRequirement?: boolean;
  canViewCustomerRequirement?: boolean;
  excludeRequirementIds?: string[];
  excludeCustomerRequirementIds?: string[];
  submitLabel?: (count: number) => string;
  onClose: () => void;
  onSubmit: (items: TDocumentPickedRequirement[]) => Promise<void>;
};

const DocumentRequirementPickerContent = observer(function DocumentRequirementPickerContent(props: {
  workspaceSlug: string;
  projectId: string;
  title: string;
  targetLabel?: string;
  canViewRequirement: boolean;
  canViewCustomerRequirement: boolean;
  excludeRequirementIds: string[];
  excludeCustomerRequirementIds: string[];
  submitLabel?: (count: number) => string;
  onClose: () => void;
  onSubmit: (items: TDocumentPickedRequirement[]) => Promise<void>;
  searchInputRef: React.MutableRefObject<HTMLInputElement | null>;
}) {
  const {
    workspaceSlug,
    projectId,
    title,
    targetLabel,
    canViewRequirement,
    canViewCustomerRequirement,
    excludeRequirementIds,
    excludeCustomerRequirementIds,
    submitLabel,
    onClose,
    onSubmit,
    searchInputRef,
  } = props;

  const { getUserDetails } = useMember();
  const [kind, setKind] = useState<TDocumentRequirementKind>(
    canViewRequirement ? "requirement" : "customer_requirement"
  );
  const [tab, setTab] = useState<"available" | "selected">("available");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search.trim(), 300);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const [devRows, setDevRows] = useState<TProjectRequirement[]>([]);
  const [devTotal, setDevTotal] = useState(0);
  const [crRows, setCrRows] = useState<TCustomerRequirement[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);

  const [selected, setSelected] = useState<Map<string, TDocumentPickedRequirement>>(() => new Map());
  const [isSubmitting, setIsSubmitting] = useState(false);

  const excludeReqSet = useMemo(() => new Set(excludeRequirementIds), [excludeRequirementIds]);
  const excludeCrSet = useMemo(() => new Set(excludeCustomerRequirementIds), [excludeCustomerRequirementIds]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, kind]);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setHasError(false);

    if (kind === "requirement") {
      requirementService
        .listProjectRequirements(workspaceSlug, projectId, {
          search: debouncedSearch || undefined,
          searchIn: "id_title",
          excludeClosed: false,
          perPage: pageSize,
          cursor: `${pageSize}:${page - 1}:0`,
        })
        .then((res) => {
          if (cancelled) return;
          setDevRows(res.results ?? []);
          setDevTotal(res.total_results ?? res.total_count ?? 0);
        })
        .catch(() => {
          if (cancelled) return;
          setDevRows([]);
          setDevTotal(0);
          setHasError(true);
        })
        .finally(() => {
          if (!cancelled) setIsLoading(false);
        });
    } else {
      customerRequirementService
        .list(workspaceSlug, projectId)
        .then((res) => {
          if (cancelled) return;
          setCrRows(Array.isArray(res) ? res : []);
        })
        .catch(() => {
          if (cancelled) return;
          setCrRows([]);
          setHasError(true);
        })
        .finally(() => {
          if (!cancelled) setIsLoading(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [debouncedSearch, kind, page, pageSize, projectId, workspaceSlug]);

  const visibleDevRows = useMemo(
    () => devRows.filter((row) => !excludeReqSet.has(row.id)),
    [devRows, excludeReqSet]
  );

  const visibleCrRows = useMemo(() => {
    const q = debouncedSearch.toLowerCase();
    return crRows.filter((row) => {
      if (excludeCrSet.has(row.id)) return false;
      if (q && !row.title.toLowerCase().includes(q) && !row.code.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [crRows, debouncedSearch, excludeCrSet]);

  const pagedCrRows = useMemo(() => {
    const start = (page - 1) * pageSize;
    return visibleCrRows.slice(start, start + pageSize);
  }, [page, pageSize, visibleCrRows]);

  const availableCount = kind === "requirement" ? Math.max(0, devTotal - excludeReqSet.size) : visibleCrRows.length;

  const currentItems = useMemo<TDocumentPickedRequirement[]>(() => {
    if (tab === "selected") return Array.from(selected.values());
    if (kind === "requirement") {
      return visibleDevRows.map((row) => ({
        kind: "requirement",
        id: row.id,
        code: row.display_id || String(row.sequence_id ?? ""),
        title: row.title,
        productId: row.product_id,
      }));
    }
    return pagedCrRows.map((row) => ({
      kind: "customer_requirement",
      id: row.id,
      code: row.code,
      title: row.title,
    }));
  }, [kind, pagedCrRows, selected, tab, visibleDevRows]);

  const keyOf = (item: Pick<TDocumentPickedRequirement, "kind" | "id">) => `${item.kind}:${item.id}`;

  const toggleItem = (item: TDocumentPickedRequirement) => {
    const k = keyOf(item);
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(k)) next.delete(k);
      else next.set(k, item);
      return next;
    });
  };

  const allSelected = currentItems.length > 0 && currentItems.every((item) => selected.has(keyOf(item)));
  const someSelected = !allSelected && currentItems.some((item) => selected.has(keyOf(item)));

  const toggleAll = () => {
    setSelected((prev) => {
      const next = new Map(prev);
      if (allSelected) {
        currentItems.forEach((item) => next.delete(keyOf(item)));
      } else {
        currentItems.forEach((item) => next.set(keyOf(item), item));
      }
      return next;
    });
  };

  const handleSubmit = async () => {
    if (selected.size === 0 || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onSubmit(Array.from(selected.values()));
      onClose();
    } catch (error) {
      const payload = error as { error?: string } | null;
      setToast({
        type: TOAST_TYPE.ERROR,
        title: "操作失败",
        message: payload?.error ?? "请稍后重试",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const devRowMap = useMemo(() => new Map(visibleDevRows.map((r) => [r.id, r])), [visibleDevRows]);
  const crRowMap = useMemo(() => new Map(visibleCrRows.map((r) => [r.id, r])), [visibleCrRows]);

  return (
    <div className="flex h-[min(86vh,46rem)] min-h-0 flex-col">
      <PickerModalHeader
        title={title}
        icon={<FileText className="size-3.5 text-tertiary" />}
        name={targetLabel}
        onClose={onClose}
      />

      <div className="flex h-11.5 shrink-0 items-center justify-between border-b border-subtle px-5 sm:px-7">
        <div className="flex h-full items-stretch gap-3">
          <PickerTabButton
            active={tab === "available"}
            label="可选择"
            count={availableCount}
            onClick={() => setTab("available")}
          />
          <PickerTabButton
            active={tab === "selected"}
            label="已选"
            count={selected.size}
            strong={selected.size > 0}
            onClick={() => setTab("selected")}
          />
        </div>

        {canViewRequirement && canViewCustomerRequirement && (
          <div className="inline-flex items-center gap-0.5 rounded-lg bg-layer-3 p-0.5 text-12.5">
            <button
              type="button"
              onClick={() => {
                setKind("requirement");
                setTab("available");
              }}
              className={cn(
                "rounded-md px-3 py-1 transition-colors",
                kind === "requirement"
                  ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                  : "text-secondary hover:text-primary"
              )}
            >
              研发需求
            </button>
            <button
              type="button"
              onClick={() => {
                setKind("customer_requirement");
                setTab("available");
              }}
              className={cn(
                "rounded-md px-3 py-1 transition-colors",
                kind === "customer_requirement"
                  ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                  : "text-secondary hover:text-primary"
              )}
            >
              客户需求
            </button>
          </div>
        )}
      </div>

      {tab === "available" ? (
        <div className="flex shrink-0 items-center gap-2 px-5 pt-3.5 pb-3 sm:px-7">
          <div className="flex h-8 w-full items-center gap-2 rounded-md border border-subtle bg-surface-1 px-2.5 focus-within:border-accent-strong sm:w-72">
            <Search className="size-3.5 shrink-0 text-placeholder" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={kind === "requirement" ? "搜索研发需求编号或标题" : "搜索客户需求编号或标题"}
              className="w-full bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="text-tertiary hover:text-primary"
                aria-label="清空搜索"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex shrink-0 items-center justify-between px-5 pt-3.5 pb-3 text-13 sm:px-7">
          <span className="text-secondary">已选 {selected.size} 项需求</span>
          {selected.size > 0 && (
            <button
              type="button"
              onClick={() => setSelected(new Map())}
              className="text-12.5 font-medium text-accent-primary hover:underline"
            >
              全部移除
            </button>
          )}
        </div>
      )}

      <div className="vertical-scrollbar scrollbar-md min-h-0 flex-1 overflow-auto">
        {isLoading && tab === "available" ? (
          <div className="space-y-2 px-5 py-3 sm:px-7">
            <Loader className="space-y-2">
              {Array.from({ length: 6 }).map((_, idx) => (
                <Loader.Item key={idx} height="38px" />
              ))}
            </Loader>
          </div>
        ) : hasError && tab === "available" ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 py-12 text-13 text-tertiary">
            <SearchX className="size-8 text-placeholder" />
            <span>加载需求列表失败，请稍后重试</span>
          </div>
        ) : currentItems.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 py-12 text-13 text-tertiary">
            <div className="grid size-14 place-items-center rounded-2xl bg-layer-1">
              {search ? <SearchX className="size-6 text-placeholder" /> : <Inbox className="size-6 text-placeholder" />}
            </div>
            <span>{tab === "selected" ? "暂未选择任何需求" : "暂无可选需求"}</span>
          </div>
        ) : (
          <div role="table" className="min-w-[620px]">
            <div
              role="row"
              className={cn(
                "sticky top-0 z-[1] grid h-9.5 items-center gap-x-3 border-y border-subtle bg-layer-1 px-5 text-12 font-medium text-tertiary sm:px-7",
                GRID
              )}
            >
              <Checkbox checked={allSelected} indeterminate={someSelected} onChange={toggleAll} aria-label="全选本页" />
              <span>编号</span>
              <span>需求标题</span>
              <span>状态</span>
              <span>负责人</span>
            </div>

            {currentItems.map((item) => {
              const k = keyOf(item);
              const checked = selected.has(k);
              const devRow = item.kind === "requirement" ? devRowMap.get(item.id) : undefined;
              const crRow = item.kind === "customer_requirement" ? crRowMap.get(item.id) : undefined;
              const ownerId = devRow?.assignee_id || crRow?.owner_id || null;
              const owner = ownerId ? getUserDetails(ownerId) : undefined;
              const ownerName =
                owner?.display_name || [owner?.first_name, owner?.last_name].filter(Boolean).join(" ").trim() || "—";

              return (
                <label
                  key={k}
                  className={cn(
                    "grid h-11.5 cursor-pointer items-center gap-x-3 border-b border-subtle px-5 text-13 transition-colors sm:px-7",
                    GRID,
                    checked ? "bg-accent-subtle hover:bg-accent-subtle-hover" : "hover:bg-layer-1"
                  )}
                >
                  <Checkbox checked={checked} onChange={() => toggleItem(item)} />
                  <span className="truncate font-mono text-12 font-medium text-tertiary">
                    {devRow ? <RequirementIdentifier displayId={devRow.display_id} /> : item.code}
                  </span>
                  <div className="flex min-w-0 items-center gap-2">
                    {tab === "selected" && (
                      <span
                        className={cn(
                          "shrink-0 rounded px-1.5 py-0.5 text-11 font-medium",
                          item.kind === "requirement"
                            ? "bg-purple-500/10 text-purple-700 dark:text-purple-300"
                            : "bg-orange-500/10 text-orange-700 dark:text-orange-300"
                        )}
                      >
                        {item.kind === "requirement" ? "研发需求" : "客户需求"}
                      </span>
                    )}
                    <span className="truncate font-medium text-primary" title={item.title}>
                      {item.title}
                    </span>
                  </div>
                  <span>
                    {devRow ? (
                      <RequirementStatusCell status={devRow.status} />
                    ) : crRow ? (
                      <CustomerRequirementStatusBadge status={crRow.status} className="text-12" />
                    ) : (
                      <span className="text-12 text-tertiary">—</span>
                    )}
                  </span>
                  <span className="truncate text-12.5 text-secondary">{ownerName}</span>
                </label>
              );
            })}
          </div>
        )}
      </div>

      {tab === "available" && (
        <PaginationBar
          current={page}
          pageSize={pageSize}
          total={kind === "requirement" ? devTotal : visibleCrRows.length}
          onChange={(nextPage, nextSize) => {
            setPage(nextPage);
            if (nextSize !== pageSize) setPageSize(nextSize);
          }}
          className="px-5 sm:px-7"
        />
      )}

      <WorkItemPickerFooter
        selectedCount={selected.size}
        isSubmitting={isSubmitting}
        submitLabel={submitLabel ?? ((count) => (count > 0 ? `关联 ${count} 项` : "关联"))}
        onCancel={onClose}
        onSubmit={() => void handleSubmit()}
      />
    </div>
  );
});

export function DocumentRequirementPickerModal(props: Props) {
  const {
    workspaceSlug,
    projectId,
    isOpen,
    title = "关联需求",
    targetLabel,
    canViewRequirement = true,
    canViewCustomerRequirement = true,
    excludeRequirementIds = [],
    excludeCustomerRequirementIds = [],
    submitLabel,
    onClose,
    onSubmit,
  } = props;
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={onClose}
      position={EModalPosition.CENTER}
      width={EModalWidth.XXXXL}
      className="rounded-2xl sm:max-w-[66rem]"
      initialFocus={searchInputRef}
    >
      {isOpen && workspaceSlug && projectId && (
        <DocumentRequirementPickerContent
          workspaceSlug={workspaceSlug}
          projectId={projectId}
          title={title}
          targetLabel={targetLabel}
          canViewRequirement={canViewRequirement}
          canViewCustomerRequirement={canViewCustomerRequirement}
          excludeRequirementIds={excludeRequirementIds}
          excludeCustomerRequirementIds={excludeCustomerRequirementIds}
          submitLabel={submitLabel}
          onClose={onClose}
          onSubmit={onSubmit}
          searchInputRef={searchInputRef}
        />
      )}
    </ModalCore>
  );
}
