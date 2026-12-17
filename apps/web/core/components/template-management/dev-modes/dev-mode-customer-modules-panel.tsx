import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { observer } from "mobx-react";
import { ChevronRight, FolderTree, GripVertical, Search, X } from "lucide-react";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Loader } from "@plane/ui";
import { cn } from "@plane/utils";
import { ModuleBulkCreateModal } from "@/components/qa/module-tree/module-bulk-create-modal";
import { useDevModeCustomerRequirementModules } from "@/hooks/store/use-dev-mode-customer-requirement-modules";
import { getDevModeErrorMessage } from "@/hooks/store/use-dev-modes";
import { useTemplatePermissions } from "../permissions";
import { useTemplateCenter } from "../template-center-context";
import { useDevModeDetailContext } from "./context";
import { DevModeCustomerModuleDeleteModal } from "./dev-mode-customer-module-delete-modal";
import {
  DevModeCustomerModuleFormModal,
  type TCustomerModuleEditorState,
} from "./dev-mode-customer-module-form-modal";
import {
  annotateCustomerModuleTree,
  collectDescendantIds,
  flattenVisibleCustomerModules,
  formatModuleLevel,
  summarizeModuleLevels,
  toBulkTreeNodes,
  type TAnnotatedCustomerModuleNode,
} from "./dev-mode-customer-module-tree-utils";

type TDropPlacement = "before" | "after" | "into";

type TDropIndicator = {
  targetId: string;
  placement: TDropPlacement;
} | null;

const ROW_GRID_EDITABLE =
  "grid grid-cols-[36px_minmax(240px,1.45fr)_minmax(160px,1.15fr)_88px_80px_204px] items-center gap-x-4 pr-4 pl-2.5";
const ROW_GRID_READONLY =
  "grid grid-cols-[minmax(240px,1.45fr)_minmax(160px,1.15fr)_88px_80px] items-center gap-x-4 px-5";

/**
 * 研发模式页「客户需求模块」子页签：按研发模式预定义多级客户需求模块目录树（实时跟随锁定）。
 *
 * 新增、改名、排序、移动、删除均实时同步至关联该研发模式的全部项目；
 * 受控模块在项目内锁定不可删改，项目成员可在受控模块下继续自建子模块。
 */
