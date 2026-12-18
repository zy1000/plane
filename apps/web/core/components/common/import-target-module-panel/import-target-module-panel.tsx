"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@plane/utils";
import { ModuleFolderIcon, UnassignedModuleIcon } from "@/components/qa/module-tree";
import {
  computeImportPreview,
  findImportTargetModulePath,
  IMPORT_TARGET_UNASSIGNED,
  type TImportPreviewChildNode,
  type TImportTargetModuleNode,
} from "./compute-import-preview";

export type TImportTargetModulePanelProps = {
  /** 顶部扩展表单项（例如项目测试用例入口的「目标产品 / 目标用例库」选择器） */
  topSlot?: React.ReactNode;
  /** 上半区底部扩展表单项（例如需求导入的「负责人」统一设置选择器） */
  bottomSlot?: React.ReactNode;
  /** 目标容器的模块树 */
  targetModules: TImportTargetModuleNode[];
  /** 目标模块树是否正在加载 */
  isTargetModulesLoading?: boolean;
  /** 当前选中的目标：null = 待选必选态；IMPORT_TARGET_UNASSIGNED = 未归类平铺；其余为目标模块 id */
  selectedTarget: string | null;
  /** 当模块树尚未加载完时的默认模块名称兜底 */
  fallbackTargetName?: string;
  onSelectTarget: (nextTarget: string) => void;
  /** 是否带入完整目录结构 */
  includeSubmodules: boolean;
  onChangeIncludeSubmodules: (next: boolean) => void;
  /** 已选条目在源库的完整模块路径集合 */
  pickedSubPaths: string[][];
  className?: string;
};

const renderPreviewNodes = (nodes: TImportPreviewChildNode[], depth = 1): React.ReactNode =>
  nodes.map((node) => (
    <React.Fragment key={node.key}>
      <div
        className="flex min-h-8 items-center gap-1.5 rounded-md py-0.5 pr-2 text-13 hover:bg-layer-1"
        style={{ paddingLeft: `${8 + depth * 16}px` }}
      >
        <ModuleFolderIcon />
        <span className="min-w-0 truncate text-primary" title={node.name}>
          {node.name}
        </span>
        {node.isExisting ? (
          <span className="inline-flex h-[18px] shrink-0 items-center rounded border border-subtle bg-layer-1 px-1.5 text-11 font-medium text-secondary">
            已有
          </span>
        ) : (
          <span className="inline-flex h-[18px] shrink-0 items-center rounded border border-accent-strong/30 bg-accent-subtle px-1.5 text-11 font-medium text-accent-primary">
            新建
          </span>
        )}
        {node.directCount > 0 && (
          <span className="ml-auto shrink-0 text-12 text-tertiary tabular-nums">{node.directCount} 条</span>
        )}
      </div>
      {node.children.length > 0 && renderPreviewNodes(node.children, depth + 1)}
    </React.Fragment>
  ));

