import type { TAssetExplorerFile, TAssetFolder, TBatchConflictItem } from "@/services/asset-explorer.service";

export type TAssetExplorerPermissions = {
  canUpload: boolean;
  canDelete: boolean;
  canCreateFolder: boolean;
  canEdit: boolean;
  canDownload: boolean;
};

export type TAssetExplorerProps = {
  workspaceSlug: string;
  projectId: string;
  permissions: TAssetExplorerPermissions;
  versionRefreshSignal?: number;
  onPreview?: (asset: TAssetExplorerFile) => void | Promise<void>;
  onEdit?: (asset: TAssetExplorerFile) => void | Promise<void>;
};

export type TExplorerRow =
  | {
      key: string;
      kind: "folder";
      folder: TAssetFolder;
    }
  | {
      key: string;
      kind: "file";
      file: TAssetExplorerFile;
    };

export type TMoveConflictItem = TBatchConflictItem;

export type TTransferSelection = {
  folderIds: number[];
  assetIds: string[];
  /** 单项操作时用于弹窗摘要展示名称 */
  label?: string;
  /** 所有选中项若位于同一父目录，传该目录 id 用于标注「当前位置」 */
  currentParentId?: number | null;
};

export type TDragTransferPayload = {
  folderIds: number[];
  assetIds: string[];
};
