/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Dialog, Transition } from "@headlessui/react";
import { FolderOpen, Loader2, Search, X } from "lucide-react";
import { observer } from "mobx-react";
import { Logo } from "@plane/propel/emoji-icon-picker";
import { cn } from "@plane/utils";
import { getCategoryPanelKind, TIMESHEET_CATEGORY_KEY } from "@/constants/timesheet-category";
import { useProject } from "@/hooks/store/use-project";
import { useProjectProduct } from "@/hooks/store/use-project-product";
import { useTimesheetCategories } from "@/hooks/store/use-timesheet-categories";
import type { TTimesheetRow } from "@/hooks/store/use-timesheet-page";
import type { TTimesheetCategory } from "@/services/issue/timesheet-category.service";
import { TimesheetPickerFooter } from "./task-picker/picker-footer";
import { TimesheetPickerIssuePanel } from "./task-picker/issue-panel";
import { TimesheetPickerProjectLevelPanel } from "./task-picker/project-level-panel";
import { TimesheetPickerTestCasePanel } from "./task-picker/test-case-panel";

type TTimesheetRowAddModalProps = {
  open: boolean;
  workspaceSlug: string;
  /** 从项目内「工时」页打开时传入：锁定该项目，不再显示左侧项目列表 */
  lockedProjectId?: string;
  onAdd: (row: TTimesheetRow) => void;
  onClose: () => void;
};

/**
 * 项目下可选的工时类别：工作项、测试在前，其余（项目 / 送样）按字典顺序；
 * 「测试」只在项目关联了产品时出现（用例归产品，没有关联产品就没有可选用例）；
 * 已停用的历史子类别（需求 / 任务 / 缺陷）后端不下发，这里再兜一层只认 ISSUE。
 */
const PANEL_ORDER = { issue: 0, test_case: 1, project: 2 } as const;

const getProjectCategories = (categories: TTimesheetCategory[], hasProducts: boolean) =>
  categories
    .filter((category) => {
      const panel = getCategoryPanelKind(category.key);
      if (panel === "issue") return category.key === TIMESHEET_CATEGORY_KEY.ISSUE;
      if (panel === "test_case") return hasProducts;
      return true;
    })
    .sort((a, b) => {
      const byPanel = PANEL_ORDER[getCategoryPanelKind(a.key)] - PANEL_ORDER[getCategoryPanelKind(b.key)];
      return byPanel !== 0 ? byPanel : a.sort_order - b.sort_order;
    });

function CountBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-accent-primary px-1.5 text-11 font-semibold text-on-color">
      {count}
    </span>
  );
}

