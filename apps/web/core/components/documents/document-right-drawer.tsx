import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import type { TPage, TPageAttachment, TPageVersion } from "@plane/types";
import { cn } from "@plane/utils";
import type {
  TPageRelatedEntityItem,
  TPageRelationEntityType,
  TPageRelationsResponse,
} from "@/services/page/page-relation.service";
import { DocumentHistoryPanel } from "./document-history-panel";
import { DocumentRelationsPanel } from "./document-relations-panel";
import { formatDocRelativeTime, getFileExtBadgeMeta } from "./document-ui.helper";
import { formatDocFileSize } from "./markdown-import.helper";

export type TDocumentSidePanel = "history" | "attachments" | "relations" | null;

type Props = {
  activePanel: TDocumentSidePanel;
  onClose: () => void;
  page: TPage;
  isEditable: boolean;
  canEdit: boolean;
  canCreate: boolean;
  attachments: TPageAttachment[];
  isUploadingAttachment: boolean;
  onUploadAttachment: (file: File) => Promise<TPageAttachment | null>;
  onPreviewAttachment: (att: TPageAttachment) => void;
  onDownloadAttachment: (att: TPageAttachment) => void;
  onInsertAttachmentCard: (att: TPageAttachment) => void;
  onRequestDeleteAttachment: (att: TPageAttachment) => void;
  versions: TPageVersion[];
  isVersionsLoading: boolean;
  activePreviewVersionId: string | null;
  onFetchVersions: () => Promise<void> | void;
  onSelectVersion: (versionId: string | null) => void;
  onOpenCreateNamedVersion: () => void;
  onOpenEditNamedVersion: (version: TPageVersion) => void;
  onRequestRestoreVersion: (version: TPageVersion) => void;
  onRequestCopyVersion: (version: TPageVersion) => void;
  onRequestUnmarkNamedVersion: (version: TPageVersion) => void;
  relations: TPageRelationsResponse;
  isRelationsLoading: boolean;
  onFetchRelations: () => Promise<void> | void;
  onOpenRelationPicker: (kind: "issue" | "requirement" | "cycle" | "release") => void;
  onUnlinkRelation: (entityType: TPageRelationEntityType, entityId: string) => Promise<void>;
  onClickRelationEntity: (item: TPageRelatedEntityItem) => void;
};

