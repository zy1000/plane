import { useMemo, useState } from "react";
import { observer } from "mobx-react";
import { useSearchParams } from "react-router";
import { AlertCircle, Library } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TRequirementLibrary } from "@plane/types";
import { AlertModalCore, Loader } from "@plane/ui";
import { cn } from "@plane/utils";
import { PageHead } from "@/components/core/page-title";
import { UNASSIGNED_MODULE_KEY, type TModuleTreeNode } from "@/components/qa/module-tree";
import { RequirementModuleSidebar, type TModuleSidebarStore } from "@/components/requirements/module-tree";
import {
  buildLibraryModulePathMap,
  collectLibraryModuleSubtreeIds,
} from "@/hooks/store/use-requirement-library-modules";
import { useTemplatePermissions } from "../permissions";
import { ProductCategoryTag } from "../product-categories/product-category-tag";
import { TemplateLibraryTable } from "../template-library-table";
import { TemplatePageHeader, TemplatePageSearch, TemplatePageTabs } from "../template-page-header";
import { useRequirementLibrariesContext } from "./context";

/** 按需求类型给类型标签上色：同一类型同一色，类型多了循环用 */
const TYPE_TONES = [
  "bg-[#E6EFFA] text-[#1E63A6]",
  "bg-[#FDF1DC] text-[#93590B]",
  "bg-[#EFEBFB] text-[#5B3DB0]",
  "bg-[#E1F3F1] text-[#13786E]",
  "bg-[#FCEEE2] text-[#C25A12]",
];

const countDescendants = (node: TModuleTreeNode): number =>
  (node.children ?? []).reduce((sum, child) => sum + 1 + countDescendants(child), 0);

/** 删除模块的确认文案：子模块一并删除，标准库移到「未归类」 */
const getModuleDeleteContent = (node: TModuleTreeNode) => {
  const childCount = countDescendants(node);
  const libraryCount = node.count ?? 0;
  const parts = [`确定删除模块「${node.label}」吗？`];
  if (childCount > 0) parts.push(`其下 ${childCount} 个子模块将一并删除。`);
  if (libraryCount > 0) parts.push(`所含 ${libraryCount} 个标准库移至「未归类」，标准库及其中的需求不受影响。`);
  return parts.join("");
};

const getErrorMessage = (error: unknown, fallback: string) => {
  const payload = error as { error?: string; detail?: string } | undefined;
  return payload?.error ?? payload?.detail ?? fallback;
};

/**
 * 标准需求库列表：左侧分组模块树 + 与测试用例库同一套列（TemplateLibraryTable，多一列「所属模块」）
 * + 按需求类型筛选的页签 + 每行常显拖动手柄：上下拖调整顺序、拖到左侧模块 / 未归类上换模块（都是松手即存）。
 *
 * 一个工作区通常只有几个到十几个库，不分页、不批量勾选，模块 / 类型 / 搜索都在本地过滤。
 * `?requirement_type=` 仍然生效（需求类型页「N 个标准库在用」会带着它跳过来）。
 */
