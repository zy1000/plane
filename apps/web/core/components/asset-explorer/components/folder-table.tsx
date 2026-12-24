import { Checkbox, Dropdown } from "antd";
import type { MenuProps } from "antd";
import { Check, ChevronRight, Link2, MoreHorizontal, Pencil, SquarePen, Trash2 } from "lucide-react";
import { useMemo } from "react";
import { Avatar } from "@plane/ui";
import { getFileURL } from "@plane/utils";
import { ColumnResizeHandle, useColumnWidths } from "@/components/common/resizable-table-head";
import type { TAssetExplorerFile, TAssetFolder } from "@/services/asset-explorer.service";
import type { TAssetExplorerPermissions, TExplorerRow } from "../types";
import { formatBytes, formatMinIODate } from "../utils/format";
import { confirmDeleteFolder } from "./confirm-delete";
import {
  DEFAULT_FILESTORE_COLUMN_WIDTHS,
  FILESTORE_COLUMNS,
  resolveFileCurrentVersion,
} from "./display-dropdown";
import type { TFilestoreColumnDef, TFilestoreDisplayPropertyKey } from "./display-dropdown";
import { FileTypeIcon, FolderTypeIcon } from "./file-icon";

type TFolderTableProps = {
  rows: TExplorerRow[];
  loading: boolean;
  permissions: TAssetExplorerPermissions;
  displayProperties: Record<TFilestoreDisplayPropertyKey, boolean>;
  activeFileId: string | null;
  isRowSelected: (row: TExplorerRow) => boolean;
  onToggleRow: (row: TExplorerRow) => void;
  onToggleAll: (rows: TExplorerRow[]) => void;
  onActivateFile: (file: TAssetExplorerFile) => void;
  onOpenFolder: (folderId: number) => void;
  onRenameFile: (file: TAssetExplorerFile) => void;
  onCopyFileLink: (file: TAssetExplorerFile) => void;
  onRenameFolder: (folder: TAssetFolder) => void;
  onDeleteFolder: (folderId: number) => void | Promise<void>;
};

const EmptyCell = ({ align = "left" }: { align?: "left" | "right" }) => (
  <div className={align === "right" ? "pr-2 text-right" : undefined}>
    <span className="text-[13px] text-placeholder">—</span>
  </div>
);

const UserInfoCell = ({
  name,
  avatarUrl,
}: {
  name: string | null | undefined;
  avatarUrl: string | null | undefined;
}) => {
  if (!name) return <EmptyCell />;
  return (
    <div className="flex min-w-0 items-center gap-2" title={name}>
      <Avatar name={name} src={getFileURL(avatarUrl ?? "")} showTooltip={false} />
      <span className="truncate text-[13px] text-primary">{name}</span>
    </div>
  );
};

