/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { observer } from "mobx-react";
import { FileText, Inbox, Search, SearchX, X } from "lucide-react";
import { EPageAccess } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TPage } from "@plane/types";
import { Checkbox, EModalPosition, EModalWidth, Loader, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import { PaginationBar } from "@/components/common/pagination-bar";
import {
  PickerModalHeader,
  PickerTabButton,
  WorkItemPickerFooter,
} from "@/components/core/modals/add-work-items-modal";
import { buildAncestorChain } from "@/hooks/documents/use-project-documents";
import { useMember } from "@/hooks/store/use-member";
import { ProjectPageService } from "@/services/page";
import { formatDocDateTimeFull } from "../document-ui.helper";
import { translatePageError } from "../page-errors";

const DEFAULT_PAGE_SIZE = 50;
const GRID = "grid-cols-[1rem_minmax(0,1fr)_13rem_5.5rem_6.5rem_9.5rem]";
const pageService = new ProjectPageService();

export type TDocumentPickerProjectOption = {
  id: string;
  name: string;
};

type Props = {
  workspaceSlug: string | undefined;
  projectId: string | undefined;
  /** 产品侧研发需求多项目关联时传入，允许在弹窗内切换目标项目 */
  availableProjects?: TDocumentPickerProjectOption[];
  isOpen: boolean;
  targetLabel?: string;
  /** 已关联的文档 ID 集合（若支持多项目切换，可传按 projectId 索引的函数） */
  excludePageIds?: string[] | ((projectId: string) => string[]);
  onClose: () => void;
  onSubmit: (pageIds: string[], targetProjectId: string) => Promise<void>;
};

type TTab = "available" | "selected";
type TAccessFilter = "all" | "public" | "private";

type TDocRow = {
  id: string;
  name: string;
  access: number;
  folderPath: string;
  ownedById: string;
  updatedAt: string | null;
};

const DocumentPickerModalContent = observer(function DocumentPickerModalContent(props: {
  workspaceSlug: string;
  initialProjectId: string;
  availableProjects?: TDocumentPickerProjectOption[];
  targetLabel?: string;
  excludePageIds?: string[] | ((projectId: string) => string[]);
  onClose: () => void;
  onSubmit: (pageIds: string[], targetProjectId: string) => Promise<void>;
  searchInputRef: React.MutableRefObject<HTMLInputElement | null>;
}) {
  const {
    workspaceSlug,
    initialProjectId,
    availableProjects,
    targetLabel,
    excludePageIds,
    onClose,
    onSubmit,
    searchInputRef,
  } = props;

  const { getUserDetails } = useMember();
  const { t } = useTranslation();
  const [activeProjectId, setActiveProjectId] = useState(initialProjectId);
  const [nodes, setNodes] = useState<TPage[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);

  const [tab, setTab] = useState<TTab>("available");
  const [search, setSearch] = useState("");
  const [accessFilter, setAccessFilter] = useState<TAccessFilter>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [selected, setSelected] = useState<Map<string, TDocRow>>(() => new Map());
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setHasError(false);
    setSelected(new Map());
    setTab("available");
    setPage(1);

    pageService
      .fetchAll(workspaceSlug, activeProjectId)
      .then((res) => {
        if (cancelled) return;
        setNodes(Array.isArray(res) ? res : []);
      })
      .catch(() => {
        if (cancelled) return;
        setNodes([]);
        setHasError(true);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [workspaceSlug, activeProjectId]);

  const excludeSet = useMemo(() => {
    const raw = typeof excludePageIds === "function" ? excludePageIds(activeProjectId) : excludePageIds;
    return new Set(raw ?? []);
  }, [activeProjectId, excludePageIds]);

  const allDocs = useMemo<TDocRow[]>(() => {
    const publicLabel = t("project_page.sections.public");
    const privateLabel = t("project_page.sections.private");
    const untitledFolder = t("project_page.untitled_folder");
    const untitledNote = t("project_page.untitled");
    return nodes
      .filter((n) => !n.is_folder && !n.archived_at && n.id && !excludeSet.has(n.id))
      .map((n) => {
        const rootLabel = (n.access ?? 0) === EPageAccess.PRIVATE ? privateLabel : publicLabel;
        const ancestors = buildAncestorChain(nodes, n)
          .map((a) => a.name?.trim() || untitledFolder)
          .filter(Boolean);
        return {
          id: n.id!,
          name: n.name?.trim() || untitledNote,
          access: n.access ?? EPageAccess.PUBLIC,
          folderPath: [rootLabel, ...ancestors].join(" / "),
          ownedById: n.owned_by || "",
          updatedAt: n.updated_at || n.created_at || null,
        };
      });
  }, [excludeSet, nodes, t]);

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allDocs.filter((doc) => {
      if (accessFilter === "public" && doc.access !== EPageAccess.PUBLIC) return false;
      if (accessFilter === "private" && doc.access !== EPageAccess.PRIVATE) return false;
      if (q && !doc.name.toLowerCase().includes(q) && !doc.folderPath.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [accessFilter, allDocs, search]);

  useEffect(() => {
    setPage(1);
  }, [search, accessFilter]);

  const pageRows = useMemo(() => {
    if (tab === "selected") return Array.from(selected.values());
    const start = (page - 1) * pageSize;
    return filteredDocs.slice(start, start + pageSize);
  }, [filteredDocs, page, pageSize, selected, tab]);

  const allPageSelected = pageRows.length > 0 && pageRows.every((r) => selected.has(r.id));
  const somePageSelected = !allPageSelected && pageRows.some((r) => selected.has(r.id));

  const toggleRow = (row: TDocRow) => {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(row.id)) next.delete(row.id);
      else next.set(row.id, row);
      return next;
    });
  };

  const togglePageAll = () => {
    setSelected((prev) => {
      const next = new Map(prev);
      if (allPageSelected) {
        pageRows.forEach((r) => next.delete(r.id));
      } else {
        pageRows.forEach((r) => next.set(r.id, r));
      }
      return next;
    });
  };

  const handleSubmit = async () => {
    if (selected.size === 0 || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onSubmit(Array.from(selected.keys()), activeProjectId);
      onClose();
    } catch (error) {
      setToast({
        type: TOAST_TYPE.ERROR,
        title: t("project_page.toasts.link_failed"),
        message: translatePageError(t, error, "请稍后重试"),
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex h-[min(86vh,46rem)] min-h-0 flex-col">
      <PickerModalHeader
        title={t("project_page.actions.link")}
        icon={<FileText className="size-3.5 text-tertiary" />}
        name={targetLabel}
        onClose={onClose}
      />

      <div className="flex h-11.5 shrink-0 items-center justify-between border-b border-subtle px-5 sm:px-7">
        <div className="flex h-full items-stretch gap-3">
          <PickerTabButton
            active={tab === "available"}
            label="可关联"
            count={filteredDocs.length}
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

        {availableProjects && availableProjects.length > 1 && (
          <div className="flex items-center gap-2 text-12">
            <span className="text-tertiary">所属项目</span>
            <select
              value={activeProjectId}
              onChange={(e) => setActiveProjectId(e.target.value)}
              className="h-7.5 rounded-md border border-subtle bg-surface-1 px-2 text-12.5 text-primary outline-none focus:border-accent-strong"
            >
              {availableProjects.map((proj) => (
                <option key={proj.id} value={proj.id}>
                  {proj.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {tab === "available" ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2.5 px-5 pt-3.5 pb-3 sm:px-7">
          <div className="flex h-8 w-full items-center gap-2 rounded-md border border-subtle bg-surface-1 px-2.5 focus-within:border-accent-strong sm:w-72">
            <Search className="size-3.5 shrink-0 text-placeholder" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("project_page.placeholders.search_picker")}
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

          <div className="inline-flex items-center gap-0.5 rounded-lg bg-layer-3 p-0.5 text-12">
            {(
              [
                { value: "all", label: "全部" },
                { value: "public", label: t("project_page.sections.public") },
                { value: "private", label: t("project_page.sections.private") },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setAccessFilter(opt.value)}
                className={cn(
                  "rounded-md px-2.5 py-1 transition-colors",
                  accessFilter === opt.value
                    ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                    : "text-secondary hover:text-primary"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex shrink-0 items-center justify-between px-5 pt-3.5 pb-3 text-13 sm:px-7">
          <span className="text-secondary">{t("project_page.labels.selected_count", { count: selected.size })}</span>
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
              {Array.from({ length: 6 }).map((_, idx) => (
                <Loader.Item key={idx} height="38px" />
              ))}
            </Loader>
          </div>
        ) : hasError ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 py-12 text-13 text-tertiary">
            <SearchX className="size-8 text-placeholder" />
            <span>{t("project_page.states.picker_load_failed")}</span>
          </div>
        ) : pageRows.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 py-12 text-13 text-tertiary">
            <div className="grid size-14 place-items-center rounded-2xl bg-layer-1">
              {search ? <SearchX className="size-6 text-placeholder" /> : <Inbox className="size-6 text-placeholder" />}
            </div>
            <span>
              {tab === "selected"
                ? t("project_page.states.picker_empty_selected")
                : search
                  ? t("project_page.states.picker_empty_search")
                  : t("project_page.states.picker_empty_available")}
            </span>
          </div>
        ) : (
          <div role="table" className="min-w-[680px]">
            <div
              role="row"
              className={cn(
                "sticky top-0 z-[1] grid h-9.5 items-center gap-x-3 border-y border-subtle bg-layer-1 px-5 text-12 font-medium text-tertiary sm:px-7",
                GRID
              )}
            >
              <Checkbox
                checked={allPageSelected}
                indeterminate={somePageSelected}
                onChange={togglePageAll}
                aria-label={t("project_page.actions.select_all")}
              />
              <span>{t("project_page.labels.title")}</span>
              <span>所在目录</span>
              <span>访问分区</span>
              <span>创建人</span>
              <span>最近更新</span>
            </div>

            {pageRows.map((row) => {
              const checked = selected.has(row.id);
              const owner = row.ownedById ? getUserDetails(row.ownedById) : undefined;
              const ownerName =
                owner?.display_name || [owner?.first_name, owner?.last_name].filter(Boolean).join(" ").trim() || "—";
              return (
                <label
                  key={row.id}
                  className={cn(
                    "grid h-11.5 cursor-pointer items-center gap-x-3 border-b border-subtle px-5 text-13 transition-colors sm:px-7",
                    GRID,
                    checked ? "bg-accent-subtle hover:bg-accent-subtle-hover" : "hover:bg-layer-1"
                  )}
                >
                  <Checkbox checked={checked} onChange={() => toggleRow(row)} />
                  <span className="truncate font-medium text-primary" title={row.name}>
                    {row.name}
                  </span>
                  <span className="truncate text-12.5 text-secondary" title={row.folderPath}>
                    {row.folderPath}
                  </span>
                  <span>
                    <span
                      className={cn(
                        "inline-flex items-center rounded px-1.5 py-0.5 text-11 font-medium",
                        row.access === EPageAccess.PRIVATE
                          ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
                          : "bg-layer-2 text-secondary"
                      )}
                    >
                      {row.access === EPageAccess.PRIVATE
                        ? t("project_page.sections.private")
                        : t("project_page.sections.public")}
                    </span>
                  </span>
                  <span className="truncate text-12.5 text-secondary">{ownerName}</span>
                  <span className="truncate text-12 text-tertiary">
                    {row.updatedAt ? formatDocDateTimeFull(row.updatedAt) : "—"}
                  </span>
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
          total={filteredDocs.length}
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
        submitLabel={(count) => (count > 0 ? `关联 ${count} 篇` : "关联")}
        onCancel={onClose}
        onSubmit={() => void handleSubmit()}
      />
    </div>
  );
});

export function DocumentPickerModal(props: Props) {
  const { workspaceSlug, projectId, availableProjects, isOpen, targetLabel, excludePageIds, onClose, onSubmit } = props;
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const initialProjectId = projectId || availableProjects?.[0]?.id;

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={onClose}
      position={EModalPosition.CENTER}
      width={EModalWidth.XXXXL}
      className="rounded-2xl sm:max-w-[68rem]"
      initialFocus={searchInputRef}
    >
      {isOpen && workspaceSlug && initialProjectId && (
        <DocumentPickerModalContent
          workspaceSlug={workspaceSlug}
          initialProjectId={initialProjectId}
          availableProjects={availableProjects}
          targetLabel={targetLabel}
          excludePageIds={excludePageIds}
          onClose={onClose}
          onSubmit={onSubmit}
          searchInputRef={searchInputRef}
        />
      )}
    </ModalCore>
  );
}
