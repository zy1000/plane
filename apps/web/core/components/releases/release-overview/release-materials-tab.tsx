/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

"use client";

import React from "react";
import type { TFileUploadStatus } from "@/hooks/use-file-upload-progress";
import { ReleaseCyclesSection, ReleaseFilesSection, ReleasePlansSection } from "./release-scope-tab";

type Cycle = {
  id: string;
  name: string;
  status?: string | null;
  start_date?: string | null;
  end_date?: string | null;
};

type Plan = {
  id: string;
  name?: string | null;
  state?: string | null;
  begin_time?: string | null;
  end_time?: string | null;
  pass_rate?: Record<string, number> | null;
};

type FileItem = {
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

type Props = {
  workspaceSlug: string;
  projectId: string;
  cycles: Cycle[];
  cyclesLoading: boolean;
  cyclesError: string | null;
  plans: Plan[];
  plansLoading: boolean;
  plansError: string | null;
  cancelingPlanId: string | null;
  files: FileItem[];
  filesLoading: boolean;
  filesError: string | null;
  filesUploading?: boolean;
  filesDeletingId?: string | null;
  filesDownloadingId?: string | null;
  filesUploadStatuses?: TFileUploadStatus[];
  canManageReleaseCycles: boolean;
  canManageReleasePlans: boolean;
  canUploadReleaseFile: boolean;
  canEditReleaseFileMeta?: boolean;
  canDeleteReleaseFile: boolean;
  canDownloadReleaseFile: boolean;
  onOpenCycleAssociate: () => void;
  onCancelCycleAssociation: (cycleId: string) => Promise<void> | void;
  onOpenPlanAssociate: () => void;
  onCancelPlanAssociation: (planId: string) => Promise<void> | void;
  onUploadFile: (file: File, onProgress: (percent: number) => void) => Promise<void>;
  onUploadBatchComplete?: () => Promise<void> | void;
  onUpdateFileMeta: (fileId: string, patch: { name: string; description: string }) => Promise<void>;
  onDeleteFile: (fileId: string) => Promise<void> | void;
  onDownloadFile: (fileId: string, fileName: string) => Promise<void> | void;
  resolveFileUrl?: (fileId: string) => Promise<string | null>;
  onBatchDownloadFiles?: (fileIds: string[]) => Promise<void> | void;
  filesBatchDownloading?: boolean;
};

export const ReleaseMaterialsTab: React.FC<Props> = ({
  workspaceSlug,
  projectId,
  cycles,
  cyclesLoading,
  cyclesError,
  plans,
  plansLoading,
  plansError,
  cancelingPlanId,
  files,
  filesLoading,
  filesError,
  filesUploading,
  filesDeletingId,
  filesDownloadingId,
  filesUploadStatuses,
  canManageReleaseCycles,
  canManageReleasePlans,
  canUploadReleaseFile,
  canEditReleaseFileMeta,
  canDeleteReleaseFile,
  canDownloadReleaseFile,
  onOpenCycleAssociate,
  onCancelCycleAssociation,
  onOpenPlanAssociate,
  onCancelPlanAssociation,
  onUploadFile,
  onUploadBatchComplete,
  onUpdateFileMeta,
  onDeleteFile,
  onDownloadFile,
  resolveFileUrl,
  onBatchDownloadFiles,
  filesBatchDownloading,
}) => (
  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
    <ReleaseFilesSection
      className="md:col-span-2"
      files={files}
      filesLoading={filesLoading}
      filesError={filesError}
      filesUploading={filesUploading}
      filesDeletingId={filesDeletingId}
      filesDownloadingId={filesDownloadingId}
      filesBatchDownloading={filesBatchDownloading}
      uploadStatuses={filesUploadStatuses}
      canUploadReleaseFile={canUploadReleaseFile}
      canEditReleaseFileMeta={canEditReleaseFileMeta}
      canDeleteReleaseFile={canDeleteReleaseFile}
      canDownloadReleaseFile={canDownloadReleaseFile}
      onUploadFile={onUploadFile}
      onUploadBatchComplete={onUploadBatchComplete}
      onUpdateFileMeta={onUpdateFileMeta}
      onDeleteFile={onDeleteFile}
      onDownloadFile={onDownloadFile}
      resolveFileUrl={resolveFileUrl}
      onBatchDownloadFiles={onBatchDownloadFiles}
    />
    <ReleaseCyclesSection
      workspaceSlug={workspaceSlug}
      projectId={projectId}
      cycles={cycles}
      cyclesLoading={cyclesLoading}
      cyclesError={cyclesError}
      canManageReleaseCycles={canManageReleaseCycles}
      onOpenCycleAssociate={onOpenCycleAssociate}
      onCancelCycleAssociation={onCancelCycleAssociation}
    />
    <ReleasePlansSection
      workspaceSlug={workspaceSlug}
      projectId={projectId}
      plans={plans}
      plansLoading={plansLoading}
      plansError={plansError}
      cancelingPlanId={cancelingPlanId}
      canManageReleasePlans={canManageReleasePlans}
      onOpenPlanAssociate={onOpenPlanAssociate}
      onCancelPlanAssociation={onCancelPlanAssociation}
    />
  </div>
);
