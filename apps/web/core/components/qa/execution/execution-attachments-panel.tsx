"use client";

import * as React from "react";
import { Modal, Spin, Typography } from "antd";
import { ArrowRight } from "lucide-react";
import { renderFormattedDate } from "@plane/utils";
import { ButtonAvatars } from "@/components/dropdowns/member/avatar";
import { useMember } from "@/hooks/store/use-member";
import {
  UniversalAttachmentPanel,
  isAttachmentImage,
  type TUniversalAttachmentItem,
} from "@/components/common/custom-attachment";
import { getResultTone } from "./execution-file-ui";
import type { ExecAttachment, ExecRecord } from "./execution-records";
import type { PendingFile } from "./use-pending-execution-files";

type Props = {
  pendingFiles: PendingFile[];
  onUpdatePendingMeta?: (id: string, patch: { name: string; description: string }) => void;
  onRemovePending: (id: string) => void;
  /** 切回基本信息页签去提交 */
  onGoSubmit: () => void;
  /** 当前计划用例的全部执行记录（按时间倒序） */
  records: ExecRecord[];
  recordsLoading: boolean;
  /** 执行结果 → 颜色名 */
  resultColorMap: Record<string, string>;
  onDownloadExecutionFile: (file: ExecAttachment) => void;
  resolveExecutionFileUrl?: (file: ExecAttachment) => Promise<string | null>;
  /** 用例本身的附件 */
  caseAttachments: any[];
  onDownloadCaseAttachment: (attachment: any) => void;
  resolveCaseAttachmentUrl?: (attachment: any) => Promise<string | null>;
};

const SectionTitle: React.FC<{ title: string; count: number; extra?: React.ReactNode }> = ({ title, count, extra }) => (
  <div className="mb-1.5 flex items-baseline justify-between">
    <span className="text-14 font-semibold text-primary">
      {title}
      <span className="ml-1.5 text-13 font-normal text-placeholder">{count}</span>
    </span>
    {extra}
  </div>
);

const Dot = () => <span className="size-[3px] shrink-0 rounded-full bg-[var(--txt-placeholder)]" />;

/**
 * 附件页签：本次待提交 / 各次执行的附件 / 用例附件 三处来源分开列。
 * 底部「添加附件」传的是执行附件，提交前就能在这里看到，免得误以为传丢了。
 */