export const RequirementLibraryList = observer(function RequirementLibraryList() {
  const { t } = useTranslation();
  const {
    workspaceSlug,
    libraries,
    isLoading,
    isMutating,
    error,
    fetchLibraries,
    deleteLibraries,
    reorderLibraries,
    updateLibrary,
    detachModules,
    setIsCreateModalOpen,
    setLibraryToEdit,
    moduleStore,
    selectedModuleId,
    setSelectedModuleId,
  } = useRequirementLibrariesContext();
  const { canManageLibraries } = useTemplatePermissions(workspaceSlug);
  const [searchQuery, setSearchQuery] = useState("");
  const [libraryToDelete, setLibraryToDelete] = useState<TRequirementLibrary | null>(null);
  /** 正按住手柄拖动的库：有值时左侧模块树接收拖入 */
  const [draggingLibraryId, setDraggingLibraryId] = useState<string | null>(null);

  const [searchParams, setSearchParams] = useSearchParams();
  const requirementTypeFilter = searchParams.get("requirement_type");

  const modulePathMap = useMemo(() => buildLibraryModulePathMap(moduleStore.modules), [moduleStore.modules]);

  /** 左栏选中的模块下的库（选父模块含子模块下的库）；顺序沿用全量顺序 */
  const moduleLibraries = useMemo(() => {
    if (selectedModuleId === null) return libraries;
    if (selectedModuleId === UNASSIGNED_MODULE_KEY) return libraries.filter((library) => !library.module_id);
    const moduleIds = collectLibraryModuleSubtreeIds(moduleStore.modules, selectedModuleId);
    return libraries.filter((library) => library.module_id && moduleIds.has(library.module_id));
  }, [libraries, moduleStore.modules, selectedModuleId]);

  /** 筛选页签：当前模块下出现过的需求类型，按库数多到少；正在筛的类型即使没有库也留着 */
  const typeOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string; count: number }>();
    for (const library of moduleLibraries) {
      const current = map.get(library.requirement_type_id);
      if (current) current.count += 1;
      else
        map.set(library.requirement_type_id, {
          id: library.requirement_type_id,
          name: library.requirement_type_detail?.name ?? "",
          count: 1,
        });
    }
    if (requirementTypeFilter && !map.has(requirementTypeFilter)) {
      const name = libraries.find((library) => library.requirement_type_id === requirementTypeFilter)
        ?.requirement_type_detail?.name;
      if (name) map.set(requirementTypeFilter, { id: requirementTypeFilter, name, count: 0 });
    }
    return [...map.values()].sort((a, b) => b.count - a.count);
  }, [libraries, moduleLibraries, requirementTypeFilter]);
  const toneByType = useMemo(() => {
    // 颜色按全量类型定，切模块时同一类型不变色
    const typeIds = [...new Set(libraries.map((library) => library.requirement_type_id))];
    return new Map(typeIds.map((id, index) => [id, TYPE_TONES[index % TYPE_TONES.length]]));
  }, [libraries]);

  const normalizedSearch = searchQuery.trim().toLocaleLowerCase();
  const filteredLibraries = useMemo(
    () =>
      moduleLibraries.filter((library) => {
        if (requirementTypeFilter && library.requirement_type_id !== requirementTypeFilter) return false;
        if (!normalizedSearch) return true;
        return [library.name, library.description, library.requirement_type_detail?.name ?? ""].some((value) =>
          value.toLocaleLowerCase().includes(normalizedSearch)
        );
      }),
    [moduleLibraries, normalizedSearch, requirementTypeFilter]
  );

  // 拖动手柄：上下拖排序（只在当前看到的这些库之间换序，其余库不动）、拖到左侧模块上换模块，
  // 所以只有一行时也要有手柄
  const canDragRows = canManageLibraries && filteredLibraries.length > 0;

  const findLibrary = (id: string) => libraries.find((library) => library.id === id) ?? null;

  const setTypeFilter = (typeId: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (typeId) next.set("requirement_type", typeId);
    else next.delete("requirement_type");
    setSearchParams(next, { replace: true });
  };

  // 删模块后其下的库后端已回到「未归类」：本地同步库的 module_id
  const sidebarStore: TModuleSidebarStore = {
    ...moduleStore,
    deleteModule: async (moduleId: string) => {
      const removedIds = collectLibraryModuleSubtreeIds(moduleStore.modules, moduleId);
      await moduleStore.deleteModule(moduleId);
      detachModules(removedIds);
    },
    bulkDeleteModules: async (moduleIds: string[]) => {
      const result = await moduleStore.bulkDeleteModules(moduleIds);
      detachModules(new Set(result.ids));
      return result;
    },
  };

  const handleDelete = async () => {
    if (!libraryToDelete) return;
    try {
      await deleteLibraries([libraryToDelete.id]);
      setLibraryToDelete(null);
      setToast({ type: TOAST_TYPE.SUCCESS, title: t("success"), message: t("requirement_libraries.toast.deleted") });
    } catch (requestError) {
      setLibraryToDelete(null);
      void fetchLibraries().catch(() => undefined);
      setToast({
        type: TOAST_TYPE.ERROR,
        title: t("error"),
        message: getErrorMessage(requestError, t("requirement_libraries.toast.failed")),
      });
    } finally {
      void moduleStore.refresh().catch(() => undefined);
    }
  };

  // 拖到左侧模块 / 未归类上松手：直接改所属模块，成功不提示
  const handleDropToModule = (targetKey: string) => {
    const library = draggingLibraryId ? findLibrary(draggingLibraryId) : null;
    setDraggingLibraryId(null);
    if (!library) return;
    const moduleId = targetKey === UNASSIGNED_MODULE_KEY ? null : targetKey;
    if ((library.module_id ?? null) === moduleId) return;
    updateLibrary(library.id, { module_id: moduleId })
      .then(() => moduleStore.refresh())
      .catch((requestError) => {
        setToast({ type: TOAST_TYPE.ERROR, title: t("error"), message: getErrorMessage(requestError, "移动失败") });
      });
  };

  // 松手即存，成功不提示；失败时本地已回滚到拖动前，只提示出错
  const handleReorder = (orderedIds: string[]) => {
    if (orderedIds.join(",") === filteredLibraries.map((library) => library.id).join(",")) return;
    reorderLibraries(orderedIds).catch((requestError) => {
      setToast({ type: TOAST_TYPE.ERROR, title: t("error"), message: getErrorMessage(requestError, "顺序保存失败") });
    });
  };

  const toRow = (library: TRequirementLibrary) => ({
    id: library.id,
    name: library.name,
    description: library.description ?? "",
    href: `/${workspaceSlug}/templates/libraries/${library.id}`,
    tag: (
      <>
        <span
          className={cn(
            "inline-flex h-[22px] min-w-0 items-center truncate rounded-md px-2 text-12 font-medium",
            toneByType.get(library.requirement_type_id) ?? TYPE_TONES[0]
          )}
        >
          {library.requirement_type_detail?.name}
        </span>
        {library.product_category_detail && <ProductCategoryTag name={library.product_category_detail.name} />}
      </>
    ),
    modulePath: library.module_id ? (modulePathMap.get(library.module_id) ?? "") : "",
    counts: [library.item_count, library.field_count] as [number, number],
    updatedAt: library.updated_at,
  });

  const renderBody = () => {
    if (isLoading) {
      return (
        <Loader className="space-y-2">
          {[0, 1, 2].map((index) => (
            <Loader.Item key={index} height="48px" />
          ))}
        </Loader>
      );
    }
    if (error) {
      return (
        <div className="flex min-h-80 items-center justify-center p-6 text-center">
          <div>
            <span className="mx-auto grid size-10 place-items-center rounded-full bg-danger-subtle text-danger-primary">
              <AlertCircle className="size-5" />
            </span>
            <h2 className="mt-3 text-14 font-medium text-primary">{t("requirement_libraries.list.error_title")}</h2>
            <p className="mt-1 max-w-sm text-12 text-secondary">{error}</p>
            <Button className="mt-4" variant="secondary" onClick={() => void fetchLibraries().catch(() => undefined)}>
              {t("retry")}
            </Button>
          </div>
        </div>
      );
    }
    if (filteredLibraries.length === 0) {
      const isFiltered = Boolean(normalizedSearch || requirementTypeFilter || selectedModuleId);
      // 空态不再放「新建需求库」：页头右上角已有同一个按钮
      return (
        <div className="flex min-h-80 items-center justify-center p-6 text-center">
          <div className="max-w-sm">
            <span className="mx-auto grid size-11 place-items-center rounded-lg border border-subtle bg-layer-1 text-secondary">
              <Library className="size-5" />
            </span>
            <h2 className="mt-3 text-14 font-medium text-primary">
              {t(isFiltered ? "requirement_libraries.list.empty_filtered_title" : "requirement_libraries.empty.title")}
            </h2>
          </div>
        </div>
      );
    }

    return (
      <TemplateLibraryTable
        rows={filteredLibraries.map(toRow)}
        columnLabels={{ tag: "需求类型", counts: ["条目数", "字段数"] }}
        moduleColumnLabel="所属模块"
        onEdit={canManageLibraries ? (id) => setLibraryToEdit(findLibrary(id)) : undefined}
        onDelete={canManageLibraries ? (id) => setLibraryToDelete(findLibrary(id)) : undefined}
        onReorder={canDragRows ? handleReorder : undefined}
        onRowDragStart={setDraggingLibraryId}
        onRowDragEnd={() => setDraggingLibraryId(null)}
      />
    );
  };

  const tabs = [
    { key: "all", label: "全部", count: moduleLibraries.length },
    ...typeOptions.map((option) => ({ key: option.id, label: option.name, count: option.count })),
  ];

  return (
    <>
      <PageHead title={`${t("requirement_libraries.title")} - ${t("workspace_templates.title")}`} />
      <div className="flex h-full w-full flex-col overflow-hidden bg-surface-1">
        <TemplatePageHeader title={t("requirement_libraries.title")} count={isLoading ? undefined : libraries.length}>
          <TemplatePageSearch
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder={t("requirement_libraries.list.search_placeholder")}
          />
          {canManageLibraries && (
            <Button variant="primary" size="xl" className="px-3" onClick={() => setIsCreateModalOpen(true)}>
              新建需求库
            </Button>
          )}
        </TemplatePageHeader>
        <div className="flex min-h-0 flex-1">
          <div className="flex h-full shrink-0">
            <RequirementModuleSidebar
              store={sidebarStore}
              selectedModuleId={selectedModuleId}
              onSelect={setSelectedModuleId}
              readonly={!canManageLibraries}
              allLabel="全部标准库"
              itemLabel={{ noun: "标准库", unit: "个标准库" }}
              getDeleteConfirmContent={getModuleDeleteContent}
              externalDrop={
                canManageLibraries ? { active: draggingLibraryId !== null, onDrop: handleDropToModule } : undefined
              }
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            {typeOptions.length > 0 && (
              <TemplatePageTabs
                ariaLabel="按需求类型筛选"
                tabs={tabs}
                activeKey={requirementTypeFilter ?? "all"}
                onChange={(key) => setTypeFilter(key === "all" ? null : key)}
              />
            )}
            <div className="min-h-0 flex-1 overflow-y-auto px-7 py-6">{renderBody()}</div>
          </div>
        </div>
      </div>

      <AlertModalCore
        handleClose={() => setLibraryToDelete(null)}
        handleSubmit={handleDelete}
        isSubmitting={isMutating}
        isOpen={Boolean(libraryToDelete)}
        title={t("requirement_libraries.list.delete_title")}
        content={
          <>
            {t("requirement_libraries.list.delete_description_prefix")}
            <span className="font-medium text-primary">{libraryToDelete?.name}</span>
            {t("requirement_libraries.list.delete_description_suffix")}
            {/* AlertModalCore 已经把 content 包在 <p> 里，这里只能用 span 换行 */}
            {libraryToDelete && libraryToDelete.item_count > 0 && (
              <span className="mt-2 block text-danger-primary">
                {t("requirement_libraries.list.delete_cascade_notice", { count: libraryToDelete.item_count })}
              </span>
            )}
          </>
        }
      />
    </>
  );
});
