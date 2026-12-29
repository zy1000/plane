import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal, message } from "antd";
import { copyUrlToClipboard } from "@plane/utils";
import { FileUploadProgressList } from "@/components/common/file-upload-progress-item";
import { PaginationBar } from "@/components/common/pagination-bar";
import { filestorePreviewPath } from "@/components/filestore/filestore-preview-link";
import { FILESTORE_TREE_OPEN_STORAGE_KEY } from "@/components/qa/module-tree/module-tree-resizer";
import { getValueFromLocalStorage, setValueIntoLocalStorage } from "@/hooks/use-local-storage";
import type { TAssetExplorerFile, TAssetFolder } from "@/services/asset-explorer.service";
import { BreadcrumbBar } from "./components/breadcrumb-bar";
import { BucketHeader } from "./components/bucket-header";
import { ConflictModal } from "./components/conflict-modal";
import { CreateFolderModal } from "./components/create-folder-modal";
import { DetailsPanel } from "./components/details-panel";
import { useFilestoreDisplayProperties } from "./components/display-dropdown";
import { DropOverlay } from "./components/drop-overlay";
import { EmptyState } from "./components/empty-state";
import { FolderPickerModal } from "./components/folder-picker-modal";
import { FolderTable } from "./components/folder-table";
import { FolderTreeSidebar } from "./components/folder-tree-sidebar";
import { RenameModal } from "./components/rename-modal";
import { SelectionBar } from "./components/selection-bar";
import { Toolbar } from "./components/toolbar";
import { useAssetExplorer } from "./use-asset-explorer";
import type { TAssetExplorerProps, TDragTransferPayload } from "./types";
import { collectDisabledMoveTargets, findFolderNode, getFolderDisplayName } from "./utils/tree";

