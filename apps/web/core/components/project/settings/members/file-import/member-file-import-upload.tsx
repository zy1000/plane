/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import { CircleAlert, Upload, X } from "lucide-react";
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
    label: "成员匹配",
    body: "按姓名或工号匹配当前工作区活跃成员，重名请填工号",
  },
  {
    label: "角色与权限组",
    body: "角色留空默认继承工作区角色，多项以顿号或逗号分隔",
  },
  {
    label: "异常处理",
    body: "项目既有成员自动跳过不覆盖，可仅导入校验通过行",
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
      <section className="flex items-center justify-between gap-4 rounded-[10px] border border-subtle bg-surface-2 px-4 py-3.5">
        <div className="min-w-0">
          <div className="text-13 font-semibold text-primary">成员导入模板</div>
          <p className="mt-0.5 text-12 text-tertiary">包含当前工作区角色与本项目可用权限组清单</p>
        </div>
        <Button
          variant="secondary"
          size="xl"
          className="px-3.5"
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
          "flex flex-col items-center gap-2.5 rounded-xl border-[1.5px] border-dashed px-6 py-10 transition-colors",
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
                <div className="truncate text-13 font-medium text-primary" title={file.name}>
                  {file.name}
                </div>
                <div className="mt-0.5 text-12 text-tertiary">{formatFileSize(file.size)}</div>
              </div>
              <Button variant="secondary" size="xl" className="px-3.5" disabled={disabled} onClick={openPicker}>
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
            <p className="text-12 text-tertiary">拖拽新文件到此处可替换 · 仅支持 .xlsx，最大 5 MB，单次上限 1000 行</p>
          </>
        ) : (
          <>
            <span className="grid size-10 place-items-center rounded-full border border-subtle bg-surface-1 text-accent-primary shadow-raised-100">
              <Upload className="size-[18px]" />
            </span>
            <div className="text-center">
              <p className="text-14 text-primary">
                拖拽 Excel 文件到此处，或 <span className="font-semibold text-accent-primary">点击选择文件</span>
              </p>
              <p className="mt-1 text-12 text-tertiary">仅支持 .xlsx，最大 5 MB，单次上限 1000 行</p>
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

      <div className="grid grid-cols-3 gap-5 border-t border-subtle pt-3.5">
        {RULES.map((rule) => (
          <div key={rule.label}>
            <div className="text-12 font-semibold text-secondary">{rule.label}</div>
            <p className="mt-1 text-12 leading-5 text-tertiary">{rule.body}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
