"use client";

import * as React from "react";
import { Spin, message, Tag, Modal, Table, Tooltip, Upload, Pagination, Popconfirm, Menu } from "antd";
import * as LucideIcons from "lucide-react";
import { Download, Trash2 } from "lucide-react";
import { Button as PropelButton } from "@plane/propel/button";
import { useTranslation } from "@plane/i18n";
import { ReadonlyDate } from "@/components/readonly/date";
import { RESIZABLE_ANTD_TABLE_COMPONENTS, useColumnWidths } from "@/components/common/resizable-table-head";
import { cn, renderFormattedDate } from "@plane/utils";
import { canDownloadFile } from "@/helpers/network-zone.helper";
import { PlanService as PlanApiService, type TPlanCaseReviewRecord } from "@/services/qa/plan.service";
import { PlanCaseReviewRecordList } from "@/components/qa/plans/plan-case-review-records";
import { MemberDropdown } from "@/components/dropdowns/member/dropdown";
import { ButtonAvatars } from "@/components/dropdowns/member/avatar";
import { useMember } from "@/hooks/store/use-member";
import { getEnums } from "@/components/qa/shared/testhub/util";
import { FileTypeBadge, formatFileSize } from "./execution-file-ui";

export type ExecAttachment = {
  id: string;
  name: string;
  size: number;
  type?: string;
  created_at?: string;
  /** 大网 / 小网隔离：后端明确给 false 才禁止下载 */
  can_download?: boolean;
};

export type ExecRecord = {
  id: string;
  result: string;
  reason?: string | null;
  assignee?: string | null;
  created_by?: string | null;
  created_at?: string;
  steps?: StepItem[] | null;
  file_count?: number;
  /** 本次执行的复核记录，随执行记录接口一起下发 */
  review_records?: TPlanCaseReviewRecord[];
  /** 本次执行的附件，计划执行记录接口才下发；没有时退回 file_count 计数按钮 */
  attachments?: ExecAttachment[];
};

type ExecutionRecordDetailTab = "steps" | "files" | "history";

type StepItem = {
  description?: string;
  result?: string;
  actual_result?: string;
  exec_result?: string;
};

type FileItem = {
  id: string;
  name: string;
  size: number;
  path?: string;
  type?: string;
  created_at?: string;
  can_download?: boolean;
};

type Props = {
  workspaceSlug: string | undefined;
  /** 执行记录由页面统一拉取（附件页签、页签计数也要用），这里只负责展示 */
  records: ExecRecord[];
  loading: boolean;
  error: string | null;
  /** 详情弹窗里增删附件后重新拉取 */
  onReload: () => void;
  className?: string;
  /** 所属计划的复核人数，用于复核记录区的通过进度 */
  reviewerCount?: number;
};

export type ExecutionRecordDetailRecord = {
  id: string;
  steps?: any;
};

type ExecutionRecordDetailModalProps = {
  open: boolean;
  onClose: () => void;
  record: ExecutionRecordDetailRecord | null;
  records?: ExecRecord[];
  workspaceSlug: string | undefined;
  initialTab?: ExecutionRecordDetailTab;
  /** 所属计划的复核人数，用于「执行历史」里复核记录区的通过进度 */
  reviewerCount?: number;
};

const normalizeStepsForDetail = (steps: any): StepItem[] => {
  if (!Array.isArray(steps)) return [];
  return steps.map((s: any) => ({
    description: String(s?.description ?? s?.desc ?? ""),
    result: String(s?.result ?? s?.expected_result ?? ""),
    actual_result: String(s?.actual_result ?? ""),
    exec_result: String(s?.exec_result ?? ""),
  }));
};

const formatFileSizeForDetail = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

type ExecutionRecordListProps = {
  records: ExecRecord[];
  resultColorMap: Record<string, string>;
  onOpenDetail: (record: ExecRecord, tab?: ExecutionRecordDetailTab) => void;
  className?: string;
  showDetailAction?: boolean;
  /** 复核状态标签的颜色表 */
  reviewStatusColorMap?: Record<string, string>;
  /** 计划的复核人数；有值时复核记录区显示通过进度 */
  reviewerCount?: number;
  /** 点击卡片里的附件 */
  onDownloadFile?: (file: ExecAttachment) => void;
  /** 显示「第 N 次执行」；records 须是同一计划用例的全部记录（按时间倒序） */
  showSequence?: boolean;
};

