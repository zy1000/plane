import { ArrowRight, Check, X } from "lucide-react";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TRequirementClarificationScope, TRequirementExcelImportResponse } from "@plane/types";
import { EModalPosition, EModalWidth, ModalCore, ModalFullscreenButton, useModalFullscreen } from "@plane/ui";
import { cn } from "@plane/utils";
import { RequirementExcelStepUpload } from "@/components/requirements/excel/step-upload";
import { RequirementExcelStepValidate } from "@/components/requirements/excel/step-validate";
import {
  useRequirementClarificationExcelExport,
  useRequirementClarificationExcelImport,
} from "@/hooks/store/use-requirement-clarification-excel";
import { getClarificationError } from "@/hooks/store/use-requirement-clarifications";

const STEPS = ["上传文件", "校验预览", "完成"] as const;

const CLARIFICATION_IMPORT_RULES: { label: string; body: string }[] = [
  { label: "ID 编号", body: "留空视为新增（系统自动分配 RQYYMM001）；填写已有编号则按编号修改该条记录。兼容中英文表头及简道云样表表头。" },
  { label: "富文本保图", body: "Original Requirement 原始需求（可留空）、Question 问题、Reply 回复按编号修改时，若纯文本与库内一致，将原样保留富文本格式与内嵌图片。" },
  { label: "Page / Section", body: "支持导入导出 Page / Section 页数/段落列，兼容简道云 Tracking List 样表直接导入。" },
  { label: "Status 状态", body: "支持填写 Open / Pending / Closed（兼容 Close 及中文 待处理 / 待确认 / 已关闭）；改为 Closed 且关闭日期为空时自动填当天。" },
  { label: "人员与字典", body: "Open By 提出人支持多人（以「、」或「,」分隔），Assigned to 负责人单选，均按姓名或邮箱匹配；Product 产品匹配产品类别数据字典。" },
  { label: "关联需求", body: "填写研发需求或客户需求编号（如 KF01A008-12、UR2612003），多项用「、」分隔。" },
];

export function ClarificationExcelImportModal({
  isOpen,
  onClose,
  workspaceSlug,
  scope,
  onImported,
}: {
  isOpen: boolean;
  onClose: () => void;
  workspaceSlug: string;
  scope: TRequirementClarificationScope;
  onImported?: (response: TRequirementExcelImportResponse) => void | Promise<void>;
}) {
  const { isDownloadingTemplate, downloadTemplate } = useRequirementClarificationExcelExport(workspaceSlug, scope);
  const {
    step,
    file,
    validation,
    selectedRowKeys,
    isValidating,
    isImporting,
    error,
    setStep,
    pickFile,
    setSelectedRowKeys,
    validate,
    confirmImport,
  } = useRequirementClarificationExcelImport({ isOpen, workspaceSlug, scope, onImported });

  const handleDownloadTemplate = async () => {
    try {
      await downloadTemplate();
    } catch (err) {
      setToast({ type: TOAST_TYPE.ERROR, title: "下载模板失败", message: getClarificationError(err) });
    }
  };

  const handleConfirm = async () => {
    const res = await confirmImport();
    if (!res) return;
    setToast({
      type: TOAST_TYPE.SUCCESS,
      title: `导入完成：新增 ${res.created_count} 条，更新 ${res.updated_count} 条`,
    });
    onClose();
  };

  const activeStep = step === "upload" ? 0 : 1;

  return (
    <ModalCore
      isOpen={isOpen}
      handleClose={() => !isValidating && !isImporting && onClose()}
      position={EModalPosition.CENTER}
      width={EModalWidth.XXXXL}
      className="rounded-2xl sm:max-w-[58rem]"
    >
      <ClarificationExcelImportBody
        step={step}
        activeStep={activeStep}
        file={file}
        validation={validation}
        selectedRowKeys={selectedRowKeys}
        isDownloadingTemplate={isDownloadingTemplate}
        isValidating={isValidating}
        isImporting={isImporting}
        error={error}
        onClose={onClose}
        onDownloadTemplate={() => void handleDownloadTemplate()}
        onPickFile={pickFile}
        onSelectionChange={setSelectedRowKeys}
        onBack={() => setStep("upload")}
        onValidate={() => void validate()}
        onConfirm={() => void handleConfirm()}
      />
    </ModalCore>
  );
}

