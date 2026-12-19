"use client";

import React from "react";
import { X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import type { TRequirementModule } from "@plane/types";
import { EModalPosition, EModalWidth, Loader, ModalCore } from "@plane/ui";
import { useRequirementCopy } from "@/hooks/store/use-requirement-copy";
import type { TRequirementCopyResponse } from "@/services/requirement-copy.service";
import { CopyPlacementPanel } from "./copy-placement-panel";
import { CopyRequirementsTable } from "./copy-requirements-table";
import { CopySelectedPanel } from "./copy-selected-panel";
import { CopySourceSidebar } from "./copy-source-sidebar";

export type TRequirementCopyFromProductModalProps = {
  isOpen: boolean;
  workspaceSlug: string;
  productId: string;
  productTemplateId?: string | null;
  isTargetRootLocked: boolean;
  targetModules: TRequirementModule[];
  defaultTargetModuleId: string | null;
  onCopied?: (response: TRequirementCopyResponse) => void | Promise<void>;
  onClose: () => void;
};

export const RequirementCopyFromProductModal: React.FC<TRequirementCopyFromProductModalProps> = ({
  isOpen,
  workspaceSlug,
  productId,
  productTemplateId = null,
  isTargetRootLocked,
  targetModules,
  defaultTargetModuleId,
  onCopied,
  onClose,
}) => {
  const { t } = useTranslation();

  const copy = useRequirementCopy({
    isOpen,
    workspaceSlug,
    productId,
    productTemplateId,
    isTargetRootLocked,
    targetModules,
    defaultTargetModuleId,
    unassignedLabel: t("requirement_copy.unassigned_node"),
    onCopied,
    onClose,
  });

  const hasCandidates = copy.candidates.length > 0;

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={onClose}
      position={EModalPosition.CENTER}
      width={EModalWidth.VIIXL}
      className="sm:max-w-[1240px]"
    >
      <div className="flex h-[740px] max-h-[90vh] flex-col">
        {/* Header：简洁无副标题 */}
        <div className="flex h-[56px] shrink-0 items-center justify-between gap-3 border-b border-subtle px-[22px]">
          <h2 className="shrink-0 truncate text-16 font-semibold whitespace-nowrap text-primary">
            {t("requirement_copy.modal_title")}
          </h2>
          <button
            type="button"
            className="grid size-8 shrink-0 place-items-center rounded-md text-tertiary transition-colors hover:bg-layer-transparent-hover hover:text-primary"
            onClick={onClose}
            aria-label={t("close")}
          >
            <X className="size-4" />
          </button>
        </div>

        {/* 主体 */}
        {copy.isLoadingCandidates ? (
          <div className="flex min-h-0 flex-1 flex-col justify-center gap-4 px-8">
            <Loader className="space-y-4">
              <Loader.Item height="40px" />
              <Loader.Item height="280px" />
              <Loader.Item height="40px" />
            </Loader>
          </div>
        ) : !hasCandidates ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center">
            <p className="text-15 font-semibold text-primary">{t("requirement_copy.no_candidates_title")}</p>
            <p className="mt-1.5 max-w-[420px] text-13 text-secondary">
              {t("requirement_copy.no_candidates_description")}
            </p>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 overflow-hidden">
            {copy.view === "selected" ? (
              <CopySelectedPanel
                totalCount={copy.totalSelectedCount}
                groups={copy.selectedGroups}
                rowCacheByProduct={copy.rowCacheByProduct}
                typeNameById={copy.typeNameById}
                isLoadingRows={copy.isLoadingSelectedRows}
                onRemoveItems={copy.removeItems}
                onClear={copy.clearSelection}
                onBack={() => copy.setView("browse")}
              />
            ) : (
              <>
                <CopySourceSidebar
                  candidates={copy.candidates}
                  targetProductTemplateId={productTemplateId}
                  sourceProductId={copy.sourceProductId}
                  selectedSourceProduct={copy.selectedSourceProduct}
                  onSelectSourceProduct={copy.onSelectSourceProduct}
                  pickedCountOfProduct={copy.pickedCountOfProduct}
                  isLoadingSourceTree={copy.isLoadingSourceTree}
                  allIds={copy.currentSourceTreeData.allIds}
                  unassignedIds={copy.currentSourceTreeData.unassignedIds}
                  nodes={copy.currentSourceTreeData.nodes}
                  activeTreeNode={copy.activeTreeNode}
                  onSelectTreeNode={copy.onSelectTreeNode}
                  treeSearch={copy.treeSearch}
                  onTreeSearchChange={copy.onTreeSearchChange}
                  pickedCountIn={copy.pickedCountIn}
                  onToggleIds={copy.toggleItems}
                />

                <CopyRequirementsTable
                  sourceProductId={copy.sourceProductId}
                  activeTreeNode={copy.activeTreeNode}
                  activeModulePath={copy.activeModulePath}
                  typeFilter={copy.typeFilter}
                  typeOptions={copy.activeTypeOptions}
                  totalInNode={
                    copy.activeTypeOptions.reduce((sum, opt) => sum + opt.count, 0) ||
                    copy.scopeSelectableIds.length
                  }
                  onTypeFilterChange={copy.onTypeFilterChange}
                  itemSearch={copy.itemSearch}
                  debouncedSearch={copy.debouncedSearch}
                  onItemSearchChange={copy.onItemSearchChange}
                  rows={copy.pageRows}
                  totalCount={copy.pageTotalCount}
                  isLoadingRows={copy.isLoadingRows}
                  cursor={copy.cursor}
                  perPage={copy.perPage}
                  onCursorChange={copy.setCursor}
                  onPerPageChange={copy.setPerPage}
                  scopeSelectableIds={copy.scopeSelectableIds}
                  isLoadingSearchIds={copy.isLoadingSearchIds}
                  sourceModulePathMap={copy.sourceModulePathMap}
                  typeNameById={copy.typeNameById}
                  isPicked={copy.isPicked}
                  pickedCountIn={copy.pickedCountIn}
                  onToggleItem={copy.toggleItem}
                  onToggleItems={copy.toggleItems}
                />
              </>
            )}

            {/* 右栏常驻 */}
            <CopyPlacementPanel
              targetModules={copy.normalizedTargetModules}
              placementMode={copy.placementMode}
              onPlacementModeChange={copy.setPlacementMode}
              selectedTargetModule={copy.selectedTargetModule}
              onSelectTargetModule={copy.setSelectedTargetModule}
              assigneeMode={copy.assigneeMode}
              assigneeId={copy.assigneeId}
              onChangeAssignee={(mode, id) => {
                copy.setAssigneeMode(mode);
                copy.setAssigneeId(id);
              }}
              autoPreview={copy.autoPreview}
              manualPreview={copy.manualPreview}
              totalSelectedCount={copy.totalSelectedCount}
              disabled={copy.isSubmitting}
            />
          </div>
        )}

        {/* Footer：纯文字按钮，无图标 */}
        <div className="flex h-[58px] shrink-0 items-center justify-between gap-4 border-t border-subtle bg-surface-1 px-[22px]">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {copy.error ? (
              <span className="min-w-0 truncate text-13 text-danger-primary">{copy.error}</span>
            ) : hasCandidates ? (
              <>
                <span className="shrink-0 text-13 whitespace-nowrap text-secondary">
                  {t("requirement_copy.selected_prefix")}
                  <span className="px-1 font-semibold text-accent-primary tabular-nums">
                    {copy.totalSelectedCount}
                  </span>
                  {t("requirement_copy.selected_suffix")}
                </span>
                {copy.totalSelectedCount > 0 && (
                  <>
                    <button
                      type="button"
                      className="shrink-0 text-13 font-medium whitespace-nowrap text-accent-primary hover:underline"
                      onClick={() => copy.setView((prev) => (prev === "selected" ? "browse" : "selected"))}
                      disabled={copy.isSubmitting}
                    >
                      {copy.view === "selected"
                        ? t("requirement_copy.continue_picking")
                        : t("requirement_copy.view_selected")}
                    </button>
                    <button
                      type="button"
                      className="shrink-0 text-13 whitespace-nowrap text-secondary transition-colors hover:text-primary"
                      onClick={copy.clearSelection}
                      disabled={copy.isSubmitting}
                    >
                      {t("requirement_copy.clear")}
                    </button>
                  </>
                )}
                {copy.isManualTargetMissing && (
                  <>
                    <span className="h-3.5 w-px shrink-0 bg-subtle" aria-hidden />
                    <span className="truncate text-12 text-danger-primary">
                      {t("requirement_copy.target_module_required_hint")}
                    </span>
                  </>
                )}
              </>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Button variant="secondary" size="xl" onClick={onClose} disabled={copy.isSubmitting}>
              {t("cancel")}
            </Button>
            {hasCandidates && (
              <Button
                variant="primary"
                size="xl"
                onClick={() => void copy.onSubmit()}
                loading={copy.isSubmitting}
                disabled={!copy.canSubmit}
              >
                {copy.totalSelectedCount > 0
                  ? t("requirement_copy.confirm_count", { count: copy.totalSelectedCount })
                  : t("requirement_copy.confirm")}
              </Button>
            )}
          </div>
        </div>
      </div>
    </ModalCore>
  );
};
