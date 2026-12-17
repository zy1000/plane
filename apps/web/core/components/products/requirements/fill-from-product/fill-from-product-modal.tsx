"use client";

import React, { useMemo } from "react";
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
  targetProductLabel: string;
  targetRequirementTypes: TRequirementTypeSchema[];
  defaultTargetTypeId?: string;
  onApplied?: (response: TRequirementFillApplyResponse) => void | Promise<void>;
};

const STEP_KEYS = ["requirement_fill.step_configure", "requirement_fill.step_preview"] as const;

export function RequirementFillFromProductModal({
  isOpen,
  onClose,
  workspaceSlug,
  productId,
  targetProductLabel,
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

  const matchPairText = useMemo(() => {
    const tName =
      fill.targetMatchKeyOptions.find((item) => item.id === fill.targetMatchKey)?.name ?? fill.targetMatchKey;
    const sName =
      fill.sourceMatchKeyOptions.find((item) => item.id === fill.sourceMatchKey)?.name ?? fill.sourceMatchKey;
    return `${tName} ← ${sName}`;
  }, [fill.sourceMatchKey, fill.sourceMatchKeyOptions, fill.targetMatchKey, fill.targetMatchKeyOptions]);

  const subformPairText = useMemo(() => {
    const parts: string[] = [];
    for (const tf of fill.targetSubforms) {
      const cfg = fill.subformConfigs[tf.formId];
      if (!cfg?.sourceFormId) continue;
      const anyChildSelected = tf.children.some(
        (c) => c.id !== cfg.targetKeyId && cfg.selectedChildren[c.id] && cfg.childMapping[c.id]
      );
      if (!anyChildSelected) continue;
      const sf = fill.sourceSubforms.find((item) => item.formId === cfg.sourceFormId);
      const tKeyName = tf.keyCandidates.find((k) => k.id === cfg.targetKeyId)?.name ?? "—";
      const sKeyName = sf?.keyCandidates.find((k) => k.id === cfg.sourceKeyId)?.name ?? "—";
      parts.push(`${tKeyName} ← ${sKeyName}`);
    }
    return parts.length ? parts.join("；") : null;
  }, [fill.sourceSubforms, fill.subformConfigs, fill.targetSubforms]);

  const sourceProductText = fill.selectedSourceProduct
    ? `${fill.selectedSourceProduct.identifier} ${fill.selectedSourceProduct.name}`
    : "—";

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
      className={fill.step === "configure" ? "sm:max-w-[900px]" : "sm:max-w-[1060px]"}
    >
      <div className="flex max-h-[90vh] flex-col">
        {/* 头部：标题 + 两步指示条 + 关闭图标（无副标题） */}
        <div className="flex shrink-0 items-center gap-3 border-b border-subtle px-6 py-4">
          <h2 className="shrink-0 text-16 font-semibold text-primary">{t("requirement_fill.modal_title")}</h2>
          <ol className="ml-8 flex w-[260px] min-w-0 items-center">
            {STEP_KEYS.map((key, index) => {
              const isActive = index === activeStep;
              const isDone = index < activeStep;
              return (
                <React.Fragment key={key}>
                  {index > 0 && <li aria-hidden className="mx-3 h-px min-w-4 flex-1 bg-layer-3" />}
                  <li
                    onClick={() => isDone && !fill.isApplying && fill.setStep("configure")}
                    className={`flex shrink-0 items-center gap-2 whitespace-nowrap text-13 ${
                      isActive
                        ? "font-semibold text-primary"
                        : isDone
                          ? "cursor-pointer text-secondary"
                          : "text-tertiary"
                    }`}
                    aria-current={isActive ? "step" : undefined}
                  >
                    <span
                      className={cn(
                        "grid size-[22px] place-items-center rounded-full text-12 font-semibold",
                        isActive
                          ? "bg-accent-primary text-on-color"
                          : isDone
                            ? "bg-accent-subtle text-accent-primary"
                            : "bg-layer-1 text-tertiary"
                      )}
                    >
                      {isDone ? <Check className="size-3" strokeWidth={3} /> : index + 1}
                    </span>
                    {t(key)}
                  </li>
                </React.Fragment>
              );
            })}
          </ol>
          <button
            type="button"
            className="ml-auto grid size-8 shrink-0 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
            onClick={onClose}
            aria-label={t("close")}
          >
            <X className="size-4" />
          </button>
        </div>

        {/* 主体 */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          {fill.step === "configure" ? (
            <RequirementFillStepConfigure
              isLoadingCandidates={fill.isLoadingCandidates}
              error={fill.error}
              targetProductLabel={targetProductLabel}
              targetRequirementTypes={targetRequirementTypes}
              candidateProducts={fill.candidateProducts}
              selectedSourceProduct={fill.selectedSourceProduct}
              sourceProductId={fill.sourceProductId}
              targetTypeId={fill.targetTypeId}
              sourceTypeId={fill.sourceTypeId}
              targetMatchKey={fill.targetMatchKey}
              sourceMatchKey={fill.sourceMatchKey}
              overwriteMode={fill.overwriteMode}
              extraSubformRows={fill.extraSubformRows}
              targetMatchKeyOptions={fill.targetMatchKeyOptions}
              sourceMatchKeyOptions={fill.sourceMatchKeyOptions}
              targetRootRows={fill.targetRootRows}
              sourceRootRows={fill.sourceRootRows}
              targetSubforms={fill.targetSubforms}
              sourceSubforms={fill.sourceSubforms}
              selectedRoots={fill.selectedRoots}
              rootMapping={fill.rootMapping}
              subformConfigs={fill.subformConfigs}
              attrSelectionCounts={fill.attrSelectionCounts}
              onSourceProductChange={fill.handleSourceProductChange}
              onTargetTypeChange={fill.handleTargetTypeChange}
              onSourceTypeChange={fill.handleSourceTypeChange}
              onTargetMatchKeyChange={fill.setTargetMatchKey}
              onSourceMatchKeyChange={fill.setSourceMatchKey}
              onOverwriteModeChange={fill.setOverwriteMode}
              onExtraSubformRowsChange={fill.setExtraSubformRows}
              onToggleRootAttr={fill.toggleRootAttr}
              onChangeRootMapping={fill.changeRootMapping}
              onUpdateSubformSourceForm={fill.updateSubformSourceForm}
              onUpdateSubformTargetKey={fill.updateSubformTargetKey}
              onUpdateSubformSourceKey={fill.updateSubformSourceKey}
              onToggleSubformChild={fill.toggleSubformChild}
              onToggleSubformAllChildren={fill.toggleSubformAllChildren}
              onChangeSubformChildMapping={fill.changeSubformChildMapping}
              onApplyAttrPreset={fill.applyAttrPreset}
            />
          ) : (
            <RequirementFillStepPreview
              error={fill.error}
              sourceProductText={sourceProductText}
              matchPairText={matchPairText}
              subformPairText={subformPairText}
              selectedAttrCount={fill.attrSelectionCounts.selected}
              overwriteMode={fill.overwriteMode}
              previewData={fill.previewData}
              previewTab={fill.previewTab}
              previewSearch={fill.previewSearch}
              filteredRows={fill.filteredPreviewRows}
              selectedRequirementIds={fill.selectedRequirementIds}
              expandedRequirementIds={fill.expandedRequirementIds}
              showUnmatchedSourceDetail={fill.showUnmatchedSourceDetail}
              onPreviewTabChange={fill.setPreviewTab}
              onPreviewSearchChange={fill.setPreviewSearch}
              onToggleSelectRequirement={fill.toggleSelectRequirement}
              onToggleSelectAllVisible={fill.toggleSelectAllVisible}
              onToggleExpandRequirement={fill.toggleExpandRequirement}
              onToggleUnmatchedSourceDetail={() => fill.setShowUnmatchedSourceDetail((prev) => !prev)}
            />
          )}
        </div>

        {/* 页脚（纯文字按钮，无图标） */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-subtle px-6 py-3.5">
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
            <span className="mr-1.5 text-13 text-secondary">
              已选 <strong className="font-semibold text-primary tabular-nums">{fill.selectedRequirementIds.length}</strong>{" "}
              条需求 · 填充{" "}
              <strong className="font-semibold text-primary tabular-nums">{fill.attrSelectionCounts.selected}</strong>{" "}
              项属性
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
              {t("requirement_fill.next_preview")}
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
