import { useCallback, useMemo, useState } from "react";
import { Maximize2 } from "lucide-react";
import { observer } from "mobx-react";
import { v4 as uuidv4 } from "uuid";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import {
  EFileAssetType,
  type TRequirementAssetRef,
  type TRequirementField,
  type TRequirementFormRow,
  type TRequirementValue,
} from "@plane/types";
import { cn } from "@plane/utils";
import {
  AttachmentDescriptionModal,
  type TAttachmentDescriptionTarget,
} from "@/components/common/custom-attachment/attachment-description-modal";
import { useCustomAttachmentPreview } from "@/components/common/custom-attachment/use-custom-attachment-preview";
import {
  buildAttachmentDownloadUrl,
  formatAttachmentDate,
  formatAttachmentSize,
  formatAttachmentTime,
  isAttachmentBaseNameBlank,
  isAttachmentImage,
  isAttachmentPreviewable,
  normalizeAttachmentArray,
  normalizeFileIconKey,
  registerCustomAttachmentUpload,
  splitAttachmentFilename,
  unregisterCustomAttachmentUpload,
} from "@/components/common/custom-attachment/utils";
import { getFileIcon } from "@/components/icons/attachment";
import {
  formatParsedFileType,
  getActiveParsedAttachmentChild,
  getFormRowFileAsset,
  getParsedColumnKey,
  getSubformColumnDataFieldId,
  isParsedActionsColumn,
} from "@/components/requirements/parsed-attachment";
import {
  ParsedAttachmentConflictModal,
  type TParsedAttachmentConflictEntry,
} from "@/components/requirements/parsed-attachment-conflict-modal";
import { createEmptyRequirementData } from "@/components/requirements/requirement-row-data";
import { DraftInput } from "@/components/requirements/draft-input";
import { RequirementCodeInput } from "@/components/requirements/requirement-code-input";
import { canDownloadFile } from "@/helpers/network-zone.helper";
import { useUser } from "@/hooks/store/user";
import { FileService } from "@/services/file.service";

const fileService = new FileService();

export const triggerParsedAttachmentDownload = (workspaceSlug: string, asset: TRequirementAssetRef) => {
  if (!canDownloadFile(asset)) return;
  const url = buildAttachmentDownloadUrl({
    workspaceSlug,
    assetId: asset.asset_id,
    filename: asset.name,
  });
  window.open(url, "_blank", "noopener,noreferrer");
};

export const RequirementParsedAttachmentActionsCell = ({
  value,
  workspaceSlug,
  onDelete,
  className,
}: {
  value: TRequirementValue | undefined;
  workspaceSlug: string;
  onDelete?: () => void;
  className?: string;
}) => {
  const asset = useMemo(() => normalizeAttachmentArray(value as TRequirementAssetRef[])[0] ?? null, [value]);
  const { requestPreview, previewModals } = useCustomAttachmentPreview({ workspaceSlug });

  if (!asset) {
    return <span className={cn("text-12 text-placeholder", className)}>—</span>;
  }

  const previewable = isAttachmentPreviewable(asset);
  const downloadable = canDownloadFile(asset);
  const canPreview = previewable && (downloadable || isAttachmentImage(asset));

  return (
    <>
      <div className={cn("flex items-center gap-2.5 whitespace-nowrap", className)}>
        <button
          type="button"
          disabled={!canPreview}
          onClick={() => requestPreview(asset)}
          className="text-12 font-medium text-accent-primary hover:underline disabled:cursor-not-allowed disabled:text-placeholder disabled:no-underline"
        >
          预览
        </button>
        <button
          type="button"
          disabled={!downloadable}
          onClick={() => triggerParsedAttachmentDownload(workspaceSlug, asset)}
          className="text-12 font-medium text-accent-primary hover:underline disabled:cursor-not-allowed disabled:text-placeholder disabled:no-underline"
        >
          下载
        </button>
        {onDelete && (
          <button
            type="button"
            onClick={onDelete}
            className="text-12 font-medium text-danger-primary hover:underline"
          >
            删除
          </button>
        )}
      </div>
      {previewModals}
    </>
  );
};

