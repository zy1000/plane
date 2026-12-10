/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { downloadBlob } from "@/components/issues/export/utils";
import { errorMessage } from "@/components/project/settings/permission-groups/shared";
import { useMember } from "@/hooks/store/use-member";
import projectMemberService from "@/services/project/project-member.service";
import type {
  TProjectBulkAddPayload,
  TProjectMemberImportRow,
  TProjectMemberImportValidation,
} from "@/services/project/project-member.service";

export type TMemberFileImportStep = "upload" | "preview";

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;

type TValidMemberImportRow = TProjectMemberImportRow & {
  status: "valid";
  member: NonNullable<TProjectMemberImportRow["member"]>;
};

const isValidImportRow = (row: TProjectMemberImportRow): row is TValidMemberImportRow =>
  row.status === "valid" && Boolean(row.member?.id);

type TUseMemberFileImportArgs = {
  workspaceSlug: string;
  projectId: string;
};

export const useMemberFileImport = ({ workspaceSlug, projectId }: TUseMemberFileImportArgs) => {
  const {
    getUserDetails,
    workspace: { fetchWorkspaceMembers },
    project: { bulkAddMembersToProject },
  } = useMember();

  const [step, setStep] = useState<TMemberFileImportStep>("upload");
  const [file, setFile] = useState<File | null>(null);
  const [validation, setValidation] = useState<TProjectMemberImportValidation | null>(null);
  const [selectedRowNumbers, setSelectedRowNumbers] = useState<Set<number>>(new Set());
  const [isDownloadingTemplate, setIsDownloadingTemplate] = useState(false);
  const [isValidating, setIsValidating] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const validateRequestIdRef = useRef(0);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      validateRequestIdRef.current += 1;
    };
  }, []);

  const validRows = useMemo<TValidMemberImportRow[]>(
    () => (validation?.rows ?? []).filter(isValidImportRow),
    [validation]
  );

  const selectedRows = useMemo(
    () => validRows.filter((row) => selectedRowNumbers.has(row.row_number)),
    [selectedRowNumbers, validRows]
  );

  const pickFile = useCallback((nextFile: File | null) => {
    if (nextFile) {
      if (!nextFile.name.toLowerCase().endsWith(".xlsx")) {
        setError("仅支持 .xlsx 文件，请另存为 .xlsx 后重试");
        return;
      }
      if (nextFile.size > MAX_FILE_SIZE_BYTES) {
        setError("文件大小不能超过 5 MB");
        return;
      }
    }
    validateRequestIdRef.current += 1;
    setFile(nextFile);
    setError(null);
  }, []);

  const downloadTemplate = useCallback(async () => {
    if (!workspaceSlug || !projectId) return;
    setIsDownloadingTemplate(true);
    setError(null);
    try {
      const { blob, filename } = await projectMemberService.downloadImportTemplate(workspaceSlug, projectId);
      downloadBlob(blob, filename);
    } catch (requestError) {
      if (isMountedRef.current) setError(errorMessage(requestError, "下载模板失败，请稍后重试"));
    } finally {
      if (isMountedRef.current) setIsDownloadingTemplate(false);
    }
  }, [projectId, workspaceSlug]);

  const validate = useCallback(async () => {
    if (!workspaceSlug || !projectId || !file || isValidating) return;
    const requestId = ++validateRequestIdRef.current;
    setIsValidating(true);
    setError(null);
    try {
      const response = await projectMemberService.validateImportExcel(workspaceSlug, projectId, file);
      if (!isMountedRef.current || requestId !== validateRequestIdRef.current) return;
      setValidation(response);
      setSelectedRowNumbers(new Set(response.rows.filter(isValidImportRow).map((row) => row.row_number)));
      setStep("preview");
    } catch (requestError) {
      if (!isMountedRef.current || requestId !== validateRequestIdRef.current) return;
      setError(errorMessage(requestError, "文件校验失败，请检查文件格式后重试"));
    } finally {
      if (isMountedRef.current && requestId === validateRequestIdRef.current) setIsValidating(false);
    }
  }, [file, isValidating, projectId, workspaceSlug]);

  const toggleRow = useCallback((rowNumber: number) => {
    setSelectedRowNumbers((current) => {
      const next = new Set(current);
      if (next.has(rowNumber)) next.delete(rowNumber);
      else next.add(rowNumber);
      return next;
    });
  }, []);

  const toggleAllValid = useCallback(
    (checked: boolean) => {
      setSelectedRowNumbers(checked ? new Set(validRows.map((row) => row.row_number)) : new Set());
    },
    [validRows]
  );

  const goBackToUpload = useCallback(() => {
    validateRequestIdRef.current += 1;
    setStep("upload");
    setError(null);
  }, []);

  const confirmImport = useCallback(async () => {
    if (!workspaceSlug || !projectId || selectedRows.length === 0 || isImporting) return null;
    setIsImporting(true);
    setError(null);
    try {
      const payload: TProjectBulkAddPayload = {
        members: selectedRows.map((row) => ({
          member_id: row.member.id,
          role_ids: row.groups.map((group) => group.id),
          job_role_ids: row.job_roles.map((role) => role.id),
        })),
        skip_existing: true,
      };
      const created = await bulkAddMembersToProject(workspaceSlug, projectId, payload);
      const hasMissingMemberProfile = created.some((item) => !getUserDetails(item.member));
      if (hasMissingMemberProfile) {
        await fetchWorkspaceMembers(workspaceSlug).catch(() => undefined);
      }
      if (!isMountedRef.current) return null;
      const importedCount = created.length;
      const concurrentSkipped = Math.max(0, selectedRows.length - importedCount);
      return {
        importedCount,
        skippedCount: (validation?.skip_count ?? 0) + concurrentSkipped,
      };
    } catch (requestError) {
      if (isMountedRef.current) setError(errorMessage(requestError, "导入失败，请稍后重试"));
      return null;
    } finally {
      if (isMountedRef.current) setIsImporting(false);
    }
  }, [
    bulkAddMembersToProject,
    fetchWorkspaceMembers,
    getUserDetails,
    isImporting,
    projectId,
    selectedRows,
    validation?.skip_count,
    workspaceSlug,
  ]);

  return {
    step,
    file,
    validation,
    validRows,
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
  };
};
