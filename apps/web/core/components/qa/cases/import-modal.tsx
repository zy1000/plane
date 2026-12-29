"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Button, Table, Tabs, message } from "antd";
import { AppModal as Modal } from "@/components/common/app-modal";
import type { ColumnsType, TableRowSelection } from "antd/es/table";
import { CaseService } from "@/services/qa/case.service";

type ValidationRow = {
  row_number: number;
  title: string;
  /** 这一行导入到的「产品 / 测试库」（Excel「所属产品」「所属测试库」两列决定，都空 = 当前库） */
  target?: string;
  /** 本行执行方式：新增或更新已有用例 */
  action?: "create" | "update" | "";
  passed: boolean;
  error_reason: string;
};

type ValidationResponse = {
  total_count: number;
  passed_count: number;
  all_passed: boolean;
  ignored_readonly_headers?: string[];
  results: ValidationRow[];
};

type Props = {
  isOpen: boolean;
  handleClose: () => void;
  workspaceSlug: string;
  repositoryId: string;
  /** 当前用例库的显示名（「产品 / 库」）：说明两列都留空的行导到哪 */
  targetLabel?: string;
  /** 模板库没有所属产品，「所属产品 / 所属测试库」两列须留空，不出相关说明 */
  templateMode?: boolean;
  /** 用例页左侧当前选中的模块：模块列留空、导入到当前库的行放到这里 */
  defaultModule?: { id: string; name: string } | null;
  onSuccess?: () => void | Promise<void>;
};

const caseService = new CaseService();

const escapeCsvCell = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;

