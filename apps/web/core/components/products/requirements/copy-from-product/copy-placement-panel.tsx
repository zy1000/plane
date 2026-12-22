"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Search, X } from "lucide-react";
import { observer } from "mobx-react";
import { useTranslation } from "@plane/i18n";
import { Avatar } from "@plane/ui";
import { cn, getFileURL } from "@plane/utils";
import {
  findImportTargetModulePath,
  IMPORT_TARGET_UNASSIGNED,
  type TImportTargetModuleNode,
} from "@/components/common/import-target-module-panel";
import { ModuleFolderIcon, UnassignedModuleIcon } from "@/components/qa/module-tree";
import { matchesAnySearchTerm, parseMemberSearchTerms } from "@/helpers/member-search.helper";
import { getUserAvatarFallbackBackgroundColor } from "@/helpers/user-avatar.helper";
import { useMember } from "@/hooks/store/use-member";
import type {
  TCopyAutoMatchPreview,
  TCopyManualPreview,
  TCopyPreviewChildNode,
} from "@/hooks/store/use-requirement-copy";
import type {
  TRequirementCopyAssigneeMode,
  TRequirementCopyPlacementMode,
} from "@/services/requirement-copy.service";

type TCopyPlacementPanelProps = {
  targetModules: TImportTargetModuleNode[];
  placementMode: TRequirementCopyPlacementMode;
  onPlacementModeChange: (mode: TRequirementCopyPlacementMode) => void;
  selectedTargetModule: string | null;
  onSelectTargetModule: (nextTarget: string) => void;
  assigneeMode: TRequirementCopyAssigneeMode;
  assigneeId: string | null;
  onChangeAssignee: (mode: TRequirementCopyAssigneeMode, assigneeId: string | null) => void;
  autoPreview: TCopyAutoMatchPreview | null;
  manualPreview: TCopyManualPreview | null;
  totalSelectedCount: number;
  disabled?: boolean;
};

const renderPreviewChildren = (
  nodes: TCopyPreviewChildNode[],
  newTagLabel: string,
  suffix: string,
  depth = 1
): React.ReactNode =>
  nodes.map((node) => (
    <React.Fragment key={node.key}>
      <div
        className="flex min-h-[34px] items-center gap-2 rounded-md py-1 pr-2.5 text-13 hover:bg-layer-1"
        style={{ paddingLeft: `${10 + depth * 18}px` }}
      >
        <ModuleFolderIcon className="size-[15px]" />
        <span className="min-w-0 truncate text-primary" title={node.name}>
          {node.name}
        </span>
        {!node.isExisting && (
          <span className="inline-flex h-[18px] shrink-0 items-center rounded border border-accent-subtle bg-accent-subtle px-1.5 text-11 font-medium text-accent-primary">
            {newTagLabel}
          </span>
        )}
        {node.directCount > 0 && (
          <span className="ml-auto shrink-0 text-12 whitespace-nowrap text-tertiary tabular-nums">
            {node.directCount} {suffix}
          </span>
        )}
      </div>
      {node.children.length > 0 && renderPreviewChildren(node.children, newTagLabel, suffix, depth + 1)}
    </React.Fragment>
  ));