export const RequirementParsedAttachmentValue = ({
  field,
  value,
  workspaceSlug,
  variant = "grid",
  className,
}: {
  field: TRequirementField;
  value: TRequirementValue | undefined;
  workspaceSlug: string;
  variant?: "grid" | "detail" | "modal" | "compact";
  className?: string;
}) => {
  const asset = useMemo(() => normalizeAttachmentArray(value as TRequirementAssetRef[])[0] ?? null, [value]);
  const colKey = getParsedColumnKey(field) ?? "file_name";
  const { requestPreview, previewModals } = useCustomAttachmentPreview({ workspaceSlug });
  const [descModal, setDescModal] = useState<TAttachmentDescriptionTarget | null>(null);

  const isCompact = variant === "compact" || variant === "detail";
  const primaryTextClass = isCompact ? "text-12" : "text-13";

  if (!asset) {
    return variant === "detail" ? <span className={cn("text-12 text-placeholder", className)}>—</span> : null;
  }

  if (isParsedActionsColumn(field)) {
    return (
      <RequirementParsedAttachmentActionsCell
        value={value}
        workspaceSlug={workspaceSlug}
        className={className}
      />
    );
  }

  if (colKey === "file_name") {
    const previewable = isAttachmentPreviewable(asset);
    const downloadable = canDownloadFile(asset);
    const canClick = previewable ? downloadable || isAttachmentImage(asset) : downloadable;
    return (
      <>
        <div className={cn("flex min-w-0 items-center gap-2", className)} title={asset.name}>
          <span className="shrink-0">{getFileIcon(normalizeFileIconKey(asset.name), 16)}</span>
          {canClick ? (
            <button
              type="button"
              onClick={() =>
                previewable ? requestPreview(asset) : triggerParsedAttachmentDownload(workspaceSlug, asset)
              }
              className={cn(
                "min-w-0 truncate text-left font-medium text-primary hover:text-accent-primary hover:underline",
                primaryTextClass
              )}
            >
              {asset.name}
            </button>
          ) : (
            <span className={cn("min-w-0 truncate font-medium text-primary", primaryTextClass)}>{asset.name}</span>
          )}
        </div>
        {previewModals}
      </>
    );
  }

  if (colKey === "file_description") {
    if (!asset.description) {
      return <span className={cn("text-12 text-placeholder", className)}>—</span>;
    }
    return (
      <>
        <div className={cn("flex min-w-0 items-center gap-1.5", className)}>
          <span className={cn("min-w-0 flex-1 truncate text-secondary", primaryTextClass)} title={asset.description}>
            {asset.description}
          </span>
          <button
            type="button"
            title="查看完整文件描述"
            aria-label="查看完整文件描述"
            onClick={() =>
              setDescModal({
                id: asset.asset_id,
                name: asset.name,
                description: asset.description ?? "",
                editable: false,
              })
            }
            className="inline-flex size-6 shrink-0 items-center justify-center rounded text-tertiary transition-colors hover:bg-layer-1 hover:text-primary"
          >
            <Maximize2 className="size-3" />
          </button>
        </div>
        <AttachmentDescriptionModal
          target={descModal}
          onClose={() => setDescModal(null)}
        />
      </>
    );
  }

  if (colKey === "file_type") {
    return (
      <span className={cn("whitespace-nowrap text-12 text-secondary", className)}>
        {formatParsedFileType(asset.name, asset.type)}
      </span>
    );
  }

  if (colKey === "file_size") {
    return (
      <span className={cn("whitespace-nowrap text-12 text-secondary tabular-nums", className)}>
        {formatAttachmentSize(asset.size)}
      </span>
    );
  }

  if (colKey === "uploader") {
    const uploaderName = (asset.created_by_name || "").trim();
    if (!uploaderName) {
      return <span className={cn("text-12 text-placeholder", className)}>—</span>;
    }
    return (
      <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-12 text-secondary", className)}>
        <span className="grid size-[18px] shrink-0 place-items-center rounded-full bg-accent-subtle text-10 font-semibold text-accent-primary">
          {uploaderName.slice(0, 1)}
        </span>
        <span>{uploaderName}</span>
      </span>
    );
  }

  // uploaded_at
  const datePart = formatAttachmentDate(asset.created_at);
  const timePart = formatAttachmentTime(asset.created_at);
  const fullTime = [datePart, timePart].filter((s) => s && s !== "—").join(" ") || "—";
  return (
    <span className={cn("whitespace-nowrap text-12 text-secondary tabular-nums", className)}>{fullTime}</span>
  );
};

