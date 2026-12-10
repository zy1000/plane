/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { ArrowLeft } from "lucide-react";
import { Button } from "@plane/propel/button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TDataDictionaryItem, TProjectPermissionGroup } from "@plane/types";
import { MemberFileImportPreview } from "./member-file-import-preview";
import { MemberFileImportUpload } from "./member-file-import-upload";
import { useMemberFileImport } from "./use-member-file-import";

type TProps = {
  workspaceSlug: string;
  projectId: string;
  groups: TProjectPermissionGroup[];
  jobRoleMap: Map<string, TDataDictionaryItem>;
  isJobRoleColored: boolean;
  onBack: () => void;
  onImported: () => void;
};

export function MemberFileImport({
  workspaceSlug,
  projectId,
  groups,
  jobRoleMap,
  isJobRoleColored,
  onBack,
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

  return (
    <div className="flex max-h-[85vh] flex-col">
      <div className="flex items-center gap-3 border-b border-subtle px-5 py-4">
        <button
          type="button"
          onClick={step === "preview" ? goBackToUpload : onBack}
          disabled={isValidating || isImporting}
          className="flex size-8 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-layer-1-hover hover:text-primary disabled:opacity-50"
          aria-label={step === "preview" ? "返回上传文件" : "返回添加成员表单"}
        >
          <ArrowLeft className="size-4" />
        </button>
        <div className="min-w-0 flex-1">
          <h3 className="text-16 font-medium text-primary">从文件导入成员</h3>
        </div>
        {step === "preview" && (
          <span className="rounded-full bg-accent-subtle px-2.5 py-1 text-11 font-medium text-accent-primary tabular-nums">
            已选导入 {selectedRows.length} 人
          </span>
        )}
      </div>

      <div className="vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-y-auto px-6 py-5">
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

      <div className="flex items-center justify-end gap-2 border-t border-subtle px-6 py-4">
        {step === "preview" && (
          <Button variant="secondary" size="lg" className="mr-auto" onClick={goBackToUpload} disabled={isImporting}>
            重新上传
          </Button>
        )}
        <Button variant="secondary" size="lg" onClick={onBack} disabled={isValidating || isImporting}>
          返回
        </Button>
        {step === "upload" ? (
          <Button
            variant="primary"
            size="lg"
            disabled={!file}
            loading={isValidating}
            onClick={() => void validate()}
          >
            下一步：校验数据
          </Button>
        ) : (
          <Button
            variant="primary"
            size="lg"
            disabled={selectedRows.length === 0}
            loading={isImporting}
            onClick={() => void handleConfirmImport()}
          >
            {selectedRows.length > 0 ? `确认导入 ${selectedRows.length} 人` : "确认导入"}
          </Button>
        )}
      </div>
    </div>
  );
}