export function DocumentRightDrawer(props: Props) {
  const {
    activePanel,
    onClose,
    page,
    isEditable,
    canEdit,
    canCreate,
    attachments,
    isUploadingAttachment,
    onUploadAttachment,
    onPreviewAttachment,
    onDownloadAttachment,
    onInsertAttachmentCard,
    onRequestDeleteAttachment,
    versions,
    isVersionsLoading,
    activePreviewVersionId,
    onFetchVersions,
    onSelectVersion,
    onOpenCreateNamedVersion,
    onOpenEditNamedVersion,
    onRequestRestoreVersion,
    onRequestCopyVersion,
    onRequestUnmarkNamedVersion,
    relations,
    isRelationsLoading,
    onFetchRelations,
    onOpenRelationPicker,
    onUnlinkRelation,
    onClickRelationEntity,
  } = props;

  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (activePanel === "history" && page.id) {
      void onFetchVersions();
    }
    if (activePanel === "relations" && page.id) {
      void onFetchRelations();
    }
  }, [activePanel, page.id, onFetchVersions, onFetchRelations]);

  if (!activePanel) return null;

  return (
    <aside className="flex h-full w-[324px] shrink-0 flex-col border-l border-subtle bg-surface-1">
      {activePanel === "history" ? (
        <DocumentHistoryPanel
          page={page}
          versions={versions}
          isVersionsLoading={isVersionsLoading}
          activePreviewVersionId={activePreviewVersionId}
          canEdit={canEdit}
          canCreate={canCreate}
          onClose={onClose}
          onSelectVersion={onSelectVersion}
          onOpenCreateNamedVersion={onOpenCreateNamedVersion}
          onOpenEditNamedVersion={onOpenEditNamedVersion}
          onRequestRestoreVersion={onRequestRestoreVersion}
          onRequestCopyVersion={onRequestCopyVersion}
          onRequestUnmarkNamedVersion={onRequestUnmarkNamedVersion}
        />
      ) : activePanel === "relations" ? (
        <DocumentRelationsPanel
          relations={relations}
          isLoading={isRelationsLoading}
          isEditable={isEditable}
          onClose={onClose}
          onOpenPicker={onOpenRelationPicker}
          onUnlink={onUnlinkRelation}
          onClickEntity={onClickRelationEntity}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex h-[50px] shrink-0 items-center justify-between border-b border-subtle pr-3 pl-4.5">
            <span className="text-[14.5px] font-semibold text-primary">
              {t("project_page.labels.attachments_count", { count: attachments.length })}
            </span>
            <button
              type="button"
              onClick={onClose}
              title="关闭附件面板"
              className="grid size-7 place-items-center rounded-md text-secondary transition-colors hover:bg-layer-1 hover:text-primary"
            >
              <X className="size-4" />
            </button>
          </div>

          <div className="vertical-scrollbar scrollbar-sm flex-1 overflow-y-auto p-4">
            {isEditable && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    files.forEach((f) => void onUploadAttachment(f));
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  disabled={isUploadingAttachment}
                  onClick={() => fileInputRef.current?.click()}
                  className="mb-3 flex h-9 w-full items-center justify-center rounded-lg border border-dashed border-strong bg-surface-2/70 text-[13px] font-medium text-secondary transition-colors hover:border-[#3370FF] hover:bg-[#3370FF]/8 hover:text-[#3370FF] disabled:opacity-50 dark:hover:text-[#7BA4FF]"
                >
                  {isUploadingAttachment ? "正在上传..." : "上传附件"}
                </button>
              </>
            )}

            {attachments.length === 0 ? (
              <div className="py-10 text-center text-[13px] text-placeholder">{t("project_page.states.no_attachments")}</div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {attachments.map((att) => {
                  const extMeta = getFileExtBadgeMeta(att.name);
                  return (
                    <div
                      key={att.id}
                      className="flex items-start gap-2.5 rounded-lg border border-subtle bg-surface-1 p-3 transition-colors hover:border-strong"
                    >
                      <div
                        className={`text-[10px] ${cn(
                          "grid h-9 w-9.5 shrink-0 place-items-center rounded-md font-bold tracking-tight",
                          extMeta.className
                        )}`}
                      >
                        {extMeta.label}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13.5px] font-medium text-primary" title={att.name}>
                          {att.name}
                        </div>
                        <div className="mt-0.5 text-[12px] text-tertiary">
                          {formatDocFileSize(att.size)}
                          {att.created_by_detail?.display_name ? ` · ${att.created_by_detail.display_name}` : ""}
                          {att.created_at ? ` · ${formatDocRelativeTime(att.created_at)}` : ""}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onPreviewAttachment(att)}
                            className="text-[12.5px] font-medium text-[#3370FF] hover:underline dark:text-[#5B8CFF]"
                          >
                            预览
                          </button>
                          <button
                            type="button"
                            onClick={() => onDownloadAttachment(att)}
                            className="text-[12.5px] font-medium text-[#3370FF] hover:underline dark:text-[#5B8CFF]"
                          >
                            下载
                          </button>
                          {isEditable && (
                            <>
                              <button
                                type="button"
                                onClick={() => onInsertAttachmentCard(att)}
                                className="text-[12.5px] font-medium text-secondary hover:text-primary hover:underline"
                              >
                                插入正文
                              </button>
                              <button
                                type="button"
                                onClick={() => onRequestDeleteAttachment(att)}
                                className="text-[12.5px] font-medium text-danger-primary hover:underline"
                              >
                                删除
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
