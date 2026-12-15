/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { observer } from "mobx-react";
import { Inbox, Rocket, Search, SearchX, X } from "lucide-react";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { IRelease } from "@plane/types";
import { Checkbox, EModalPosition, EModalWidth, Loader, ModalCore } from "@plane/ui";
import { cn, renderFormattedDate } from "@plane/utils";
import {
  PickerModalHeader,
  PickerTabButton,
  WorkItemPickerFooter,
} from "@/components/core/modals/add-work-items-modal";
import { RELEASE_STATUS } from "@/components/releases/release-status-config";
import { useMember } from "@/hooks/store/use-member";
import { ReleaseService } from "@/services/release.service";

const GRID = "grid-cols-[1rem_minmax(0,1fr)_6.5rem_12rem_7rem]";
const releaseService = new ReleaseService();
const RELEASE_STATUS_LABEL_MAP = Object.fromEntries(RELEASE_STATUS.map((s) => [s.value, s.label]));

type Props = {
  workspaceSlug: string | undefined;
  projectId: string | undefined;
  isOpen: boolean;
  title?: string;
  targetLabel?: string;
  excludeReleaseIds?: string[];
  submitLabel?: (count: number) => string;
  onClose: () => void;
  onSubmit: (releases: IRelease[]) => Promise<void>;
};