export const ExecutionAttachmentsPanel: React.FC<Props> = (props) => {
  const {
    pendingFiles,
    onUpdatePendingMeta,
    onRemovePending,
    onGoSubmit,
    records,
    recordsLoading,
    resultColorMap,
    onDownloadExecutionFile,
    resolveExecutionFileUrl,
    caseAttachments,
    onDownloadCaseAttachment,
    resolveCaseAttachmentUrl,
  } = props;
  const { getUserDetails } = useMember();
  const [previewImage, setPreviewImage] = React.useState<{ src: string; name: string } | null>(null);

  const executionGroups = records
    .map((r, idx) => ({ record: r, sequence: records.length - idx, files: r.attachments ?? [] }))
    .filter((g) => g.files.length > 0);
  const executionFileCount = executionGroups.reduce((n, g) => n + g.files.length, 0);
  const isEmpty = pendingFiles.length === 0 && executionFileCount === 0 && caseAttachments.length === 0;

  if (isEmpty) {
    return recordsLoading ? (
      <div className="flex justify-center py-12">
        <Spin size="small" />
      </div>
    ) : (
      <div className="py-12 text-center text-14 text-placeholder">暂无附件</div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      {pendingFiles.length > 0 && (
        <div className="min-w-0 rounded-[10px] border border-warning-subtle bg-warning-subtle px-3.5 pt-3 pb-3.5">
          <div className="mb-2.5 flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-14 font-semibold text-primary">
              本次执行
              <span className="inline-flex h-5 items-center rounded-full bg-surface-1 px-2 text-12 font-medium text-warning-primary">
                待提交
              </span>
            </span>
            <button
              type="button"
              onClick={onGoSubmit}
              className="inline-flex items-center gap-1 text-13 font-medium text-accent-primary hover:underline"
            >
              去提交结果
              <ArrowRight size={14} />
            </button>
          </div>
          <UniversalAttachmentPanel
            items={pendingFiles.map<TUniversalAttachmentItem>((pf) => ({
              id: pf.id,
              name: pf.name,
              description: pf.description,
              size: pf.file.size,
              type: pf.file.type,
              pendingFile: pf.file,
              localPreviewUrl: pf.localPreviewUrl,
              can_download: false,
            }))}
            compact
            canEditMeta={Boolean(onUpdatePendingMeta)}
            canDelete
            onUpdateMeta={onUpdatePendingMeta}
            onDelete={(item) => onRemovePending(item.id)}
            canPreviewItem={(item) =>
              Boolean(item.localPreviewUrl) && isAttachmentImage({ name: item.name, type: item.type ?? "" })
            }
            onPreview={(item) => {
              if (item.localPreviewUrl) setPreviewImage({ src: item.localPreviewUrl, name: item.name });
            }}
            confirmDelete={false}
          />
        </div>
      )}

      {executionFileCount > 0 && (
        <div className="flex min-w-0 flex-col">
          <SectionTitle title="执行附件" count={executionFileCount} />
          {executionGroups.map(({ record, sequence, files }, groupIdx) => {
            const uid = record.assignee ? String(record.assignee) : record.created_by ? String(record.created_by) : null;
            const name = (uid && getUserDetails(uid)?.display_name) || "未知用户";
            const time = record.created_at ? renderFormattedDate(record.created_at, "yyyy-MM-dd HH:mm") : "";
            return (
              <div key={record.id} className="flex min-w-0 flex-col">
                <div
                  className={`flex flex-wrap items-center gap-2 pb-1 text-13 text-tertiary ${groupIdx === 0 ? "pt-2.5" : "pt-3.5"}`}
                >
                  <span className="font-medium text-primary">第 {sequence} 次执行</span>
                  <Dot />
                  {uid && <ButtonAvatars showTooltip={false} userIds={uid} size="sm" />}
                  <span>{name}</span>
                  {time && (
                    <>
                      <Dot />
                      <span>{time}</span>
                    </>
                  )}
                  {record.result && (
                    <>
                      <Dot />
                      <span className="inline-flex items-center gap-1.5">
                        <span className={`size-2 rounded-full ${getResultTone(resultColorMap[record.result]).dot}`} />
                        {record.result}
                      </span>
                    </>
                  )}
                </div>
                <UniversalAttachmentPanel
                  items={files.map<TUniversalAttachmentItem>((f) => ({
                    id: f.id,
                    name: f.name,
                    description: f.description ?? "",
                    size: f.size,
                    type: f.type ?? "",
                    created_by: f.created_by_id ?? uid,
                    created_by_name: f.created_by_name || name,
                    created_at: f.created_at ?? record.created_at ?? null,
                    updated_at: f.updated_at ?? f.created_at ?? record.created_at ?? null,
                    can_download: f.can_download,
                  }))}
                  canPreviewItem={
                    resolveExecutionFileUrl
                      ? (item) => isAttachmentImage({ name: item.name, type: item.type ?? "" })
                      : undefined
                  }
                  onPreview={
                    resolveExecutionFileUrl
                      ? async (item) => {
                          const target = files.find((f) => f.id === item.id);
                          if (!target) return;
                          const url = await resolveExecutionFileUrl(target);
                          if (url) setPreviewImage({ src: url, name: item.name });
                        }
                      : undefined
                  }
                  resolveThumbnailUrl={
                    resolveExecutionFileUrl
                      ? async (item) => {
                          const target = files.find((f) => f.id === item.id);
                          return target ? resolveExecutionFileUrl(target) : null;
                        }
                      : undefined
                  }
                  onDownload={(item) => {
                    const target = files.find((f) => f.id === item.id);
                    if (target) onDownloadExecutionFile(target);
                  }}
                />
              </div>
            );
          })}
        </div>
      )}

      {executionFileCount > 0 && caseAttachments.length > 0 && <div className="border-t border-subtle" />}

      {caseAttachments.length > 0 && (
        <div className="flex min-w-0 flex-col">
          <SectionTitle
            title="用例附件"
            count={caseAttachments.length}
            extra={<span className="text-12 text-placeholder">来自用例</span>}
          />
          <UniversalAttachmentPanel
            items={caseAttachments.map<TUniversalAttachmentItem>((a) => {
              const uid = a?.created_by ? String(a.created_by) : null;
              const member = uid ? getUserDetails(uid) : undefined;
              const uploaderName =
                a?.created_by_name ||
                member?.display_name ||
                `${member?.first_name ?? ""} ${member?.last_name ?? ""}`.trim() ||
                "";
              return {
                id: String(a?.id),
                name: String(a?.attributes?.name || a?.filename || a?.id),
                description: String(a?.description ?? ""),
                size: Number(a?.attributes?.size ?? a?.size ?? 0),
                type: String(a?.attributes?.type ?? ""),
                created_by: uid,
                created_by_name: uploaderName,
                created_at: a?.created_at ?? null,
                updated_at: a?.updated_at ?? a?.created_at ?? null,
                can_download: a?.can_download,
              };
            })}
            canPreviewItem={
              resolveCaseAttachmentUrl
                ? (item) => isAttachmentImage({ name: item.name, type: item.type ?? "" })
                : undefined
            }
            onPreview={
              resolveCaseAttachmentUrl
                ? async (item) => {
                    const target = caseAttachments.find((a) => String(a?.id) === item.id);
                    if (!target) return;
                    const url = await resolveCaseAttachmentUrl(target);
                    if (url) setPreviewImage({ src: url, name: item.name });
                  }
                : undefined
            }
            resolveThumbnailUrl={
              resolveCaseAttachmentUrl
                ? async (item) => {
                    const target = caseAttachments.find((a) => String(a?.id) === item.id);
                    return target ? resolveCaseAttachmentUrl(target) : null;
                  }
                : undefined
            }
            onDownload={(item) => {
              const target = caseAttachments.find((a) => String(a?.id) === item.id);
              if (target) onDownloadCaseAttachment(target);
            }}
          />
        </div>
      )}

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
    </div>
  );
};
