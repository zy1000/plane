import * as React from "react";
import { PlanService as PlanApiService } from "@/services/qa/plan.service";

export type PendingFile = {
  id: string;
  file: File;
  name: string;
  description: string;
  localPreviewUrl?: string;
};

export type UploadAllResult = {
  successCount: number;
  failedCount: number;
};

const createPreviewUrl = (file: File): string | undefined =>
  file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined;

/**
 * 管理测试执行页底部"上传附件"的暂存文件：
 * 选择/拖入的文件先暂存在浏览器（支持提前修改文件名与描述），仅在提交结果成功后再调用 uploadAll
 * 把文件真正上传并绑定到本次执行记录。
 */
export function usePendingExecutionFiles() {
  const planService = React.useMemo(() => new PlanApiService(), []);
  const [pendingFiles, setPendingFiles] = React.useState<PendingFile[]>([]);
  const filesRef = React.useRef<PendingFile[]>([]);
  filesRef.current = pendingFiles;

  React.useEffect(
    () => () => {
      filesRef.current.forEach((pf) => {
        if (pf.localPreviewUrl) URL.revokeObjectURL(pf.localPreviewUrl);
      });
    },
    []
  );

  const add = React.useCallback((file: File) => {
    setPendingFiles((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${file.name}-${Math.random().toString(36).slice(2)}`,
        file,
        name: file.name,
        description: "",
        localPreviewUrl: createPreviewUrl(file),
      },
    ]);
  }, []);

  const updateMeta = React.useCallback((id: string, patch: { name: string; description: string }) => {
    setPendingFiles((prev) =>
      prev.map((pf) => (pf.id === id ? { ...pf, name: patch.name, description: patch.description } : pf))
    );
  }, []);

  const remove = React.useCallback((id: string) => {
    setPendingFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target?.localPreviewUrl) URL.revokeObjectURL(target.localPreviewUrl);
      return prev.filter((f) => f.id !== id);
    });
  }, []);

  const clear = React.useCallback(() => {
    setPendingFiles((prev) => {
      prev.forEach((f) => {
        if (f.localPreviewUrl) URL.revokeObjectURL(f.localPreviewUrl);
      });
      return [];
    });
  }, []);

  const uploadAll = React.useCallback(
    async (slug: string, recordId: string, files: PendingFile[]): Promise<UploadAllResult> => {
      const results = await Promise.allSettled(
        files.map((pf) =>
          planService.uploadExecutionFile(slug, recordId, pf.file, undefined, {
            name: pf.name,
            description: pf.description,
          })
        )
      );
      const failedCount = results.filter((r) => r.status === "rejected").length;
      return { successCount: results.length - failedCount, failedCount };
    },
    [planService]
  );

  return { pendingFiles, add, updateMeta, remove, clear, uploadAll };
}