export const ImportTargetModulePanel: React.FC<TImportTargetModulePanelProps> = ({
  topSlot,
  bottomSlot,
  targetModules,
  isTargetModulesLoading = false,
  selectedTarget,
  fallbackTargetName,
  onSelectTarget,
  includeSubmodules,
  onChangeIncludeSubmodules,
  pickedSubPaths,
  className,
}) => {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const dropdownRef = useRef<HTMLDivElement>(null);

  // 默认展开第一层有子模块的目录，便于直接点选二级模块
  useEffect(() => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      targetModules.forEach((mod) => {
        if (mod.children?.length) next.add(mod.id);
      });
      return next;
    });
  }, [targetModules]);

  useEffect(() => {
    if (!dropdownOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [dropdownOpen]);

  const isUnassigned = selectedTarget === IMPORT_TARGET_UNASSIGNED;

  const selectedLabel = useMemo(() => {
    if (!selectedTarget) return "";
    if (selectedTarget === IMPORT_TARGET_UNASSIGNED) return "未归类（平铺导入）";
    const found = findImportTargetModulePath(targetModules, selectedTarget);
    return found ? found.pathNames.join(" / ") : fallbackTargetName || "";
  }, [fallbackTargetName, selectedTarget, targetModules]);

  const preview = useMemo(
    () =>
      computeImportPreview({
        targetModules,
        selectedTarget,
        fallbackTargetName,
        includeSubmodules: !isUnassigned && includeSubmodules,
        pickedSubPaths,
      }),
    [fallbackTargetName, includeSubmodules, isUnassigned, pickedSubPaths, selectedTarget, targetModules]
  );

  const summaryText = useMemo(() => {
    if (!preview || preview.totalCount === 0) return "";
    if (preview.isUnassigned || !includeSubmodules) return "不创建子模块";
    const parts: string[] = [];
    if (preview.existingCount > 0) parts.push(`复用已有 ${preview.existingCount} 个`);
    if (preview.newCount > 0) parts.push(`新建 ${preview.newCount} 个`);
    return parts.length > 0 ? parts.join(" · ") : "直接落入目标模块";
  }, [includeSubmodules, preview]);

  const toggleExpand = (id: string, event: React.MouseEvent) => {
    event.stopPropagation();
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderDropdownTree = (nodes: TImportTargetModuleNode[], depth = 0): React.ReactNode =>
    nodes.map((node) => {
      const hasChildren = Boolean(node.children?.length);
      const isExpanded = expandedIds.has(node.id);
      const isSelected = selectedTarget === node.id;
      return (
        <React.Fragment key={node.id}>
          <div
            role="option"
            aria-selected={isSelected}
            onClick={() => {
              onSelectTarget(node.id);
              setDropdownOpen(false);
            }}
            className={cn(
              "mb-px flex h-[30px] cursor-pointer items-center gap-1.5 rounded-md pr-2 text-13 transition-colors select-none",
              isSelected ? "bg-layer-transparent-active font-medium text-primary" : "text-primary hover:bg-layer-1"
            )}
            style={{ paddingLeft: `${6 + depth * 15}px` }}
          >
            <span
              onClick={hasChildren ? (e) => toggleExpand(node.id, e) : undefined}
              className={cn(
                "inline-flex size-4 shrink-0 items-center justify-center rounded text-tertiary hover:text-primary",
                !hasChildren && "invisible"
              )}
            >
              {isExpanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
            </span>
            <ModuleFolderIcon />
            <span className="min-w-0 flex-1 truncate" title={node.name}>
              {node.name}
            </span>
          </div>
          {hasChildren && isExpanded && renderDropdownTree(node.children!, depth + 1)}
        </React.Fragment>
      );
    });

  return (
    <aside className={cn("flex w-[356px] shrink-0 flex-col border-l border-subtle bg-surface-2", className)}>
      {/* 上半区：目标模块与目录结构方式 */}
      <div className="flex flex-col gap-3 border-b border-subtle bg-surface-1 px-4 pt-3.5 pb-3">
        {topSlot}

        <div ref={dropdownRef} className="relative flex flex-col gap-1.5">
          <label className="flex items-center text-12 font-medium text-secondary">
            <span>目标模块</span>
            <span className="ml-0.5 font-semibold text-danger-primary">*</span>
          </label>
          <button
            type="button"
            onClick={() => setDropdownOpen((open) => !open)}
            className={cn(
              "flex h-8 w-full items-center justify-between gap-1.5 rounded-md border bg-surface-1 px-2.5 text-left text-13 transition-colors",
              !selectedTarget
                ? "border-danger-primary bg-danger-subtle/20"
                : "border-subtle hover:border-strong"
            )}
          >
            <span className="flex min-w-0 flex-1 items-center gap-1.5">
              {selectedTarget ? (
                <>
                  {isUnassigned ? (
                    <UnassignedModuleIcon className="size-3.5 shrink-0 text-tertiary" />
                  ) : (
                    <ModuleFolderIcon />
                  )}
                  <span className="truncate text-primary" title={selectedLabel}>
                    {selectedLabel || "加载中..."}
                  </span>
                </>
              ) : (
                <span className="truncate text-placeholder">请选择目标模块</span>
              )}
            </span>
            <ChevronDown className="size-3.5 shrink-0 text-tertiary" />
          </button>

          {dropdownOpen && (
            <div
              role="listbox"
              className="absolute top-[calc(100%+4px)] right-0 left-0 z-30 max-h-[280px] overflow-y-auto rounded-lg border border-subtle bg-surface-1 p-1.5 shadow-raised-200"
            >
              {isTargetModulesLoading && targetModules.length === 0 ? (
                <div className="px-2.5 py-3 text-center text-12 text-tertiary">加载模块中...</div>
              ) : (
                <>
                  {targetModules.length > 0 && (
                    <>
                      {renderDropdownTree(targetModules)}
                      <div className="my-1 h-px bg-subtle" />
                    </>
                  )}
                  <div
                    role="option"
                    aria-selected={isUnassigned}
                    onClick={() => {
                      onSelectTarget(IMPORT_TARGET_UNASSIGNED);
                      setDropdownOpen(false);
                    }}
                    className={cn(
                      "flex h-[30px] cursor-pointer items-center gap-1.5 rounded-md px-2 text-13 transition-colors select-none",
                      isUnassigned
                        ? "bg-layer-transparent-active font-medium text-primary"
                        : "text-primary hover:bg-layer-1"
                    )}
                  >
                    <UnassignedModuleIcon className="size-3.5 shrink-0 text-tertiary" />
                    <span className="truncate">未归类（平铺导入，不建子目录）</span>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-12 font-medium text-secondary">目录结构方式</label>
          <div className="grid grid-cols-2 gap-0.5 rounded-lg bg-layer-3 p-0.5">
            <button
              type="button"
              disabled={isUnassigned}
              onClick={() => onChangeIncludeSubmodules(true)}
              className={cn(
                "h-7 rounded-md px-2.5 text-13 whitespace-nowrap transition-all",
                !isUnassigned && includeSubmodules
                  ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                  : "text-secondary hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
              )}
            >
              带入完整目录
            </button>
            <button
              type="button"
              onClick={() => onChangeIncludeSubmodules(false)}
              className={cn(
                "h-7 rounded-md px-2.5 text-13 whitespace-nowrap transition-all",
                isUnassigned || !includeSubmodules
                  ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                  : "text-secondary hover:text-primary"
              )}
            >
              平铺到目标模块
            </button>
          </div>
        </div>

        {bottomSlot}
      </div>

      {/* 下半区：导入后目录结构预览 */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-3 pb-1.5">
        <span className="text-13 font-semibold text-primary">导入后目录结构</span>
        {summaryText && <span className="truncate text-12 text-tertiary">{summaryText}</span>}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-0.5 pb-3.5">
        {!selectedTarget ? (
          <div className="flex h-full min-h-[200px] flex-col items-center justify-center gap-1.5 px-4 text-center">
            <div className="text-13 font-medium text-secondary">请先选择目标模块</div>
            <div className="text-12 leading-relaxed text-tertiary">
              选择目标模块后，源库完整目录结构将自动挂载到该模块下并在此预览；也可选择「未归类」平铺导入。
            </div>
          </div>
        ) : !preview || preview.totalCount === 0 ? (
          <div className="flex h-full min-h-[200px] flex-col items-center justify-center gap-1.5 px-4 text-center">
            <div className="text-13 font-medium text-secondary">尚未勾选要导入的条目</div>
            <div className="text-12 leading-relaxed text-tertiary">
              在左侧模块树或中间列表勾选后，此处将实时展示导入后的目标目录结构。
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-subtle bg-surface-1 p-1.5">
            <div className="mb-0.5 flex min-h-8 items-center gap-1.5 rounded-md bg-layer-1 px-2 py-1 text-13 font-semibold">
              {preview.isUnassigned ? (
                <UnassignedModuleIcon className="size-3.5 shrink-0 text-tertiary" />
              ) : (
                <ModuleFolderIcon />
              )}
              <span className="min-w-0 truncate text-primary" title={preview.targetLabel}>
                {preview.targetLabel}
              </span>
              <span className="inline-flex h-[18px] shrink-0 items-center rounded bg-accent-subtle px-1.5 text-11 font-medium text-accent-primary">
                {preview.isUnassigned ? "平铺" : "目标模块"}
              </span>
              <span className="ml-auto shrink-0 text-12 font-normal text-tertiary tabular-nums">
                {!preview.isUnassigned && preview.children.length > 0 && preview.directCount > 0
                  ? `直属 ${preview.directCount} 条 · 共 ${preview.totalCount} 条`
                  : `共 ${preview.totalCount} 条`}
              </span>
            </div>
            {renderPreviewNodes(preview.children, 1)}
          </div>
        )}
      </div>
    </aside>
  );
};