export function ImportCaseModal(props: Props) {
  const { isOpen, handleClose, workspaceSlug, repositoryId, targetLabel, templateMode, defaultModule, onSuccess } = props;

  const [currentStep, setCurrentStep] = useState<number>(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [validating, setValidating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const [validation, setValidation] = useState<ValidationResponse | null>(null);
  const [resultTab, setResultTab] = useState<"all" | "failed">("all");
  const [selectedRowKeys, setSelectedRowKeys] = useState<number[]>([]);

  useEffect(() => {
    if (!isOpen) {
      setCurrentStep(0);
      setFile(null);
      setValidation(null);
      setValidating(false);
      setImporting(false);
      setDownloadingTemplate(false);
      setResultTab("all");
      setSelectedRowKeys([]);
    }
  }, [isOpen]);

  const columns: ColumnsType<ValidationRow> = useMemo(
    () => [
      { title: "行号", dataIndex: "row_number", key: "row_number", width: 76 },
      { title: "标题", dataIndex: "title", key: "title", ellipsis: true },
      {
        title: "导入到",
        dataIndex: "target",
        key: "target",
        width: 180,
        ellipsis: true,
        render: (v?: string) => v || <span className="text-placeholder">-</span>,
      },
      {
        title: "导入方式",
        dataIndex: "action",
        key: "action",
        width: 96,
        render: (v?: string) => {
          if (v === "update") {
            return <span className="font-medium text-warning-primary">更新</span>;
          }
          if (v === "create") {
            return <span className="font-medium text-accent-primary">新增</span>;
          }
          return <span className="text-placeholder">-</span>;
        },
      },
      {
        title: "验证结果",
        dataIndex: "passed",
        key: "passed",
        width: 96,
        render: (v: boolean) => (
          <span className={v ? "font-medium text-success-primary" : "font-medium text-danger-primary"}>
            {v ? "通过" : "不通过"}
          </span>
        ),
      },
      {
        title: "错误原因",
        dataIndex: "error_reason",
        key: "error_reason",
        render: (v: string) => (v ? <span className="text-danger-primary">{v}</span> : <span className="text-placeholder">-</span>),
      },
    ],
    []
  );

  const rowSelection = useMemo<TableRowSelection<ValidationRow>>(
    () => ({
      selectedRowKeys,
      onChange: (keys: React.Key[]) => {
        setSelectedRowKeys(keys as number[]);
      },
      getCheckboxProps: (record) => ({
        disabled: !record.passed,
      }),
      preserveSelectedRowKeys: true,
    }),
    [selectedRowKeys]
  );

  const openPicker = () => fileInputRef.current?.click();

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0] ?? null;
    if (selected) {
      setFile(selected);
      setValidation(null);
      setSelectedRowKeys([]);
    }
    e.target.value = "";
  };

  const handleValidate = async () => {
    if (!file) {
      message.error("请先选择文件");
      return;
    }
    const formData = new FormData();
    formData.append("file", file);
    formData.append("repository_id", repositoryId);
    if (defaultModule) formData.append("module_id", defaultModule.id);

    setValidating(true);
    try {
      const res = await caseService.validateImportCase(workspaceSlug, formData);
      const data: ValidationResponse | null = res?.data ?? null;
      setValidation(data);
      const passedKeys = (data?.results ?? []).filter((r) => r.passed).map((r) => r.row_number);
      setSelectedRowKeys(passedKeys);
      setResultTab("all");
      setCurrentStep(1);
    } catch (err: any) {
      message.error(err?.error || "校验失败");
    } finally {
      setValidating(false);
    }
  };

  const downloadFailureCsv = (rows: Array<{ name?: string; error?: string }>) => {
    const headers = ["用例名称", "失败原因"];
    const csvContent = [
      headers.map(escapeCsvCell).join(","),
      ...rows.map((item) => [escapeCsvCell(item.name), escapeCsvCell(item.error)].join(",")),
    ].join("\n");
    const blob = new Blob(["\ufeff" + csvContent], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    link.setAttribute("download", `导入失败记录_${new Date().getTime()}.csv`);
    link.style.visibility = "hidden";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const downloadTemplate = async () => {
    setDownloadingTemplate(true);
    try {
      const res = await caseService.downloadImportTemplate(workspaceSlug, templateMode);
      const blob = res?.data as Blob;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "测试用例导入模板.xlsx";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      message.error(err?.error || "下载失败");
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const handleImport = async () => {
    if (!file) {
      message.error("请先选择文件");
      return;
    }
    if (selectedRowKeys.length === 0) {
      message.error("请至少选择一行通过校验的数据进行导入");
      return;
    }
    const allSelectedPassed = validation?.results
      ?.filter((r) => selectedRowKeys.includes(r.row_number))
      .every((r) => r.passed);
    if (!allSelectedPassed) {
      message.error("所选行中存在未通过校验的项，请取消勾选后重试");
      return;
    }

    const formData = new FormData();
    formData.append("file", file);
    formData.append("repository_id", repositoryId);
    formData.append("row_numbers", JSON.stringify(selectedRowKeys));
    if (defaultModule) formData.append("module_id", defaultModule.id);

    setImporting(true);
    try {
      const res = await caseService.importCase(workspaceSlug, formData);
      const fail = res?.data?.fail ?? [];
      if (Array.isArray(fail) && fail.length > 0) {
        message.warning(`导入完成，有 ${fail.length} 条数据导入失败，详情请查看下载的文件`);
        downloadFailureCsv(fail);
      } else {
        message.success("导入成功");
      }
      await onSuccess?.();
      handleClose();
    } catch (err: any) {
      message.error(err?.error || "导入失败");
    } finally {
      setImporting(false);
    }
  };

  const validationBadge = useMemo(() => {
    if (!validation) return null;
    if (validation.total_count === 0) {
      return {
        className: "bg-layer-2 text-secondary",
        text: "文件中无数据行，请返回重新上传",
      };
    }
    if (validation.all_passed) {
      return {
        className: "bg-success-subtle text-success-primary",
        text: "全部通过，可开始导入",
      };
    }
    if (validation.passed_count > 0) {
      return {
        className: "bg-warning-subtle text-warning-primary",
        text: "部分通过，可直接导入已通过项或返回修改",
      };
    }
    return {
      className: "bg-danger-subtle text-danger-primary",
      text: "存在未通过项，请返回修改后重新上传",
    };
  }, [validation]);

  const footer = (
    <div className="flex w-full items-center justify-between">
      <Button onClick={handleClose}>取消</Button>
      <div className="flex items-center gap-2">
        {currentStep === 1 && (
          <Button
            onClick={() => {
              setCurrentStep(0);
            }}
            disabled={validating || importing}
          >
            上一步
          </Button>
        )}
        {currentStep === 0 && (
          <Button type="primary" onClick={handleValidate} disabled={!file || validating || importing} loading={validating}>
            下一步
          </Button>
        )}
        {currentStep === 1 && (
          <Button type="primary" onClick={handleImport} disabled={importing || selectedRowKeys.length === 0} loading={importing}>
            开始导入
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <Modal open={isOpen} onCancel={handleClose} title="导入用例" footer={footer} width={960} destroyOnHidden>
      {currentStep === 0 && (
        <div className="rounded-lg border border-subtle bg-surface-1 p-4">
          <div className="flex flex-col gap-4">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="text-base font-medium text-primary">1. 下载模板</div>
                <div className="mt-1 text-sm text-secondary">可下载标准模板填写，或直接使用系统导出的 .xlsx 用例文件。</div>
              </div>
              <Button onClick={downloadTemplate} loading={downloadingTemplate}>
                下载模板
              </Button>
            </div>

            <div className="h-px bg-[var(--border-subtle)]" />

            <div>
              <div className="text-base font-medium text-primary">2. 上传文件</div>
              <div className="mt-1 text-sm text-secondary">
                仅支持 .xlsx 文件；用例编号留空表示新增，填写目标测试库已有编号表示更新，不存在的编号将被拒绝。
              </div>
              {!templateMode && (
                <div className="mt-1 text-sm text-secondary">
                  「所属产品」「所属测试库」两列可逐行指定导入到哪个测试库，都留空的行导入到
                  {targetLabel ? `「${targetLabel}」` : "当前测试库"}。
                </div>
              )}
              {defaultModule && (
                <div className="mt-1 text-sm text-secondary">
                  模块列留空、导入到当前测试库的新增用例，将放到「{defaultModule.name}」。
                </div>
              )}

              <div className="mt-4 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-primary">已选择文件</div>
                  <div className="mt-1 truncate text-sm text-secondary">{file ? file.name : "-"}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Button type="primary" onClick={openPicker}>
                    选择文件
                  </Button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    style={{ display: "none" }}
                    accept=".xlsx"
                    onChange={onFileChange}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {currentStep === 1 && (
        <div className="rounded-lg border border-subtle bg-surface-1 p-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-base font-medium text-primary">校验结果</div>
              <div className="mt-1 text-sm text-secondary">
                {validation ? `通过 ${validation.passed_count}/${validation.total_count} 行` : "暂无结果"}
              </div>
            </div>
            {validationBadge && (
              <div className={`rounded-full px-3 py-1 text-sm font-medium ${validationBadge.className}`}>
                {validationBadge.text}
              </div>
            )}
          </div>

          {((validation?.ignored_readonly_headers?.length ?? 0) > 0 ||
            validation?.results?.some((r) => r.action === "update")) && (
            <div className="mt-3 rounded-md border border-subtle bg-layer-1/60 px-3 py-2 text-xs text-secondary space-y-1">
              {(validation?.ignored_readonly_headers?.length ?? 0) > 0 && (
                <div>
                  已自动忽略只读列：{validation?.ignored_readonly_headers?.join("、")}（系统字段不会被修改）。
                </div>
              )}
              {validation?.results?.some((r) => r.action === "update") && (
                <div>
                  更新已有用例仅修改内容与属性字段，不会修改编号、创建时间、创建人、维护人、关联缺陷等系统字段；无变动的用例将自动跳过。
                </div>
              )}
            </div>
          )}

          <div className="mt-4">
            <Tabs
              activeKey={resultTab}
              onChange={(k) => setResultTab(k as "all" | "failed")}
              items={[
                { key: "all", label: `全部 (${validation?.total_count ?? 0})` },
                {
                  key: "failed",
                  label: `未通过 (${(validation?.total_count ?? 0) - (validation?.passed_count ?? 0)})`,
                },
              ]}
            />
            <div className="mb-2 text-sm text-secondary">
              已选择 {selectedRowKeys.length} / {validation?.passed_count ?? 0} 条可导入用例
            </div>
            <Table
              rowSelection={rowSelection}
              dataSource={
                resultTab === "failed"
                  ? (validation?.results ?? []).filter((r) => !r.passed)
                  : validation?.results ?? []
              }
              columns={columns}
              rowKey={(r) => r.row_number}
              size="middle"
              pagination={false}
              bordered
              scroll={{ y: 360 }}
              rowClassName={(r) => (r.passed ? "bg-success-subtle/30" : "bg-danger-subtle/30")}
            />
          </div>
        </div>
      )}
    </Modal>
  );
}
