"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { canDownloadFile } from "@/helpers/network-zone.helper";
import { useAttachmentBatchDownload } from "@/hooks/use-attachment-batch-download";
import { useFileUploadProgress } from "@/hooks/use-file-upload-progress";
import { CycleService } from "@/services/cycle.service";

export type TCycleFile = {
  id: string;
  name: string;
  description?: string;
  size: number;
  type?: string;
  created_at: string;
  updated_at?: string;
  created_by_id?: string | null;
  created_by_name?: string;
  /** 大网 / 小网隔离：后端明确给 false 才禁止下载 */
  can_download?: boolean;
};

type TUseCycleFilesProps = {
  workspaceSlug: string;
  projectId: string;
  cycleId: string;
};

const CYCLE_FILES_FETCH_PAGE_SIZE = 100;

export const useCycleFiles = ({ workspaceSlug, projectId, cycleId }: TUseCycleFilesProps) => {
  const { t } = useTranslation();
  const cycleService = useMemo(() => new CycleService(), []);
  const { uploadStatuses, trackUpload } = useFileUploadProgress();
  const [files, setFiles] = useState<TCycleFile[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesUploading, setFilesUploading] = useState(false);
  const [filesTotal, setFilesTotal] = useState(0);
  const [filesDownloadingId, setFilesDownloadingId] = useState<string | null>(null);
  const [filesDeletingId, setFilesDeletingId] = useState<string | null>(null);
  const [filesError, setFilesError] = useState<string | null>(null);

  const fetchFiles = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!workspaceSlug || !projectId || !cycleId) return;
      const silent = Boolean(options?.silent);
      try {
        if (!silent) setFilesLoading(true);
        setFilesError(null);
        const aggregated: TCycleFile[] = [];
        let total = 0;
        let page = 1;

        for (;;) {
          const response = await cycleService.getCycleFileList(workspaceSlug, projectId, cycleId, {
            page,
            page_size: CYCLE_FILES_FETCH_PAGE_SIZE,
          });
          const list = Array.isArray(response?.data) ? response.data : [];
          total = Number(response?.count ?? total);
          for (const file of list as any[]) {
            aggregated.push({
              id: file.id,
              name: file.name,
              description: file.description ?? "",
              size: Number(file.size ?? 0),
              type: file.type ?? "",
              created_at: file.created_at,
              updated_at: file.updated_at ?? file.created_at,
              created_by_id: file.created_by_id ?? null,
              created_by_name: file.created_by_name ?? "",
              can_download: file.can_download,
            });
          }
          if (list.length === 0 || list.length < CYCLE_FILES_FETCH_PAGE_SIZE || aggregated.length >= total) break;
          page += 1;
        }

        setFiles(aggregated);
        setFilesTotal(total);
      } catch (error: any) {
        if (!silent) setFilesError(error?.error || error?.detail || "获取迭代文件失败");
      } finally {
        if (!silent) setFilesLoading(false);
      }
    },
    [cycleId, cycleService, projectId, workspaceSlug]
  );

  useEffect(() => {
    void fetchFiles();
  }, [fetchFiles]);

  const uploadFile = useCallback(
    async (selectedFile: File, onProgress?: (percent: number) => void) => {
      if (!selectedFile || !workspaceSlug || !projectId || !cycleId) return;

      try {
        setFilesUploading(true);
        if (onProgress) {
          // 由面板接管批量队列时只负责单文件直传，整批结束后经 onUploadBatchComplete 统一静默刷新
          await cycleService.uploadCycleFile(workspaceSlug, projectId, cycleId, selectedFile, (event) => {
            if (event.total) onProgress(Math.round((event.loaded / event.total) * 100));
          });
          setFilesError(null);
          return;
        }
        await trackUpload(selectedFile, (progressHandler) =>
          cycleService.uploadCycleFile(workspaceSlug, projectId, cycleId, selectedFile, progressHandler)
        );
        await fetchFiles({ silent: true });
        setFilesError(null);
      } catch (error: any) {
        setFilesError(error?.error || error?.detail || "上传文件失败");
        if (onProgress) throw error;
      } finally {
        setFilesUploading(false);
      }
    },
    [cycleId, cycleService, fetchFiles, projectId, trackUpload, workspaceSlug]
  );

  const refreshFilesSilent = useCallback(() => fetchFiles({ silent: true }), [fetchFiles]);

  const updateFileMetadata = useCallback(
    async (fileId: string, patch: { name: string; description: string }) => {
      if (!workspaceSlug || !projectId) return;
      const updated = await cycleService.updateCycleFileMetadata(workspaceSlug, projectId, fileId, patch);
      setFiles((prev) =>
        prev.map((file) =>
          file.id === fileId
            ? {
                ...file,
                name: updated?.name ?? patch.name,
                description: updated?.description ?? patch.description,
                updated_at: updated?.updated_at ?? file.updated_at,
              }
            : file
        )
      );
    },
    [cycleService, projectId, workspaceSlug]
  );

  const getFileDownloadUrl = useCallback(
    async (fileId: string): Promise<string | null> => {
      if (!workspaceSlug || !projectId) return null;
      return cycleService.downloadCycleFile(workspaceSlug, projectId, fileId);
    },
    [cycleService, projectId, workspaceSlug]
  );

  const downloadFile = useCallback(
    async (fileId: string) => {
      if (!workspaceSlug || !projectId) return;
      const target = files.find((file) => file.id === fileId);
      if (target && !canDownloadFile(target)) return;
      try {
        setFilesDownloadingId(fileId);
        const url = await cycleService.downloadCycleFile(workspaceSlug, projectId, fileId);
        window.open(url, "_blank", "noopener,noreferrer");
      } catch (error: any) {
        setFilesError(error?.error || error?.detail || "下载文件失败");
      } finally {
        setFilesDownloadingId(null);
      }
    },
    [cycleService, files, projectId, workspaceSlug]
  );

  const fetchFilesZip = useCallback(
    (fileIds: string[]) => cycleService.batchDownloadCycleFiles(workspaceSlug, projectId, cycleId, fileIds),
    [cycleId, cycleService, projectId, workspaceSlug]
  );

  const { isBatchDownloading: filesBatchDownloading, batchDownload: batchDownloadFiles } = useAttachmentBatchDownload({
    filename: "cycle-attachments.zip",
    fetchZip: fetchFilesZip,
    onError: setFilesError,
    onSkipped: (count) => setToast({ type: TOAST_TYPE.WARNING, title: t("network_zone.skipped_files", { count }) }),
  });

  const deleteFile = useCallback(
    async (fileId: string) => {
      if (!workspaceSlug || !projectId) return;
      try {
        setFilesDeletingId(fileId);
        await cycleService.deleteCycleFile(workspaceSlug, projectId, fileId);
        await fetchFiles({ silent: true });
      } catch (error: any) {
        setFilesError(error?.error || error?.detail || "删除文件失败");
        throw error;
      } finally {
        setFilesDeletingId(null);
      }
    },
    [cycleService, fetchFiles, projectId, workspaceSlug]
  );

  return {
    files,
    filesLoading,
    filesUploading,
    uploadStatuses,
    filesTotal,
    filesDownloadingId,
    filesDeletingId,
    filesBatchDownloading,
    filesError,
    fetchFiles,
    refreshFilesSilent,
    uploadFile,
    updateFileMetadata,
    getFileDownloadUrl,
    downloadFile,
    batchDownloadFiles,
    deleteFile,
  };
};
