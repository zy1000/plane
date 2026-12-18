"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import type { TProductCategory, TRequirementImportPayload, TRequirementModule } from "@plane/types";
import { Checkbox, EModalPosition, EModalWidth, Loader, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import {
  buildSourceModulePathMap,
  findImportTargetModulePath,
  formatSourceModuleCell,
  IMPORT_TARGET_UNASSIGNED,
  ImportTargetModulePanel,
  normalizeImportTargetModules,
  resolveImportTargetSubmission,
} from "@/components/common/import-target-module-panel";
import { ModuleTreeResizeHandle, useModuleTreeResize } from "@/components/qa/module-tree";
import { RequirementGridPagination } from "@/components/requirements/requirement-grid-pagination";
import { getCurrentPageOffset } from "@/components/requirements/requirement-grid-shared";
import { RequirementListPriority } from "@/components/requirements/requirement-list-cells";
import { useImportableLibraryItems } from "@/hooks/store/use-importable-library-items";
import { useLibraryItems } from "@/hooks/store/use-library-items";
import { useLibraryModuleTrees } from "@/hooks/store/use-library-module-trees";
import { useRequirementLibraries } from "@/hooks/store/use-requirement-libraries";
import { ProductTemplateEmptyState } from "../product-template-empty-state";
import { RequirementImportAssigneeField } from "./import-assignee-field";
import {
  collectModuleIds,
  findModuleNamePath,
  groupSelectionSources,
  RequirementImportLibraryTree,
  UNASSIGNED_MODULE_ID,
  type TImportTreeNode,
} from "./import-library-tree";
import { RequirementImportSelectedPanel } from "./import-selected-panel";
import { useImportSearchMatches } from "./use-import-search-matches";
import { getSelectionState, useLibraryImportSelection } from "./use-library-import-selection";

/**
 * 从标准库导入条目到产品需求（同屏三栏：左源库模块树 + 中条目表/已选核对 + 右目标模块与目录结构预览）。
 *
 * - 只列与本产品产品大类（产品模板）相同的标准库；
 * - 默认将源库完整目录结构挂载到目标模块下（同名模块直接复用，缺失则自动创建），也支持切换为平铺；
 * - 打开弹窗时若页面左侧停在「全部 / 未归类」（targetModuleId 为 null），右侧目标模块保持待选必选态，
 *   用户可选择任意目标模块，或显式选择「未归类（平铺导入）」。
 */

type TProps = {
  isOpen: boolean;
  workspaceSlug: string;
  productId: string;
  isMutating: boolean;
  shouldPrefetch?: boolean;
  productTemplate: TProductCategory | null;
  isTemplateLoading?: boolean;
  /** 本产品的需求模块树，供右栏选择目标模块与匹配「已有 / 新建」子目录 */
  targetModules?: TRequirementModule[];
  /** 页面左侧当前选中的产品模块；null = 停在全部 / 未归类 / 引用模块 */
  targetModuleId: string | null;
  /** 目标模块从根到自身的名称路径；空数组 = 未选中具体模块 */
  targetModulePath: string[];
  onSetTemplate?: () => void;
  onClose: () => void;
  onImport: (payloads: TRequirementImportPayload[]) => Promise<unknown>;
};

export const RequirementImportFromLibraryModal = ({
  isOpen,
  workspaceSlug,
  productId,
  isMutating,
  shouldPrefetch = false,
  productTemplate,
  isTemplateLoading = false,
  targetModules = [],
  targetModuleId,
  targetModulePath,
  onSetTemplate,
  onClose,
  onImport,
}: TProps) => {
  const { t } = useTranslation();
  const [activeNode, setActiveNode] = useState<TImportTreeNode | null>(null);
  const [treeSearch, setTreeSearch] = useState("");
  const [treeRevision, setTreeRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [showImported, setShowImported] = useState(false);
  const [view, setView] = useState<"browse" | "selected">("browse");
  const [selectedTarget, setSelectedTarget] = useState<string | null>(targetModuleId);
  const [includeSubmodules, setIncludeSubmodules] = useState<boolean>(true);
  const [assigneeId, setAssigneeId] = useState<string | null>(null);

  const {
    width: leftWidth,
    isResizing,
    startResize,
  } = useModuleTreeResize({ defaultWidth: 256, minWidth: 210, maxWidth: 400 });
  const listRef = useRef<HTMLDivElement>(null);
  const libraryId = activeNode?.libraryId ?? null;

  const { libraries: allLibraries, isLoading: isAllLibrariesLoading } = useRequirementLibraries(workspaceSlug);
  const templateId = productTemplate?.id ?? null;
  const libraries = useMemo(
    () => (templateId ? allLibraries.filter((library) => library.product_category_id === templateId) : []),
    [allLibraries, templateId]
  );
  const isLibrariesLoading = isAllLibrariesLoading || isTemplateLoading;
  const {
    itemsByLibrary,
    itemIdsByLibrary,
    isLoading: isImportableLoading,
    refetch: refetchImportable,
  } = useImportableLibraryItems({
    workspaceSlug,
    productId,
    enabled: isOpen || shouldPrefetch,
  });
  const moduleTrees = useLibraryModuleTrees(workspaceSlug);
  const itemsStore = useLibraryItems({
    workspaceSlug,
    libraryId: libraryId ?? undefined,
    excludeImportedIntoProduct: showImported ? undefined : productId,
  });
  const selection = useLibraryImportSelection(itemIdsByLibrary);

  useEffect(() => {
    if (isOpen) return;
    setTreeSearch("");
    selection.clear();
    setError(null);
    setView("browse");
    setShowImported(false);
    setAssigneeId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedTarget(targetModuleId ?? null);
    setIncludeSubmodules(true);
    void refetchImportable().catch(() => undefined);
    void itemsStore.fetchRequirements().catch(() => undefined);
    moduleTrees.reset();
    setTreeRevision((current) => current + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // 当前正在浏览的标准库主动补齐模块树，供中栏展示完整模块路径
  useEffect(() => {
    if (!(isOpen || shouldPrefetch) || !libraryId) return;
    void moduleTrees.ensureModules(libraryId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, shouldPrefetch, libraryId, treeRevision]);

  const importableCountOf = (id: string) => itemIdsByLibrary.get(id)?.length ?? 0;

  useEffect(() => {
    if (!(isOpen || shouldPrefetch) || libraryId || !libraries.length) return;
    setActiveNode({
      libraryId: (libraries.find((library) => (itemIdsByLibrary.get(library.id)?.length ?? 0) > 0) ?? libraries[0])
        .id,
      moduleId: null,
    });
  }, [isOpen, shouldPrefetch, libraries, libraryId, itemIdsByLibrary]);

  const isBootstrapping = isLibrariesLoading || (!libraryId && libraries.length > 0);

  const activeLibrary = libraries.find((library) => library.id === libraryId);
  const items = itemsStore.requirementsPage.results;
  const totalCount = itemsStore.requirementsPage.total_count ?? 0;
  const currentPageOffset = getCurrentPageOffset(
    itemsStore.requirementsPage.prev_cursor,
    itemsStore.requirementsPage.next_cursor,
    itemsStore.requirementsPage.prev_page_results,
    itemsStore.requirementsPage.next_page_results
  );
  const importableIds = useMemo(
    () => new Set(libraryId ? (itemIdsByLibrary.get(libraryId) ?? []) : []),
    [itemIdsByLibrary, libraryId]
  );
  const isImported = (itemId: string) => !isImportableLoading && !importableIds.has(itemId);
  const isActiveLibraryDrained =
    !isImportableLoading && (activeLibrary?.item_count ?? 0) > 0 && importableCountOf(libraryId ?? "") === 0;

  useEffect(() => {
    listRef.current?.scrollTo({ top: 0 });
  }, [itemsStore.cursor]);

  const importableIdsInNode = useMemo(() => {
    if (!libraryId) return [];
    const libraryItems = itemsByLibrary.get(libraryId) ?? [];
    const moduleId = activeNode?.moduleId;
    if (!moduleId) return libraryItems.map((item) => item.id);
    if (moduleId === UNASSIGNED_MODULE_ID) return libraryItems.filter((item) => !item.module_id).map((item) => item.id);
    const moduleIds = collectModuleIds(moduleTrees.treesByLibrary.get(libraryId) ?? [], moduleId);
    return libraryItems.filter((item) => item.module_id && moduleIds.has(item.module_id)).map((item) => item.id);
  }, [activeNode?.moduleId, itemsByLibrary, libraryId, moduleTrees.treesByLibrary]);

  const searchMatches = useImportSearchMatches({
    workspaceSlug,
    libraryId,
    moduleId: activeNode?.moduleId ?? null,
    search: itemsStore.search,
    productId,
  });

  const scopeIds = useMemo(
    () =>
      searchMatches.isActive ? searchMatches.ids.filter((itemId) => importableIds.has(itemId)) : importableIdsInNode,
    [importableIds, importableIdsInNode, searchMatches.ids, searchMatches.isActive]
  );
  const isScopeLoading = isImportableLoading || searchMatches.isLoading;
  const pickedInScope = libraryId && !isScopeLoading ? selection.pickedCountIn(libraryId, scopeIds) : 0;
  const scopeState = getSelectionState(pickedInScope, scopeIds.length);
  const scopeLabelKey = searchMatches.isActive
    ? "select_scope_search"
    : activeNode?.moduleId
      ? "select_scope_module"
      : "select_scope_library";

  useEffect(() => {
    selection.selected.forEach((_, selectedLibraryId) => void moduleTrees.ensureModules(selectedLibraryId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection.selected]);

  useEffect(() => {
    if (view === "selected" && selection.totalCount === 0) setView("browse");
  }, [selection.totalCount, view]);

  const selectionSources = useMemo(
    () =>
      groupSelectionSources({
        selected: selection.selected,
        itemsByLibrary,
        treesByLibrary: moduleTrees.treesByLibrary,
        libraries,
        unassignedLabel: t("requirement_modules.unassigned"),
      }),
    [itemsByLibrary, libraries, moduleTrees.treesByLibrary, selection.selected, t]
  );

  /** 每本标准库的模块 id -> 完整路径映射，供中栏展示与右栏计算导入目录结构 */
  const sourceModulePathByLibrary = useMemo(() => {
    const byLib = new Map<string, Map<string, string[]>>();
    moduleTrees.treesByLibrary.forEach((tree, libId) => {
      byLib.set(libId, buildSourceModulePathMap([tree]));
    });
    return byLib;
  }, [moduleTrees.treesByLibrary]);

  /** 已选需求条目在源库中的完整模块路径集合 */
  const pickedSubPaths = useMemo(() => {
    const paths: string[][] = [];
    selection.selected.forEach((pickedSet, selectedLibId) => {
      if (!pickedSet.size) return;
      const libItems = itemsByLibrary.get(selectedLibId) ?? [];
      const moduleByItemId = new Map<string, string | null>();
      for (const item of libItems) {
        moduleByItemId.set(item.id, item.module_id);
      }
      const pathMap = sourceModulePathByLibrary.get(selectedLibId);
      pickedSet.forEach((itemId) => {
        const modId = moduleByItemId.get(itemId);
        const fullPath = modId && pathMap ? pathMap.get(modId) : undefined;
        paths.push(fullPath ?? []);
      });
    });
    return paths;
  }, [itemsByLibrary, selection.selected, sourceModulePathByLibrary]);

  const normalizedTargetModules = useMemo(() => normalizeImportTargetModules(targetModules), [targetModules]);

  const fallbackTargetName = useMemo(() => {
    if (!selectedTarget || selectedTarget !== targetModuleId) return undefined;
    return targetModulePath.length ? targetModulePath.join(" / ") : undefined;
  }, [selectedTarget, targetModuleId, targetModulePath]);

  const resolvedSubmission = useMemo(
    () => resolveImportTargetSubmission(selectedTarget, includeSubmodules),
    [includeSubmodules, selectedTarget]
  );

  const selectedTargetDisplayLabel = useMemo(() => {
    if (!selectedTarget) return "";
    if (selectedTarget === IMPORT_TARGET_UNASSIGNED) return t("requirement_modules.unassigned");
    const found = findImportTargetModulePath(normalizedTargetModules, selectedTarget);
    return found ? found.pathNames.join(" / ") : fallbackTargetName || "";
  }, [fallbackTargetName, normalizedTargetModules, selectedTarget, t]);

  const activeModulePath = useMemo(() => {
    if (!libraryId || !activeNode?.moduleId) return [];
    if (activeNode.moduleId === UNASSIGNED_MODULE_ID) return [t("requirement_modules.unassigned")];
    return findModuleNamePath(moduleTrees.treesByLibrary.get(libraryId) ?? [], activeNode.moduleId);
  }, [activeNode?.moduleId, libraryId, moduleTrees.treesByLibrary, t]);

  const selectNode = (node: TImportTreeNode) => {
    if (node.libraryId === libraryId && node.moduleId === activeNode?.moduleId) return;
    setActiveNode(node);
    itemsStore.setModuleId(node.moduleId);
    if (itemsStore.search) itemsStore.setSearch("");
    itemsStore.setCursor(undefined);
  };

  const handleImport = async () => {
    if (!resolvedSubmission.canSubmitTarget) return;
    const payloads = selection.toPayloads().map((payload) => ({
      ...payload,
      module_id: resolvedSubmission.moduleId,
      include_submodules: resolvedSubmission.includeSubmodules,
      ...(assigneeId ? { assignee_id: assigneeId } : {}),
    }));
    if (!payloads.length) return;
    setError(null);
    try {
      await onImport(payloads);
      onClose();
    } catch (requestError) {
      const payload = requestError as { error?: string; code?: string };
      setError(payload?.error ?? t("workspace_products.requirements.import_modal.error_title"));
      if (payload?.code === "REQUIREMENT_ALREADY_IMPORTED") {
        selection.clear();
        void refetchImportable().catch(() => undefined);
        void itemsStore.fetchRequirements().catch(() => undefined);
      }
    }
  };

  const nodeTitle = activeModulePath.length ? activeModulePath[activeModulePath.length - 1] : (activeLibrary?.name ?? "");
  const nodeCaption = activeModulePath.length
    ? [activeLibrary?.name ?? "", ...activeModulePath.slice(0, -1)].join(" / ")
    : (activeLibrary?.requirement_type_detail?.name ?? "");

  if (!isLibrariesLoading && !libraries.length) {
    const noTemplate = !productTemplate;
    return (
      <ModalCore isOpen={isOpen} handleClose={onClose} position={EModalPosition.CENTER} width={EModalWidth.XXL}>
        <div className="flex h-[54px] shrink-0 items-center gap-3 border-b border-subtle pr-5 pl-6">
          <h2 className="min-w-0 flex-1 truncate text-16 font-semibold text-primary">
            {t("workspace_products.requirements.import_modal.title")}
          </h2>
          <button
            type="button"
            className="grid size-8 shrink-0 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
            onClick={onClose}
            aria-label={t("close")}
          >
            <X className="size-4" />
          </button>
        </div>
        {noTemplate ? (
          <ProductTemplateEmptyState
            title={t("workspace_products.requirements.import_modal.no_template_title")}
            description={t("workspace_products.requirements.import_modal.no_template_description")}
            actionLabel={onSetTemplate ? t("workspace_products.requirements.import_modal.set_template") : undefined}
            onAction={
              onSetTemplate
                ? () => {
                    onClose();
                    onSetTemplate();
                  }
                : undefined
            }
          />
        ) : (
          <ProductTemplateEmptyState
            title={t("workspace_products.requirements.import_modal.no_template_libraries", {
              name: productTemplate.name,
            })}
          />
        )}
      </ModalCore>
    );
  }

  const activeLibraryPathMap = libraryId ? sourceModulePathByLibrary.get(libraryId) : undefined;

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={onClose}
      position={EModalPosition.CENTER}
      width={EModalWidth.VIIXL}
      className="sm:max-w-[1260px]"
    >
      <div className="flex h-[730px] max-h-[90vh] flex-col">
        {/* Header：简洁无副标题 */}
        <div className="flex h-[54px] shrink-0 items-center justify-between gap-3 border-b border-subtle px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <h2 className="truncate text-16 font-semibold text-primary">
              {t("workspace_products.requirements.import_modal.title")}
            </h2>
            {productTemplate && (
              <span className="inline-flex h-[22px] shrink-0 items-center rounded bg-accent-subtle px-2 text-12 font-medium text-accent-primary">
                {t("workspace_products.requirements.import_modal.product_template")} · {productTemplate.name}
              </span>
            )}
          </div>
          <button
            type="button"
            className="grid size-8 shrink-0 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
            onClick={onClose}
            aria-label={t("close")}
          >
            <X className="size-4" />
          </button>
        </div>

        {/* 三栏主体：右栏常驻 */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {view === "selected" ? (
            <RequirementImportSelectedPanel
              workspaceSlug={workspaceSlug}
              sources={selectionSources}
              totalCount={selection.totalCount}
              onRemove={(removeLibraryId, itemIds) => selection.toggleItems(removeLibraryId, itemIds)}
              onClear={selection.clear}
              onBack={() => setView("browse")}
            />
          ) : (
            <>
              {/* 左栏：源标准需求库与模块树 */}
              <aside
                className="relative flex shrink-0 flex-col border-r border-subtle bg-surface-2"
                style={{ width: leftWidth }}
              >
                <div className="flex shrink-0 items-center justify-between px-3.5 pt-3 pb-2">
                  <span className="text-12 font-semibold text-tertiary">源标准需求库</span>
                  {!isLibrariesLoading && (
                    <span className="text-12 text-tertiary">
                      {t("workspace_products.requirements.import_modal.library_count", { count: libraries.length })}
                    </span>
                  )}
                </div>
                <div className="shrink-0 px-3 pb-2">
                  <label className="flex h-8 items-center gap-2 rounded-md border border-subtle bg-surface-1 px-2.5 focus-within:border-accent-strong">
                    <Search className="size-3.5 shrink-0 text-placeholder" />
                    <input
                      value={treeSearch}
                      onChange={(event) => setTreeSearch(event.target.value)}
                      className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
                      placeholder={t("workspace_products.requirements.import_modal.search_tree")}
                    />
                  </label>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
                  {isLibrariesLoading ? (
                    <ul className="mt-2 space-y-0.5">
                      {Array.from({ length: 8 }).map((_, index) => (
                        <li
                          key={index}
                          className="flex h-[32px] items-center px-2"
                          style={{ animationDelay: `${index * 60}ms` }}
                        >
                          <span className="block h-3 w-3/4 animate-pulse rounded bg-layer-1" />
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <RequirementImportLibraryTree
                      libraries={libraries}
                      itemsByLibrary={itemsByLibrary}
                      treesByLibrary={moduleTrees.treesByLibrary}
                      ensureModules={(id) => void moduleTrees.ensureModules(id)}
                      search={treeSearch}
                      selection={selection}
                      activeNode={activeNode}
                      onSelectNode={selectNode}
                      revision={treeRevision}
                    />
                  )}
                </div>
                <ModuleTreeResizeHandle onMouseDown={startResize} isResizing={isResizing} />
              </aside>

              {/* 中栏：所选节点（含其子模块）下的条目 */}
              <section className="flex min-w-0 flex-1 flex-col bg-surface-1">
                {isBootstrapping ? (
                  <>
                    <div className="flex h-[60px] shrink-0 items-center gap-3 border-b border-subtle px-4">
                      <div className="flex flex-col gap-1.5">
                        <span className="h-3 w-24 animate-pulse rounded bg-layer-1" />
                        <span className="h-4 w-40 animate-pulse rounded bg-layer-1" />
                      </div>
                      <span className="ml-auto h-8 w-[186px] animate-pulse rounded-md bg-layer-1" />
                    </div>
                    <div className="min-h-0 flex-1 px-4 pt-2.5">
                      <span className="block h-9 animate-pulse rounded-md bg-layer-1" />
                      {Array.from({ length: 8 }).map((_, index) => (
                        <div key={index} className="flex h-10 items-center border-b border-subtle px-3">
                          <span
                            className="block h-3 w-full animate-pulse rounded bg-layer-1"
                            style={{ animationDelay: `${index * 60}ms` }}
                          />
                        </div>
                      ))}
                    </div>
                  </>
                ) : !libraryId ? (
                  <p className="grid flex-1 place-items-center text-14 text-tertiary">
                    {t("workspace_products.requirements.import_modal.empty_libraries")}
                  </p>
                ) : (
                  <>
                    <div className="flex shrink-0 items-center gap-3 border-b border-subtle px-4 pt-3 pb-2.5">
                      <div className="min-w-0 flex-1">
                        {nodeCaption && <div className="truncate text-12 text-tertiary">{nodeCaption}</div>}
                        <div className="mt-0.5 flex min-w-0 items-center gap-2">
                          <span className="min-w-0 truncate text-15 font-semibold text-primary">{nodeTitle}</span>
                          {activeNode?.moduleId && activeNode.moduleId !== UNASSIGNED_MODULE_ID && (
                            <span className="shrink-0 rounded bg-layer-1 px-1.5 py-0.5 text-12 whitespace-nowrap text-tertiary">
                              {t("workspace_products.requirements.import_modal.includes_submodules")}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 rounded-lg bg-layer-3 p-0.5">
                        {[
                          {
                            key: "importable",
                            active: !showImported,
                            label: isImportableLoading
                              ? t("workspace_products.requirements.import_modal.filter_importable_plain")
                              : t("workspace_products.requirements.import_modal.filter_importable", {
                                  count: importableIdsInNode.length,
                                }),
                          },
                          {
                            key: "all",
                            active: showImported,
                            label: t("workspace_products.requirements.import_modal.filter_all"),
                          },
                        ].map((option) => (
                          <button
                            key={option.key}
                            type="button"
                            aria-pressed={option.active}
                            onClick={() => {
                              if (option.active) return;
                              setShowImported(option.key === "all");
                              itemsStore.setCursor(undefined);
                            }}
                            className={cn(
                              "h-7 rounded-md px-2.5 text-13 whitespace-nowrap transition-all",
                              option.active
                                ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                                : "text-secondary hover:text-primary"
                            )}
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                      <label className="flex h-8 w-[186px] shrink-0 items-center gap-2 rounded-md border border-subtle bg-surface-1 px-2.5 focus-within:border-accent-strong">
                        <Search className="size-3.5 shrink-0 text-placeholder" />
                        <input
                          value={itemsStore.search}
                          onChange={(event) => itemsStore.setSearch(event.target.value)}
                          className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
                          placeholder={t("workspace_products.requirements.import_modal.search_items")}
                        />
                      </label>
                    </div>

                    {/* 全选条兼表头 */}
                    <div className="mx-4 mt-2.5 grid h-9 shrink-0 grid-cols-[16px_minmax(0,1fr)_148px_56px] items-center gap-x-2.5 rounded-md bg-layer-1 px-3">
                      <Checkbox
                        checked={scopeState === "checked"}
                        indeterminate={scopeState === "indeterminate"}
                        disabled={isScopeLoading || !scopeIds.length}
                        onChange={() => selection.toggleItems(libraryId, scopeIds)}
                        aria-label={t(`workspace_products.requirements.import_modal.${scopeLabelKey}`, {
                          count: scopeIds.length,
                        })}
                      />
                      <span className="flex min-w-0 items-center gap-2.5 text-12">
                        <span className="truncate font-medium text-primary">
                          {t(`workspace_products.requirements.import_modal.${scopeLabelKey}`, {
                            count: isScopeLoading ? "…" : scopeIds.length,
                          })}
                        </span>
                        {pickedInScope > 0 && (
                          <span className="shrink-0 text-tertiary">
                            {t("workspace_products.requirements.import_modal.selected_count", { count: pickedInScope })}
                          </span>
                        )}
                      </span>
                      <span className="truncate text-12 text-tertiary">源库所属模块</span>
                      <span className="truncate text-12 text-tertiary">
                        {t("workspace_products.requirements.import_modal.column_priority")}
                      </span>
                    </div>

                    <div ref={listRef} className="min-h-0 flex-1 overflow-auto px-4 pt-1">
                      {itemsStore.isRequirementsLoading && !items.length ? (
                        <div className="py-4">
                          <Loader>
                            <Loader.Item height="160px" />
                          </Loader>
                        </div>
                      ) : isActiveLibraryDrained && !itemsStore.search && !showImported ? (
                        <p className="grid h-full place-items-center text-14 text-tertiary">
                          {t("workspace_products.requirements.import_modal.all_imported")}
                        </p>
                      ) : !items.length ? (
                        <p className="grid h-full place-items-center text-14 text-tertiary">
                          {t("workspace_products.requirements.import_modal.empty_items")}
                        </p>
                      ) : (
                        <div role="table" className="min-w-full">
                          {items.map((item) => {
                            const imported = isImported(item.id);
                            const isPicked = !imported && selection.isPicked(libraryId, item.id);
                            const isSelectable = !imported && !isImportableLoading;
                            const rawPath = item.module_id ? activeLibraryPathMap?.get(item.module_id) : undefined;
                            const modFormatted = rawPath
                              ? formatSourceModuleCell(rawPath, t("requirement_modules.unassigned"))
                              : {
                                  display: item.module_name ?? t("requirement_modules.unassigned"),
                                  full: item.module_name ?? t("requirement_modules.unassigned"),
                                };
                            return (
                              <div
                                key={item.id}
                                role="row"
                                onClick={isSelectable ? () => selection.toggleItem(libraryId, item.id) : undefined}
                                className={cn(
                                  "grid h-10 grid-cols-[16px_84px_minmax(0,1fr)_148px_56px] items-center gap-x-2.5 border-b border-subtle px-3 transition-colors",
                                  !isSelectable
                                    ? "cursor-default"
                                    : isPicked
                                      ? "cursor-pointer bg-accent-subtle/50"
                                      : "cursor-pointer hover:bg-layer-transparent-hover"
                                )}
                              >
                                <Checkbox
                                  checked={isPicked}
                                  disabled={!isSelectable}
                                  onChange={() => selection.toggleItem(libraryId, item.id)}
                                  onClick={(event) => event.stopPropagation()}
                                />
                                <span
                                  className={`truncate font-mono text-12 tabular-nums ${imported ? "text-placeholder" : "text-tertiary"}`}
                                >
                                  {item.display_id}
                                </span>
                                <span className="flex min-w-0 items-center gap-2">
                                  <span
                                    className={`truncate text-13 ${imported ? "text-placeholder" : "text-primary"}`}
                                    title={item.title}
                                  >
                                    {item.title || "—"}
                                  </span>
                                  {imported && (
                                    <span className="inline-flex h-5 shrink-0 items-center rounded bg-layer-1 px-1.5 text-11 text-tertiary">
                                      {t("workspace_products.requirements.import_modal.tag_imported")}
                                    </span>
                                  )}
                                </span>
                                <span
                                  className={`truncate text-12 ${imported ? "text-placeholder" : "text-secondary"}`}
                                  title={modFormatted.full}
                                >
                                  {modFormatted.display}
                                </span>
                                <span className={imported ? "opacity-50" : undefined}>
                                  <RequirementListPriority priority={item.priority} />
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    {totalCount > 0 && (
                      <RequirementGridPagination
                        totalCount={totalCount}
                        perPage={itemsStore.perPage}
                        pageIndex={currentPageOffset}
                        onPageChange={(pageIndex) =>
                          itemsStore.setCursor(pageIndex <= 0 ? undefined : `${itemsStore.perPage}:${pageIndex}:0`)
                        }
                        onPerPageChange={(pageSize) => itemsStore.setPerPage(pageSize)}
                      />
                    )}
                  </>
                )}
              </section>
            </>
          )}

          {/* 右栏：常驻目标模块选择与导入目录结构预览 */}
          <ImportTargetModulePanel
            targetModules={normalizedTargetModules}
            selectedTarget={selectedTarget}
            fallbackTargetName={fallbackTargetName}
            onSelectTarget={setSelectedTarget}
            includeSubmodules={includeSubmodules}
            onChangeIncludeSubmodules={setIncludeSubmodules}
            pickedSubPaths={pickedSubPaths}
            bottomSlot={
              <RequirementImportAssigneeField value={assigneeId} onChange={setAssigneeId} disabled={isMutating} />
            }
          />
        </div>

        {/* Footer：纯文字按钮，无图标 */}
        <div className="flex h-14 shrink-0 items-center gap-4 border-t border-subtle bg-surface-1 px-5">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {error ? (
              <span className="min-w-0 truncate text-13 text-danger-primary">{error}</span>
            ) : (
              <>
                <span className="shrink-0 text-13 text-secondary">
                  {t("workspace_products.requirements.import_modal.selected_prefix")}
                  <span className="px-1 font-semibold text-accent-primary tabular-nums">{selection.totalCount}</span>
                  {t("workspace_products.requirements.import_modal.selected_suffix")}
                </span>
                {selection.totalCount > 0 && (
                  <>
                    <button
                      type="button"
                      className="shrink-0 text-13 font-medium text-accent-primary hover:underline"
                      onClick={() => setView((prev) => (prev === "selected" ? "browse" : "selected"))}
                      disabled={isMutating}
                    >
                      {view === "selected"
                        ? t("workspace_products.requirements.import_modal.continue_picking")
                        : t("workspace_products.requirements.import_modal.view_selected")}
                    </button>
                    <button
                      type="button"
                      className="shrink-0 text-13 text-secondary hover:text-primary"
                      onClick={selection.clear}
                      disabled={isMutating}
                    >
                      {t("workspace_products.requirements.import_modal.clear")}
                    </button>
                  </>
                )}
                <span className="h-3.5 w-px shrink-0 bg-subtle" aria-hidden />
                {!selectedTarget ? (
                  <span className="truncate text-12 text-danger-primary">
                    {t("workspace_products.requirements.import_modal.target_module_required_hint")}
                  </span>
                ) : (
                  <span className="truncate text-12 text-tertiary">
                    {t("workspace_products.requirements.import_modal.import_to")}：{selectedTargetDisplayLabel}
                  </span>
                )}
              </>
            )}
          </div>
          <div className="flex shrink-0 gap-2">
            <Button variant="secondary" size="xl" onClick={onClose} disabled={isMutating}>
              {t("cancel")}
            </Button>
            <Button
              variant="primary"
              size="xl"
              onClick={() => void handleImport()}
              loading={isMutating}
              disabled={!selection.totalCount || !resolvedSubmission.canSubmitTarget || isMutating}
            >
              {selection.totalCount
                ? t("workspace_products.requirements.import_modal.confirm_count", { count: selection.totalCount })
                : t("workspace_products.requirements.import_modal.confirm")}
            </Button>
          </div>
        </div>
      </div>
    </ModalCore>
  );
};
