/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect } from "react";
import { Check } from "lucide-react";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TDataDictionaryItem, TProjectPermissionGroup } from "@plane/types";
import { cn } from "@plane/utils";
import { MemberFileImportPreview } from "./member-file-import-preview";
import { MemberFileImportUpload } from "./member-file-import-upload";
import { useMemberFileImport } from "./use-member-file-import";

type TProps = {
  workspaceSlug: string;
  projectId: string;
  groups: TProjectPermissionGroup[];
  jobRoleMap: Map<string, TDataDictionaryItem>;
  isJobRoleColored: boolean;
  onBusyChange?: (busy: boolean) => void;
  onCancel: () => void;
  onImported: () => void;
};

const STEPS = [
  { key: "upload", num: 1, label: "上传表格" },
  { key: "preview", num: 2, label: "校验预览" },
] as const;

export function MemberFileImport({
  workspaceSlug,
  projectId,
  groups,
  jobRoleMap,
  isJobRoleColored,
  onBusyChange,
  onCancel,
  onImported,
}: TProps) {
  const {
    step,
    file,
    validation,
    selectedRows,
    selectedRowNumbers,
    isDownloadingTemplate,
    isValidating,
    isImporting,
    error,
    pickFile,
    downloadTemplate,
    validate,
    toggleRow,
    toggleAllValid,
    goBackToUpload,
    confirmImport,
  } = useMemberFileImport({ workspaceSlug, projectId });

  useEffect(() => {
    onBusyChange?.(isValidating || isImporting);
  }, [isImporting, isValidating, onBusyChange]);

  const handleConfirmImport = async () => {
    const result = await confirmImport();
    if (!result) return;
    setToast({
      type: TOAST_TYPE.SUCCESS,
      title: result.importedCount > 0 ? `已导入 ${result.importedCount} 人` : "所选成员均已在项目中，已自动跳过",
      message:
        result.importedCount > 0 && result.skippedCount > 0
          ? `已自动跳过 ${result.skippedCount} 位已在项目中的成员`
          : undefined,
    });
    onImported();
  };

  const isPreview = step === "preview";

  return (
    <div className="flex flex-col">
      <div className="vertical-scrollbar scrollbar-sm max-h-[75vh] overflow-y-auto px-6 py-5">
        <div className="mb-4 flex items-center gap-2.5">
          {STEPS.map((item, index) => {
            const isDone = isPreview && item.key === "upload";
            const isActive = step === item.key;
            return (
              <div key={item.key} className="flex items-center gap-2.5">
                {index > 0 && (
                  <span
                    className={cn("h-px w-12", isPreview ? "bg-accent-subtle" : "bg-subtle")}
                    aria-hidden
                  />
                )}
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 text-13",
                    isActive
                      ? "font-semibold text-primary"
                      : isDone
                        ? "font-medium text-accent-primary"
                        : "font-medium text-tertiary"
                  )}
                >
                  <span
                    className={cn(
                      "grid size-5 place-items-center rounded-full text-11 font-semibold tabular-nums",
                      isActive
                        ? "bg-accent-primary text-on-color"
                        : isDone
                          ? "bg-accent-subtle text-accent-primary ring-1 ring-accent-subtle"
                          : "bg-layer-3 text-tertiary"
                    )}
                  >
                    {isDone ? <Check className="size-3" /> : item.num}
                  </span>
                  {item.label}
                </span>
              </div>
            );
          })}
        </div>

        {step === "upload" ? (
          <MemberFileImportUpload
            file={file}
            disabled={isValidating}
            isDownloadingTemplate={isDownloadingTemplate}
            onDownloadTemplate={() => void downloadTemplate()}
            onPickFile={pickFile}
            error={error}
          />
        ) : (
          validation && (
            <MemberFileImportPreview
              validation={validation}
              selectedRowNumbers={selectedRowNumbers}
              groups={groups}
              jobRoleMap={jobRoleMap}
              isJobRoleColored={isJobRoleColored}
              isImporting={isImporting}
              onToggleRow={toggleRow}
              onToggleAllValid={toggleAllValid}
              error={error}
            />
          )
        )}
      </div>

      <div className="flex h-[60px] items-center justify-between gap-2 border-t border-subtle px-6">
        <div>
          {isPreview && (
            <Button variant="secondary" size="xl" className="px-3.5" onClick={goBackToUpload} disabled={isImporting}>
              重新上传
            </Button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="xl"
            className="px-3.5"
            onClick={onCancel}
            disabled={isValidating || isImporting}
          >
            取消
          </Button>
          {step === "upload" ? (
            <Button
              variant="primary"
              size="xl"
              className="px-3.5"
              disabled={!file}
              loading={isValidating}
              onClick={() => void validate()}
            >
              下一步
            </Button>
          ) : (
            <Button
              variant="primary"
              size="xl"
              className="px-3.5"
              disabled={selectedRows.length === 0}
              loading={isImporting}
              onClick={() => void handleConfirmImport()}
            >
              {selectedRows.length > 0 ? `导入 ${selectedRows.length} 人` : "导入"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
