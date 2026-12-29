/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo, type MutableRefObject } from "react";
import { observer } from "mobx-react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TIssueServiceType } from "@plane/types";
import { EIssueServiceType } from "@plane/types";
// components
import {
  UniversalAttachmentPanel,
  type TExternalUploadTask,
  type TUniversalAttachmentItem,
  type TUniversalAttachmentPanelHandle,
} from "@/components/common/custom-attachment";
// hooks
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useMember } from "@/hooks/store/use-member";
import { useFileSize } from "@/plane-web/hooks/use-file-size";
// types
import { getAttachmentUploadErrorToast, type TAttachmentHelpers } from "../issue-detail-widgets/attachments/helper";
import { useIssueAttachmentPreview } from "./use-issue-attachment-preview";

type TIssueAttachmentItemList = {
  workspaceSlug: string;
  projectId: string;
  issueId: string;
  attachmentHelpers: TAttachmentHelpers;
  disabled?: boolean;
  issueServiceType?: TIssueServiceType;
  panelRef?: MutableRefObject<TUniversalAttachmentPanelHandle | null>;
};

export const IssueAttachmentItemList = observer(function IssueAttachmentItemList(props: TIssueAttachmentItemList) {
  const {
    workspaceSlug,
    projectId,
    issueId,
    attachmentHelpers,
    disabled = false,
    issueServiceType = EIssueServiceType.ISSUES,
    panelRef,
  } = props;
  const { t } = useTranslation();
  const {
    attachment: { getAttachmentsByIssueId, getAttachmentById, downloadAttachment },
    fetchActivities,
  } = useIssueDetail(issueServiceType);
  const { getUserDetails } = useMember();
  const { maxFileSize } = useFileSize();
  const { operations: attachmentOperations, snapshot: attachmentSnapshot } = attachmentHelpers;
  const {
    createBatch: createAttachmentBatch,
    update: updateAttachment,
    remove: removeAttachment,
    download: downloadFile,
  } = attachmentOperations;
  const { uploadStatus } = attachmentSnapshot;

  const { requestPreview, previewModals } = useIssueAttachmentPreview({
    workspaceSlug,
    projectId,
    issueId,
    issueServiceType,
  });

  const attachmentIds = getAttachmentsByIssueId(issueId) ?? [];

  const items: TUniversalAttachmentItem[] = useMemo(
    () =>
      attachmentIds
        .map((id) => getAttachmentById(id))
        .filter((att): att is NonNullable<typeof att> => Boolean(att))
        .map((att) => {
          const uploader = att.created_by ? getUserDetails(att.created_by) : undefined;
          const uploaderName =
            att.created_by_name ||
            uploader?.display_name ||
            `${uploader?.first_name ?? ""} ${uploader?.last_name ?? ""}`.trim() ||
            "";
          return {
            id: att.id,
            name: att.attributes?.name ?? "",
            description: att.description ?? "",
            size: Number(att.attributes?.size ?? 0),
            type: att.attributes?.type ?? "",
            created_by: att.created_by ?? null,
            created_by_name: uploaderName,
            created_at: att.created_at ?? att.updated_at ?? null,
            updated_at: att.updated_at ?? att.created_at ?? null,
            can_download: att.can_download,
          };
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [attachmentIds, attachmentIds.map((id) => getAttachmentById(id)), getUserDetails]
  );

  const externalUploads: TExternalUploadTask[] = useMemo(
    () =>
      (uploadStatus ?? []).map((u) => ({
        id: u.id,
        name: u.name,
        size: u.size,
        progress: u.progress,
        done: u.done,
      })),
    [uploadStatus]
  );

  const handleFilesSelected = useCallback(
    (files: File[]) => {
      if (!workspaceSlug || !files.length) return;
      const valid: File[] = [];
      let rejectedCount = 0;
      for (const file of files) {
        if (file.size > maxFileSize) rejectedCount++;
        else valid.push(file);
      }
      if (rejectedCount > 0) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("toast.error"),
          message: t("attachment.file_size_limit", { size: Math.round(maxFileSize / 1024 / 1024) }),
        });
      }
      if (!valid.length) return;
      void createAttachmentBatch(valid)
        .then(({ failed }) => {
          for (const item of failed) {
            const currentError = getAttachmentUploadErrorToast(item.error, t);
            setToast({
              type: TOAST_TYPE.ERROR,
              title: currentError.title,
              message: currentError.message,
            });
          }
        })
        .finally(() => {
          fetchActivities(workspaceSlug, projectId, issueId);
        });
    },
    [createAttachmentBatch, fetchActivities, issueId, maxFileSize, projectId, t, workspaceSlug]
  );

  const resolveThumbnailUrl = useCallback(
    async (item: TUniversalAttachmentItem) => {
      try {
        const url = await downloadAttachment(workspaceSlug, projectId, issueId, item.id);
        return url || null;
      } catch {
        return null;
      }
    },
    [downloadAttachment, issueId, projectId, workspaceSlug]
  );

  return (
    <>
      {previewModals}
      <div className="w-full min-w-0 pt-1">
        <UniversalAttachmentPanel
          items={items}
          canUpload={!disabled}
          canEditMeta={!disabled}
          canDelete={!disabled}
          onFilesSelected={handleFilesSelected}
          externalUploads={externalUploads}
          onUpdateMeta={(id, patch) => updateAttachment(id, patch)}
          onDelete={(item) => removeAttachment(item.id)}
          onPreview={(item) => void requestPreview(item.id)}
          onDownload={(item) => void downloadFile(item.id)}
          resolveThumbnailUrl={resolveThumbnailUrl}
          confirmDelete
          panelRef={panelRef}
        />
      </div>
    </>
  );
});