export const DevModeCustomerModulesPanel = observer(function DevModeCustomerModulesPanel() {
  const { workspaceSlug, devModeId, devMode, patchDevMode } = useDevModeDetailContext();
  const { modes } = useTemplateCenter();
  const { canManageDevModes: canEdit } = useTemplatePermissions(workspaceSlug);

  const handleCountChange = useCallback(
    (nextTotal: number) => {
      patchDevMode({ customer_requirement_module_count: nextTotal });
      modes.patchDevModeLocal(devModeId, { customer_requirement_module_count: nextTotal });
    },
    [devModeId, modes, patchDevMode]
  );

  const {
    modules,
    isLoading,
    error,
    refresh,
    createModule,
    updateModule,
    deleteModule,
    previewDeleteModule,
    moveModule,
    bulkCreateModules,
  } = useDevModeCustomerRequirementModules(workspaceSlug, devModeId, handleCountChange);

  const [query, setQuery] = useState("");
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const hasInitializedExpandRef = useRef<string | null>(null);

  const [editorState, setEditorState] = useState<TCustomerModuleEditorState>({ mode: "closed" });
  const [isBulkOpen, setIsBulkOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<TAnnotatedCustomerModuleNode | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // 拖拽状态：仅按住手柄时允许该行起拖
  const [handleArmedId, setHandleArmedId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = useState<TDropIndicator>(null);

  const { roots, byId } = useMemo(() => annotateCustomerModuleTree(modules), [modules]);
  const summary = useMemo(() => summarizeModuleLevels(byId), [byId]);
  const bulkNodes = useMemo(() => toBulkTreeNodes(modules), [modules]);

  // 首次进入某个模式时默认全部展开，方便直接看清多级结构
  useEffect(() => {
    if (hasInitializedExpandRef.current !== devModeId) {
      hasInitializedExpandRef.current = null;
      setExpandedIds(new Set());
      setQuery("");
    }
  }, [devModeId]);

  useEffect(() => {
    if (isLoading || byId.size === 0) return;
    if (hasInitializedExpandRef.current === devModeId) return;
    hasInitializedExpandRef.current = devModeId;
    setExpandedIds(new Set(byId.keys()));
  }, [byId, devModeId, isLoading]);

  const visibleRows = useMemo(
    () => flattenVisibleCustomerModules(roots, expandedIds, query),
    [roots, expandedIds, query]
  );

  const toggleExpand = (moduleId: string) => {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(moduleId)) next.delete(moduleId);
      else next.add(moduleId);
      return next;
    });
  };

  const expandAll = () => setExpandedIds(new Set(byId.keys()));
  const collapseAll = () => setExpandedIds(new Set());

  const handleCreate = async (payload: { name: string; parent: string | null }) => {
    await createModule(payload);
    if (payload.parent) {
      setExpandedIds((current) => new Set(current).add(payload.parent as string));
    }
    setToast({ type: TOAST_TYPE.SUCCESS, title: "已新建模块" });
  };

  const handleUpdate = async (moduleId: string, payload: { name: string; parent: string | null }) => {
    await updateModule(moduleId, payload);
    if (payload.parent) {
      setExpandedIds((current) => new Set(current).add(payload.parent as string));
    }
    setToast({ type: TOAST_TYPE.SUCCESS, title: "已保存模块" });
  };

  const handleDeleteConfirm = async () => {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      await deleteModule(pendingDelete.id);
      setToast({ type: TOAST_TYPE.SUCCESS, title: "已删除模块" });
      setPendingDelete(null);
    } catch (deleteError) {
      setToast({
        type: TOAST_TYPE.ERROR,
        title: "删除模块失败",
        message: getDevModeErrorMessage(deleteError),
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const canDragRows = canEdit && query.trim() === "" && summary.total > 0;
  const draggingForbiddenIds = useMemo(
    () => (draggingId ? collectDescendantIds(byId, draggingId) : new Set<string>()),
    [byId, draggingId]
  );

  const handleRowDragOver = (event: React.DragEvent<HTMLDivElement>, targetNode: TAnnotatedCustomerModuleNode) => {
    if (!draggingId || draggingForbiddenIds.has(targetNode.id)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5;
    const placement: TDropPlacement = ratio < 0.26 ? "before" : ratio > 0.74 ? "after" : "into";
    if (dropIndicator?.targetId !== targetNode.id || dropIndicator.placement !== placement) {
      setDropIndicator({ targetId: targetNode.id, placement });
    }
  };

  const handleRowDrop = async (event: React.DragEvent<HTMLDivElement>, targetNode: TAnnotatedCustomerModuleNode) => {
    event.preventDefault();
    const activeDragId = draggingId;
    const activeDrop = dropIndicator;
    setDraggingId(null);
    setHandleArmedId(null);
    setDropIndicator(null);

    if (!activeDragId || !activeDrop || activeDrop.targetId !== targetNode.id) return;
    if (draggingForbiddenIds.has(targetNode.id)) return;

    const movingNode = byId.get(activeDragId);
    if (!movingNode) return;

    const targetParentId = activeDrop.placement === "into" ? targetNode.id : (targetNode.parent ?? null);
    const targetSiblings = targetParentId ? (byId.get(targetParentId)?.children ?? []) : roots;
    if (
      targetSiblings.some(
        (sibling) =>
          sibling.id !== movingNode.id && sibling.name.trim().toLowerCase() === movingNode.name.trim().toLowerCase()
      )
    ) {
      setToast({ type: TOAST_TYPE.ERROR, title: "目标层级下已存在同名模块" });
      return;
    }

    if (activeDrop.placement === "into") {
      setExpandedIds((current) => new Set(current).add(targetNode.id));
    }

    try {
      await moveModule({
        module_id: movingNode.id,
        target_parent_id: targetParentId,
        anchor_id: activeDrop.placement === "into" ? null : targetNode.id,
        placement: activeDrop.placement === "before" ? "before" : "after",
      });
    } catch (moveError) {
      setToast({
        type: TOAST_TYPE.ERROR,
        title: "移动模块失败",
        message: getDevModeErrorMessage(moveError),
      });
    }
  };

  const gridClass = canEdit ? ROW_GRID_EDITABLE : ROW_GRID_READONLY;

  if (isLoading) {
    return (
      <div className="flex flex-col gap-3.5 px-7 pt-6 pb-8">
        <Loader className="flex flex-col gap-3">
          <Loader.Item height="36px" width="240px" />
          <Loader.Item height="320px" />
        </Loader>
      </div>
    );
  }

  if (error) {
    return (
      <div className="px-7 pt-6 pb-8">
        <div className="rounded-[10px] border border-subtle p-10 text-center">
          <p className="text-13 font-medium text-primary">客户需求模块加载失败</p>
          <p className="mt-1 text-12 text-secondary">{error}</p>
          <Button className="mt-4" variant="secondary" size="lg" onClick={() => void refresh().catch(() => undefined)}>
            重试
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3.5 px-7 pt-6 pb-8">
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative w-60 max-w-full">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-tertiary" />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索模块名称"
            className="h-9 w-full rounded-lg border border-subtle bg-surface-1 pr-7 pl-8 text-13 text-primary outline-none placeholder:text-placeholder focus:border-accent-strong"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 place-items-center rounded text-tertiary hover:bg-layer-1 hover:text-primary"
              aria-label="清除搜索"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>

        {summary.total > 0 && !query.trim() && (
          <>
            <button
              type="button"
              onClick={expandAll}
              className="h-8 rounded-md px-2 text-13 text-secondary transition-colors hover:bg-layer-1 hover:text-primary"
            >
              全部展开
            </button>
            <button
              type="button"
              onClick={collapseAll}
              className="h-8 rounded-md px-2 text-13 text-secondary transition-colors hover:bg-layer-1 hover:text-primary"
            >
              全部收起
            </button>
          </>
        )}

        {canEdit && (
          <div className="ml-auto flex items-center gap-2">
            <Button variant="secondary" size="xl" className="px-3" onClick={() => setIsBulkOpen(true)}>
              批量新建
            </Button>
            <Button
              variant="primary"
              size="xl"
              className="px-3"
              onClick={() => setEditorState({ mode: "create", defaultParentId: null })}
            >
              新建模块
            </Button>
          </div>
        )}
      </div>

      <div className="flex min-h-0 flex-col overflow-hidden rounded-[10px] border border-subtle bg-surface-1">
        <div className={cn(gridClass, "h-[38px] shrink-0 border-b border-subtle bg-layer-1 text-12 font-medium text-tertiary")}>
          {canEdit && <span />}
          <span>模块名称</span>
          <span>上级路径</span>
          <span>层级</span>
          <span>子模块</span>
          {canEdit && <span className="text-right">操作</span>}
        </div>

        {summary.total === 0 ? (
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <span className="grid size-11 place-items-center rounded-xl bg-layer-1 text-tertiary">
              <FolderTree className="size-5" strokeWidth={1.75} />
            </span>
            <p className="mt-3 text-14 font-medium text-primary">暂无客户需求模块</p>
            <p className="mt-1 max-w-md text-12 text-secondary">
              「{devMode?.name ?? "当前"}」研发模式未配置模块时，关联项目可在项目内自由维护客户需求模块
            </p>
          </div>
        ) : visibleRows.length === 0 ? (
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <p className="text-14 font-medium text-primary">未找到匹配的模块</p>
            <p className="mt-1 text-12 text-secondary">请更换关键词或清空搜索条件查看全部模块</p>
          </div>
        ) : (
          <div className="flex flex-col">
            {visibleRows.map(({ node, isExpanded }) => {
              const hasChildren = node.children.length > 0;
              const isDropTarget = dropIndicator?.targetId === node.id;
              const dropPlace = isDropTarget ? dropIndicator?.placement : null;

              return (
                <div
                  key={node.id}
                  draggable={canDragRows && handleArmedId === node.id}
                  onDragStart={(event) => {
                    if (!canDragRows || handleArmedId !== node.id) {
                      event.preventDefault();
                      return;
                    }
                    setDraggingId(node.id);
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", node.id);
                  }}
                  onDragEnd={() => {
                    setDraggingId(null);
                    setHandleArmedId(null);
                    setDropIndicator(null);
                  }}
                  onDragOver={(event) => handleRowDragOver(event, node)}
                  onDrop={(event) => void handleRowDrop(event, node)}
                  className={cn(
                    gridClass,
                    "relative min-h-[44px] border-b border-subtle bg-surface-1 text-14 transition-colors last:border-b-0 hover:bg-layer-transparent-hover",
                    draggingId === node.id && "opacity-45",
                    dropPlace === "into" && "bg-accent-subtle ring-1 ring-inset ring-accent-primary"
                  )}
                >
                  {dropPlace === "before" && (
                    <span className="pointer-events-none absolute inset-x-3 -top-px z-10 h-0.5 bg-accent-primary" />
                  )}
                  {dropPlace === "after" && (
                    <span className="pointer-events-none absolute inset-x-3 -bottom-px z-10 h-0.5 bg-accent-primary" />
                  )}

                  {canEdit && (
                    <span
                      onMouseDown={() => {
                        if (canDragRows) setHandleArmedId(node.id);
                      }}
                      onMouseUp={() => setHandleArmedId(null)}
                      title={canDragRows ? "拖动调整同级顺序，或拖至目标模块上移入为子模块" : undefined}
                      className={cn(
                        "mx-auto grid size-7 place-items-center rounded text-placeholder",
                        canDragRows
                          ? "cursor-grab hover:bg-layer-1 hover:text-secondary active:cursor-grabbing"
                          : "opacity-35"
                      )}
                    >
                      <GripVertical className="size-3.5" />
                    </span>
                  )}

                  <span className="flex min-w-0 items-center" style={{ paddingLeft: node.depth * 22 }}>
                    {hasChildren ? (
                      <button
                        type="button"
                        onClick={() => toggleExpand(node.id)}
                        aria-expanded={isExpanded}
                        aria-label={isExpanded ? "收起子模块" : "展开子模块"}
                        className="mr-1 grid size-5 shrink-0 place-items-center rounded text-tertiary hover:bg-layer-2 hover:text-primary"
                      >
                        <ChevronRight className={cn("size-3.5 transition-transform", isExpanded && "rotate-90")} />
                      </button>
                    ) : (
                      <span className="mr-1 flex size-5 shrink-0 items-center justify-center">
                        {node.depth > 0 && <span className="h-px w-2 bg-strong" />}
                      </span>
                    )}
                    <span
                      className={cn("truncate text-primary", node.depth === 0 && "font-medium")}
                      title={node.fullPath}
                    >
                      {node.name}
                    </span>
                  </span>

                  <span
                    className={cn("truncate text-13", node.parentPath ? "text-secondary" : "text-placeholder")}
                    title={node.parentPath || undefined}
                  >
                    {node.parentPath || "—"}
                  </span>

                  <span>
                    <span
                      className={cn(
                        "inline-flex h-[22px] items-center rounded px-2 text-12 font-medium",
                        node.depth === 0 ? "bg-accent-subtle text-accent-primary" : "bg-layer-1 text-secondary"
                      )}
                    >
                      {formatModuleLevel(node.depth)}
                    </span>
                  </span>

                  <span className={cn("text-13 tabular-nums", hasChildren ? "text-secondary" : "text-placeholder")}>
                    {hasChildren ? node.children.length : "—"}
                  </span>

                  {canEdit && (
                    <span className="flex items-center justify-end gap-4">
                      <button
                        type="button"
                        onClick={() => setEditorState({ mode: "create", defaultParentId: node.id })}
                        className="text-13 whitespace-nowrap text-accent-primary hover:underline"
                      >
                        添加子模块
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditorState({ mode: "edit", module: node })}
                        className="text-13 whitespace-nowrap text-accent-primary hover:underline"
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDelete(node)}
                        className="text-13 whitespace-nowrap text-danger-primary hover:underline"
                      >
                        删除
                      </button>
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {summary.total > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-t border-subtle bg-layer-1 px-4 py-2.5 text-12 text-tertiary">
            <span className="tabular-nums">
              共 <b className="font-semibold text-primary">{summary.total}</b> 个模块（一级 {summary.lv1}
              {summary.lv2 > 0 ? ` · 二级 ${summary.lv2}` : ""}
              {summary.lv3Plus > 0 ? ` · 三级及以上 ${summary.lv3Plus}` : ""}）
            </span>
            <span>·</span>
            <span>修改后实时同步至本研发模式下的全部项目（受控模块锁定，项目可在其下自建子模块）</span>
          </div>
        )}
      </div>

      <DevModeCustomerModuleFormModal
        editorState={editorState}
        roots={roots}
        byId={byId}
        onClose={() => setEditorState({ mode: "closed" })}
        onCreate={handleCreate}
        onUpdate={handleUpdate}
      />

      <ModuleBulkCreateModal
        isOpen={isBulkOpen}
        onClose={() => setIsBulkOpen(false)}
        nodes={bulkNodes}
        defaultParentKey={null}
        onSubmit={bulkCreateModules}
        onCreated={(parentKey, result) => {
          setExpandedIds((current) => {
            const next = new Set(current);
            if (parentKey) next.add(parentKey);
            result.ids.forEach((id) => next.add(id));
            return next;
          });
        }}
      />

      <DevModeCustomerModuleDeleteModal
        target={pendingDelete}
        isDeleting={isDeleting}
        onClose={() => setPendingDelete(null)}
        onLoadPreview={previewDeleteModule}
        onConfirm={handleDeleteConfirm}
      />
    </div>
  );
});
