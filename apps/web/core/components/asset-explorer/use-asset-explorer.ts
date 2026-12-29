import { useCallback, useEffect, useMemo, useState } from "react";
import { message } from "antd";
import { PROJECT_ERROR_MESSAGES, isProjectPermissionError } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { canDownloadFile, getDownloadErrorMessage } from "@/helpers/network-zone.helper";
import { useFileUploadProgress } from "@/hooks/use-file-upload-progress";
import type {
  TAssetFileVersion,
  TAssetExplorerFile,
  TAssetFolder,
  TFolderStatsResponse,
  TFolderTreeNode,
} from "@/services/asset-explorer.service";
import { AssetExplorerService } from "@/services/asset-explorer.service";
import { isImageSupported } from "@/utils/onlyoffice";
import type { TAssetExplorerProps, TExplorerRow, TMoveConflictItem, TTransferSelection } from "./types";
import { collectDisabledMoveTargets, findFolderNode } from "./utils/tree";

type TUseAssetExplorer = TAssetExplorerProps;

const rowAssetId = (row: TExplorerRow): string | null => (row.kind === "file" ? row.file.id : null);
const rowFolderId = (row: TExplorerRow): number | null => (row.kind === "folder" ? row.folder.id : null);

export const useAssetExplorer = (props: TUseAssetExplorer) => {
  const { workspaceSlug, projectId, onEdit, onPreview } = props;
  const { t } = useTranslation();
  const service = useMemo(() => new AssetExplorerService(), []);
  const isPermissionDenied = useCallback((error: any) => {
    if (isProjectPermissionError(error)) return true;
    // 403 但带了后端自己的 error 文案（如大网 / 小网隔离的「不能下载小网上传的文件」）不算权限错误，照文案显示
    if (Number(error?.status) === 403) return !String(error?.error ?? "").trim();
    const msg = String(error?.detail ?? error?.message ?? "").trim();
    if (!msg) return false;
    return (
      msg === "您没有所需的项目权限。" ||
      msg === "You don't have the required permissions." ||
      msg === "You don't have the required workspace permissions."
    );
  }, []);
  const handleActionError = useCallback(
    (error: any, fallback: string) => {
      if (isPermissionDenied(error)) {
        setToast({ type: TOAST_TYPE.ERROR, title: t(PROJECT_ERROR_MESSAGES.permissionError.i18n_title) });
        return;
      }
      message.error(error?.error || error?.detail || error?.message || fallback);
    },
    [isPermissionDenied, t]
  );

  const [rootFolder, setRootFolder] = useState<TAssetFolder | null>(null);
  const [currentFolder, setCurrentFolder] = useState<TAssetFolder | null>(null);
  const [folderTree, setFolderTree] = useState<TFolderTreeNode | null>(null);
  const [folderTreeLoading, setFolderTreeLoading] = useState(false);
  const [folders, setFolders] = useState<TAssetFolder[]>([]);
  const [files, setFiles] = useState<TAssetExplorerFile[]>([]);
  const [breadcrumbs, setBreadcrumbs] = useState<TAssetFolder[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const { uploadStatuses, trackUpload } = useFileUploadProgress();
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [keyword, setKeyword] = useState("");

  const [selectedAssetIds, setSelectedAssetIds] = useState<Set<string>>(() => new Set());
  const [selectedFolderIds, setSelectedFolderIds] = useState<Set<number>>(() => new Set());

  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [createFolderParentId, setCreateFolderParentId] = useState<number | null>(null);
  const [renameFolderOpen, setRenameFolderOpen] = useState(false);
  const [renamingFolder, setRenamingFolder] = useState<TAssetFolder | null>(null);
  const [renameFileOpen, setRenameFileOpen] = useState(false);
  const [renamingFile, setRenamingFile] = useState<TAssetExplorerFile | null>(null);
  const [renameFileSaving, setRenameFileSaving] = useState(false);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState<"copy" | "move">("copy");
  const [pickerSelection, setPickerSelection] = useState<TTransferSelection | null>(null);

  const [moveConflicts, setMoveConflicts] = useState<TMoveConflictItem[]>([]);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [pendingConflict, setPendingConflict] = useState<{
    mode: "copy" | "move";
    targetFolderId: number;
    selection: TTransferSelection;
  } | null>(null);

  const [folderStats, setFolderStats] = useState<TFolderStatsResponse | null>(null);
  const [folderStatsLoading, setFolderStatsLoading] = useState(false);
  const [assetVersions, setAssetVersions] = useState<TAssetFileVersion[]>([]);
  const [assetVersionsLoading, setAssetVersionsLoading] = useState(false);

  const rows = useMemo<TExplorerRow[]>(
    () => [
      ...folders.map((folder) => ({ key: `folder-${folder.id}`, kind: "folder" as const, folder })),
      ...files.map((file) => ({ key: `file-${file.id}`, kind: "file" as const, file })),
    ],
    [folders, files]
  );

  const selectedCount = selectedAssetIds.size + selectedFolderIds.size;
  const selectedAssetIdsArray = useMemo(() => Array.from(selectedAssetIds), [selectedAssetIds]);
  const selectedFolderIdsArray = useMemo(() => Array.from(selectedFolderIds), [selectedFolderIds]);
  /**
   * 大网 / 小网隔离：选中的全是不能下载的小网文件（且没选文件夹）时，批量下载按钮置灰并给出原因；
   * 混着能下载的照常打包，后端会跳过受限的并在响应头里报数。
   */
  const batchDownloadBlockedReason = useMemo(() => {
    if (selectedFolderIds.size > 0 || selectedAssetIds.size === 0) return undefined;
    const selectedFiles = files.filter((file) => selectedAssetIds.has(file.id));
    if (selectedFiles.length === 0 || selectedFiles.some(canDownloadFile)) return undefined;
    return t("network_zone.download_denied");
  }, [files, selectedAssetIds, selectedFolderIds, t]);

  const clearSelection = useCallback(() => {
    setSelectedAssetIds(new Set());
    setSelectedFolderIds(new Set());
  }, []);

  const isRowSelected = useCallback(
    (row: TExplorerRow) => {
      if (row.kind === "file") return selectedAssetIds.has(row.file.id);
      return selectedFolderIds.has(row.folder.id);
    },
    [selectedAssetIds, selectedFolderIds]
  );

  const toggleRow = useCallback((row: TExplorerRow) => {
    if (row.kind === "file") {
      const id = row.file.id;
      setSelectedAssetIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    } else {
      const id = row.folder.id;
      setSelectedFolderIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    }
  }, []);

  const toggleAllRows = useCallback((allRows: TExplorerRow[]) => {
    const allAssetIds = allRows.map(rowAssetId).filter((v): v is string => !!v);
    const allFolderIds = allRows.map(rowFolderId).filter((v): v is number => v !== null);
    setSelectedAssetIds((prev) => {
      const allSelected = allAssetIds.every((id) => prev.has(id));
      return allSelected ? new Set() : new Set(allAssetIds);
    });
    setSelectedFolderIds((prev) => {
      const allSelected = allFolderIds.every((id) => prev.has(id));
      return allSelected ? new Set() : new Set(allFolderIds);
    });
  }, []);

  const loadFolderTree = useCallback(async () => {
    if (!workspaceSlug || !projectId) return;
    setFolderTreeLoading(true);
    try {
      const res = await service.getFolderTree(workspaceSlug, projectId);
      setFolderTree(res?.tree ?? null);
    } catch {
      // 左侧目录树加载失败时不阻断主列表
    } finally {
      setFolderTreeLoading(false);
    }
  }, [projectId, service, workspaceSlug]);

  const loadBreadcrumb = useCallback(
    async (folderId: number) => {
      try {
        const res = await service.getBreadcrumb(workspaceSlug, projectId, folderId);
        setBreadcrumbs(Array.isArray(res?.breadcrumbs) ? res.breadcrumbs : []);
      } catch {
        setBreadcrumbs([]);
      }
    },
    [projectId, service, workspaceSlug]
  );

  /**
   * Folder summary stats (recursive size + direct/recursive counts).
   * Fired async after the folder list resolves so the table stays snappy.
   */
  const loadFolderStats = useCallback(
    async (folderId: number) => {
      if (!workspaceSlug || !projectId || !folderId) return;
      setFolderStatsLoading(true);
      try {
        const stats = await service.getFolderStats(workspaceSlug, projectId, folderId);
        setFolderStats(stats ?? null);
      } catch {
        setFolderStats(null);
      } finally {
        setFolderStatsLoading(false);
      }
    },
    [projectId, service, workspaceSlug]
  );

  const loadFolder = useCallback(
    async ({
      folderId,
      page,
      size,
    }: {
      folderId: number;
      page: number;
      size: number;
    }) => {
      if (!workspaceSlug || !projectId) return;
      setLoading(true);
      try {
        const res = await service.listFolder(workspaceSlug, projectId, {
          folder_id: folderId,
          page,
          page_size: size,
        });
        setCurrentFolder(res?.current_folder ?? null);
        setFolders(Array.isArray(res?.folders) ? res.folders : []);
        setFiles(Array.isArray(res?.files?.data) ? res.files.data : []);
        setTotal(Number(res?.files?.count ?? 0));
        setCurrentPage(page);
        setPageSize(size);
        clearSelection();
        if (res?.current_folder?.id) {
          await loadBreadcrumb(res.current_folder.id);
          void loadFolderStats(res.current_folder.id);
        }
      } catch (error: any) {
        message.error(error?.detail || error?.error || error?.message || "加载文件列表失败");
      } finally {
        setLoading(false);
      }
    },
    [clearSelection, loadBreadcrumb, loadFolderStats, projectId, service, workspaceSlug]
  );

  /**
   * 走 `/explorer/search/` 递归搜索：搜索作用域取自 `folderId`（当前所在目录），
   * 后端把命中的文件夹和文件合并成一个分页列表，每项带 `path` 字段。
   * 这里把合并结果按 kind 拆回 folders/files 以复用现有的表格渲染逻辑，
   * 顺序保持后端返回顺序（后端是“文件夹在前、文件在后”）。
   */
  const loadSearch = useCallback(
    async ({
      folderId,
      page,
      size,
      keyword: searchKeyword,
    }: {
      folderId: number;
      page: number;
      size: number;
      keyword: string;
    }) => {
      if (!workspaceSlug || !projectId) return;
      setLoading(true);
      try {
        const res = await service.searchFilestore(workspaceSlug, projectId, {
          folder_id: folderId,
          name__icontains: searchKeyword,
          page,
          page_size: size,
        });
        const results = Array.isArray(res?.results) ? res.results : [];
        const folderItems: TAssetFolder[] = [];
        const fileItems: TAssetExplorerFile[] = [];
        for (const item of results) {
          if (item.kind === "folder") {
            const { kind: _kind, ...folder } = item;
            folderItems.push(folder);
          } else {
            const { kind: _kind, ...file } = item;
            fileItems.push(file);
          }
        }
        setFolders(folderItems);
        setFiles(fileItems);
        setTotal(Number(res?.count ?? 0));
        setCurrentPage(page);
        setPageSize(size);
        clearSelection();
      } catch (error: any) {
        message.error(error?.detail || error?.error || error?.message || "搜索失败");
      } finally {
        setLoading(false);
      }
    },
    [clearSelection, projectId, service, workspaceSlug]
  );

  const initialize = useCallback(async () => {
    if (!workspaceSlug || !projectId) return;
    setLoading(true);
    try {
      const rootRes = await service.ensureRoot(workspaceSlug, projectId);
      const root = rootRes?.root_folder ?? null;
      if (!root?.id) {
        message.error("初始化文件目录失败");
        return;
      }
      setRootFolder(root);
      void loadFolderTree();
      await loadFolder({ folderId: root.id, page: 1, size: pageSize });
    } catch (error: any) {
      message.error(error?.detail || error?.error || error?.message || "初始化文件目录失败");
    } finally {
      setLoading(false);
    }
  }, [loadFolder, loadFolderTree, pageSize, projectId, service, workspaceSlug]);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  const refresh = useCallback(async () => {
    const folderId = currentFolder?.id ?? rootFolder?.id;
    if (!folderId) return;
    void loadFolderTree();
    const trimmed = keyword.trim();
    if (trimmed) {
      await loadSearch({ folderId, page: currentPage, size: pageSize, keyword: trimmed });
    } else {
      await loadFolder({ folderId, page: currentPage, size: pageSize });
    }
  }, [currentFolder?.id, currentPage, keyword, loadFolder, loadFolderTree, loadSearch, pageSize, rootFolder?.id]);

  /**
   * 点击文件夹进入下一层时主动清掉搜索词，避免新目录里残留旧搜索状态。
   */
  const navigateFolder = useCallback(
    async (folderId: number) => {
      setKeyword("");
      await loadFolder({ folderId, page: 1, size: pageSize });
    },
    [loadFolder, pageSize]
  );

  const onUploadFiles = useCallback(
    async (uploadFiles: File[]) => {
      if (!currentFolder?.id || uploadFiles.length === 0) return;
      setUploading(true);
      try {
        for (const file of uploadFiles) {
          await trackUpload(file, (onProgress) =>
            service.uploadAsset(workspaceSlug, projectId, currentFolder.id, file, onProgress)
          );
        }
        message.success(uploadFiles.length > 1 ? `已上传 ${uploadFiles.length} 个文件` : "上传成功");
        await refresh();
      } catch (error: any) {
        message.error(error?.detail || error?.error || error?.message || "上传失败");
      } finally {
        setUploading(false);
      }
    },
    [currentFolder?.id, projectId, refresh, service, trackUpload, workspaceSlug]
  );

  const openCreateFolderModal = useCallback(
    (parentFolderId?: number) => {
      setCreateFolderParentId(parentFolderId ?? currentFolder?.id ?? rootFolder?.id ?? null);
      setCreateFolderOpen(true);
    },
    [currentFolder?.id, rootFolder?.id]
  );

  const onCreateFolder = useCallback(
    async (name: string) => {
      const targetParentId = createFolderParentId ?? currentFolder?.id ?? rootFolder?.id;
      if (!targetParentId) return;
      await service.createFolder(workspaceSlug, projectId, targetParentId, name);
      setCreateFolderOpen(false);
      setCreateFolderParentId(null);
      await refresh();
    },
    [createFolderParentId, currentFolder?.id, projectId, refresh, rootFolder?.id, service, workspaceSlug]
  );

  const onRenameFolder = useCallback(
    async (name: string) => {
      if (!renamingFolder?.id) return;
      await service.renameFolder(workspaceSlug, projectId, renamingFolder.id, name);
      setRenameFolderOpen(false);
      setRenamingFolder(null);
      await refresh();
    },
    [projectId, refresh, renamingFolder, service, workspaceSlug]
  );

  const onRenameAsset = useCallback(
    async (file: TAssetExplorerFile, name: string): Promise<TAssetExplorerFile | null> => {
      if (!file?.id) return null;
      setRenameFileSaving(true);
      try {
        const res = await service.renameAsset(workspaceSlug, projectId, file.id, name);
        const updated = res?.asset ?? null;
        if (updated) {
          setFiles((prev) => prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)));
        }
        message.success("文件已重命名");
        return updated;
      } catch (error: any) {
        const errorText = String(error?.error || error?.detail || error?.message || "").toLowerCase();
        if (Number(error?.status) === 409 || errorText.includes("already exists")) {
          message.error("该目录下已存在同名文件");
        } else {
          handleActionError(error, "重命名文件失败");
        }
        throw error;
      } finally {
        setRenameFileSaving(false);
      }
    },
    [handleActionError, projectId, service, workspaceSlug]
  );

  const onDeleteFiles = useCallback(
    async (assetIds: string[]): Promise<boolean> => {
      if (!assetIds.length) return false;
      try {
        await service.batchDelete(workspaceSlug, projectId, assetIds);
        await refresh();
        return true;
      } catch (error: any) {
        handleActionError(error, "删除失败");
        return false;
      }
    },
    [handleActionError, projectId, refresh, service, workspaceSlug]
  );

  const loadAssetVersions = useCallback(
    async (assetId: string) => {
      if (!workspaceSlug || !projectId || !assetId) return;
      setAssetVersionsLoading(true);
      try {
        const res = await service.listAssetVersions(workspaceSlug, projectId, assetId);
        setAssetVersions(Array.isArray(res?.versions) ? res.versions : []);
      } catch (error: any) {
        handleActionError(error, "加载版本列表失败");
        setAssetVersions([]);
      } finally {
        setAssetVersionsLoading(false);
      }
    },
    [handleActionError, projectId, service, workspaceSlug]
  );

  const clearAssetVersions = useCallback(() => {
    setAssetVersions([]);
    setAssetVersionsLoading(false);
  }, []);

  const onDownloadAssetVersion = useCallback(
    async (file: TAssetExplorerFile, version: TAssetFileVersion) => {
      if (!canDownloadFile(version)) {
        setToast({ type: TOAST_TYPE.ERROR, title: t("network_zone.download_denied") });
        return;
      }
      try {
        const url = await service.getAssetVersionPresignedURL(
          workspaceSlug,
          projectId,
          file.id,
          version.version_id,
          "attachment"
        );
        if (url) window.open(url, "_blank", "noopener,noreferrer");
      } catch (error: any) {
        handleActionError(error, "下载历史版本失败");
      }
    },
    [handleActionError, projectId, service, t, workspaceSlug]
  );

  const onRenameAssetVersion = useCallback(
    async (file: TAssetExplorerFile, version: TAssetFileVersion, alias: string) => {
      try {
        const res = await service.renameAssetVersion(workspaceSlug, projectId, file.id, version.version_id, alias);
        const updated = res?.version;
        if (updated) {
          setAssetVersions((prev) => prev.map((item) => (item.version_id === updated.version_id ? updated : item)));
          if (updated.is_current) {
            const customAlias = updated.is_custom_alias ? (updated.alias || "").trim() || null : null;
            setFiles((prev) =>
              prev.map((item) => {
                if (item.id !== file.id) return item;
                const seq = updated.version_number ?? item.version_number ?? 1;
                return {
                  ...item,
                  version_number: seq,
                  current_version_alias: customAlias,
                  current_version_label: updated.display_version || customAlias || `V${seq}`,
                };
              })
            );
          }
        }
        message.success("版本名称已更新");
      } catch (error: any) {
        handleActionError(error, "更新版本名称失败");
      }
    },
    [handleActionError, projectId, service, workspaceSlug]
  );

  const onUploadAssetVersion = useCallback(
    async (file: TAssetExplorerFile, replacement: File) => {
      try {
        setUploading(true);
        await trackUpload(replacement, (onProgress) =>
          service.uploadAssetVersion(workspaceSlug, projectId, file.id, replacement, undefined, onProgress)
        );
        message.success("新版本上传成功");
        await loadAssetVersions(file.id);
        await refresh();
      } catch (error: any) {
        handleActionError(error, "上传新版本失败");
      } finally {
        setUploading(false);
      }
    },
    [handleActionError, loadAssetVersions, projectId, refresh, service, trackUpload, workspaceSlug]
  );

  const onRestoreAssetVersion = useCallback(
    async (file: TAssetExplorerFile, version: TAssetFileVersion) => {
      try {
        await service.restoreAssetVersion(workspaceSlug, projectId, file.id, version.version_id);
        message.success("版本已回退");
        await loadAssetVersions(file.id);
        await refresh();
      } catch (error: any) {
        handleActionError(error, "版本回退失败");
      }
    },
    [handleActionError, loadAssetVersions, projectId, refresh, service, workspaceSlug]
  );

  const onDeleteFolder = useCallback(
    async (folderId: number): Promise<boolean> => {
      try {
        const deletedSubtree = collectDisabledMoveTargets(folderTree, [folderId]);
        const deletedNode = findFolderNode(folderTree, folderId);
        await service.deleteFolder(workspaceSlug, projectId, folderId);
        if (currentFolder?.id && deletedSubtree.has(currentFolder.id)) {
          const fallbackId = deletedNode?.parent_id ?? rootFolder?.id;
          if (fallbackId) {
            setKeyword("");
            void loadFolderTree();
            await loadFolder({ folderId: fallbackId, page: 1, size: pageSize });
            return true;
          }
        }
        await refresh();
        return true;
      } catch (error: any) {
        handleActionError(error, "删除失败");
        return false;
      }
    },
    [currentFolder?.id, folderTree, handleActionError, loadFolder, loadFolderTree, pageSize, projectId, refresh, rootFolder?.id, service, workspaceSlug]
  );

  const onDownloadFile = useCallback(
    async (asset: TAssetExplorerFile) => {
      if (!asset?.id) return;
      if (!canDownloadFile(asset)) {
        setToast({ type: TOAST_TYPE.ERROR, title: t("network_zone.download_denied") });
        return;
      }
      try {
        const url = await service.getAssetPresignedURL(workspaceSlug, projectId, asset.id, "attachment");
        if (!url) {
          message.error("下载失败");
          return;
        }
        window.open(url, "_blank", "noopener,noreferrer");
      } catch (error: any) {
        if (isPermissionDenied(error)) {
          setToast({ type: TOAST_TYPE.ERROR, title: t(PROJECT_ERROR_MESSAGES.permissionError.i18n_title) });
          return;
        }
        message.error(getDownloadErrorMessage(error, "下载失败"));
      }
    },
    [isPermissionDenied, projectId, service, t, workspaceSlug]
  );

  const onBatchDownload = useCallback(async () => {
    if (selectedCount === 0) return;
    if (batchDownloadBlockedReason) {
      setToast({ type: TOAST_TYPE.ERROR, title: batchDownloadBlockedReason });
      return;
    }
    try {
      const { blob, filename, skipped } = await service.downloadBatch(workspaceSlug, projectId, {
        assetIds: selectedAssetIdsArray,
        folderIds: selectedFolderIdsArray,
      });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename || "filestore-assets.zip";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      // 打包时被跳过的小网文件要告诉用户，不然压缩包里少了文件没人知道
      if (skipped > 0) {
        setToast({ type: TOAST_TYPE.WARNING, title: t("network_zone.skipped_files", { count: skipped }) });
      }
    } catch (error: any) {
      if (isPermissionDenied(error)) {
        setToast({ type: TOAST_TYPE.ERROR, title: t(PROJECT_ERROR_MESSAGES.permissionError.i18n_title) });
        return;
      }
      message.error(getDownloadErrorMessage(error, "下载失败"));
    }
  }, [
    batchDownloadBlockedReason,
    isPermissionDenied,
    projectId,
    selectedAssetIdsArray,
    selectedCount,
    selectedFolderIdsArray,
    service,
    t,
    workspaceSlug,
  ]);

  const onBatchDelete = useCallback(async (): Promise<boolean> => {
    try {
      if (selectedFolderIdsArray.length) {
        for (const folderId of selectedFolderIdsArray) {
          await service.deleteFolder(workspaceSlug, projectId, folderId);
        }
      }
      if (selectedAssetIdsArray.length) {
        await service.batchDelete(workspaceSlug, projectId, selectedAssetIdsArray);
      }
      await refresh();
      return true;
    } catch (error: any) {
      handleActionError(error, "删除失败");
      return false;
    }
  }, [handleActionError, projectId, refresh, selectedAssetIdsArray, selectedFolderIdsArray, service, workspaceSlug]);

  const buildDefaultTransferSelection = useCallback((): TTransferSelection => {
    const folderIds = selectedFolderIdsArray;
    const assetIds = selectedAssetIdsArray;
    const parentIds = new Set<number>();
    for (const fid of folderIds) {
      const pid = folders.find((f) => f.id === fid)?.parent_id ?? findFolderNode(folderTree, fid)?.parent_id;
      if (typeof pid === "number") parentIds.add(pid);
    }
    for (const aid of assetIds) {
      const pid = files.find((f) => f.id === aid)?.parent_folder_id;
      if (typeof pid === "number") parentIds.add(pid);
    }
    let label: string | undefined;
    if (folderIds.length === 1 && assetIds.length === 0) {
      label = folders.find((f) => f.id === folderIds[0])?.name ?? findFolderNode(folderTree, folderIds[0])?.name;
    } else if (folderIds.length === 0 && assetIds.length === 1) {
      const f = files.find((x) => x.id === assetIds[0]);
      label = f?.name || f?.filename;
    }
    return {
      folderIds,
      assetIds,
      label,
      currentParentId: parentIds.size === 1 ? Array.from(parentIds)[0] : null,
    };
  }, [files, folderTree, folders, selectedAssetIdsArray, selectedFolderIdsArray]);

  const openPickerFor = useCallback(
    (mode: "copy" | "move", customSelection?: TTransferSelection) => {
      const selection = customSelection ?? buildDefaultTransferSelection();
      if (!selection.assetIds.length && !selection.folderIds.length) {
        message.info("请先选择文件或文件夹");
        return;
      }
      setPickerSelection(selection);
      setPickerMode(mode);
      setPickerOpen(true);
    },
    [buildDefaultTransferSelection]
  );

  const executeTransfer = useCallback(
    async (
      mode: "copy" | "move",
      targetFolderId: number,
      selection: TTransferSelection,
      onConflict: "cancel" | "rename" | "overwrite" = "cancel"
    ) => {
      if (!selection.assetIds.length && !selection.folderIds.length) {
        setPickerOpen(false);
        return;
      }
      if (mode === "move" && selection.folderIds.length) {
        const disabled = collectDisabledMoveTargets(folderTree, selection.folderIds);
        if (disabled.has(targetFolderId)) {
          message.warning("不能将文件夹移动到自身或其子目录下");
          return;
        }
      }
      try {
        if (mode === "copy") {
          const copyConflictMode: "rename" | "cancel" = onConflict === "cancel" ? "cancel" : "rename";
          const copyRes = await service.batchCopy(
            workspaceSlug,
            projectId,
            { assetIds: selection.assetIds, folderIds: selection.folderIds },
            targetFolderId,
            copyConflictMode
          );
          if (copyRes?.conflicts?.length) {
            setMoveConflicts(copyRes.conflicts);
            setPendingConflict({ mode, targetFolderId, selection });
            setConflictOpen(true);
            setPickerOpen(false);
            return;
          }
          message.success(onConflict === "rename" ? "已自动重命名并完成复制" : "复制成功");
        } else {
          const moveRes = await service.batchMove(
            workspaceSlug,
            projectId,
            { assetIds: selection.assetIds, folderIds: selection.folderIds },
            targetFolderId,
            onConflict
          );
          if (moveRes?.conflicts?.length) {
            setMoveConflicts(moveRes.conflicts);
            setPendingConflict({ mode, targetFolderId, selection });
            setConflictOpen(true);
            setPickerOpen(false);
            return;
          }
          message.success(
            onConflict === "overwrite"
              ? "已覆盖同名文件并完成移动"
              : onConflict === "rename"
                ? "已自动重命名并完成移动"
                : "移动成功"
          );
        }

        setPickerOpen(false);
        setPickerSelection(null);
        setConflictOpen(false);
        setPendingConflict(null);
        setMoveConflicts([]);
        clearSelection();
        await refresh();
      } catch (error: any) {
        if (Number(error?.status) === 409 && Array.isArray(error?.conflicts) && error.conflicts.length > 0) {
          setMoveConflicts(error.conflicts);
          setPendingConflict({ mode, targetFolderId, selection });
          setConflictOpen(true);
          setPickerOpen(false);
          return;
        }
        handleActionError(error, `${mode === "copy" ? "复制" : "移动"}失败`);
      }
    },
    [clearSelection, folderTree, handleActionError, projectId, refresh, service, workspaceSlug]
  );

  const submitPicker = useCallback(
    async (targetFolderId: number) => {
      if (!pickerSelection) {
        setPickerOpen(false);
        return;
      }
      await executeTransfer(pickerMode, targetFolderId, pickerSelection, "cancel");
    },
    [executeTransfer, pickerMode, pickerSelection]
  );

  const moveItemsDirectly = useCallback(
    async (targetFolderId: number, selection: TTransferSelection) => {
      await executeTransfer("move", targetFolderId, selection, "cancel");
    },
    [executeTransfer]
  );

  const resolveMoveConflict = useCallback(
    async (strategy: "overwrite" | "rename") => {
      if (!pendingConflict) {
        setConflictOpen(false);
        return;
      }
      await executeTransfer(
        pendingConflict.mode,
        pendingConflict.targetFolderId,
        pendingConflict.selection,
        strategy
      );
    },
    [executeTransfer, pendingConflict]
  );

  const onOpenRow = useCallback(
    async (row: TExplorerRow) => {
      if (row.kind === "folder") {
        await navigateFolder(row.folder.id);
        return;
      }
      // 大网 / 小网隔离：小网上传的非图片文件不能在线打开（OnlyOffice / xmind），图片照常
      if (!canDownloadFile(row.file) && !isImageSupported(row.file.name || row.file.filename)) {
        setToast({ type: TOAST_TYPE.ERROR, title: t("network_zone.view_denied") });
        return;
      }
      if (onEdit) {
        await onEdit(row.file);
        return;
      }
      if (onPreview) {
        await onPreview(row.file);
      }
    },
    [navigateFolder, onEdit, onPreview, t]
  );

  return {
    service,
    rootFolder,
    currentFolder,
    folderTree,
    folderTreeLoading,
    loadFolderTree,
    rows,
    folders,
    files,
    breadcrumbs,
    folderStats,
    folderStatsLoading,
    assetVersions,
    assetVersionsLoading,
    loading,
    uploading,
    uploadStatuses,
    selectedAssetIds,
    selectedFolderIds,
    selectedAssetIdsArray,
    selectedFolderIdsArray,
    selectedCount,
    batchDownloadBlockedReason,
    currentPage,
    pageSize,
    total,
    keyword,
    setKeyword,
    createFolderOpen,
    setCreateFolderOpen,
    createFolderParentId,
    setCreateFolderParentId,
    openCreateFolderModal,
    renameFolderOpen,
    setRenameFolderOpen,
    renamingFolder,
    setRenamingFolder,
    renameFileOpen,
    setRenameFileOpen,
    renamingFile,
    setRenamingFile,
    renameFileSaving,
    pickerOpen,
    setPickerOpen,
    pickerMode,
    pickerSelection,
    conflictOpen,
    setConflictOpen,
    conflictMode: pendingConflict?.mode ?? "move",
    moveConflicts,
    isRowSelected,
    toggleRow,
    toggleAllRows,
    onUploadFiles,
    onCreateFolder,
    onRenameFolder,
    onRenameAsset,
    onDeleteFiles,
    loadAssetVersions,
    clearAssetVersions,
    onDownloadAssetVersion,
    onRenameAssetVersion,
    onUploadAssetVersion,
    onRestoreAssetVersion,
    onDeleteFolder,
    onDownloadFile,
    onBatchDownload,
    onBatchDelete,
    openPickerFor,
    submitPicker,
    moveItemsDirectly,
    resolveMoveConflict,
    onOpenRow,
    navigateFolder,
    refresh,
    loadFolder,
    loadSearch,
    initialize,
    setCurrentPage,
    setPageSize,
    clearSelection,
  };
};