export const AssetExplorer = (props: TAssetExplorerProps) => {
  const explorer = useAssetExplorer(props);
  const display = useFilestoreDisplayProperties(props.workspaceSlug);
  const { onEdit, onPreview } = props;

  const fileInputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const dragCounter = useRef(0);
  const dragTransferRef = useRef<TDragTransferPayload | null>(null);
  const loadAssetVersionsRef = useRef(explorer.loadAssetVersions);
  const clearAssetVersionsRef = useRef(explorer.clearAssetVersions);
  const versionRefreshSignalRef = useRef(props.versionRefreshSignal);
  const [dragActive, setDragActive] = useState(false);
  const [activeFile, setActiveFile] = useState<TAssetExplorerFile | null>(null);
  const [treeOpen, setTreeOpen] = useState<boolean>(() =>
    Boolean(getValueFromLocalStorage(FILESTORE_TREE_OPEN_STORAGE_KEY, false))
  );

  useEffect(() => {
    loadAssetVersionsRef.current = explorer.loadAssetVersions;
    clearAssetVersionsRef.current = explorer.clearAssetVersions;
  }, [explorer.clearAssetVersions, explorer.loadAssetVersions]);

  useEffect(() => {
    if (!activeFile) return;
    const latest = explorer.files.find((f) => f.id === activeFile.id);
    if (!latest) setActiveFile(null);
    else if (latest !== activeFile) setActiveFile(latest);
  }, [explorer.files, activeFile]);

  useEffect(() => {
    if (!activeFile?.id) {
      clearAssetVersionsRef.current();
      return;
    }
    void loadAssetVersionsRef.current(activeFile.id);
  }, [activeFile?.id]);

  useEffect(() => {
    if (props.versionRefreshSignal === versionRefreshSignalRef.current) return;
    versionRefreshSignalRef.current = props.versionRefreshSignal;
    if (activeFile?.id) void loadAssetVersionsRef.current(activeFile.id);
  }, [activeFile?.id, props.versionRefreshSignal]);

  const handleToggleTree = useCallback(() => {
    setTreeOpen((prev) => {
      const next = !prev;
      setValueIntoLocalStorage(FILESTORE_TREE_OPEN_STORAGE_KEY, next);
      if (next && !explorer.folderTree) {
        void explorer.loadFolderTree();
      }
      return next;
    });
  }, [explorer]);

  const handleCloseTree = useCallback(() => {
    setTreeOpen(false);
    setValueIntoLocalStorage(FILESTORE_TREE_OPEN_STORAGE_KEY, false);
  }, []);

  const handleSearch = useCallback(async () => {
    const folderId = explorer.currentFolder?.id ?? explorer.rootFolder?.id;
    if (!folderId) return;
    const trimmed = explorer.keyword.trim();
    if (trimmed) {
      await explorer.loadSearch({
        folderId,
        page: 1,
        size: explorer.pageSize,
        keyword: trimmed,
      });
    } else {
      await explorer.loadFolder({ folderId, page: 1, size: explorer.pageSize });
    }
  }, [explorer]);

  const handlePageChange = useCallback(
    (page: number, size?: number) => {
      const folderId = explorer.currentFolder?.id ?? explorer.rootFolder?.id;
      if (!folderId) return;
      const nextSize = size || explorer.pageSize;
      const trimmed = explorer.keyword.trim();
      if (trimmed) {
        void explorer.loadSearch({ folderId, page, size: nextSize, keyword: trimmed });
      } else {
        void explorer.loadFolder({ folderId, page, size: nextSize });
      }
    },
    [explorer]
  );

  const triggerUpload = useCallback(() => {
    if (!props.permissions.canUpload) return;
    fileInputRef.current?.click();
  }, [props.permissions.canUpload]);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files;
    if (list && list.length > 0) {
      void explorer.onUploadFiles(Array.from(list));
    }
    e.target.value = "";
  };

  const isExternalFileDrag = (e: React.DragEvent) =>
    !dragTransferRef.current && Array.from(e.dataTransfer?.types ?? []).includes("Files");

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!props.permissions.canUpload || !isExternalFileDrag(e)) return;
    e.preventDefault();
    dragCounter.current += 1;
    setDragActive(true);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!props.permissions.canUpload || !isExternalFileDrag(e)) return;
    e.preventDefault();
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!props.permissions.canUpload || !isExternalFileDrag(e)) return;
    e.preventDefault();
    dragCounter.current = Math.max(0, dragCounter.current - 1);
    if (dragCounter.current === 0) setDragActive(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!props.permissions.canUpload || !isExternalFileDrag(e)) return;
    e.preventDefault();
    dragCounter.current = 0;
    setDragActive(false);
    const list = e.dataTransfer?.files;
    if (list && list.length > 0) {
      void explorer.onUploadFiles(Array.from(list));
    }
  };

  const handleDragStartTransfer = useCallback((payload: TDragTransferPayload) => {
    dragTransferRef.current = payload;
  }, []);

  const handleDragEndTransfer = useCallback(() => {
    dragTransferRef.current = null;
  }, []);

  const canDropToFolder = useCallback(
    (targetFolderId: number): boolean => {
      if (!props.permissions.canEdit) return false;
      const payload = dragTransferRef.current;
      if (!payload || (!payload.folderIds.length && !payload.assetIds.length)) return false;
      if (payload.folderIds.length) {
        const disabled = collectDisabledMoveTargets(explorer.folderTree, payload.folderIds);
        if (disabled.has(targetFolderId)) return false;
      }
      const allFoldersInTarget = payload.folderIds.every((fid) => {
        const parentId =
          findFolderNode(explorer.folderTree, fid)?.parent_id ??
          explorer.folders.find((f) => f.id === fid)?.parent_id;
        return parentId === targetFolderId;
      });
      const allAssetsInTarget = payload.assetIds.every((aid) => {
        const parentId =
          explorer.files.find((f) => f.id === aid)?.parent_folder_id ?? explorer.currentFolder?.id;
        return parentId === targetFolderId;
      });
      return !(allFoldersInTarget && allAssetsInTarget);
    },
    [explorer.currentFolder?.id, explorer.files, explorer.folderTree, explorer.folders, props.permissions.canEdit]
  );

  const handleDropMoveToFolder = useCallback(
    (targetFolderId: number) => {
      const payload = dragTransferRef.current;
      dragTransferRef.current = null;
      if (!payload || (!payload.folderIds.length && !payload.assetIds.length)) return;
      void explorer.moveItemsDirectly(targetFolderId, {
        folderIds: payload.folderIds,
        assetIds: payload.assetIds,
      });
    },
    [explorer]
  );

  const handlePreviewFile = useCallback(
    async (file: TAssetExplorerFile) => {
      try {
        if (onPreview) await onPreview(file);
      } catch (error: any) {
        message.error(error?.message || "预览失败");
      }
    },
    [onPreview]
  );

  const handleEditFile = useCallback(
    async (file: TAssetExplorerFile) => {
      try {
        if (onEdit) {
          await onEdit(file);
          return;
        }
        if (onPreview) await onPreview(file);
      } catch (error: any) {
        message.error(error?.message || "打开编辑器失败");
      }
    },
    [onEdit, onPreview]
  );

  const handleActivateFile = useCallback((file: TAssetExplorerFile) => {
    setActiveFile(file);
  }, []);

  const handleRenameFile = useCallback(
    (file: TAssetExplorerFile) => {
      if (!props.permissions.canEdit) return;
      explorer.setRenamingFile(file);
      explorer.setRenameFileOpen(true);
    },
    [explorer, props.permissions.canEdit]
  );

  const handleMoveFile = useCallback(
    (file: TAssetExplorerFile) => {
      if (!props.permissions.canEdit) return;
      explorer.openPickerFor("move", {
        folderIds: [],
        assetIds: [file.id],
        label: file.name || file.filename,
        currentParentId: file.parent_folder_id ?? explorer.currentFolder?.id ?? null,
      });
    },
    [explorer, props.permissions.canEdit]
  );

  const handleCopyFile = useCallback(
    (file: TAssetExplorerFile) => {
      if (!props.permissions.canEdit) return;
      explorer.openPickerFor("copy", {
        folderIds: [],
        assetIds: [file.id],
        label: file.name || file.filename,
        currentParentId: file.parent_folder_id ?? explorer.currentFolder?.id ?? null,
      });
    },
    [explorer, props.permissions.canEdit]
  );

  const handleMoveFolder = useCallback(
    (folder: TAssetFolder) => {
      if (!props.permissions.canEdit) return;
      explorer.openPickerFor("move", {
        folderIds: [folder.id],
        assetIds: [],
        label: folder.name,
        currentParentId: folder.parent_id,
      });
    },
    [explorer, props.permissions.canEdit]
  );

  const handleCopyFolder = useCallback(
    (folder: TAssetFolder) => {
      if (!props.permissions.canEdit) return;
      explorer.openPickerFor("copy", {
        folderIds: [folder.id],
        assetIds: [],
        label: folder.name,
        currentParentId: folder.parent_id,
      });
    },
    [explorer, props.permissions.canEdit]
  );

  /** 复制的是这个文件的预览地址：别人点开直接看到它，看不看得了由对方自己的权限决定 */
  const handleCopyFileLink = useCallback(
    (file: TAssetExplorerFile) => {
      const path = filestorePreviewPath({
        workspaceSlug: props.workspaceSlug,
        projectId: props.projectId,
        assetId: file.id,
      });
      copyUrlToClipboard(path)
        .then(() => message.success("链接已复制"))
        .catch(() => message.error("复制失败，请重试"));
    },
    [props.projectId, props.workspaceSlug]
  );

  const handleDeleteFile = useCallback(
    async (assetId: string) => {
      const success = await explorer.onDeleteFiles([assetId]);
      if (success) setActiveFile(null);
    },
    [explorer]
  );

  const handleDeleteFolder = useCallback(
    async (folderId: number) => {
      await explorer.onDeleteFolder(folderId);
    },
    [explorer]
  );

  const handleOpenFolder = useCallback(
    (folderId: number) => {
      setActiveFile(null);
      void explorer.navigateFolder(folderId);
    },
    [explorer]
  );

  const isEmpty = !explorer.loading && explorer.rows.length === 0;
  const searching = explorer.keyword.trim().length > 0;

  const headerTitle = useMemo(() => {
    if (explorer.currentFolder) return getFolderDisplayName(explorer.currentFolder);
    const lastBreadcrumb = explorer.breadcrumbs[explorer.breadcrumbs.length - 1];
    if (lastBreadcrumb) return getFolderDisplayName(lastBreadcrumb);
    return "全部文件";
  }, [explorer.breadcrumbs, explorer.currentFolder]);

  const createFolderModalTitle = useMemo(() => {
    if (
      explorer.createFolderParentId &&
      explorer.rootFolder?.id &&
      explorer.createFolderParentId !== explorer.rootFolder.id &&
      explorer.createFolderParentId !== explorer.currentFolder?.id
    ) {
      return "新建子文件夹";
    }
    return "新建文件夹";
  }, [explorer.createFolderParentId, explorer.currentFolder?.id, explorer.rootFolder?.id]);

  return (
    <div
      ref={containerRef}
      className="relative flex h-full overflow-hidden rounded-xl border border-subtle bg-surface-1 shadow-raised-100"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {props.permissions.canUpload && (
        <input ref={fileInputRef} type="file" multiple hidden onChange={handleInputChange} />
      )}

      {/* 按需左侧文件夹目录树（方案 B：默认收起零占位，点击左上角目录按钮展开） */}
      <FolderTreeSidebar
        open={treeOpen}
        tree={explorer.folderTree}
        loading={explorer.folderTreeLoading}
        currentFolderId={explorer.currentFolder?.id ?? explorer.rootFolder?.id ?? null}
        permissions={props.permissions}
        onClose={handleCloseTree}
        onSelectFolder={handleOpenFolder}
        onCreateFolder={(parentFolderId) => {
          if (props.permissions.canCreateFolder) explorer.openCreateFolderModal(parentFolderId);
        }}
        onRenameFolder={(folder) => {
          explorer.setRenamingFolder(folder);
          explorer.setRenameFolderOpen(true);
        }}
        onMoveFolder={handleMoveFolder}
        onCopyFolder={handleCopyFolder}
        onDeleteFolder={handleDeleteFolder}
        onDragStartTransfer={handleDragStartTransfer}
        onDragEndTransfer={handleDragEndTransfer}
        canDropToFolder={canDropToFolder}
        onDropMoveToFolder={handleDropMoveToFolder}
      />

      {/* 右侧主文件工作区 */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Row 1: header = directory toggle + breadcrumb + stats + actions */}
        <BucketHeader
          title={headerTitle}
          treeOpen={treeOpen}
          onToggleTree={handleToggleTree}
          directFolderCount={explorer.folderStats?.direct_folder_count ?? explorer.folders.length}
          directFileCount={explorer.folderStats?.direct_file_count ?? explorer.total}
          recursiveSize={explorer.folderStats?.recursive_size ?? 0}
          statsLoading={explorer.folderStatsLoading}
          canUpload={props.permissions.canUpload}
          uploading={explorer.uploading}
          onRefresh={() => void explorer.refresh()}
          onUpload={triggerUpload}
          pathBar={
            <BreadcrumbBar
              breadcrumbs={explorer.breadcrumbs}
              onNavigate={(folderId) => {
                setActiveFile(null);
                void explorer.navigateFolder(folderId);
              }}
              canDropToFolder={canDropToFolder}
              onDropMoveToFolder={handleDropMoveToFolder}
            />
          }
          secondaryActions={
            <Toolbar
              permissions={props.permissions}
              display={display}
              keyword={explorer.keyword}
              onKeywordChange={explorer.setKeyword}
              onSearch={() => void handleSearch()}
              onCreateFolder={() => {
                if (props.permissions.canCreateFolder) explorer.openCreateFolderModal();
              }}
            />
          }
        />

        {/* Body: list (flexible) + details panel (animated width) */}
        <div className="relative flex flex-1 overflow-hidden">
          <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
            {explorer.uploadStatuses.length > 0 && (
              <FileUploadProgressList uploadStatuses={explorer.uploadStatuses} className="flex flex-col gap-1 px-3 py-2" />
            )}
            {isEmpty ? (
              <EmptyState
                variant={searching ? "no-results" : "empty"}
                keyword={explorer.keyword.trim()}
                canUpload={props.permissions.canUpload}
                canCreateFolder={props.permissions.canCreateFolder}
                onUpload={triggerUpload}
                onCreateFolder={() => {
                  if (props.permissions.canCreateFolder) explorer.openCreateFolderModal();
                }}
                onClearSearch={() => {
                  const folderId = explorer.currentFolder?.id ?? explorer.rootFolder?.id;
                  explorer.setKeyword("");
                  if (folderId) {
                    void explorer.loadFolder({ folderId, page: 1, size: explorer.pageSize });
                  }
                }}
              />
            ) : (
              <FolderTable
                rows={explorer.rows}
                loading={explorer.loading}
                permissions={props.permissions}
                displayProperties={display.displayProperties}
                activeFileId={activeFile?.id ?? null}
                hasPreviewCapability={Boolean(onPreview)}
                selectedFolderIds={explorer.selectedFolderIds}
                selectedAssetIds={explorer.selectedAssetIds}
                isRowSelected={explorer.isRowSelected}
                onToggleRow={explorer.toggleRow}
                onToggleAll={explorer.toggleAllRows}
                onActivateFile={handleActivateFile}
                onPreviewFile={(file) => void handlePreviewFile(file)}
                onOpenFolder={handleOpenFolder}
                onRenameFile={handleRenameFile}
                onMoveFile={handleMoveFile}
                onCopyFile={handleCopyFile}
                onCopyFileLink={handleCopyFileLink}
                onDeleteFile={handleDeleteFile}
                onRenameFolder={(folder) => {
                  explorer.setRenamingFolder(folder);
                  explorer.setRenameFolderOpen(true);
                }}
                onMoveFolder={handleMoveFolder}
                onCopyFolder={handleCopyFolder}
                onDeleteFolder={handleDeleteFolder}
                onDragStartTransfer={handleDragStartTransfer}
                onDragEndTransfer={handleDragEndTransfer}
                canDropToFolder={canDropToFolder}
                onDropMoveToFolder={handleDropMoveToFolder}
              />
            )}

            <DropOverlay active={dragActive} />

            <SelectionBar
              open={explorer.selectedCount > 0}
              count={explorer.selectedCount}
              folderCount={explorer.selectedFolderIds.size}
              fileCount={explorer.selectedAssetIds.size}
              canUpload={props.permissions.canEdit}
              canDownload={props.permissions.canDownload && !explorer.batchDownloadBlockedReason}
              downloadDisabledTitle={explorer.batchDownloadBlockedReason}
              canDelete={props.permissions.canDelete}
              onClear={explorer.clearSelection}
              onBatchDownload={explorer.onBatchDownload}
              onBatchCopy={() => explorer.openPickerFor("copy")}
              onBatchMove={() => explorer.openPickerFor("move")}
              onBatchDelete={() => {
                Modal.confirm({
                  title: "确认批量删除所选项？",
                  content: "该操作不可恢复。",
                  okText: "删除",
                  cancelText: "取消",
                  okButtonProps: { danger: true },
                  onOk: () => explorer.onBatchDelete(),
                });
              }}
            />
          </div>

          <DetailsPanel
            file={activeFile}
            permissions={props.permissions}
            hasPreviewCapability={Boolean(onPreview)}
            hasEditCapability={Boolean(onEdit)}
            onClose={() => setActiveFile(null)}
            onPreviewFile={handlePreviewFile}
            onEditFile={handleEditFile}
            onRenameFile={handleRenameFile}
            onMoveFile={handleMoveFile}
            onCopyFile={handleCopyFile}
            onDownloadFile={explorer.onDownloadFile}
            onCopyFileLink={handleCopyFileLink}
            onDeleteFile={handleDeleteFile}
            versions={explorer.assetVersions}
            onUploadVersion={explorer.onUploadAssetVersion}
            onRefreshVersions={(file) => explorer.loadAssetVersions(file.id)}
            onDownloadVersion={explorer.onDownloadAssetVersion}
            onRenameVersion={explorer.onRenameAssetVersion}
            onRestoreVersion={explorer.onRestoreAssetVersion}
          />
        </div>

        {/* Footer: unified pagination bar */}
        <PaginationBar
          current={explorer.currentPage}
          pageSize={explorer.pageSize}
          total={explorer.total}
          disabled={explorer.loading}
          onChange={(page, size) => handlePageChange(page, size)}
        />
      </div>

      {/* Modals */}
      <CreateFolderModal
        open={explorer.createFolderOpen}
        title={createFolderModalTitle}
        onCancel={() => {
          explorer.setCreateFolderOpen(false);
          explorer.setCreateFolderParentId(null);
        }}
        onSubmit={async (name) => {
          try {
            await explorer.onCreateFolder(name);
            message.success("文件夹创建成功");
          } catch (error: any) {
            message.error(error?.detail || error?.error || error?.message || "创建失败");
          }
        }}
      />

      <RenameModal
        open={explorer.renameFolderOpen}
        name={explorer.renamingFolder?.name ?? ""}
        title="重命名文件夹"
        onCancel={() => {
          explorer.setRenameFolderOpen(false);
          explorer.setRenamingFolder(null);
        }}
        onSubmit={async (name) => {
          try {
            await explorer.onRenameFolder(name);
            message.success("重命名成功");
          } catch (error: any) {
            message.error(error?.detail || error?.error || error?.message || "重命名失败");
          }
        }}
      />

      <RenameModal
        open={explorer.renameFileOpen}
        name={explorer.renamingFile?.name || explorer.renamingFile?.filename || ""}
        title="重命名文件"
        loading={explorer.renameFileSaving}
        onCancel={() => {
          explorer.setRenameFileOpen(false);
          explorer.setRenamingFile(null);
        }}
        onSubmit={async (name) => {
          const file = explorer.renamingFile;
          if (!file) return;
          try {
            const updated = await explorer.onRenameAsset(file, name);
            explorer.setRenameFileOpen(false);
            explorer.setRenamingFile(null);
            if (updated && activeFile?.id === file.id) {
              void explorer.loadAssetVersions(file.id);
            }
          } catch {
            // 错误提示由 hook 统一处理，弹框保持打开便于用户调整名称。
          }
        }}
      />

      <FolderPickerModal
        open={explorer.pickerOpen}
        mode={explorer.pickerMode}
        selection={explorer.pickerSelection}
        workspaceSlug={props.workspaceSlug}
        projectId={props.projectId}
        service={explorer.service}
        onCancel={() => explorer.setPickerOpen(false)}
        onConfirm={(targetFolderId) => explorer.submitPicker(targetFolderId)}
      />

      <ConflictModal
        open={explorer.conflictOpen}
        mode={explorer.conflictMode}
        conflicts={explorer.moveConflicts}
        onCancel={() => explorer.setConflictOpen(false)}
        onRename={() => void explorer.resolveMoveConflict("rename")}
        onOverwrite={() => void explorer.resolveMoveConflict("overwrite")}
      />
    </div>
  );
};