const DocumentReleasePickerContent = observer(function DocumentReleasePickerContent(props: {
  workspaceSlug: string;
  projectId: string;
  title: string;
  targetLabel?: string;
  excludeReleaseIds: string[];
  submitLabel?: (count: number) => string;
  onClose: () => void;
  onSubmit: (releases: IRelease[]) => Promise<void>;
  searchInputRef: React.MutableRefObject<HTMLInputElement | null>;
}) {
  const {
    workspaceSlug,
    projectId,
    title,
    targetLabel,
    excludeReleaseIds,
    submitLabel,
    onClose,
    onSubmit,
    searchInputRef,
  } = props;

  const { getUserDetails } = useMember();
  const [releases, setReleases] = useState<IRelease[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [tab, setTab] = useState<"available" | "selected">("available");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Map<string, IRelease>>(() => new Map());
  const [isSubmitting, setIsSubmitting] = useState(false);

  const excludeSet = useMemo(() => new Set(excludeReleaseIds), [excludeReleaseIds]);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setHasError(false);
    releaseService
      .getReleases(workspaceSlug, projectId)
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res) ? res : [];
        setReleases(list.filter((r) => !r.archived_at));
      })
      .catch(() => {
        if (cancelled) return;
        setReleases([]);
        setHasError(true);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, workspaceSlug]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return releases.filter((r) => {
      if (excludeSet.has(r.id)) return false;
      if (q && !(r.name || "").toLowerCase().includes(q)) return false;
      return true;
    });
  }, [excludeSet, releases, search]);

  const displayRows = tab === "selected" ? Array.from(selected.values()) : filtered;
  const allSelected = displayRows.length > 0 && displayRows.every((r) => selected.has(r.id));
  const someSelected = !allSelected && displayRows.some((r) => selected.has(r.id));

  const toggleRow = (row: IRelease) => {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(row.id)) next.delete(row.id);
      else next.set(row.id, row);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected((prev) => {
      const next = new Map(prev);
      if (allSelected) {
        displayRows.forEach((r) => next.delete(r.id));
      } else {
        displayRows.forEach((r) => next.set(r.id, r));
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

  return (
    <div className="flex h-[min(82vh,42rem)] min-h-0 flex-col">
      <PickerModalHeader
        title={title}
        icon={<Rocket className="size-3.5 text-tertiary" />}
        name={targetLabel}
        onClose={onClose}
      />

      <div className="flex h-11.5 shrink-0 items-stretch gap-3 border-b border-subtle px-5 sm:px-7">
        <PickerTabButton
          active={tab === "available"}
          label="可选择"
          count={filtered.length}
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

      {tab === "available" ? (
        <div className="flex shrink-0 items-center gap-2 px-5 pt-3.5 pb-3 sm:px-7">
          <div className="flex h-8 w-full items-center gap-2 rounded-md border border-subtle bg-surface-1 px-2.5 focus-within:border-accent-strong sm:w-72">
            <Search className="size-3.5 shrink-0 text-placeholder" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索发布名称"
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
          <span className="text-secondary">已选 {selected.size} 个发布</span>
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
        {isLoading ? (
          <div className="space-y-2 px-5 py-3 sm:px-7">
            <Loader className="space-y-2">
              {Array.from({ length: 5 }).map((_, idx) => (
                <Loader.Item key={idx} height="38px" />
              ))}
            </Loader>
          </div>
        ) : hasError ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 py-12 text-13 text-tertiary">
            <SearchX className="size-8 text-placeholder" />
            <span>加载发布列表失败，请稍后重试</span>
          </div>
        ) : displayRows.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 py-12 text-13 text-tertiary">
            <div className="grid size-14 place-items-center rounded-2xl bg-layer-1">
              {search ? <SearchX className="size-6 text-placeholder" /> : <Inbox className="size-6 text-placeholder" />}
            </div>
            <span>{tab === "selected" ? "暂未选择任何发布" : "暂无可选发布"}</span>
          </div>
        ) : (
          <div role="table" className="min-w-[580px]">
            <div
              role="row"
              className={cn(
                "sticky top-0 z-[1] grid h-9.5 items-center gap-x-3 border-y border-subtle bg-layer-1 px-5 text-12 font-medium text-tertiary sm:px-7",
                GRID
              )}
            >
              <Checkbox checked={allSelected} indeterminate={someSelected} onChange={toggleAll} aria-label="全选" />
              <span>发布名称</span>
              <span>状态</span>
              <span>周期</span>
              <span>负责人</span>
            </div>

            {displayRows.map((release) => {
              const checked = selected.has(release.id);
              const lead = release.lead_id ? getUserDetails(release.lead_id) : undefined;
              const leadName =
                lead?.display_name || [lead?.first_name, lead?.last_name].filter(Boolean).join(" ").trim() || "—";
              const statusLabel = RELEASE_STATUS_LABEL_MAP[release.status] || release.status || "未开始";
              const dateRange =
                release.start_date || release.target_date
                  ? `${release.start_date ? renderFormattedDate(release.start_date) : "—"} ~ ${release.target_date ? renderFormattedDate(release.target_date) : "—"}`
                  : "未设置日期";
              return (
                <label
                  key={release.id}
                  className={cn(
                    "grid h-11.5 cursor-pointer items-center gap-x-3 border-b border-subtle px-5 text-13 transition-colors sm:px-7",
                    GRID,
                    checked ? "bg-accent-subtle hover:bg-accent-subtle-hover" : "hover:bg-layer-1"
                  )}
                >
                  <Checkbox checked={checked} onChange={() => toggleRow(release)} />
                  <span className="truncate font-medium text-primary" title={release.name}>
                    {release.name}
                  </span>
                  <span>
                    <span className="inline-flex items-center rounded bg-sky-500/10 px-1.5 py-0.5 text-11.5 font-medium text-sky-700 dark:text-sky-300">
                      {statusLabel}
                    </span>
                  </span>
                  <span className="truncate text-12 text-tertiary">{dateRange}</span>
                  <span className="truncate text-12.5 text-secondary">{leadName}</span>
                </label>
              );
            })}
          </div>
        )}
      </div>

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

export function DocumentReleasePickerModal(props: Props) {
  const {
    workspaceSlug,
    projectId,
    isOpen,
    title = "关联发布",
    targetLabel,
    excludeReleaseIds = [],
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
      width={EModalWidth.XXXL}
      className="rounded-2xl sm:max-w-[58rem]"
      initialFocus={searchInputRef}
    >
      {isOpen && workspaceSlug && projectId && (
        <DocumentReleasePickerContent
          workspaceSlug={workspaceSlug}
          projectId={projectId}
          title={title}
          targetLabel={targetLabel}
          excludeReleaseIds={excludeReleaseIds}
          submitLabel={submitLabel}
          onClose={onClose}
          onSubmit={onSubmit}
          searchInputRef={searchInputRef}
        />
      )}
    </ModalCore>
  );
}
