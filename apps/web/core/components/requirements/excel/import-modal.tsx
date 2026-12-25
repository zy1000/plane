"use client";

/**
 * 需求 Excel 导入弹窗（两步向导）：上传 → 校验预览（可勾选）→ 确认导入。
 *
 * 产品需求页与标准库条目页共用这一个弹窗，差别只是传进来的 `scope` / `entityId`。
 * 头部的三步指示里「完成」不会真的停留：导入成功即关窗 + toast。
 */

import React from "react";
import { message } from "antd";
import { ArrowRight, Check, X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { Button } from "@plane/propel/button";
import type { TRequirementExcelImportResponse, TRequirementExcelScope } from "@plane/types";
import { EModalPosition, EModalWidth, ModalCore, ModalFullscreenButton, useModalFullscreen } from "@plane/ui";
import { cn } from "@plane/utils";
import {
  getRequirementExcelErrorMessage,
  useRequirementExcelExport,
  useRequirementExcelImport,
} from "@/hooks/store/use-requirement-excel";
import { RequirementExcelStepUpload } from "./step-upload";
import { RequirementExcelStepValidate } from "./step-validate";

type TProps = {
  isOpen: boolean;
  onClose: () => void;
  workspaceSlug: string;
  scope: TRequirementExcelScope;
  entityId: string;
  /** 类型视图下的那一个需求类型；默认视图不传 */
  requirementTypeIds?: string[];
  onImported?: (response: TRequirementExcelImportResponse) => void | Promise<void>;
};

const STEP_KEYS = [
  "requirement_excel.modal.step_upload",
  "requirement_excel.modal.step_validate",
  "requirement_excel.modal.step_done",
] as const;

export function RequirementExcelImportModal({
  isOpen,
  onClose,
  workspaceSlug,
  scope,
  entityId,
  requirementTypeIds,
  onImported,
}: TProps) {
  const { t } = useTranslation();
  const { isDownloadingTemplate, downloadTemplate } = useRequirementExcelExport({
    workspaceSlug,
    scope,
    entityId,
    requirementTypeIds,
  });
  const {
    step,
    file,
    validation,
    selectedRowKeys,
    isValidating,
    isImporting,
    isExportingErrorReport,
    error,
    setStep,
    pickFile,
    setSelectedRowKeys,
    validate,
    confirmImport,
    exportErrorReport,
  } = useRequirementExcelImport({ isOpen, workspaceSlug, scope, entityId, onImported });

  const handleExportErrorReport = async () => {
    try {
      await exportErrorReport();
    } catch (requestError) {
      message.error(
        getRequirementExcelErrorMessage(requestError, t("requirement_excel.validate.export_error_report_failed"))
      );
    }
  };

  const footerStats = React.useMemo(() => {
    const rows = validation?.results ?? [];
    let create = 0;
    let update = 0;
    let skip = 0;
    let errorRows = 0;
    let unchanged = 0;
    for (const row of rows) {
      if (row.errors.length > 0) errorRows += 1;
      else if (row.action === "create") create += 1;
      else if (row.action === "update") update += 1;
      else if (row.action === "skip") skip += 1;
      else unchanged += 1;
    }
    return { create, update, skip, error: errorRows, unchanged };
  }, [validation]);

  const handleDownloadTemplate = async () => {
    try {
      await downloadTemplate();
    } catch (requestError: any) {
      message.error(requestError?.error ?? t("requirement_excel.template.failed"));
    }
  };

  const handleImport = async () => {
    const response = await confirmImport();
    if (!response) return;
    message.success(
      t("requirement_excel.toast.imported", {
        created: response.created_count,
        updated: response.updated_count,
      })
    );
    onClose();
  };

  const activeStep = step === "upload" ? 0 : 1;

  return (
    /* 不传 handleClose：点遮罩 / Esc 不关窗，选好的文件和校验结果不会因误触丢掉（与原先 maskClosable=false 一致） */
    <ModalCore
      isOpen={isOpen}
      position={EModalPosition.CENTER}
      width={EModalWidth.XXXXL}
      // 预览步含字段与子表单对比，宽度放宽一档
      className={step === "upload" ? "sm:max-w-[760px]" : "sm:max-w-[1040px]"}
    >
      <RequirementExcelImportBody
        step={step}
        activeStep={activeStep}
        scope={scope}
        file={file}
        validation={validation}
        selectedRowKeys={selectedRowKeys}
        isDownloadingTemplate={isDownloadingTemplate}
        isValidating={isValidating}
        isImporting={isImporting}
        isExportingErrorReport={isExportingErrorReport}
        error={error}
        footerStats={footerStats}
        onClose={onClose}
        onDownloadTemplate={() => void handleDownloadTemplate()}
        onPickFile={pickFile}
        onSelectionChange={setSelectedRowKeys}
        onExportErrorReport={() => void handleExportErrorReport()}
        onBack={() => setStep("upload")}
        onValidate={() => void validate()}
        onImport={() => void handleImport()}
      />
    </ModalCore>
  );
}

type TBodyProps = {
  step: "upload" | "validate";
  activeStep: number;
  scope: TRequirementExcelScope;
  file: File | null;
  validation: ReturnType<typeof useRequirementExcelImport>["validation"];
  selectedRowKeys: string[];
  isDownloadingTemplate: boolean;
  isValidating: boolean;
  isImporting: boolean;
  isExportingErrorReport: boolean;
  error: string | null;
  footerStats: { create: number; update: number; skip: number; error: number; unchanged: number };
  onClose: () => void;
  onDownloadTemplate: () => void;
  onPickFile: (file: File | null) => void;
  onSelectionChange: (keys: string[]) => void;
  onExportErrorReport: () => void;
  onBack: () => void;
  onValidate: () => void;
  onImport: () => void;
};

function RequirementExcelImportBody({
  step,
  activeStep,
  scope,
  file,
  validation,
  selectedRowKeys,
  isDownloadingTemplate,
  isValidating,
  isImporting,
  isExportingErrorReport,
  error,
  footerStats,
  onClose,
  onDownloadTemplate,
  onPickFile,
  onSelectionChange,
  onExportErrorReport,
  onBack,
  onValidate,
  onImport,
}: TBodyProps) {
  const { t } = useTranslation();
  const isFullScreen = useModalFullscreen()?.isFullScreen ?? false;

  return (
    <div className={cn("flex min-h-0 flex-col", isFullScreen ? "h-full" : "max-h-[90vh]")}>
      <div className="flex shrink-0 items-center gap-3 border-b border-subtle px-6 py-4">
        <h2 className="shrink-0 text-16 font-semibold text-primary">{t("requirement_excel.modal.title")}</h2>
        <ol className="ml-10 flex w-[360px] min-w-0 items-center">
          {STEP_KEYS.map((key, index) => {
            const isActive = index === activeStep;
            const isDone = index < activeStep;
            return (
              <React.Fragment key={key}>
                {index > 0 && <li aria-hidden className="mx-3 h-px min-w-4 flex-1 bg-layer-3" />}
                <li
                  className={`flex shrink-0 items-center gap-2 text-13 whitespace-nowrap ${
                    isActive ? "font-semibold text-primary" : "text-tertiary"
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
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <ModalFullscreenButton
            enterLabel={t("requirement_excel.modal.fullscreen")}
            exitLabel={t("requirement_excel.modal.exit_fullscreen")}
          />
          <button
            type="button"
            className="grid size-8 shrink-0 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary"
            onClick={onClose}
            aria-label={t("close")}
          >
            <X className="size-4" />
          </button>
        </div>
      </div>

      <div
        className={cn(
          "min-h-0 flex-1 px-6 py-5",
          isFullScreen && step === "validate" ? "flex flex-col overflow-hidden" : "overflow-y-auto"
        )}
      >
        {step === "upload" ? (
          <div className={cn(isFullScreen && "mx-auto w-full max-w-[960px]")}>
            <RequirementExcelStepUpload
              file={file}
              isDownloadingTemplate={isDownloadingTemplate}
              onDownloadTemplate={onDownloadTemplate}
              onPickFile={onPickFile}
              error={error}
              scope={scope}
            />
          </div>
        ) : (
          <RequirementExcelStepValidate
            validation={validation}
            selectedRowKeys={selectedRowKeys}
            onSelectionChange={onSelectionChange}
            error={error}
            onExportErrorReport={onExportErrorReport}
            isExportingErrorReport={isExportingErrorReport}
            fullHeight={isFullScreen}
          />
        )}
      </div>

      <div className="flex shrink-0 items-center justify-between gap-4 border-t border-subtle px-6 py-3.5">
        <div className="flex min-w-0 items-center gap-4">
          {step === "validate" && (
            <>
              <Button variant="secondary" size="xl" onClick={onBack} disabled={isImporting}>
                {t("requirement_excel.modal.back")}
              </Button>
              {validation && (
                <div className="hidden items-center gap-1.5 whitespace-nowrap text-12 text-tertiary tabular-nums sm:flex">
                  <span>
                    {t("requirement_excel.validate.action_create")} {footerStats.create}
                  </span>
                  <span className="text-placeholder" aria-hidden>
                    ·
                  </span>
                  <span>
                    {t("requirement_excel.validate.action_update")} {footerStats.update}
                  </span>
                  <span className="text-placeholder" aria-hidden>
                    ·
                  </span>
                  <span>
                    {t("requirement_excel.validate.action_skip")} {footerStats.skip}
                  </span>
                  <span className="text-placeholder" aria-hidden>
                    ·
                  </span>
                  <span className={footerStats.error > 0 ? "font-semibold text-danger-secondary" : undefined}>
                    {t("requirement_excel.validate.action_error")} {footerStats.error}
                  </span>
                  <span className="text-placeholder" aria-hidden>
                    ·
                  </span>
                  <span>
                    {t("requirement_excel.validate.action_unchanged")} {footerStats.unchanged}
                  </span>
                </div>
              )}
            </>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button variant="secondary" size="xl" onClick={onClose}>
            {t("cancel")}
          </Button>
          {step === "upload" ? (
            <Button
              variant="primary"
              size="xl"
              disabled={!file}
              loading={isValidating}
              onClick={onValidate}
              appendIcon={<ArrowRight />}
            >
              {t("requirement_excel.modal.next_validate")}
            </Button>
          ) : (
            <Button
              variant="primary"
              size="xl"
              disabled={selectedRowKeys.length === 0}
              loading={isImporting}
              onClick={onImport}
            >
              {selectedRowKeys.length > 0
                ? t("requirement_excel.modal.confirm_with_count", { count: selectedRowKeys.length })
                : t("requirement_excel.modal.confirm")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
