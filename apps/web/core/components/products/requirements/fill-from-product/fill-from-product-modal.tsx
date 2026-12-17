"use client";

import React from "react";
import { Check, X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TRequirementTypeSchema } from "@plane/types";
import { EModalPosition, EModalWidth, ModalCore } from "@plane/ui";
import { cn } from "@plane/utils";
import { useRequirementFill } from "@/hooks/store/use-requirement-fill";
import type { TRequirementFillApplyResponse } from "@/services/requirement-fill.service";
import { RequirementFillStepConfigure } from "./step-configure";
import { RequirementFillStepPreview } from "./step-preview";

type TProps = {
  isOpen: boolean;
  onClose: () => void;
  workspaceSlug: string;
  productId: string;
  targetRequirementTypes: TRequirementTypeSchema[];
  defaultTargetTypeId?: string;
  onApplied?: (response: TRequirementFillApplyResponse) => void | Promise<void>;
};

const STEP_LABELS = ["选择填充项", "确认预览"] as const;

export function RequirementFillFromProductModal({
  isOpen,
  onClose,
  workspaceSlug,
  productId,
  targetRequirementTypes,
  defaultTargetTypeId,
  onApplied,
}: TProps) {
  const { t } = useTranslation();

  const fill = useRequirementFill({
    isOpen,
    workspaceSlug,
    productId,
    targetRequirementTypes,
    defaultTargetTypeId,
    onApplied,
  });

  const activeStep = fill.step === "configure" ? 0 : 1;

  const handleConfirm = async () => {
    const res = await fill.confirmApply();
    if (!res) return;
    setToast({
      type: TOAST_TYPE.SUCCESS,
      title: t("success"),
      message: t("requirement_fill.toast_applied", { count: res.updated_count }),
    });
    onClose();
  };

  return (
    <ModalCore
      isOpen={isOpen}
      position={EModalPosition.CENTER}
      width={EModalWidth.XXXXL}
      className={fill.step === "configure" ? "sm:max-w-[640px]" : "sm:max-w-[760px]"}
    >
      <div className="flex max-h-[90vh] flex-col">
        {/* 头部：标题 + 两步指示条 + 关闭图标（无副标题） */}
        <div className="flex shrink-0 items-center gap-3 border-b border-subtle px-5.5 py-3.5">
          <h2 className="shrink-0 text-16 font-semibold text-primary">{t("requirement_fill.modal_title")}</h2>
          <ol className="ml-6 flex items-center gap-2.5">
            {STEP_LABELS.map((label, index) => {
              const isActive = index === activeStep;
              const isDone = index < activeStep;
              return (
                <React.Fragment key={label}>
                  {index > 0 && <li aria-hidden className="h-px w-7 bg-layer-3" />}
                  <li
                    onClick={() => isDone && !fill.isApplying && fill.setStep("configure")}
                    className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap text-13 ${
                      isActive
                        ? "font-semibold text-primary"
                        : isDone
                          ? "cursor-pointer text-secondary hover:text-primary"
                          : "text-tertiary"
                    }`}
                    aria-current={isActive ? "step" : undefined}
                  >
                    <span
                      className={cn(
                        "grid size-[21px] place-items-center rounded-full text-12 font-semibold",
                        isActive
                          ? "bg-accent-primary text-on-color"
                          : isDone
                            ? "bg-accent-subtle text-accent-primary"
                            : "bg-layer-1 text-tertiary"
                      )}
                    >
                      {isDone ? <Check className="size-3" strokeWidth={3} /> : index + 1}
                    </span>
                    {label}
                  </li>
                </React.Fragment>
              );
            })}
          </ol>
          <button
            type="button"
            className="ml-auto grid size-7.5 shrink-0 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
            onClick={onClose}
            aria-label={t("close")}
          >
            <X className="size-4" />
          </button>
        </div>

        {/* 主体 */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5.5 py-4.5">
          {fill.step === "configure" ? (
            <RequirementFillStepConfigure
              isLoadingCandidates={fill.isLoadingCandidates}
              hasAnyCandidateProducts={fill.hasAnyCandidateProducts}
              error={fill.error}
              targetRequirementTypes={targetRequirementTypes}
              availableProducts={fill.availableProducts}
              selectedSourceProduct={fill.selectedSourceProduct}
              sourceProductId={fill.sourceProductId}
              targetTypeId={fill.targetTypeId}
              matchKey={fill.matchKey}
              overwriteMode={fill.overwriteMode}
              matchKeyOptions={fill.matchKeyOptions}
              targetRootRows={fill.targetRootRows}
              targetSubforms={fill.targetSubforms}
              selectedRoots={fill.selectedRoots}
              rootMapping={fill.rootMapping}
              subformConfigs={fill.subformConfigs}
              attrSelectionCounts={fill.attrSelectionCounts}
              onSourceProductChange={fill.handleSourceProductChange}
              onTargetTypeChange={fill.handleTargetTypeChange}
              onMatchKeyChange={fill.setMatchKey}
              onOverwriteModeChange={fill.setOverwriteMode}
              onToggleRootAttr={fill.toggleRootAttr}
              onToggleAllRoots={fill.toggleAllRoots}
              onUpdateSubformKey={fill.updateSubformKey}
              onToggleSubformChild={fill.toggleSubformChild}
              onToggleSubformAllChildren={fill.toggleSubformAllChildren}
              onSetAllFields={fill.setAllFields}
            />
          ) : (
            <RequirementFillStepPreview
              error={fill.error}
              previewCounts={fill.previewCounts}
              previewTab={fill.previewTab}
              previewSearch={fill.previewSearch}
              filteredRows={fill.filteredPreviewRows}
              selectedRequirementIds={fill.selectedRequirementIds}
              expandedRequirementIds={fill.expandedRequirementIds}
              onPreviewTabChange={fill.setPreviewTab}
              onPreviewSearchChange={fill.setPreviewSearch}
              onToggleSelectRequirement={fill.toggleSelectRequirement}
              onToggleSelectAllVisible={fill.toggleSelectAllVisible}
              onToggleExpandRequirement={fill.toggleExpandRequirement}
            />
          )}
        </div>

        {/* 页脚（纯文字按钮，无图标） */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-subtle px-5.5 py-3.5">
          {fill.step === "preview" && (
            <Button
              variant="secondary"
              size="xl"
              className="mr-auto"
              onClick={() => fill.setStep("configure")}
              disabled={fill.isApplying}
            >
              {t("requirement_fill.back")}
            </Button>
          )}
          {fill.step === "preview" && (
            <span className="mr-1.5 text-13 text-secondary tabular-nums">
              已选 <strong className="font-semibold text-primary">{fill.selectedRequirementIds.length}</strong> 条需求
            </span>
          )}
          <Button variant="secondary" size="xl" onClick={onClose} disabled={fill.isApplying}>
            {t("cancel")}
          </Button>
          {fill.step === "configure" ? (
            <Button
              variant="primary"
              size="xl"
              disabled={!fill.canProceedToPreview}
              loading={fill.isPreviewing}
              onClick={() => void fill.requestPreview()}
            >
              下一步
            </Button>
          ) : (
            <Button
              variant="primary"
              size="xl"
              disabled={fill.selectedRequirementIds.length === 0}
              loading={fill.isApplying}
              onClick={() => void handleConfirm()}
            >
              {t("requirement_fill.confirm_with_count", { count: fill.selectedRequirementIds.length })}
            </Button>
          )}
        </div>
      </div>
    </ModalCore>
  );
}