export const FolderTable = ({
  rows,
  loading,
  permissions,
  displayProperties,
  activeFileId,
  isRowSelected,
  onToggleRow,
  onToggleAll,
  onActivateFile,
  onOpenFolder,
  onRenameFile,
  onCopyFileLink,
  onRenameFolder,
  onDeleteFolder,
}: TFolderTableProps) => {
  const allChecked = useMemo(() => rows.length > 0 && rows.every(isRowSelected), [rows, isRowSelected]);
  const partialChecked = useMemo(
    () => !allChecked && rows.some(isRowSelected),
    [allChecked, rows, isRowSelected]
  );

  const visibleColumns = useMemo<TFilestoreColumnDef[]>(
    () =>
      FILESTORE_COLUMNS.filter(
        (col) => col.locked || displayProperties[col.key as TFilestoreDisplayPropertyKey]
      ),
    [displayProperties]
  );

  const { hasWidth, widthOf, setWidth, lockPrecedingColumns } = useColumnWidths(
    DEFAULT_FILESTORE_COLUMN_WIDTHS,
    "asset-explorer-folder-widths:v2"
  );
  const nameLocked = hasWidth("name");
  const gridCols = useMemo(
    () =>
      [
        "32px",
        ...visibleColumns.map((col) =>
          col.key === "name" && !nameLocked ? "minmax(220px, 1fr)" : `${widthOf(col.key)}px`
        ),
        nameLocked ? "minmax(36px, 1fr)" : "36px",
      ].join(" "),
    [nameLocked, visibleColumns, widthOf]
  );

  const buildFolderMenu = (folder: TAssetFolder): MenuProps["items"] => {
    const items: NonNullable<MenuProps["items"]> = [];
    items.push({
      key: "rename",
      label: "重命名",
      icon: <Pencil className="size-3.5" />,
      disabled: !permissions.canCreateFolder,
      onClick: ({ domEvent }) => {
        domEvent.stopPropagation();
        onRenameFolder(folder);
      },
    });
    items.push({
      key: "delete",
      danger: true,
      label: "删除",
      icon: <Trash2 className="size-3.5" />,
      disabled: !permissions.canDelete,
      onClick: ({ domEvent }) => {
        domEvent.stopPropagation();
        confirmDeleteFolder(folder.name, () => {
          void onDeleteFolder(folder.id);
        });
      },
    });
    return items;
  };

  const buildFileMenu = (file: TAssetExplorerFile): MenuProps["items"] => {
    const items: NonNullable<MenuProps["items"]> = [];
    items.push({
      key: "rename",
      label: "重命名",
      icon: <SquarePen className="size-3.5" />,
      disabled: !permissions.canEdit,
      onClick: ({ domEvent }) => {
        domEvent.stopPropagation();
        onRenameFile(file);
      },
    });
    items.push({
      key: "copy-link",
      label: "复制链接",
      icon: <Link2 className="size-3.5" />,
      onClick: ({ domEvent }) => {
        domEvent.stopPropagation();
        onCopyFileLink(file);
      },
    });
    return items;
  };

  const renderCell = (col: TFilestoreColumnDef, row: TExplorerRow, active: boolean) => {
    if (col.key === "name") {
      const displayName =
        row.kind === "folder" ? row.folder.name : row.file.name || row.file.filename || "未命名";
      const path = row.kind === "folder" ? row.folder.path : row.file.path;
      const pathDisplay = path === undefined ? null : path ? `filestore/${path}` : "filestore";

      return (
        <div key={col.key} className="flex min-w-0 items-center gap-2.5">
          {row.kind === "folder" ? (
            <FolderTypeIcon size="sm" />
          ) : (
            <FileTypeIcon filename={row.file.name || row.file.filename} size="sm" />
          )}
          <div className="flex min-w-0 flex-col">
            <span
              className={`truncate font-medium ${active ? "text-accent-primary" : "text-primary"}`}
              title={displayName}
            >
              {displayName}
            </span>
            {pathDisplay && (
              <span className="truncate text-[11px] text-tertiary" title={pathDisplay}>
                {pathDisplay}
              </span>
            )}
          </div>
          {row.kind === "folder" && (
            <ChevronRight className="size-3 shrink-0 text-tertiary opacity-0 transition-opacity group-hover:opacity-100" />
          )}
        </div>
      );
    }

    if (col.key === "current_version") {
      if (row.kind === "folder") return <EmptyCell key={col.key} />;
      const ver = resolveFileCurrentVersion(row.file);
      return (
        <div key={col.key} className="min-w-0">
          <span
            title={ver.text}
            className={
              ver.hasAlias
                ? "block truncate text-[13px] text-primary"
                : "block truncate font-mono text-[12px] tabular-nums text-secondary"
            }
          >
            {ver.text}
          </span>
        </div>
      );
    }

    if (col.key === "created_by") {
      if (row.kind === "folder") return <EmptyCell key={col.key} />;
      return (
        <div key={col.key} className="min-w-0">
          <UserInfoCell name={row.file.created_by_name} avatarUrl={row.file.created_by_avatar} />
        </div>
      );
    }

    if (col.key === "updated_by") {
      if (row.kind === "folder") return <EmptyCell key={col.key} />;
      const modifierName = row.file.updated_by_name || row.file.created_by_name;
      const modifierAvatar = row.file.updated_by_name
        ? row.file.updated_by_avatar
        : row.file.created_by_avatar;
      return (
        <div key={col.key} className="min-w-0">
          <UserInfoCell name={modifierName} avatarUrl={modifierAvatar} />
        </div>
      );
    }

    if (col.key === "updated_at") {
      if (row.kind === "folder") return <EmptyCell key={col.key} />;
      return (
        <div key={col.key} className="truncate font-mono text-[12px] tabular-nums text-secondary">
          {formatMinIODate(row.file.updated_at || row.file.created_at)}
        </div>
      );
    }

    if (col.key === "size") {
      if (row.kind === "folder") return <EmptyCell key={col.key} align="right" />;
      return (
        <div key={col.key} className="pr-2 text-right font-mono text-[12px] tabular-nums text-secondary">
          {formatBytes(row.file.size)}
        </div>
      );
    }

    return null;
  };

  return (
    <div className="flex h-full flex-col overflow-x-auto text-[13px]">
      {/* Header */}
      <div
        className="grid min-w-fit items-center gap-3 border-b border-subtle bg-layer-2/40 px-5 py-2.5 text-[12px] font-medium whitespace-nowrap text-secondary select-none"
        style={{ gridTemplateColumns: gridCols }}
      >
        <div className="flex items-center justify-center">
          <Checkbox
            checked={allChecked}
            indeterminate={partialChecked}
            disabled={rows.length === 0}
            onChange={() => onToggleAll(rows)}
          />
        </div>
        {visibleColumns.map((col) => (
          <div
            key={col.key}
            data-col-key={col.key}
            className={`group/header relative flex h-full min-w-0 items-center pr-2 ${
              col.align === "right" ? "justify-end text-right" : ""
            }`}
          >
            <span className="truncate">{col.label}</span>
            <ColumnResizeHandle
              minWidth={col.minWidth}
              onResizeStart={col.key === "name" ? undefined : lockPrecedingColumns}
              onResize={(w) => setWidth(col.key, w)}
            />
          </div>
        ))}
        <div />
      </div>

      {/* Body */}
      <div className="relative min-w-fit flex-1 overflow-y-auto">
        {loading && (
          <div className="px-5 py-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="mb-1 grid items-center gap-3 rounded-md px-2 py-3"
                style={{ gridTemplateColumns: gridCols }}
              >
                <div className="h-3 w-3" />
                {visibleColumns.map((col) => (
                  <div
                    key={col.key}
                    className={
                      col.key === "name"
                        ? "flex items-center gap-3"
                        : col.align === "right"
                          ? "ml-auto h-3 w-14 animate-pulse rounded bg-layer-2"
                          : "h-3 w-24 animate-pulse rounded bg-layer-2"
                    }
                  >
                    {col.key === "name" && (
                      <>
                        <div className="h-7 w-7 animate-pulse rounded-md bg-layer-2" />
                        <div className="h-3 w-2/5 animate-pulse rounded bg-layer-2" />
                      </>
                    )}
                  </div>
                ))}
                <div />
              </div>
            ))}
          </div>
        )}

        {!loading &&
          rows.map((row) => {
            const selected = isRowSelected(row);
            const isFile = row.kind === "file";
            const active = isFile && activeFileId === row.file.id;
            const folderMenu = !isFile ? buildFolderMenu(row.folder) : undefined;
            const fileMenu = isFile ? buildFileMenu(row.file) : undefined;
            const hasFolderMenu = Boolean(folderMenu && folderMenu.length > 0);
            const hasFileMenu = Boolean(fileMenu && fileMenu.length > 0);

            const handleRowClick = () => {
              if (row.kind === "folder") onOpenFolder(row.folder.id);
              else onActivateFile(row.file);
            };

            return (
              <div
                key={row.key}
                onClick={handleRowClick}
                className={`group relative grid cursor-pointer items-center gap-3 border-b border-subtle/50 px-5 py-2.5 transition-colors ${
                  active
                    ? "bg-accent-primary/[0.10] hover:bg-accent-primary/[0.12]"
                    : selected
                      ? "bg-accent-primary/[0.05] hover:bg-accent-primary/[0.08]"
                      : "hover:bg-layer-1-hover"
                }`}
                style={{ gridTemplateColumns: gridCols }}
              >
                {active && (
                  <span
                    aria-hidden
                    className="absolute inset-y-0 left-0 w-[2px] bg-accent-primary"
                  />
                )}

                {/* Checkbox cell — independent from row click */}
                <div
                  className="flex items-center justify-center"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleRow(row);
                  }}
                >
                  <span
                    className={`relative flex h-4 w-4 items-center justify-center rounded border transition-all ${
                      selected
                        ? "border-accent-primary bg-accent-primary text-on-color"
                        : "border-subtle-1 bg-transparent text-transparent group-hover:border-strong"
                    }`}
                  >
                    {selected && <Check className="size-3" strokeWidth={3} />}
                  </span>
                </div>

                {visibleColumns.map((col) => renderCell(col, row, active))}

                {/* Row context menu (hidden until hover) */}
                <div className="flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
                  {isFile && hasFileMenu && (
                    <Dropdown
                      menu={{ items: fileMenu }}
                      trigger={["click"]}
                      placement="bottomRight"
                    >
                      <button
                        type="button"
                        onClick={(e) => e.stopPropagation()}
                        className="flex h-7 w-7 items-center justify-center rounded-md text-tertiary opacity-0 transition hover:bg-layer-2 hover:text-primary group-hover:opacity-100"
                      >
                        <MoreHorizontal className="size-3.5" />
                      </button>
                    </Dropdown>
                  )}
                  {!isFile && hasFolderMenu && (
                    <Dropdown
                      menu={{ items: folderMenu }}
                      trigger={["click"]}
                      placement="bottomRight"
                    >
                      <button
                        type="button"
                        onClick={(e) => e.stopPropagation()}
                        className="flex h-7 w-7 items-center justify-center rounded-md text-tertiary opacity-0 transition hover:bg-layer-2 hover:text-primary group-hover:opacity-100"
                      >
                        <MoreHorizontal className="size-3.5" />
                      </button>
                    </Dropdown>
                  )}
                </div>
              </div>
            );
          })}
      </div>
    </div>
  );
};