export const ExecutionRecordList: React.FC<ExecutionRecordListProps> = ({
  records,
  resultColorMap,
  onOpenDetail,
  className,
  showDetailAction = true,
  reviewStatusColorMap,
  reviewerCount,
  onDownloadFile,
  showSequence = false,
}) => {
  const { t } = useTranslation();
  const { getUserDetails } = useMember();

  const renderResult = (result: string) => {
    const val = String(result || "");
    const color = resultColorMap[val] || undefined;
    return <Tag color={color}>{val || "-"}</Tag>;
  };

  if (!records || records.length === 0) {
    return <div className="text-secondary">暂无执行记录</div>;
  }

  return (
    <div className={cn("flex flex-col gap-4", className)}>
      {records.map((r, idx) => {
        const uid = r.assignee ? String(r.assignee) : r.created_by ? String(r.created_by) : null;
        const user = uid ? getUserDetails(uid) : undefined;
        const name = user?.display_name || "未知用户";
        const time = r.created_at ? renderFormattedDate(r.created_at, "yyyy-MM-dd HH:mm") : "";
        const fileCount = Number(r.file_count ?? 0);
        const attachments = r.attachments;
        const reviewRecords = r.review_records ?? [];
        return (
          <div key={String(r.id)} className="flex flex-col rounded-md bg-surface-1 p-4 shadow-sm">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <div className="flex-shrink-0">
                  <MemberDropdown
                    buttonVariant="transparent-with-text"
                    multiple={false}
                    value={uid}
                    onChange={() => {}}
                    disabled
                    placeholder={name}
                    className="text-sm"
                    buttonContainerClassName="p-0 cursor-default"
                    buttonClassName="p-0 hover:bg-transparent hover:bg-inherit"
                    showUserDetails
                    optionsClassName="z-[60]"
                    button={<ButtonAvatars showTooltip={false} userIds={uid} size="lg" />}
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="text-sm font-medium truncate">{name}</span>
                    {showSequence && (
                      <span className="shrink-0 text-13 text-placeholder">第 {records.length - idx} 次执行</span>
                    )}
                  </div>
                  {r.reason ? (
                    <div className="text-sm text-secondary whitespace-pre-wrap break-words">
                      {String(r.reason)}
                    </div>
                  ) : null}
                  <div className="text-xs text-placeholder mt-2">{time}</div>
                  {attachments && attachments.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {attachments.map((f) => {
                        const downloadable = canDownloadFile(f);
                        return (
                          <button
                            key={f.id}
                            type="button"
                            title={downloadable ? `下载 ${f.name}` : t("network_zone.download_denied")}
                            disabled={!downloadable}
                            onClick={() => onDownloadFile?.(f)}
                            className="inline-flex h-9 max-w-[240px] items-center gap-2 rounded-lg border border-subtle bg-surface-1 pr-3 pl-[5px] transition-colors hover:border-strong hover:bg-layer-1 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-subtle disabled:hover:bg-surface-1"
                          >
                            <FileTypeBadge name={f.name} size="sm" />
                            <span className="truncate text-13 text-primary">{f.name}</span>
                            <span className="shrink-0 text-12 text-placeholder">{formatFileSize(f.size)}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex-shrink-0">
                <div className="flex items-center gap-2">
                  {!attachments && fileCount > 0 ? (
                    <Tooltip title={`查看附件（${fileCount}）`} mouseEnterDelay={0.2} placement="top">
                      <button
                        type="button"
                        aria-label={`查看附件，共 ${fileCount} 个`}
                        onClick={() => onOpenDetail(r, "files")}
                        className="inline-flex items-center gap-1 rounded-sm border border-subtle px-1.5 py-0.5 text-xs text-secondary hover:bg-layer-1-hover hover:text-blue-600"
                      >
                        <LucideIcons.Paperclip size={13} aria-hidden="true" />
                        <span>{fileCount}</span>
                      </button>
                    </Tooltip>
                  ) : null}
                  {renderResult(r.result)}
                  {showDetailAction ? (
                    <Tooltip title="详情" mouseEnterDelay={0.2} placement="top">
                      <button
                        type="button"
                        aria-label="查看详情"
                        aria-haspopup="dialog"
                        onClick={() => onOpenDetail(r)}
                        className="p-1 rounded hover:bg-layer-1-hover active:scale-95 focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-500 hover:text-blue-600"
                      >
                        <LucideIcons.ListOrdered size={16} aria-hidden="true" />
                      </button>
                    </Tooltip>
                  ) : null}
                </div>
              </div>
            </div>
            {reviewRecords.length > 0 && (
              /* 这次执行的复核结论：执行人要能看到被打回的原因 */
              <div className="mt-3 flex flex-col gap-2 border-t border-subtle pt-3">
                <div className="text-xs font-medium text-secondary">复核记录</div>
                <PlanCaseReviewRecordList
                  records={reviewRecords}
                  colors={reviewStatusColorMap}
                  reviewerCount={reviewerCount}
                  compact
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

export const ExecutionRecordDetailModal: React.FC<ExecutionRecordDetailModalProps> = ({
  open,
  onClose,
  record,
  records,
  workspaceSlug,
  initialTab = "steps",
  reviewerCount,
}) => {
  const { t } = useTranslation();
  const planService = React.useMemo(() => new PlanApiService(), []);
  const [resultColorMap, setResultColorMap] = React.useState<Record<string, string>>({});
  const [reviewStatusColorMap, setReviewStatusColorMap] = React.useState<Record<string, string>>({});
  const [attachmentFiles, setAttachmentFiles] = React.useState<FileItem[]>([]);
  const [attachmentLoading, setAttachmentLoading] = React.useState(false);
  const [uploadLoading, setUploadLoading] = React.useState(false);
  const [attachmentPage, setAttachmentPage] = React.useState(1);
  const [detailTab, setDetailTab] = React.useState<ExecutionRecordDetailTab>(initialTab);
  const [activeRecord, setActiveRecord] = React.useState<ExecutionRecordDetailRecord | null>(record);
  const attachmentPageSize = 10;

  React.useEffect(() => {
    setActiveRecord(record);
  }, [record]);

  React.useEffect(() => {
    if (!open) return;
    setDetailTab(initialTab);
  }, [open, initialTab, record?.id]);

  React.useEffect(() => {
    const maxPage = Math.max(1, Math.ceil(attachmentFiles.length / attachmentPageSize));
    if (attachmentPage > maxPage) setAttachmentPage(maxPage);
  }, [attachmentFiles.length, attachmentPage, attachmentPageSize]);

  React.useEffect(() => {
    if (!open || !workspaceSlug) return;
    getEnums(String(workspaceSlug))
      .then((enums) => {
        setResultColorMap(enums?.plan_case_result || {});
        setReviewStatusColorMap(enums?.plan_case_review_status || {});
      })
      .catch(() => {});
  }, [open, workspaceSlug]);

  React.useEffect(() => {
    if (!open || !activeRecord?.id || !workspaceSlug) return;
    let cancelled = false;
    setAttachmentLoading(true);
    planService
      .getExecutionFiles(String(workspaceSlug), activeRecord.id)
      .then((files) => {
        if (!cancelled) setAttachmentFiles(Array.isArray(files) ? (files as FileItem[]) : []);
      })
      .catch(() => {
        if (!cancelled) setAttachmentFiles([]);
      })
      .finally(() => {
        if (!cancelled) setAttachmentLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, activeRecord?.id, workspaceSlug, planService]);

  const handleClose = React.useCallback(() => {
    setAttachmentFiles([]);
    setAttachmentPage(1);
    setDetailTab("steps");
    setActiveRecord(record);
    onClose();
  }, [onClose, record]);

  const handleUpload = React.useCallback(
    async (file: File) => {
      if (!workspaceSlug || !activeRecord?.id) return false;
      try {
        setUploadLoading(true);
        await planService.uploadExecutionFile(String(workspaceSlug), activeRecord.id, file);
        message.success("上传成功");
        const files = await planService.getExecutionFiles(String(workspaceSlug), activeRecord.id);
        setAttachmentFiles(Array.isArray(files) ? (files as FileItem[]) : []);
      } catch (e: any) {
        message.error(e?.message || e?.error || "上传失败");
      } finally {
        setUploadLoading(false);
      }
      return false;
    },
    [workspaceSlug, activeRecord?.id, planService]
  );

  const handleDeleteFile = React.useCallback(
    async (fileId: string) => {
      if (!workspaceSlug || !activeRecord?.id) return;
      try {
        await planService.deleteExecutionFile(String(workspaceSlug), activeRecord.id, fileId);
        message.success("删除成功");
        setAttachmentFiles((prev) => prev.filter((f) => f.id !== fileId));
      } catch (e: any) {
        message.error(e?.message || e?.error || "删除失败");
      }
    },
    [workspaceSlug, activeRecord?.id, planService]
  );

  const handleDownloadFile = React.useCallback(
    async (fileId: string, _fileName: string) => {
      if (!workspaceSlug) return;
      try {
        const url = await planService.downloadExecutionFile(String(workspaceSlug), fileId);
        window.open(url, "_blank", "noopener,noreferrer");
      } catch (e: any) {
        message.error(e?.message || e?.error || "下载失败");
      }
    },
    [workspaceSlug, planService]
  );

  const StepsDetailTableInner: React.FC<{ steps: StepItem[]; resultColorMap: Record<string, string> }> = ({
    steps,
    resultColorMap: colorMap,
  }) => {
    const { widthOf, setWidth } = useColumnWidths(
      { index: 80, description: 320, result: 320, actual_result: 320, exec_result: 160 },
      "qa-exec-record-steps-widths:v1"
    );
    if (!Array.isArray(steps) || steps.length === 0) {
      return <span className="text-secondary">暂无内容</span>;
    }
    const headerStyle = { backgroundColor: "var(--bg-layer-1)", padding: 12, border: "1px solid var(--border-subtle)" } as const;
    const cellStyle = { padding: 12, border: "1px solid var(--border-subtle)" } as const;
    const mkHead = (colKey: string, minWidth = 64) => () => ({
      style: headerStyle,
      colKey,
      minWidth,
      onResize: (w: number) => setWidth(colKey, w),
    });
    const columns = [
      {
        title: "序号",
        key: "index",
        width: widthOf("index"),
        render: (_: any, __: StepItem, idx: number) => idx + 1,
        onHeaderCell: mkHead("index", 52),
        onCell: () => ({ style: cellStyle }),
      },
      {
        title: "步骤描述",
        dataIndex: "description",
        key: "description",
        width: widthOf("description"),
        render: (text: any) => <span className="whitespace-pre-wrap break-words">{String(text || "")}</span>,
        onHeaderCell: mkHead("description", 120),
        onCell: () => ({ style: cellStyle }),
      },
      {
        title: "预期结果",
        dataIndex: "result",
        key: "result",
        width: widthOf("result"),
        render: (text: any) => (
          <span className="whitespace-pre-wrap break-words text-secondary">{String(text || "")}</span>
        ),
        onHeaderCell: mkHead("result", 120),
        onCell: () => ({ style: cellStyle }),
      },
      {
        title: "实际结果",
        dataIndex: "actual_result",
        key: "actual_result",
        width: widthOf("actual_result"),
        render: (text: any) => <span className="whitespace-pre-wrap break-words">{String(text || "-")}</span>,
        onHeaderCell: mkHead("actual_result", 120),
        onCell: () => ({ style: cellStyle }),
      },
      {
        title: "步骤执行结果",
        dataIndex: "exec_result",
        key: "exec_result",
        width: widthOf("exec_result"),
        render: (text: any) => {
          const val = String(text || "");
          const color = colorMap[val] || undefined;
          return <Tag color={color}>{val || "-"}</Tag>;
        },
        onHeaderCell: mkHead("exec_result", 96),
        onCell: () => ({ style: cellStyle }),
      },
    ];
    const scrollX =
      widthOf("index") + widthOf("description") + widthOf("result") + widthOf("actual_result") + widthOf("exec_result");
    return (
      <div className="rounded border border-subtle">
        <div className="overflow-x-auto">
          <Table
            size="small"
            pagination={false}
            bordered={false}
            tableLayout="fixed"
            components={RESIZABLE_ANTD_TABLE_COMPONENTS}
            rowKey={(_: any, idx?: number) => String(idx ?? 0)}
            dataSource={steps}
            columns={columns as any}
            scroll={{ x: scrollX }}
          />
        </div>
      </div>
    );
  };

  if (!open) return null;

  return (
    <Modal
      title="详情"
      open={open}
      onCancel={handleClose}
      footer={null}
      width={1400}
      style={{ maxWidth: "95vw" }}
      destroyOnHidden
      getContainer={() => document.body}
      zIndex={1200}
    >
      <div className="flex h-[620px] flex-col">
        <div className="flex items-center gap-3">
          <Menu
            className="min-w-0 flex-1"
            mode="horizontal"
            selectedKeys={[detailTab]}
            onClick={({ key }) => setDetailTab(key as ExecutionRecordDetailTab)}
            items={[
              { key: "steps", label: "步骤详情" },
              { key: "files", label: "执行附件" },
              ...(records && records.length > 0 ? [{ key: "history", label: "执行历史" }] : []),
            ]}
          />
          {detailTab === "files" ? (
            <Upload
              showUploadList={false}
              beforeUpload={(file) => {
                handleUpload(file as unknown as File);
                return false;
              }}
              disabled={uploadLoading}
            >
              <button
                type="button"
                disabled={uploadLoading}
                className="text-on-color bg-accent-primary hover:bg-accent-primary-hover focus:text-on-color focus:bg-accent-primary-hover px-3 py-1.5 font-medium text-xs rounded flex items-center gap-1.5 whitespace-nowrap transition-all justify-center disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <LucideIcons.Upload size={13} />
                上传
              </button>
            </Upload>
          ) : null}
        </div>
        <div className="mt-3 flex-1 min-h-0">
          {detailTab === "steps" ? (
            <div className="h-full overflow-y-scroll vertical-scrollbar scrollbar-sm pr-1">
              <StepsDetailTableInner
                steps={activeRecord ? normalizeStepsForDetail(activeRecord.steps) : []}
                resultColorMap={resultColorMap}
              />
            </div>
          ) : detailTab === "history" ? (
            <div className="h-full overflow-y-scroll vertical-scrollbar scrollbar-sm pr-1">
              <ExecutionRecordList
                records={records ?? []}
                resultColorMap={resultColorMap}
                reviewStatusColorMap={reviewStatusColorMap}
                reviewerCount={reviewerCount}
                showDetailAction={false}
                onDownloadFile={(f) => void handleDownloadFile(f.id, f.name)}
                onOpenDetail={(r, tab) => {
                  setActiveRecord({ id: String(r.id), steps: r.steps });
                  setDetailTab(tab ?? "steps");
                }}
              />
            </div>
          ) : (
            <div className="flex h-full min-h-0 flex-col">
              {attachmentLoading ? (
                <div className="flex flex-1 items-center justify-center py-6">
                  <Spin size="small" />
                </div>
              ) : (
                <>
                  <div className="min-h-0 flex-1 overflow-y-scroll vertical-scrollbar scrollbar-sm pr-1">
                    <div className="overflow-x-auto">
                      <table className="min-w-full table-fixed">
                        <thead>
                          <tr className="text-left text-sm text-secondary border-b">
                            <th className="w-2/5 px-2 py-2">文件名</th>
                          <th className="w-1/5 px-2 py-2">大小</th>
                          <th className="w-1/5 px-2 py-2">上传时间</th>
                          <th className="w-1/5 px-2 py-2 text-right">操作</th>
                          </tr>
                        </thead>
                        <tbody>
                          {attachmentFiles.length === 0 && (
                            <tr>
                              <td className="px-2 py-6 text-sm text-secondary" colSpan={4}>
                                暂无附件
                              </td>
                            </tr>
                          )}
                          {attachmentFiles
                            .slice((attachmentPage - 1) * attachmentPageSize, attachmentPage * attachmentPageSize)
                            .map((f) => (
                              <tr key={f.id} className="border-b hover:bg-layer-1">
                                <td className="px-2 py-2 truncate text-sm text-gray-800" title={f.name}>
                                  {f.name}
                                </td>
                                <td className="px-2 py-2 text-sm text-primary">{formatFileSizeForDetail(f.size)}</td>
                                <td className="px-2 py-2 text-sm text-primary">
                                  {f.created_at ? (
                                    <ReadonlyDate value={f.created_at} formatToken="yyyy-MM-dd" hideIcon={true} />
                                  ) : (
                                    "-"
                                  )}
                                </td>
                                <td className="px-2 py-2">
                                  <div className="flex items-center justify-end gap-2">
                                    {/* 禁用的按钮不响应悬停，提示挂在外层 span 上 */}
                                    <span
                                      className="inline-flex"
                                      title={canDownloadFile(f) ? undefined : t("network_zone.download_denied")}
                                    >
                                      <PropelButton
                                        variant="link-neutral"
                                        className="p-0"
                                        disabled={!canDownloadFile(f)}
                                        onClick={() => handleDownloadFile(f.id, f.name)}
                                      >
                                        <Download className="h-3.5 w-3.5" />
                                      </PropelButton>
                                    </span>
                                    <Popconfirm
                                      title="确认删除该文件？"
                                      okText="删除"
                                      cancelText="取消"
                                      onConfirm={() => void handleDeleteFile(f.id)}
                                    >
                                      <PropelButton variant="link-danger" className="p-0">
                                        <Trash2 className="h-3.5 w-3.5 text-danger-primary" />
                                      </PropelButton>
                                    </Popconfirm>
                                  </div>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  <div className="flex-shrink-0 border-t border-subtle px-2 py-2 bg-surface-1 flex items-center justify-between mt-2">
                    <div className="text-sm text-secondary">
                      {attachmentFiles.length > 0 ? `共 ${attachmentFiles.length} 条` : ""}
                    </div>
                    <Pagination
                      simple
                      current={attachmentPage}
                      pageSize={attachmentPageSize}
                      total={attachmentFiles.length}
                      onChange={(p) => setAttachmentPage(p)}
                      size="small"
                    />
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};

export const ExecutionRecordsPanel: React.FC<Props> = (props) => {
  const { workspaceSlug, records, loading, error, onReload, className = "", reviewerCount } = props;
  const planService = React.useMemo(() => new PlanApiService(), []);

  const [resultColorMap, setResultColorMap] = React.useState<Record<string, string>>({});
  const [reviewStatusColorMap, setReviewStatusColorMap] = React.useState<Record<string, string>>({});

  const [stepsModalOpen, setStepsModalOpen] = React.useState(false);
  const [stepsModalSteps, setStepsModalSteps] = React.useState<StepItem[]>([]);
  const [stepsModalRecordId, setStepsModalRecordId] = React.useState<string | null>(null);
  const [stepsModalTab, setStepsModalTab] = React.useState<ExecutionRecordDetailTab>("steps");

  const normalizeSteps = React.useCallback((steps: any): StepItem[] => {
    if (!Array.isArray(steps)) return [];
    return steps.map((s) => ({
      description: String(s?.description ?? s?.desc ?? ""),
      result: String(s?.result ?? s?.expected_result ?? ""),
      actual_result: String(s?.actual_result ?? ""),
      exec_result: String(s?.exec_result ?? ""),
    }));
  }, []);

  const openStepsModal = React.useCallback(
    (rec: ExecRecord, tab: ExecutionRecordDetailTab = "steps") => {
      try {
        const steps = normalizeSteps(rec?.steps ?? []);
        setStepsModalSteps(steps);
        setStepsModalRecordId(rec.id);
        setStepsModalTab(tab);
        setStepsModalOpen(true);
      } catch (e: any) {
        const msg = e?.message || "加载步骤详情失败";
        message.error(msg);
      }
    },
    [normalizeSteps]
  );

  const handleDownloadFile = React.useCallback(
    async (file: ExecAttachment) => {
      if (!workspaceSlug) return;
      if (!canDownloadFile(file)) return;
      try {
        const url = await planService.downloadExecutionFile(String(workspaceSlug), file.id);
        window.open(url, "_blank", "noopener,noreferrer");
      } catch (e: any) {
        message.error(e?.message || e?.error || "下载失败");
      }
    },
    [workspaceSlug, planService]
  );

  const fetchEnums = async () => {
    if (!workspaceSlug) return;
    try {
      const enums = await getEnums(String(workspaceSlug));
      const map = enums?.plan_case_result || {};
      setResultColorMap(map);
      setReviewStatusColorMap(enums?.plan_case_review_status || {});
    } catch {}
  };

  React.useEffect(() => {
    fetchEnums();
  }, [workspaceSlug]);

  return (
    <>
      <div
        className={cn(
          "p-4 text-sm text-secondary",
          "min-h-[550px]",
          className
        )}
      >
        {loading && records.length === 0 ? (
          <div className="flex items-center justify-center py-10">
            <Spin />
          </div>
        ) : error ? (
          <div className="bg-red-50 border border-red-200 rounded-md p-3 text-red-800">{error}</div>
        ) : (
          <ExecutionRecordList
            records={records}
            resultColorMap={resultColorMap}
            reviewStatusColorMap={reviewStatusColorMap}
            reviewerCount={reviewerCount}
            onOpenDetail={openStepsModal}
            onDownloadFile={(f) => void handleDownloadFile(f)}
            showSequence
          />
        )}
      </div>
      <ExecutionRecordDetailModal
        open={stepsModalOpen}
        onClose={() => {
          setStepsModalOpen(false);
          setStepsModalRecordId(null);
          setStepsModalSteps([]);
          setStepsModalTab("steps");
          // 弹窗里可能增删了执行附件，卡片上的附件要跟着刷新
          onReload();
        }}
        record={
          stepsModalRecordId
            ? { id: stepsModalRecordId, steps: stepsModalSteps }
            : null
        }
        records={records}
        workspaceSlug={workspaceSlug}
        initialTab={stepsModalTab}
        reviewerCount={reviewerCount}
      />
    </>
  );
};