export const CopyPlacementPanel = observer(function CopyPlacementPanel({
  targetModules,
  placementMode,
  onPlacementModeChange,
  selectedTargetModule,
  onSelectTargetModule,
  assigneeMode,
  assigneeId,
  onChangeAssignee,
  autoPreview,
  manualPreview,
  totalSelectedCount,
  disabled = false,
}: TCopyPlacementPanelProps) {
  const { t } = useTranslation();
  const {
    getUserDetails,
    workspace: { workspaceMemberIds, getWorkspaceMemberDetails },
  } = useMember();

  const [targetDropdownOpen, setTargetDropdownOpen] = useState(false);
  const [targetExpandedIds, setTargetExpandedIds] = useState<Set<string>>(() => new Set());
  const targetDropdownRef = useRef<HTMLDivElement>(null);

  const [assigneeDropdownOpen, setAssigneeDropdownOpen] = useState(false);
  const [assigneeQuery, setAssigneeQuery] = useState("");
  const assigneeDropdownRef = useRef<HTMLDivElement>(null);
  const assigneeSearchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTargetExpandedIds((prev) => {
      const next = new Set(prev);
      targetModules.forEach((mod) => {
        if (mod.children?.length) next.add(mod.id);
      });
      return next;
    });
  }, [targetModules]);

  useEffect(() => {
    if (!targetDropdownOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (targetDropdownRef.current && !targetDropdownRef.current.contains(event.target as Node)) {
        setTargetDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [targetDropdownOpen]);

  useEffect(() => {
    if (!assigneeDropdownOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (assigneeDropdownRef.current && !assigneeDropdownRef.current.contains(event.target as Node)) {
        setAssigneeDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    window.setTimeout(() => assigneeSearchRef.current?.focus(), 0);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [assigneeDropdownOpen]);

  const activeMembers = useMemo(() => {
    const ids = (workspaceMemberIds ?? []).filter((id) => getWorkspaceMemberDetails(id)?.is_active !== false);
    return ids
      .map((id) => getUserDetails(id))
      .filter((member): member is NonNullable<typeof member> => Boolean(member));
  }, [getUserDetails, getWorkspaceMemberDetails, workspaceMemberIds]);

  const filteredMembers = useMemo(() => {
    const terms = parseMemberSearchTerms(assigneeQuery);
    if (terms.length === 0) return activeMembers;
    return activeMembers.filter((m) =>
      matchesAnySearchTerm([m.display_name, m.first_name, m.last_name, m.email], terms)
    );
  }, [activeMembers, assigneeQuery]);

  const selectedMember = assigneeMode === "specify" && assigneeId ? getUserDetails(assigneeId) : undefined;
  const isUnassignedTarget = selectedTargetModule === IMPORT_TARGET_UNASSIGNED;
  const selectedTargetLabel = useMemo(() => {
    if (!selectedTargetModule) return "";
    if (isUnassignedTarget) return t("requirement_copy.unassigned_node");
    const found = findImportTargetModulePath(targetModules, selectedTargetModule);
    return found ? found.pathNames.join(" / ") : "";
  }, [isUnassignedTarget, selectedTargetModule, t, targetModules]);

  const previewSummary = useMemo(() => {
    if (totalSelectedCount === 0) return "";
    if (placementMode === "auto") {
      if (!autoPreview) return "";
      if (autoPreview.roots.length > 0 && autoPreview.newDirCount > 0) {
        return t("requirement_copy.preview_summary_auto_both", {
          roots: autoPreview.roots.length,
          created: autoPreview.newDirCount,
        });
      }
      if (autoPreview.roots.length > 0) {
        return t("requirement_copy.preview_summary_auto_roots", { roots: autoPreview.roots.length });
      }
      if (autoPreview.unassignedCount > 0) {
        return t("requirement_copy.preview_summary_auto_unassigned", { count: autoPreview.unassignedCount });
      }
      return "";
    }
    if (!manualPreview) return "";
    return manualPreview.isUnassigned
      ? t("requirement_copy.preview_summary_manual_unassigned")
      : t("requirement_copy.preview_summary_manual_flat");
  }, [autoPreview, manualPreview, placementMode, t, totalSelectedCount]);

  const toggleTargetExpand = (id: string, event: React.MouseEvent) => {
    event.stopPropagation();
    setTargetExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderTargetDropdownTree = (nodes: TImportTargetModuleNode[], depth = 0): React.ReactNode =>
    nodes.map((node) => {
      const hasChildren = Boolean(node.children?.length);
      const isExpanded = targetExpandedIds.has(node.id);
      const isSelected = selectedTargetModule === node.id;
      return (
        <React.Fragment key={node.id}>
          <div
            role="option"
            aria-selected={isSelected}
            onClick={() => {
              onSelectTargetModule(node.id);
              setTargetDropdownOpen(false);
            }}
            style={{ paddingLeft: `${6 + depth * 15}px` }}
            className={cn(
              "mb-px flex h-[30px] cursor-pointer items-center gap-1.5 rounded-md pr-2 text-13 transition-colors select-none",
              isSelected ? "bg-layer-transparent-active font-medium text-primary" : "text-primary hover:bg-layer-1"
            )}
          >
            <span
              onClick={hasChildren ? (event) => toggleTargetExpand(node.id, event) : undefined}
              className={cn(
                "inline-flex size-4 shrink-0 items-center justify-center rounded text-tertiary hover:text-primary",
                !hasChildren && "invisible"
              )}
            >
              {isExpanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
            </span>
            <ModuleFolderIcon className="size-[15px]" />
            <span className="min-w-0 flex-1 truncate" title={node.name}>
              {node.name}
            </span>
          </div>
          {hasChildren && isExpanded && renderTargetDropdownTree(node.children!, depth + 1)}
        </React.Fragment>
      );
    });

  const itemSuffix = t("requirement_copy.selected_suffix");
  const newTagLabel = t("requirement_copy.preview_tag_new");

  return (
    <aside className="flex w-[336px] shrink-0 flex-col border-l border-subtle bg-surface-2">
      {/* 上半区：落位方式 + 目标模块（条件）+ 负责人 */}
      <div className="flex shrink-0 flex-col gap-[15px] border-b border-subtle bg-surface-1 px-[18px] py-4">
        {/* 1. 单层目录落位方式开关 */}
        <div className="flex flex-col gap-1.5">
          <label className="text-12 font-medium whitespace-nowrap text-secondary">
            {t("requirement_copy.placement_mode")}
          </label>
          <div className="grid grid-cols-2 gap-0.5 rounded-lg bg-layer-3 p-0.5">
            {(["auto", "manual"] as const).map((mode) => {
              const active = placementMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  disabled={disabled}
                  onClick={() => onPlacementModeChange(mode)}
                  className={cn(
                    "h-[30px] rounded-md px-2.5 text-13 whitespace-nowrap transition-all",
                    active
                      ? "bg-surface-1 font-semibold text-accent-primary shadow-raised-100 ring-1 ring-accent-subtle"
                      : "text-secondary hover:text-primary"
                  )}
                >
                  {mode === "auto"
                    ? t("requirement_copy.placement_auto")
                    : t("requirement_copy.placement_manual")}
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. 仅「放入指定模块」时展示目标模块选择器 */}
        {placementMode === "manual" && (
          <div ref={targetDropdownRef} className="relative flex flex-col gap-1.5">
            <label className="flex items-center text-12 font-medium whitespace-nowrap text-secondary">
              <span>{t("requirement_copy.target_module")}</span>
              <span className="ml-0.5 font-semibold text-danger-primary">*</span>
            </label>
            <button
              type="button"
              disabled={disabled}
              onClick={() => setTargetDropdownOpen((open) => !open)}
              className={cn(
                "flex h-[34px] w-full items-center justify-between gap-1.5 rounded-md border bg-surface-1 px-2.5 text-left text-13 transition-colors",
                !selectedTargetModule
                  ? "border-danger-primary bg-danger-subtle/20"
                  : "border-subtle-1 hover:border-strong"
              )}
            >
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                {selectedTargetModule ? (
                  <>
                    {isUnassignedTarget ? (
                      <UnassignedModuleIcon className="size-3.5 shrink-0 text-tertiary" />
                    ) : (
                      <ModuleFolderIcon className="size-[15px]" />
                    )}
                    <span className="truncate text-primary" title={selectedTargetLabel}>
                      {selectedTargetLabel}
                    </span>
                  </>
                ) : (
                  <span className="truncate text-placeholder">{t("requirement_copy.target_module_placeholder")}</span>
                )}
              </span>
              <ChevronDown className="size-3.5 shrink-0 text-tertiary" />
            </button>

            {targetDropdownOpen && (
              <div
                role="listbox"
                className="absolute top-[calc(100%+4px)] right-0 left-0 z-30 max-h-[min(240px,calc(90vh-280px))] overflow-y-auto rounded-lg border border-subtle-1 bg-surface-1 p-1.5 shadow-raised-200"
              >
                {targetModules.length > 0 && (
                  <>
                    {renderTargetDropdownTree(targetModules)}
                    <div className="my-1 h-px bg-subtle" />
                  </>
                )}
                <div
                  role="option"
                  aria-selected={isUnassignedTarget}
                  onClick={() => {
                    onSelectTargetModule(IMPORT_TARGET_UNASSIGNED);
                    setTargetDropdownOpen(false);
                  }}
                  className={cn(
                    "flex h-[30px] cursor-pointer items-center gap-1.5 rounded-md px-2 text-13 transition-colors select-none",
                    isUnassignedTarget
                      ? "bg-layer-transparent-active font-medium text-primary"
                      : "text-primary hover:bg-layer-1"
                  )}
                >
                  <UnassignedModuleIcon className="size-3.5 shrink-0 text-tertiary" />
                  <span className="truncate">{t("requirement_copy.unassigned_node")}</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* 3. 负责人设置：未指定 / 保留源需求原负责人 / 指定成员 */}
        <div ref={assigneeDropdownRef} className="relative flex flex-col gap-1.5">
          <label className="text-12 font-medium whitespace-nowrap text-secondary">
            {t("requirement_copy.assignee")}
          </label>
          <div className="relative">
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                setAssigneeDropdownOpen((open) => !open);
                setAssigneeQuery("");
              }}
              className="flex h-[34px] w-full items-center justify-between gap-1.5 rounded-md border border-subtle-1 bg-surface-1 px-2.5 text-left text-13 transition-colors hover:border-strong disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span
                className={cn(
                  "flex min-w-0 flex-1 items-center gap-2",
                  assigneeMode !== "none" && !disabled && "pr-6"
                )}
              >
                {assigneeMode === "none" ? (
                  <span className="truncate text-placeholder">{t("requirement_copy.assignee_unset")}</span>
                ) : assigneeMode === "preserve" ? (
                  <span className="truncate font-medium text-primary">{t("requirement_copy.assignee_preserve")}</span>
                ) : (
                  <>
                    <Avatar
                      size={18}
                      name={selectedMember?.display_name ?? assigneeId ?? ""}
                      src={getFileURL(selectedMember?.avatar_url ?? "")}
                      showTooltip={false}
                      fallbackBackgroundColor={getUserAvatarFallbackBackgroundColor(selectedMember)}
                    />
                    <span className="truncate text-primary" title={selectedMember?.display_name ?? ""}>
                      {selectedMember?.display_name ?? assigneeId}
                    </span>
                  </>
                )}
              </span>
              <ChevronDown className="size-3.5 shrink-0 text-tertiary" />
            </button>

            {assigneeMode !== "none" && !disabled && (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onChangeAssignee("none", null);
                  setAssigneeDropdownOpen(false);
                }}
                aria-label={t("requirement_copy.clear")}
                className="absolute top-1/2 right-7 grid size-5 -translate-y-1/2 place-items-center rounded text-tertiary transition-colors hover:bg-layer-1 hover:text-primary"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>

          {assigneeDropdownOpen && (
            <div className="absolute top-[calc(100%+4px)] right-0 left-0 z-30 flex flex-col overflow-hidden rounded-lg border border-subtle-1 bg-surface-1 shadow-raised-200">
              <div className="border-b border-subtle p-1.5">
                <label className="flex h-8 items-center gap-2 rounded-md border border-subtle bg-surface-1 px-2 focus-within:border-accent-strong">
                  <Search className="size-3.5 shrink-0 text-placeholder" />
                  <input
                    ref={assigneeSearchRef}
                    value={assigneeQuery}
                    onChange={(event) => setAssigneeQuery(event.target.value)}
                    className="min-w-0 flex-1 bg-transparent text-13 text-primary outline-none placeholder:text-placeholder"
                    placeholder={t("requirement_copy.assignee_search")}
                  />
                </label>
              </div>
              <div
                className={cn(
                  "overflow-y-auto p-1",
                  placementMode === "manual"
                    ? "max-h-[min(210px,calc(90vh-400px))]"
                    : "max-h-[min(240px,calc(90vh-330px))]"
                )}
              >
                {!assigneeQuery.trim() && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        onChangeAssignee("preserve", null);
                        setAssigneeDropdownOpen(false);
                      }}
                      className={cn(
                        "flex h-[30px] w-full items-center rounded-md px-2.5 text-left text-13 transition-colors",
                        assigneeMode === "preserve"
                          ? "bg-layer-transparent-active font-medium text-primary"
                          : "text-primary hover:bg-layer-1"
                      )}
                    >
                      <span className="truncate">{t("requirement_copy.assignee_preserve")}</span>
                    </button>
                    <div className="my-1 h-px bg-subtle" />
                  </>
                )}
                {filteredMembers.map((member) => {
                  const isSelected = assigneeMode === "specify" && assigneeId === member.id;
                  return (
                    <button
                      key={member.id}
                      type="button"
                      onClick={() => {
                        onChangeAssignee("specify", member.id);
                        setAssigneeDropdownOpen(false);
                      }}
                      className={cn(
                        "flex h-[30px] w-full items-center gap-2 rounded-md px-2.5 text-left text-13 transition-colors",
                        isSelected
                          ? "bg-layer-transparent-active font-medium text-primary"
                          : "text-primary hover:bg-layer-1"
                      )}
                    >
                      <Avatar
                        size={18}
                        name={member.display_name}
                        src={getFileURL(member.avatar_url ?? "")}
                        showTooltip={false}
                        fallbackBackgroundColor={getUserAvatarFallbackBackgroundColor(member)}
                      />
                      <span className="min-w-0 flex-1 truncate">{member.display_name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 下半区：导入后目录结构实时预览 */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-[18px] pt-3.5 pb-2">
        <span className="shrink-0 text-13 font-semibold whitespace-nowrap text-primary">
          {t("requirement_copy.preview_title")}
        </span>
        {previewSummary && (
          <span className="min-w-0 truncate text-12 text-tertiary" title={previewSummary}>
            {previewSummary}
          </span>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 pt-0.5 pb-4">
        {totalSelectedCount === 0 ? (
          <div className="flex h-full min-h-[180px] flex-col items-center justify-center gap-1.5 px-4 text-center">
            <div className="text-13 font-medium text-secondary">{t("requirement_copy.preview_empty_title")}</div>
            <div className="text-12 leading-relaxed text-tertiary">{t("requirement_copy.preview_empty_desc")}</div>
          </div>
        ) : placementMode === "auto" && autoPreview ? (
          <div className="flex flex-col gap-2.5">
            {autoPreview.roots.map((root) => (
              <div key={root.key} className="rounded-lg border border-subtle bg-surface-1 p-2">
                <div className="flex min-h-[34px] items-center gap-2 rounded-md bg-layer-1 px-2.5 py-1 text-13 font-semibold">
                  <ModuleFolderIcon locked={Boolean(root.locked)} className="size-[15px]" />
                  <span className="min-w-0 truncate text-primary" title={root.name}>
                    {root.name}
                  </span>
                  {!root.isExisting && (
                    <span className="inline-flex h-[18px] shrink-0 items-center rounded border border-accent-subtle bg-accent-subtle px-1.5 text-11 font-medium text-accent-primary">
                      {newTagLabel}
                    </span>
                  )}
                  <span className="ml-auto shrink-0 text-12 font-normal whitespace-nowrap text-tertiary tabular-nums">
                    {root.children.length > 0 && root.directCount > 0
                      ? `直属 ${root.directCount} · 共 ${root.totalCount} ${itemSuffix}`
                      : `${root.totalCount} ${itemSuffix}`}
                  </span>
                </div>
                {root.children.length > 0 && (
                  <div className="mt-0.5 flex flex-col gap-0.5">
                    {renderPreviewChildren(root.children, newTagLabel, itemSuffix, 1)}
                  </div>
                )}
              </div>
            ))}

            {autoPreview.unassignedCount > 0 && (
              <div className="rounded-lg border border-subtle bg-surface-1 p-2">
                <div className="flex min-h-[34px] items-center gap-2 rounded-md bg-layer-1 px-2.5 py-1 text-13 font-semibold">
                  <UnassignedModuleIcon className="size-3.5 shrink-0 text-tertiary" />
                  <span className="min-w-0 truncate text-primary">{t("requirement_copy.unassigned_node")}</span>
                  {autoPreview.hasUnmatchedRoot && (
                    <span className="inline-flex h-[18px] shrink-0 items-center rounded border border-warning-subtle bg-warning-subtle px-1.5 text-11 font-medium text-warning-primary">
                      {t("requirement_copy.preview_tag_unmatched_root")}
                    </span>
                  )}
                  <span className="ml-auto shrink-0 text-12 font-normal whitespace-nowrap text-tertiary tabular-nums">
                    {autoPreview.unassignedCount} {itemSuffix}
                  </span>
                </div>
              </div>
            )}
          </div>
        ) : !selectedTargetModule || !manualPreview ? (
          <div className="flex h-full min-h-[180px] flex-col items-center justify-center gap-1.5 px-4 text-center">
            <div className="text-13 font-medium text-secondary">
              {t("requirement_copy.preview_select_target_title")}
            </div>
            <div className="text-12 leading-relaxed text-tertiary">
              {t("requirement_copy.preview_select_target_desc")}
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-subtle bg-surface-1 p-2">
            <div className="flex min-h-[34px] items-center gap-2 rounded-md bg-layer-1 px-2.5 py-1 text-13 font-semibold">
              {manualPreview.isUnassigned ? (
                <UnassignedModuleIcon className="size-3.5 shrink-0 text-tertiary" />
              ) : (
                <ModuleFolderIcon className="size-[15px]" />
              )}
              <span className="min-w-0 truncate text-primary" title={manualPreview.targetLabel}>
                {manualPreview.targetLabel}
              </span>
              <span className="ml-auto shrink-0 text-12 font-normal whitespace-nowrap text-tertiary tabular-nums">
                {manualPreview.totalCount} {itemSuffix}
              </span>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
});