function ClarificationExcelImportBody({
  step,
  activeStep,
  file,
  validation,
  selectedRowKeys,
  isDownloadingTemplate,
  isValidating,
  isImporting,
  error,
  onClose,
  onDownloadTemplate,
  onPickFile,
  onSelectionChange,
  onBack,
  onValidate,
  onConfirm,
}: {
  step: "upload" | "validate";
  activeStep: number;
  file: File | null;
  validation: ReturnType<typeof useRequirementClarificationExcelImport>["validation"];
  selectedRowKeys: string[];
  isDownloadingTemplate: boolean;
  isValidating: boolean;
  isImporting: boolean;
  error: string | null;
  onClose: () => void;
  onDownloadTemplate: () => void;
  onPickFile: (file: File | null) => void;
  onSelectionChange: (keys: string[]) => void;
  onBack: () => void;
  onValidate: () => void;
  onConfirm: () => void;
}) {
  const isFullScreen = useModalFullscreen()?.isFullScreen ?? false;

  return (
    <div className={cn("flex min-h-0 flex-col overflow-hidden", isFullScreen ? "h-full" : "max-h-[85vh]")}>
      <div className="flex h-13 shrink-0 items-center justify-between border-b border-subtle px-5">
        <h2 className="text-16 font-semibold text-primary">导入需求澄清</h2>
        <div className="flex items-center gap-1">
          <ModalFullscreenButton />
          <button
            type="button"
            disabled={isValidating || isImporting}
            onClick={onClose}
            aria-label="关闭"
            className="grid size-8 place-items-center rounded-md text-tertiary hover:bg-layer-2 hover:text-primary"
          >
            <X className="size-4" />
          </button>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-3 border-b border-subtle bg-layer-1 px-5 py-3 text-13">
        {STEPS.map((label, idx) => {
          const done = idx < activeStep;
          const active = idx === activeStep;
          return (
            <div key={label} className="flex items-center gap-2">
              {idx > 0 && <ArrowRight className="size-3.5 text-placeholder" />}
              <span
                className={cn(
                  "grid size-5 place-items-center rounded-full border text-11 font-semibold",
                  done && "border-success-primary bg-success-subtle text-success-primary",
                  active && "border-accent-primary bg-accent-primary text-on-color",
                  !done && !active && "border-strong bg-surface-1 text-tertiary"
                )}
              >
                {done ? <Check className="size-3" /> : idx + 1}
              </span>
              <span className={cn(active ? "font-semibold text-primary" : "text-tertiary")}>{label}</span>
            </div>
          );
        })}
      </div>

      <div
        className={cn(
          "min-h-0 flex-1 px-5 py-4",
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
              rules={CLARIFICATION_IMPORT_RULES}
            />
          </div>
        ) : (
          <RequirementExcelStepValidate
            validation={validation}
            selectedRowKeys={selectedRowKeys}
            onSelectionChange={onSelectionChange}
            error={error}
            fullHeight={isFullScreen}
          />
        )}
      </div>

      <div className="flex h-14 shrink-0 items-center justify-end gap-2 border-t border-subtle px-5">
        {step === "validate" && (
          <Button variant="secondary" size="xl" disabled={isImporting} onClick={onBack}>
            上一步
          </Button>
        )}
        <Button variant="secondary" size="xl" disabled={isValidating || isImporting} onClick={onClose}>
          取消
        </Button>
        {step === "upload" ? (
          <Button variant="primary" size="xl" disabled={!file} loading={isValidating} onClick={onValidate}>
            下一步：校验数据
          </Button>
        ) : (
          <Button
            variant="primary"
            size="xl"
            disabled={selectedRowKeys.length === 0}
            loading={isImporting}
            onClick={onConfirm}
          >
            确认导入 ({selectedRowKeys.length} 条)
          </Button>
        )}
      </div>
    </div>
  );
}