export const TimesheetRowAddModal = observer(function TimesheetRowAddModal({
  open,
  workspaceSlug,
  lockedProjectId,
  onAdd,
  onClose,
}: TTimesheetRowAddModalProps) {
  const { joinedProjectIds, favoriteProjectIds, getProjectById } = useProject();
  const { fetchProducts, getProjectProductIds, getProductById } = useProjectProduct();
  const { categories, isLoading: isCategoriesLoading } = useTimesheetCategories();

  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [selectedCategoryKey, setSelectedCategoryKey] = useState<string | null>(null);
  const [projectSearchQuery, setProjectSearchQuery] = useState("");
  const [selectedItems, setSelectedItems] = useState<Map<string, TTimesheetRow>>(new Map());
  const searchInputRef = useRef<HTMLInputElement>(null);

  // 打开时重置；项目内打开直接选中该项目并进「工作项」
  useEffect(() => {
    if (!open) return;
    setSelectedProjectId(lockedProjectId ?? null);
    setSelectedCategoryKey(lockedProjectId ? TIMESHEET_CATEGORY_KEY.ISSUE : null);
    setProjectSearchQuery("");
    setSelectedItems(new Map());
    if (!lockedProjectId) setTimeout(() => searchInputRef.current?.focus(), 100);
  }, [open, lockedProjectId]);

  useEffect(() => {
    if (open && workspaceSlug && selectedProjectId) void fetchProducts(workspaceSlug, selectedProjectId).catch(() => {});
  }, [open, workspaceSlug, selectedProjectId, fetchProducts]);

  const productIds = selectedProjectId ? getProjectProductIds(selectedProjectId) : null;
  const products = useMemo(
    () =>
      (productIds ?? [])
        .map((id) => getProductById(id))
        .filter((product): product is NonNullable<typeof product> => !!product)
        .map((product) => ({ id: product.id, name: product.short_name || product.name })),
    [productIds, getProductById]
  );

  const projectCategories = useMemo(
    () => getProjectCategories(categories, products.length > 0),
    [categories, products.length]
  );
  // 当前类别在本项目不可选（如切到没有关联产品的项目时停在「测试」）就回到第一个
  const activeCategory =
    projectCategories.find((category) => category.key === selectedCategoryKey) ?? projectCategories[0] ?? null;

  const filteredProjectIds = useMemo(() => {
    const q = projectSearchQuery.toLowerCase().trim();
    if (!q) return joinedProjectIds;
    return joinedProjectIds.filter((pid) => {
      const p = getProjectById(pid);
      return !!(
        p?.name?.toLowerCase().includes(q) ||
        p?.rd_project_no?.toLowerCase().includes(q) ||
        p?.identifier?.toLowerCase().includes(q)
      );
    });
  }, [joinedProjectIds, projectSearchQuery, getProjectById]);

  const favoriteSet = useMemo(() => new Set(favoriteProjectIds), [favoriteProjectIds]);
  const favoriteFiltered = filteredProjectIds.filter((pid) => favoriteSet.has(pid));
  const otherFiltered = filteredProjectIds.filter((pid) => !favoriteSet.has(pid));

  const selectedIds = useMemo(() => new Set(selectedItems.keys()), [selectedItems]);
  const selectedRows = useMemo(() => Array.from(selectedItems.values()), [selectedItems]);
  const countBy = (predicate: (row: TTimesheetRow) => boolean) => selectedRows.filter(predicate).length;

  const handleSelectProject = (projectId: string) => {
    setSelectedProjectId(projectId);
    setSelectedCategoryKey(TIMESHEET_CATEGORY_KEY.ISSUE);
  };

  const toggleItem = (row: TTimesheetRow) => {
    setSelectedItems((prev) => {
      const next = new Map(prev);
      if (next.has(row.id)) next.delete(row.id);
      else next.set(row.id, row);
      return next;
    });
  };

  const selectItem = (row: TTimesheetRow) => {
    setSelectedItems((prev) => new Map(prev).set(row.id, row));
  };

  const removeItem = (rowId: string) => {
    setSelectedItems((prev) => {
      const next = new Map(prev);
      next.delete(rowId);
      return next;
    });
  };

  const handleAddSelected = () => {
    for (const row of selectedItems.values()) onAdd(row);
    onClose();
  };

  const lockedProject = lockedProjectId ? getProjectById(lockedProjectId) : null;

  const renderProjectNode = (pid: string) => {
    const project = getProjectById(pid);
    if (!project) return null;
    const isActive = selectedProjectId === pid;
    const pickedCount = countBy((row) => row.projectId === pid);
    const rdProjectNo = project.rd_project_no?.trim();
    const primaryLabel = rdProjectNo || project.name;
    const secondaryLabel = rdProjectNo ? project.name : null;

    return (
      <button
        key={pid}
        type="button"
        onClick={() => handleSelectProject(pid)}
        className={cn(
          "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors",
          isActive ? "bg-accent-subtle text-accent-primary" : "hover:bg-layer-1"
        )}
      >
        <div className="grid size-6 shrink-0 place-items-center rounded-md bg-surface-2">
          {project.logo_props ? (
            <Logo logo={project.logo_props} size={14} />
          ) : (
            <FolderOpen className="size-3.5 text-tertiary" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                "truncate text-13 font-medium",
                isActive ? "font-semibold text-accent-primary" : "text-primary"
              )}
              title={primaryLabel}
            >
              {primaryLabel}
            </span>
            <span className="ml-auto flex shrink-0 items-center">
              {pickedCount > 0 ? (
                <CountBadge count={pickedCount} />
              ) : (
                <span className="font-mono text-11 text-tertiary">{project.identifier}</span>
              )}
            </span>
          </div>
          {secondaryLabel && (
            <div className="truncate text-11 text-tertiary" title={secondaryLabel}>
              {secondaryLabel}
            </div>
          )}
        </div>
      </button>
    );
  };

  const renderContent = () => {
    if (!selectedProjectId) {
      return (
        <div className="flex h-full items-center justify-center">
          <p className="text-13 text-tertiary">选择左侧项目</p>
        </div>
      );
    }
    if (!activeCategory) {
      return (
        <div className="flex h-full items-center justify-center">
          {isCategoriesLoading ? (
            <Loader2 className="size-5 animate-spin text-tertiary" />
          ) : (
            <p className="text-13 text-tertiary">暂无可用类别</p>
          )}
        </div>
      );
    }
    const panel = getCategoryPanelKind(activeCategory.key);
    const panelKey = `${selectedProjectId}-${activeCategory.key}`;
    if (panel === "issue") {
      return (
        <TimesheetPickerIssuePanel
          key={panelKey}
          workspaceSlug={workspaceSlug}
          projectId={selectedProjectId}
          category={activeCategory}
          selectedIds={selectedIds}
          onToggle={toggleItem}
          onSelect={selectItem}
        />
      );
    }
    if (panel === "test_case") {
      return (
        <TimesheetPickerTestCasePanel
          key={panelKey}
          workspaceSlug={workspaceSlug}
          projectId={selectedProjectId}
          category={activeCategory}
          products={products}
          selectedIds={selectedIds}
          onToggle={toggleItem}
        />
      );
    }
    return (
      <TimesheetPickerProjectLevelPanel
        key={panelKey}
        projectId={selectedProjectId}
        category={activeCategory}
        selectedIds={selectedIds}
        onToggle={toggleItem}
      />
    );
  };

  return (
    <Transition appear show={open} as={Fragment}>
      {/* z-30 与系统弹窗（ModalCore）同层：里面再打开的「创建工作项」弹窗后挂载，才能压在上面 */}
      <Dialog as="div" className="relative z-30" onClose={onClose}>
        <Transition.Child
          as={Fragment}
          enter="ease-out duration-200"
          enterFrom="opacity-0"
          enterTo="opacity-100"
          leave="ease-in duration-150"
          leaveFrom="opacity-100"
          leaveTo="opacity-0"
        >
          <div className="fixed inset-0 bg-black/30" />
        </Transition.Child>

        <div className="fixed inset-0 overflow-y-auto">
          <div className="flex min-h-full items-center justify-center p-4">
            <Transition.Child
              as={Fragment}
              enter="ease-out duration-200"
              enterFrom="opacity-0 scale-95"
              enterTo="opacity-100 scale-100"
              leave="ease-in duration-150"
              leaveFrom="opacity-100 scale-100"
              leaveTo="opacity-0 scale-95"
            >
              <Dialog.Panel
                className={cn(
                  "flex w-full flex-col overflow-hidden rounded-xl border border-subtle bg-surface-1 shadow-raised-400",
                  lockedProjectId ? "max-w-3xl" : "max-w-5xl"
                )}
                style={{ height: "min(75vh, 680px)" }}
              >
                {/* Header */}
                <div className="flex shrink-0 items-center justify-between border-b border-subtle px-5 py-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Dialog.Title className="text-14 font-semibold text-primary">选择任务</Dialog.Title>
                    {lockedProject && (
                      <span className="inline-flex h-5.5 min-w-0 items-center gap-1.5 rounded-md border border-subtle bg-layer-1 px-2 text-12 text-secondary">
                        <span className="font-mono text-11 text-tertiary">{lockedProject.identifier}</span>
                        <span className="truncate">{lockedProject.name}</span>
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={onClose}
                    className="cursor-pointer rounded-sm p-1 text-tertiary transition-colors hover:bg-layer-1 hover:text-secondary"
                    aria-label="关闭"
                  >
                    <X className="size-4" />
                  </button>
                </div>

                <div className="flex min-h-0 flex-1 overflow-hidden">
                  {/* Left: projects（项目内打开时不显示） */}
                  {!lockedProjectId && (
                    <div className="flex w-[264px] shrink-0 flex-col overflow-hidden border-r border-subtle">
                      <div className="flex h-12.5 shrink-0 items-center border-b border-subtle px-2.5">
                        <div className="flex h-7 w-full items-center gap-2 rounded-md border border-subtle bg-layer-1/70 px-2.5 focus-within:border-accent-strong">
                          <Search className="size-3.5 shrink-0 text-tertiary" />
                          <input
                            ref={searchInputRef}
                            type="text"
                            placeholder="搜索项目…"
                            value={projectSearchQuery}
                            onChange={(e) => setProjectSearchQuery(e.target.value)}
                            className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
                          />
                        </div>
                      </div>
                      <div className="vertical-scrollbar scrollbar-sm flex-1 space-y-0.5 overflow-y-auto px-2 py-1.5">
                        {favoriteFiltered.length > 0 && (
                          <div className="mb-2">
                            <p className="px-2 py-1 text-11 font-semibold text-tertiary">收藏项目</p>
                            {favoriteFiltered.map(renderProjectNode)}
                          </div>
                        )}
                        {otherFiltered.length > 0 && (
                          <div>
                            {favoriteFiltered.length > 0 && (
                              <p className="px-2 py-1 text-11 font-semibold text-tertiary">参与项目</p>
                            )}
                            {otherFiltered.map(renderProjectNode)}
                          </div>
                        )}
                        {filteredProjectIds.length === 0 && (
                          <div className="flex items-center justify-center py-10">
                            <p className="text-12 text-tertiary">未找到匹配的项目</p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Middle: categories */}
                  {selectedProjectId && (
                    <div className="flex w-[148px] shrink-0 flex-col border-r border-subtle bg-surface-2">
                      <div className="flex h-12.5 shrink-0 items-center border-b border-subtle px-3.5 text-12 font-semibold text-tertiary">
                        工时类别
                      </div>
                      <div className="flex flex-col gap-0.5 p-2">
                        {projectCategories.map((category) => {
                          const isActive = activeCategory?.key === category.key;
                          const pickedCount = countBy(
                            (row) => row.projectId === selectedProjectId && row.categoryKey === category.key
                          );
                          return (
                            <button
                              key={category.id}
                              type="button"
                              onClick={() => setSelectedCategoryKey(category.key)}
                              className={cn(
                                "flex h-8.5 w-full cursor-pointer items-center justify-between rounded-md px-2.5 text-13 transition-colors",
                                isActive
                                  ? "bg-accent-subtle font-semibold text-accent-primary"
                                  : "font-medium text-secondary hover:bg-layer-1 hover:text-primary"
                              )}
                            >
                              <span className="truncate">{category.name}</span>
                              <CountBadge count={pickedCount} />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Right: content */}
                  <div className="flex min-w-0 flex-1 flex-col overflow-hidden">{renderContent()}</div>
                </div>

                <TimesheetPickerFooter
                  selectedRows={selectedRows}
                  onRemove={removeItem}
                  onClear={() => setSelectedItems(new Map())}
                  onCancel={onClose}
                  onConfirm={handleAddSelected}
                />
              </Dialog.Panel>
            </Transition.Child>
          </div>
        </div>
      </Dialog>
    </Transition>
  );
});