export const RequirementParsedAttachmentEditor = ({
  field,
  value,
  workspaceSlug,
  variant = "grid",
  deferCommit = false,
  onChange,
}: {
  field: TRequirementField;
  value: TRequirementValue | undefined;
  workspaceSlug: string;
  variant?: "grid" | "compact" | "detail" | "modal";
  /** 内联文本失焦 / 回车才提交，避免在 onChange 即触发整行 PATCH 的表格与抽屉中逐字符发请求 */
  deferCommit?: boolean;
  onChange: (next: TRequirementValue) => void;
}) => {
  const asset = useMemo(() => normalizeAttachmentArray(value as TRequirementAssetRef[])[0] ?? null, [value]);
  const colKey = getParsedColumnKey(field) ?? "file_name";
  const [descModal, setDescModal] = useState<TAttachmentDescriptionTarget | null>(null);

  const isCompact = variant === "compact" || variant === "detail";
  const inputTextClass = isCompact ? "text-12" : "text-13";
  const boxHeightClass = isCompact ? "h-7" : "h-[30px]";

  if (!asset) {
    return (
      <div className={cn(variant === "grid" && "px-page-x py-2")}>
        <span className="text-12 text-placeholder">—</span>
      </div>
    );
  }

  if (isParsedActionsColumn(field)) {
    return (
      <div className={cn("flex min-h-7 items-center", variant === "grid" && "min-h-11 px-page-x py-1.5")}>
        <RequirementParsedAttachmentActionsCell value={value} workspaceSlug={workspaceSlug} />
      </div>
    );
  }

  if (colKey !== "file_name" && colKey !== "file_description") {
    return (
      <div className={cn("flex min-h-7 items-center", variant === "grid" && "min-h-11 px-page-x py-1.5")}>
        <RequirementParsedAttachmentValue
          field={field}
          value={value}
          workspaceSlug={workspaceSlug}
          variant={variant}
        />
      </div>
    );
  }

  if (colKey === "file_name") {
    const { base, ext } = splitAttachmentFilename(asset.name);
    const isBlank = isAttachmentBaseNameBlank(asset.name);

    const updateBaseName = (nextBase: string) => {
      onChange([{ ...asset, name: `${nextBase}${ext}` }]);
    };

    return (
      <div
        className={cn(
          "flex w-full min-w-0 items-center gap-2",
          isCompact && "min-w-[200px]",
          variant === "grid" && "min-h-11 px-page-x py-1.5"
        )}
      >
        <span className="shrink-0">{getFileIcon(normalizeFileIconKey(asset.name), 16)}</span>
        <div
          className={cn(
            "flex min-w-0 flex-1 items-center overflow-hidden rounded-md border bg-layer-2 transition-colors focus-within:border-accent-strong",
            boxHeightClass,
            isBlank ? "border-danger-primary ring-1 ring-danger-primary/20" : "border-subtle-1"
          )}
        >
          {deferCommit ? (
            <RequirementCodeInput
              value={base}
              onCommit={updateBaseName}
              placeholder="文件名称"
              className={cn(
                "h-full min-w-0 flex-1 bg-transparent px-2 text-primary outline-none placeholder:text-placeholder",
                inputTextClass
              )}
            />
          ) : (
            <input
              type="text"
              value={base}
              onChange={(event) => updateBaseName(event.target.value)}
              placeholder="文件名称"
              className={cn(
                "h-full min-w-0 flex-1 bg-transparent px-2 text-primary outline-none placeholder:text-placeholder",
                inputTextClass
              )}
            />
          )}
          {ext && (
            <span className="inline-flex h-full shrink-0 items-center border-l border-subtle bg-surface-2 px-1.5 text-11 text-tertiary select-none">
              {ext}
            </span>
          )}
        </div>
      </div>
    );
  }

  // file_description
  const updateDescription = (nextDesc: string) => {
    onChange([{ ...asset, description: nextDesc }]);
  };

  return (
    <>
      <div
        className={cn(
          "flex min-w-[160px] items-center",
          variant === "grid" && "min-h-11 px-page-x py-1.5"
        )}
      >
        <div
          className={cn(
            "flex w-full items-center overflow-hidden rounded-md border border-subtle-1 bg-layer-2 transition-colors focus-within:border-accent-strong",
            boxHeightClass
          )}
        >
          {deferCommit ? (
            <DraftInput
              value={asset.description ?? ""}
              maxLength={500}
              onCommit={updateDescription}
              placeholder="请输入文件描述"
              className={cn(
                "h-full min-w-0 flex-1 bg-transparent px-2.5 text-primary outline-none placeholder:text-placeholder",
                inputTextClass
              )}
            />
          ) : (
            <input
              type="text"
              maxLength={500}
              value={asset.description ?? ""}
              onChange={(event) => updateDescription(event.target.value)}
              placeholder="请输入文件描述"
              className={cn(
                "h-full min-w-0 flex-1 bg-transparent px-2.5 text-primary outline-none placeholder:text-placeholder",
                inputTextClass
              )}
            />
          )}
          <button
            type="button"
            title="放大编辑文件描述"
            aria-label="放大编辑文件描述"
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              const inputEl = event.currentTarget.parentElement?.querySelector("input");
              const liveDesc = inputEl ? inputEl.value : (asset.description ?? "");
              setDescModal({
                id: asset.asset_id,
                name: asset.name,
                description: liveDesc,
                editable: true,
              });
            }}
            className="inline-flex h-full w-7 shrink-0 items-center justify-center border-l border-subtle text-tertiary transition-colors hover:bg-surface-2 hover:text-primary"
          >
            <Maximize2 className="size-3.5" />
          </button>
        </div>
      </div>
      <AttachmentDescriptionModal
        target={descModal}
        onClose={() => setDescModal(null)}
        onSave={(_, nextDesc) => updateDescription(nextDesc)}
      />
    </>
  );
};

