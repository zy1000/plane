import { useCallback, useEffect, useState } from "react";
import type {
  TRequirementClarificationExportFormat,
  TRequirementClarificationScope,
  TRequirementExcelImportResponse,
  TRequirementExcelValidation,
} from "@plane/types";
import { RequirementClarificationService } from "@/services/requirement-clarification.service";
import { getClarificationError } from "./use-requirement-clarifications";

const service = new RequirementClarificationService();

const triggerBlobDownload = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const useRequirementClarificationExcelExport = (
  workspaceSlug: string | undefined,
  scope: TRequirementClarificationScope | undefined
) => {
  const [isExporting, setIsExporting] = useState(false);
  const [isDownloadingTemplate, setIsDownloadingTemplate] = useState(false);

  const exportExcel = useCallback(
    async (format: TRequirementClarificationExportFormat = "standard") => {
      if (!workspaceSlug || !scope) return;
      setIsExporting(true);
      try {
        const { blob, filename } = await service.downloadExcel(workspaceSlug, scope, { format });
        triggerBlobDownload(blob, filename);
      } finally {
        setIsExporting(false);
      }
    },
    [workspaceSlug, scope]
  );

  const downloadTemplate = useCallback(async () => {
    if (!workspaceSlug || !scope) return;
    setIsDownloadingTemplate(true);
    try {
      const { blob, filename } = await service.downloadExcel(workspaceSlug, scope, { template: true });
      triggerBlobDownload(blob, filename);
    } finally {
      setIsDownloadingTemplate(false);
    }
  }, [workspaceSlug, scope]);

  return { isExporting, isDownloadingTemplate, exportExcel, downloadTemplate };
};

export const useRequirementClarificationExcelImport = ({
  isOpen,
  workspaceSlug,
  scope,
  onImported,
}: {
  isOpen: boolean;
  workspaceSlug: string | undefined;
  scope: TRequirementClarificationScope | undefined;
  onImported?: (response: TRequirementExcelImportResponse) => void | Promise<void>;
}) => {
  const [step, setStep] = useState<"upload" | "validate">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [validation, setValidation] = useState<TRequirementExcelValidation | null>(null);
  const [selectedRowKeys, setSelectedRowKeys] = useState<string[]>([]);
  const [isValidating, setIsValidating] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setStep("upload");
      setFile(null);
      setValidation(null);
      setSelectedRowKeys([]);
      setError(null);
    }
  }, [isOpen]);

  const pickFile = useCallback((nextFile: File | null) => {
    setFile(nextFile);
    setValidation(null);
    setSelectedRowKeys([]);
    setError(null);
  }, []);

  const validate = useCallback(async () => {
    if (!workspaceSlug || !scope || !file) return null;
    setIsValidating(true);
    setError(null);
    try {
      const result = await service.validateExcel(workspaceSlug, scope, file);
      setValidation(result);
      const actionableKeys = result.results
        .filter((row) => row.errors.length === 0 && (row.action === "create" || row.action === "update"))
        .map((row) => row.row_key);
      setSelectedRowKeys(actionableKeys);
      setStep("validate");
      return result;
    } catch (requestError) {
      setError(getClarificationError(requestError, "校验 Excel 文件失败"));
      return null;
    } finally {
      setIsValidating(false);
    }
  }, [workspaceSlug, scope, file]);

  const confirmImport = useCallback(async () => {
    if (!workspaceSlug || !scope || !file || selectedRowKeys.length === 0) return null;
    setIsImporting(true);
    setError(null);
    try {
      const response = await service.importExcel(workspaceSlug, scope, file, selectedRowKeys);
      await onImported?.(response);
      return response;
    } catch (requestError) {
      setError(getClarificationError(requestError, "导入失败，请稍后重试"));
      return null;
    } finally {
      setIsImporting(false);
    }
  }, [workspaceSlug, scope, file, selectedRowKeys, onImported]);

  return {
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
  };
};
