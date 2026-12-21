import { useCallback, useEffect } from "react";
import type { TRequirementClarificationScope } from "@plane/types";
import type { TRiskFormAttachments } from "@/components/risks/form/use-risk-form-attachments";
import { useRiskUploadQueue } from "@/components/risks/attachments/use-risk-upload-queue";
import { RequirementClarificationService } from "@/services/requirement-clarification.service";

const service = new RequirementClarificationService();

export const useClarificationFormAttachments = ({
  workspaceSlug,
  scope,
  isOpen,
}: {
  workspaceSlug: string;
  scope: TRequirementClarificationScope;
  isOpen: boolean;
}): TRiskFormAttachments => {
  const { items, add, remove, clear, getItems, run } = useRiskUploadQueue();

  useEffect(() => {
    if (isOpen) clear();
  }, [isOpen, clear]);

  const addFiles = useCallback((files: File[]) => void add(files, "pending"), [add]);

  const uploadPending = useCallback(
    (clarificationId: string) =>
      run(
        getItems().filter((item) => item.status === "pending"),
        (file, onProgress) => service.uploadAttachment(workspaceSlug, scope, clarificationId, file, onProgress)
      ),
    [getItems, run, scope, workspaceSlug]
  );

  return {
    items,
    attachments: [],
    addFiles,
    removePending: remove,
    uploadPending,
    deleteAttachment: async () => undefined,
    downloadAttachment: async () => undefined,
    pendingCount: items.filter((item) => item.status === "pending").length,
    isUploading: items.some((item) => item.status === "queued" || item.status === "uploading"),
    settledCount: items.filter((item) => item.status === "done" || item.status === "failed").length,
  };
};
