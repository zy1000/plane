import { useCallback, useEffect } from "react";
import type { TRiskFormAttachments } from "@/components/risks/form/use-risk-form-attachments";
import { useRiskUploadQueue } from "@/components/risks/attachments/use-risk-upload-queue";
import { CustomerRequirementService } from "@/services/customer-requirement.service";

const service = new CustomerRequirementService();

/**
 * 新建弹窗的附件：需求还没 id，选的文件先留在浏览器，需求建好后 `uploadPending(id)` 逐个传上去；
 * 取消弹窗什么也不留。形状与风险弹窗的附件状态一致，附件区组件（RiskFormAttachments）直接共用。
 */
export const useCustomerRequirementFormAttachments = ({
  workspaceSlug,
  projectId,
  isOpen,
}: {
  workspaceSlug: string;
  projectId: string;
  isOpen: boolean;
}): TRiskFormAttachments => {
  const { items, add, remove, clear, getItems, run } = useRiskUploadQueue();

  // 每次打开清空上次没提交的暂存
  useEffect(() => {
    if (isOpen) clear();
  }, [isOpen, clear]);

  const addFiles = useCallback((files: File[]) => void add(files, "pending"), [add]);

  /** 需求建好后把暂存的文件逐个传上去，返回失败的文件名 */
  const uploadPending = useCallback(
    (requirementId: string) =>
      run(
        getItems().filter((item) => item.status === "pending"),
        (file, onProgress) => service.uploadFile(workspaceSlug, projectId, requirementId, file, onProgress)
      ),
    [getItems, run, workspaceSlug, projectId]
  );

  return {
    items,
    // 新建时没有已上传的附件；删除 / 下载只在详情里有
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
