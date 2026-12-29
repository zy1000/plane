/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

"use client";

import React, { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ClipboardList, FileText, Plus, Repeat, Unlink } from "lucide-react";
import { Modal, Popconfirm, Typography } from "antd";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { cn } from "@plane/utils";
import {
  type TUniversalAttachmentItem,
  UniversalAttachmentPanel,
  isAttachmentImage,
} from "@/components/common/custom-attachment";
import type { TFileUploadStatus } from "@/hooks/use-file-upload-progress";
import { formatReleaseOverviewDateRange } from "./release-format";
import { CycleStatusTag, PlanPassRate, PlanStateTag } from "./release-tags";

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

const SECTION_CARD = "flex min-h-[380px] min-w-0 flex-col rounded-xl border border-subtle bg-surface-1";
const SECTION_BODY = "flex min-h-0 min-w-0 flex-1 flex-col border-t border-subtle px-5 py-3";
const TABLE_HEAD_CLASS =
  "text-left text-xs text-secondary [&>th]:sticky [&>th]:top-0 [&>th]:z-10 [&>th]:bg-surface-1 [&>th]:shadow-[inset_0_-1px_0_var(--border-subtle)]";

const TableEmpty: React.FC<{ hint: string }> = ({ hint }) => (
  <div className="grid min-h-40 flex-1 place-items-center text-sm text-placeholder">{hint}</div>
);

const TableLoading: React.FC = () => (
  <div className="flex min-h-40 flex-1 items-center justify-center py-8 text-sm text-secondary">加载中...</div>
);

const SectionHeader: React.FC<{
  icon: React.ReactNode;
  title: string;
  count: number;
  actionIcon?: React.ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  actionLoading?: boolean;
  actionDisabled?: boolean;
  actionSize?: "sm" | "base" | "lg" | "xl";
  /** 渲染在主操作按钮左侧的额外操作 */
  actions?: React.ReactNode;
}> = ({
  icon,
  title,
  count,
  actionIcon,
  actionLabel,
  onAction,
  actionLoading,
  actionDisabled,
  actionSize = "lg",
  actions,
}) => {
  const isActionDisabled = !!actionDisabled || !!actionLoading;
  const showPrimaryAction = Boolean(actionLabel && onAction);

  return (
    <div className="flex items-center justify-between px-5 py-4">
      <div className="flex min-w-0 items-center gap-2">
        {icon}
        <h2 className="text-sm font-semibold text-primary">{title}</h2>
        <span className="rounded-full bg-layer-2 px-2 py-0.5 text-[11px] font-medium text-placeholder tabular-nums">
          {count}
        </span>
      </div>
      {(actions || showPrimaryAction) && (
        <div className="flex items-center gap-2">
          {actions}
          {showPrimaryAction && (
            <Button
              variant="secondary"
              size={actionSize}
              onClick={() => {
                if (isActionDisabled) return;
                onAction?.();
              }}
              loading={actionLoading}
              disabled={isActionDisabled}
              aria-disabled={isActionDisabled}
              className={cn(isActionDisabled && "cursor-not-allowed opacity-60")}
            >
              {actionIcon}
              <span className="ml-1">{actionLabel}</span>
            </Button>
          )}
        </div>
      )}
    </div>
  );
};

type CyclesSectionProps = {
  workspaceSlug: string;
  projectId: string;
  cycles: Cycle[];
  cyclesLoading: boolean;
  cyclesError: string | null;
  canManageReleaseCycles: boolean;
  onOpenCycleAssociate: () => void;
  onCancelCycleAssociation: (cycleId: string) => Promise<void> | void;
  className?: string;
};