export type TParsedSubformRowsUpdater = (
  updater: (currentRows: TRequirementFormRow[]) => TRequirementFormRow[],
  meta?: { affectedRowIds: string[]; replacedAssetIds: string[] }
) => void;

type TPendingConflictItem = TParsedAttachmentConflictEntry & {
  file: File;
  foldedName: string;
  targetRowId: string;
  oldAssetId: string;
};

type TPendingConflictState = {
  form: TRequirementField;
  parsedFieldId: string;
  entityId?: string;
  fallbackUpload?: (file: File, imageOnly: boolean) => Promise<TRequirementAssetRef>;
  applyRows: TParsedSubformRowsUpdater;
  passedCount: number;
  items: TPendingConflictItem[];
};

/**
 * 共享钩子：将用户选定或拖入的 1..N 个本地文件上传至工作区资产存储，并构造按文件成行的子表单行数组。
 * - 不重复的文件直接上传并写入子表单行；
 * - 同名冲突的文件弹出确认框，支持「覆盖同名文件」（原地更新该行文件资产、保留原行描述与自定义列值）或「取消上传」。
 */
export const useParsedSubformFileUploader = ({
  workspaceSlug,
  onAssetUpload,
}: {
  workspaceSlug: string;
  onAssetUpload?: (assetId: string) => void;
}) => {
  const { data: currentUser } = useUser();
  const [uploadingCount, setUploadingCount] = useState(0);
  const [pendingConflict, setPendingConflict] = useState<TPendingConflictState | null>(null);
  const [isOverwriting, setIsOverwriting] = useState(false);

  const currentUserName = useMemo(() => {
    if (!currentUser) return "";
    const display = (currentUser.display_name || "").trim();
    if (display) return display;
    const full = `${currentUser.first_name || ""} ${currentUser.last_name || ""}`.trim();
    return full || currentUser.email || "";
  }, [currentUser]);

  const uploadSingleFileAsset = useCallback(
    async ({
      file,
      idx,
      entityId,
      fallbackUpload,
    }: {
      file: File;
      idx: number;
      entityId?: string;
      fallbackUpload?: (file: File, imageOnly: boolean) => Promise<TRequirementAssetRef>;
    }): Promise<TRequirementAssetRef | null> => {
      const taskId = `parsed_sub_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`;
      registerCustomAttachmentUpload(taskId);
      try {
        const nowIso = new Date().toISOString();
        if (entityId && workspaceSlug) {
          const res = await fileService.uploadWorkspaceAsset(
            workspaceSlug,
            {
              entity_identifier: entityId,
              entity_type: EFileAssetType.REQUIREMENT_ATTACHMENT,
            },
            file
          );
          onAssetUpload?.(res.asset_id);
          return {
            asset_id: res.asset_id,
            name: file.name,
            description: "",
            type: file.type || "application/octet-stream",
            size: file.size,
            created_by: currentUser?.id ?? null,
            created_by_name: currentUserName,
            created_at: nowIso,
            updated_at: nowIso,
            can_download: true,
          };
        }
        if (fallbackUpload) {
          const up = await fallbackUpload(file, false);
          return {
            ...up,
            description: up.description ?? "",
            created_by: up.created_by ?? currentUser?.id ?? null,
            created_by_name: up.created_by_name || currentUserName,
            created_at: up.created_at ?? nowIso,
            updated_at: up.updated_at ?? nowIso,
            can_download: up.can_download ?? true,
          };
        }
        return null;
      } catch (err: unknown) {
        const errMsg =
          (err as { error?: string; message?: string })?.error ||
          (err as { message?: string })?.message ||
          `文件「${file.name}」上传失败`;
        setToast({
          type: TOAST_TYPE.ERROR,
          title: "上传失败",
          message: errMsg,
        });
        return null;
      } finally {
        unregisterCustomAttachmentUpload(taskId);
        setUploadingCount((c) => Math.max(0, c - 1));
      }
    },
    [currentUser?.id, currentUserName, onAssetUpload, workspaceSlug]
  );

  const uploadFilesToFormRows = useCallback(
    async ({
      files,
      form,
      existingRows = [],
      entityId,
      fallbackUpload,
      applyRows,
    }: {
      files: File[];
      form: TRequirementField;
      existingRows?: TRequirementFormRow[];
      entityId?: string;
      fallbackUpload?: (file: File, imageOnly: boolean) => Promise<TRequirementAssetRef>;
      applyRows: TParsedSubformRowsUpdater;
    }): Promise<TRequirementFormRow[]> => {
      const parsedChild = getActiveParsedAttachmentChild(form.children);
      const parsedFieldId = parsedChild ? getSubformColumnDataFieldId(parsedChild) : null;
      if (!parsedFieldId || files.length === 0) return [];

      // 索引现有子表单行文件名（大小写不敏感）
      const existingByFolded = new Map<string, { rowId: string; asset: TRequirementAssetRef }>();
      for (const row of existingRows) {
        const asset = getFormRowFileAsset(form, row);
        const cleanName = (asset?.name ?? "").trim();
        const folded = cleanName.toLocaleLowerCase();
        if (asset && folded && !existingByFolded.has(folded)) {
          existingByFolded.set(folded, { rowId: row.id, asset });
        }
      }

      // 同批次内若自身包含同名文件，按出现顺序去重并保留最后一个
      const orderedBatchKeys: string[] = [];
      const batchByKey = new Map<string, File>();
      const unnamedFiles: File[] = [];
      for (const file of files) {
        const cleanName = (file.name || "").trim();
        const folded = cleanName.toLocaleLowerCase();
        if (!folded) {
          unnamedFiles.push(file);
          continue;
        }
        if (!batchByKey.has(folded)) {
          orderedBatchKeys.push(folded);
        }
        batchByKey.set(folded, file);
      }

      const uniqueFiles: File[] = [];
      const conflictItems: TPendingConflictItem[] = [];
      for (const folded of orderedBatchKeys) {
        const file = batchByKey.get(folded)!;
        const existing = existingByFolded.get(folded);
        if (existing) {
          conflictItems.push({
            key: `${existing.rowId}_${folded}`,
            file,
            foldedName: folded,
            targetRowId: existing.rowId,
            oldAssetId: existing.asset.asset_id,
            filename: (file.name || existing.asset.name).trim(),
            oldSize: existing.asset.size ?? 0,
            newSize: file.size ?? 0,
          });
        } else {
          uniqueFiles.push(file);
        }
      }
      uniqueFiles.push(...unnamedFiles);

      // 不重复的文件直接上传并即刻写入子表单，不被同名冲突阻塞
      let createdRows: TRequirementFormRow[] = [];
      if (uniqueFiles.length > 0) {
        const customChildren = form.children.filter(
          (child) => child.is_active && getSubformColumnDataFieldId(child) !== parsedFieldId
        );
        setUploadingCount((c) => c + uniqueFiles.length);
        try {
          const results = await Promise.all(
            uniqueFiles.map(async (file, idx): Promise<TRequirementFormRow | null> => {
              const uploadedItem = await uploadSingleFileAsset({
                file,
                idx,
                entityId,
                fallbackUpload,
              });
              if (!uploadedItem) return null;
              return {
                id: uuidv4(),
                values: {
                  ...createEmptyRequirementData(customChildren),
                  [parsedFieldId]: [uploadedItem],
                },
              };
            })
          );
          createdRows = results.filter((row): row is TRequirementFormRow => row !== null);
        } catch {
          // 单文件错误已在 uploadSingleFileAsset 内提示
        }

        if (createdRows.length > 0) {
          applyRows((currentRows) => [...currentRows, ...createdRows], {
            affectedRowIds: createdRows.map((row) => row.id),
            replacedAssetIds: [],
          });
        }
      }

      // 同名冲突文件暂存弹窗确认
      if (conflictItems.length > 0) {
        setPendingConflict({
          form,
          parsedFieldId,
          entityId,
          fallbackUpload,
          applyRows,
          passedCount: createdRows.length,
          items: conflictItems,
        });
      }

      return createdRows;
    },
    [uploadSingleFileAsset]
  );

  const handleCancelConflict = useCallback(() => {
    if (isOverwriting) return;
    setPendingConflict(null);
  }, [isOverwriting]);

  const handleConfirmOverwrite = useCallback(async () => {
    if (!pendingConflict || isOverwriting) return;
    const snapshot = pendingConflict;
    setIsOverwriting(true);
    setUploadingCount((c) => c + snapshot.items.length);

    try {
      const results = await Promise.all(
        snapshot.items.map(async (item, idx) => {
          const uploadedAsset = await uploadSingleFileAsset({
            file: item.file,
            idx,
            entityId: snapshot.entityId,
            fallbackUpload: snapshot.fallbackUpload,
          });
          return uploadedAsset ? { item, uploadedAsset } : null;
        })
      );
      const succeeded = results.filter(
        (entry): entry is { item: TPendingConflictItem; uploadedAsset: TRequirementAssetRef } => entry !== null
      );

      if (succeeded.length > 0) {
        const byRowId = new Map(succeeded.map((entry) => [entry.item.targetRowId, entry]));
        const replacedAssetIds = succeeded
          .filter((entry) => entry.item.oldAssetId && entry.item.oldAssetId !== entry.uploadedAsset.asset_id)
          .map((entry) => entry.item.oldAssetId);

        snapshot.applyRows(
          (currentRows) => {
            const existingRowIds = new Set(currentRows.map((row) => row.id));
            const fallbackByFolded = new Map(
              succeeded
                .filter((entry) => !existingRowIds.has(entry.item.targetRowId))
                .map((entry) => [entry.item.foldedName, entry])
            );
            const usedFallbackFolded = new Set<string>();
            let changed = false;
            const nextRows = currentRows.map((row) => {
              const prevAsset = getFormRowFileAsset(snapshot.form, row);
              const prevFolded = (prevAsset?.name ?? "").trim().toLocaleLowerCase();
              let matched = byRowId.get(row.id);
              if (!matched && prevFolded && !usedFallbackFolded.has(prevFolded)) {
                matched = fallbackByFolded.get(prevFolded);
                if (matched) usedFallbackFolded.add(prevFolded);
              }
              if (!matched) return row;
              changed = true;
              const mergedAsset: TRequirementAssetRef = {
                ...matched.uploadedAsset,
                // 原地覆盖仅替换文件本身，保留原行已填写的文件描述及自定义列属性
                description: prevAsset?.description ?? matched.uploadedAsset.description ?? "",
              };
              return {
                ...row,
                values: {
                  ...row.values,
                  [snapshot.parsedFieldId]: [mergedAsset],
                },
              };
            });
            return changed ? nextRows : currentRows;
          },
          {
            affectedRowIds: succeeded.map((entry) => entry.item.targetRowId),
            replacedAssetIds,
          }
        );
      }
    } finally {
      setIsOverwriting(false);
      setPendingConflict(null);
    }
  }, [isOverwriting, pendingConflict, uploadSingleFileAsset]);

  const conflictModal = (
    <ParsedAttachmentConflictModal
      open={pendingConflict !== null}
      passedCount={pendingConflict?.passedCount ?? 0}
      conflicts={pendingConflict?.items ?? []}
      isSubmitting={isOverwriting}
      onCancel={handleCancelConflict}
      onOverwrite={() => void handleConfirmOverwrite()}
    />
  );

  return {
    isUploading: uploadingCount > 0,
    uploadFilesToFormRows,
    conflictModal,
  };
};

export const ObservedRequirementParsedAttachmentEditor = observer(RequirementParsedAttachmentEditor);
