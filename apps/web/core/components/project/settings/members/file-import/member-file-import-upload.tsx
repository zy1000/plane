/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import { CircleAlert, FileSpreadsheet, Info, Upload, X } from "lucide-react";
import { Button } from "@plane/propel/button";
import { cn } from "@plane/utils";

type TProps = {
  file: File | null;
  disabled?: boolean;
  isDownloadingTemplate: boolean;
  onDownloadTemplate: () => void;
  onPickFile: (file: File | null) => void;
  error: string | null;
};

const RULES = [
  {
    label: "成员",
    body: "填写当前工作区活跃成员的姓名或工号；存在重名时请填工号。也支持在自定义表格中拆为「工号」「姓名」两列。",
  },
  {
    label: "角色",
    body: "选填，多个角色用顿号「、」或逗号分隔；留空时自动带出该成员在工作区的默认角色。",
  },
  {
    label: "权限组",
    body: "选填，填写本项目可用的权限组名称，多个用顿号「、」或逗号分隔；经角色已获得的权限组无需重复填写。",
  },
  {
    label: "重复与异常",
    body: "已在当前项目中的成员将自动跳过，不覆盖原有配置；校验失败的行会在下一步标出原因，可只导入通过校验的行。",
  },
];

const formatFileSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

export function MemberFileImportUpload({
  file,
  disabled = false,
  isDownloadingTemplate,
  onDownloadTemplate,
  onPickFile,
  error,
}: TProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const openPicker = () => {
    if (disabled) return;
    inputRef.current?.click();
  };

  const acceptFile = (selected: File | null | undefined) => {
    if (disabled || !selected) return;
    onPickFile(selected);
  };

  return (
    <div className="flex flex-col gap-4">
      <section className="flex items-center gap-3.5 rounded-lg bg-surface-2 px-4 py-3.5">
        <span className="grid size-9 shrink-0 place-items-center rounded-md border border-subtle bg-surface-1 text-secondary">
          <FileSpreadsheet className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-14 font-medium text-primary">成员导入模板</div>
          <p className="mt-0.5 text-13 text-tertiary">
            下载模板，内附当前工作区可选角色与本项目权限组清单
          </p>
        </div>
        <Button
          variant="secondary"
          size="lg"
          loading={isDownloadingTemplate}
          disabled={disabled}
          onClick={onDownloadTemplate}
        >
          下载模板
        </Button>
      </section>

      <input
        ref={inputRef}
        type="file"
        accept=".xlsx"
        disabled={disabled}
        className="hidden"
        onChange={(event) => {
          const selected = event.target.files?.[0] ?? null;
          event.target.value = "";
          acceptFile(selected);
        }}
      />

      <div
        role={file || disabled ? undefined : "button"}
        tabIndex={file || disabled ? undefined : 0}
        onClick={file || disabled ? undefined : openPicker}
        onKeyDown={
          file || disabled
            ? undefined
            : (event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  openPicker();
                }
              }
        }
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled && !isDragging) setIsDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setIsDragging(false);
          acceptFile(event.dataTransfer.files?.[0]);
        }}
        className={cn(
          "flex flex-col items-center gap-3.5 rounded-xl border-[1.5px] border-dashed p-5 transition-colors",
          isDragging ? "border-accent-strong bg-accent-subtle" : "border-accent-subtle bg-accent-subtle/40",
          !file && !disabled && "cursor-pointer hover:border-accent-strong",
          disabled && "opacity-70"
        )}
      >
        {file ? (
          <>
            <div className="flex w-full items-center gap-3 rounded-lg border border-subtle bg-surface-1 px-3.5 py-3 shadow-raised-100">
              <span className="grid size-9 shrink-0 place-items-center rounded-md bg-success-subtle text-11 font-bold text-success-primary">
                XLSX
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-14 font-medium text-primary" title={file.name}>
                  {file.name}
                </div>
                <div className="mt-0.5 text-12 text-tertiary">{formatFileSize(file.size)}</div>
              </div>
              <Button variant="secondary" size="lg" disabled={disabled} onClick={openPicker}>
                更换文件
              </Button>
              <button
                type="button"
                disabled={disabled}
                className="grid size-8 shrink-0 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-primary disabled:pointer-events-none disabled:opacity-40"
                onClick={() => onPickFile(null)}
                aria-label="移除文件"
              >
                <X className="size-4" />
              </button>
            </div>
            <p className="text-13 text-tertiary">拖拽新文件到此处可替换 · 仅支持 .xlsx，最大 5 MB，单次最多 1000 行</p>
          </>
        ) : (
          <>
            <span className="grid size-10 place-items-center rounded-full bg-surface-1 text-accent-primary">
              <Upload className="size-5" />
            </span>
            <div className="text-center">
              <p className="text-14 text-primary">
                拖拽 Excel 文件到此处，或 <span className="font-medium text-accent-primary">点击选择文件</span>
              </p>
              <p className="mt-1 text-13 text-tertiary">仅支持 .xlsx，最大 5 MB，单次最多 1000 行</p>
            </div>
          </>
        )}
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-md border border-danger-subtle bg-danger-subtle px-3 py-2 text-13 text-danger-primary">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}

      <section>
        <div className="mb-1 flex items-center gap-1.5 text-13 font-semibold text-primary">
          <Info className="size-[15px] text-tertiary" />
          填写说明
        </div>
        <dl>
          {RULES.map((rule) => (
            <div key={rule.label} className="grid grid-cols-[76px_minmax(0,1fr)] gap-3 border-t border-subtle py-2">
              <dt className="text-13 leading-[21px] font-semibold text-primary">{rule.label}</dt>
              <dd className="text-13 leading-[21px] text-secondary">{rule.body}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