export const ReleaseCyclesSection: React.FC<CyclesSectionProps> = ({
  workspaceSlug,
  projectId,
  cycles,
  cyclesLoading,
  cyclesError,
  canManageReleaseCycles,
  onOpenCycleAssociate,
  onCancelCycleAssociation,
  className,
}) => {
  const router = useRouter();
  return (
    <section className={cn(SECTION_CARD, className)}>
      <SectionHeader
        icon={<Repeat className="h-4 w-4 text-[#1677ff]" aria-hidden />}
        title="关联迭代"
        count={cycles.length}
        actionIcon={<Plus className="h-3.5 w-3.5" aria-hidden />}
        actionLabel="关联迭代"
        onAction={() => {
          if (!canManageReleaseCycles) return;
          onOpenCycleAssociate();
        }}
        actionDisabled={!canManageReleaseCycles}
      />
      <div className={SECTION_BODY}>
        {cyclesLoading ? (
          <TableLoading />
        ) : cyclesError ? (
          <p className="text-sm text-danger-primary">{cyclesError}</p>
        ) : cycles.length === 0 ? (
          <TableEmpty hint="暂无关联迭代" />
        ) : (
          <div className="min-h-0 flex-1 overflow-x-auto">
            <table className="min-w-full table-fixed">
              <thead>
                <tr className={TABLE_HEAD_CLASS}>
                  <th className="w-2/5 px-2 py-2 text-sm font-medium text-primary">迭代</th>
                  <th className="w-1/5 px-2 py-2 text-sm font-medium text-primary">状态</th>
                  <th className="w-1/4 px-2 py-2 text-sm font-medium text-primary tabular-nums">日期</th>
                  <th className="w-[120px] py-2 pr-2 pl-10 text-left text-sm font-medium text-primary">操作</th>
                </tr>
              </thead>
              <tbody>
                {cycles.map((c) => (
                  <tr key={c.id} className="border-b border-subtle last:border-b-0 hover:bg-layer-1">
                    <td className="truncate px-2 py-2 text-sm text-primary" title={c.name}>
                      {c.id ? (
                        <button
                          type="button"
                          className="cursor-pointer truncate text-left text-sm text-primary hover:underline"
                          onClick={() => router.push(`/${workspaceSlug}/projects/${projectId}/cycles/${c.id}/overview`)}
                        >
                          {c.name}
                        </button>
                      ) : (
                        c.name
                      )}
                    </td>
                    <td className="px-2 py-2 text-sm text-primary">
                      <CycleStatusTag cycle={c} />
                    </td>
                    <td className="px-2 py-2 text-sm whitespace-nowrap text-primary tabular-nums">
                      {formatReleaseOverviewDateRange(c.start_date, c.end_date)}
                    </td>
                    <td className="py-2 pr-2 pl-10 text-left">
                      <Popconfirm
                        title="确定取消该迭代的关联吗？"
                        okText="取消关联"
                        cancelText="取消"
                        disabled={!canManageReleaseCycles}
                        onConfirm={() => void onCancelCycleAssociation(c.id)}
                      >
                        <Button
                          variant="link-neutral"
                          className="p-0"
                          disabled={!canManageReleaseCycles}
                          aria-label="取消关联"
                        >
                          <Unlink className="h-3.5 w-3.5" />
                        </Button>
                      </Popconfirm>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};

type PlansSectionProps = {
  workspaceSlug: string;
  projectId: string;
  plans: Plan[];
  plansLoading: boolean;
  plansError: string | null;
  cancelingPlanId: string | null;
  canManageReleasePlans: boolean;
  onOpenPlanAssociate: () => void;
  onCancelPlanAssociation: (planId: string) => Promise<void> | void;
  className?: string;
};

export const ReleasePlansSection: React.FC<PlansSectionProps> = ({
  workspaceSlug,
  projectId,
  plans,
  plansLoading,
  plansError,
  cancelingPlanId,
  canManageReleasePlans,
  onOpenPlanAssociate,
  onCancelPlanAssociation,
  className,
}) => {
  const router = useRouter();
  return (
    <section className={cn(SECTION_CARD, className)}>
      <SectionHeader
        icon={<ClipboardList className="h-4 w-4 text-[#6366f1]" aria-hidden />}
        title="测试计划"
        count={plans.length}
        actionIcon={<Plus className="h-3.5 w-3.5" aria-hidden />}
        actionLabel="关联测试计划"
        onAction={() => {
          if (!canManageReleasePlans) return;
          onOpenPlanAssociate();
        }}
        actionDisabled={!canManageReleasePlans}
      />
      <div className={SECTION_BODY}>
        {plansLoading ? (
          <TableLoading />
        ) : plansError ? (
          <p className="text-sm text-danger-primary">{plansError}</p>
        ) : plans.length === 0 ? (
          <TableEmpty hint="暂无关联测试计划" />
        ) : (
          <div className="min-h-0 flex-1 overflow-x-auto">
            <table className="min-w-full table-fixed">
              <thead>
                <tr className={TABLE_HEAD_CLASS}>
                  <th className="w-1/3 px-2 py-2 text-sm font-medium text-primary">测试计划</th>
                  <th className="w-1/6 px-2 py-2 text-sm font-medium text-primary">状态</th>
                  <th className="w-1/6 px-2 py-2 text-sm font-medium text-primary">通过率</th>
                  <th className="w-1/4 px-2 py-2 text-sm font-medium text-primary tabular-nums">日期</th>
                  <th className="w-[120px] py-2 pr-2 pl-10 text-left text-sm font-medium text-primary">操作</th>
                </tr>
              </thead>
              <tbody>
                {plans.map((p) => (
                  <tr key={p.id} className="border-b border-subtle last:border-b-0 hover:bg-layer-1">
                    <td className="truncate px-2 py-2 text-sm text-primary" title={p.name ?? "-"}>
                      {p.id ? (
                        <button
                          type="button"
                          className="cursor-pointer truncate text-left text-sm text-primary hover:underline"
                          onClick={() =>
                            router.push(`/${workspaceSlug}/projects/${projectId}/testhub/plan-cases?planId=${p.id}`)
                          }
                        >
                          {p.name ?? "-"}
                        </button>
                      ) : (
                        (p.name ?? "-")
                      )}
                    </td>
                    <td className="px-2 py-2">
                      <PlanStateTag state={p.state} />
                    </td>
                    <td className="px-2 py-2">
                      <PlanPassRate passRate={p.pass_rate} />
                    </td>
                    <td className="px-2 py-2 text-sm whitespace-nowrap text-primary tabular-nums">
                      {formatReleaseOverviewDateRange(p.begin_time, p.end_time)}
                    </td>
                    <td className="py-2 pr-2 pl-10 text-left" onClick={(e) => e.stopPropagation()}>
                      <Popconfirm
                        title="确定取消该测试计划的关联吗？"
                        okText="取消关联"
                        cancelText="取消"
                        disabled={!canManageReleasePlans}
                        onConfirm={() => void onCancelPlanAssociation(p.id)}
                      >
                        <Button
                          variant="link-neutral"
                          className="p-0"
                          loading={cancelingPlanId === p.id}
                          disabled={cancelingPlanId === p.id || !canManageReleasePlans}
                          aria-label="取消关联"
                        >
                          <Unlink className="h-3.5 w-3.5" />
                        </Button>
                      </Popconfirm>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};

type FilesSectionProps = {
  files: FileItem[];
  filesLoading: boolean;
  filesError: string | null;
  filesUploading?: boolean;
  filesDeletingId?: string | null;
  filesDownloadingId?: string | null;
  canUploadReleaseFile?: boolean;
  canEditReleaseFileMeta?: boolean;
  canDeleteReleaseFile?: boolean;
  canDownloadReleaseFile?: boolean;
  onTriggerUploadFile?: () => void;
  onUploadFile?: (file: File, onProgress: (percent: number) => void) => Promise<void>;
  onUploadBatchComplete?: () => Promise<void> | void;
  onUpdateFileMeta?: (fileId: string, patch: { name: string; description: string }) => Promise<void>;
  onDeleteFile: (fileId: string) => Promise<void> | void;
  onDownloadFile: (fileId: string, fileName: string) => Promise<void> | void;
  resolveFileUrl?: (fileId: string) => Promise<string | null>;
  /** 传入后才会展示勾选列与批量下载入口 */
  onBatchDownloadFiles?: (fileIds: string[]) => Promise<void> | void;
  filesBatchDownloading?: boolean;
  uploadStatuses?: TFileUploadStatus[];
  className?: string;
};

export const ReleaseFilesSection: React.FC<FilesSectionProps> = ({
  files,
  filesLoading,
  filesError,
  canUploadReleaseFile = true,
  canEditReleaseFileMeta,
  canDeleteReleaseFile = true,
  canDownloadReleaseFile = true,
  onUploadFile,
  onUploadBatchComplete,
  onUpdateFileMeta,
  onDeleteFile,
  onDownloadFile,
  resolveFileUrl,
  onBatchDownloadFiles,
  filesBatchDownloading = false,
  className,
}) => {
  const [previewImage, setPreviewImage] = useState<{ src: string; name: string } | null>(null);
  const canBatchDownload = Boolean(onBatchDownloadFiles) && canDownloadReleaseFile;

  const items = useMemo<TUniversalAttachmentItem[]>(
    () =>
      files.map((file) => ({
        id: file.id,
        name: file.name,
        description: file.description ?? "",
        size: Number(file.size ?? 0),
        type: file.type ?? "",
        created_by: file.created_by_id ?? null,
        created_by_name: file.created_by_name ?? "",
        created_at: file.created_at,
        updated_at: file.updated_at ?? file.created_at,
        can_download: file.can_download,
      })),
    [files]
  );

  const handlePreviewImage = useCallback(
    async (item: TUniversalAttachmentItem) => {
      if (!resolveFileUrl) return;
      try {
        const src = await resolveFileUrl(item.id);
        if (!src) throw new Error();
        setPreviewImage({ src, name: item.name });
      } catch {
        setToast({ type: TOAST_TYPE.ERROR, title: "图片预览加载失败" });
      }
    },
    [resolveFileUrl]
  );

  const handleResolveThumbnail = useCallback(
    async (item: TUniversalAttachmentItem) => (resolveFileUrl ? resolveFileUrl(item.id) : null),
    [resolveFileUrl]
  );

  return (
    <section className={cn(SECTION_CARD, className)}>
      <SectionHeader icon={<FileText className="h-4 w-4 text-placeholder" aria-hidden />} title="附件" count={files.length} />
      <div className={SECTION_BODY}>
        {filesError && <p className="mb-2 text-sm text-danger-primary">{filesError}</p>}
        <div className="vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-y-auto">
          <UniversalAttachmentPanel
            items={items}
            canUpload={canUploadReleaseFile}
            canEditMeta={canEditReleaseFileMeta ?? canUploadReleaseFile}
            canDelete={canDeleteReleaseFile}
            onUploadFile={onUploadFile}
            onUploadBatchComplete={onUploadBatchComplete}
            onUpdateMeta={onUpdateFileMeta}
            onDelete={async (item) => {
              await onDeleteFile(item.id);
            }}
            confirmDelete
            onDownload={canDownloadReleaseFile ? (item) => void onDownloadFile(item.id, item.name) : undefined}
            onBatchDownload={canBatchDownload ? (selectedIds) => onBatchDownloadFiles?.(selectedIds) : undefined}
            batchDownloading={filesBatchDownloading}
            isLoading={filesLoading}
            canPreviewItem={resolveFileUrl ? (item) => isAttachmentImage({ name: item.name, type: item.type ?? "" }) : undefined}
            onPreview={resolveFileUrl ? (item) => void handlePreviewImage(item) : undefined}
            resolveThumbnailUrl={resolveFileUrl ? handleResolveThumbnail : undefined}
          />
        </div>
      </div>

      <Modal
        open={Boolean(previewImage)}
        onCancel={() => setPreviewImage(null)}
        footer={null}
        width="100vw"
        style={{ top: 0, paddingBottom: 0 }}
        styles={{ body: { padding: 0 } }}
        destroyOnHidden
        title={
          <Typography.Text strong style={{ marginTop: -16, marginBottom: -16 }}>
            {previewImage?.name}
          </Typography.Text>
        }
      >
        <div
          className="flex items-center justify-center overflow-auto bg-surface-2 p-4"
          style={{ height: "calc(100vh - 56px)" }}
        >
          {previewImage && (
            <img src={previewImage.src} alt={previewImage.name} className="max-h-full max-w-full object-contain" />
          )}
        </div>
      </Modal>
    </section>
  );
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
  filesUploading: boolean;
  filesDeletingId: string | null;
  filesDownloadingId: string | null;
  canManageReleaseCycles: boolean;
  canManageReleasePlans: boolean;
  canUploadReleaseFile: boolean;
  canDeleteReleaseFile: boolean;
  canDownloadReleaseFile: boolean;
  onOpenCycleAssociate: () => void;
  onCancelCycleAssociation: (cycleId: string) => Promise<void> | void;
  onOpenPlanAssociate: () => void;
  onCancelPlanAssociation: (planId: string) => Promise<void> | void;
  onTriggerUploadFile?: () => void;
  onUploadFile?: (file: File, onProgress: (percent: number) => void) => Promise<void>;
  onUploadBatchComplete?: () => Promise<void> | void;
  onUpdateFileMeta?: (fileId: string, patch: { name: string; description: string }) => Promise<void>;
  onDeleteFile: (fileId: string) => Promise<void> | void;
  onDownloadFile: (fileId: string, fileName: string) => Promise<void> | void;
};

export const ReleaseScopeTab: React.FC<Props> = ({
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
  canManageReleaseCycles,
  canManageReleasePlans,
  canUploadReleaseFile,
  canDeleteReleaseFile,
  canDownloadReleaseFile,
  onOpenCycleAssociate,
  onCancelCycleAssociation,
  onOpenPlanAssociate,
  onCancelPlanAssociation,
  onTriggerUploadFile,
  onUploadFile,
  onUploadBatchComplete,
  onUpdateFileMeta,
  onDeleteFile,
  onDownloadFile,
}) => (
  <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 2xl:grid-cols-3">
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
    <ReleaseFilesSection
      className="xl:col-span-2 2xl:col-span-1"
      files={files}
      filesLoading={filesLoading}
      filesError={filesError}
      filesUploading={filesUploading}
      filesDeletingId={filesDeletingId}
      filesDownloadingId={filesDownloadingId}
      canUploadReleaseFile={canUploadReleaseFile}
      canDeleteReleaseFile={canDeleteReleaseFile}
      canDownloadReleaseFile={canDownloadReleaseFile}
      onTriggerUploadFile={onTriggerUploadFile}
      onUploadFile={onUploadFile}
      onUploadBatchComplete={onUploadBatchComplete}
      onUpdateFileMeta={onUpdateFileMeta}
      onDeleteFile={onDeleteFile}
      onDownloadFile={onDownloadFile}
    />
  </div>
);
