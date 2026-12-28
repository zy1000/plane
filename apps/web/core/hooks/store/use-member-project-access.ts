/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useState } from "react";
import type {
  TMemberBulkProjectAccessPayload,
  TMemberBulkProjectAccessResponse,
  TMemberProjectAccessResponse,
  TMemberProjectAccessRow,
  TMemberSingleProjectAccessPayload,
} from "@plane/types";
import { WorkspaceService } from "@/services/workspace.service";

const workspaceService = new WorkspaceService();

export function useMemberProjectAccess(workspaceSlug: string, memberId: string | null) {
  const [data, setData] = useState<TMemberProjectAccessResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchAccess = useCallback(async () => {
    if (!workspaceSlug || !memberId) {
      setData(null);
      setError(null);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const response = await workspaceService.fetchWorkspaceMemberProjectAccess(workspaceSlug, memberId);
      setData(response);
    } catch (err) {
      const payload = err as { error?: string } | undefined;
      setError(payload?.error ?? "加载项目权限失败，请重试");
    } finally {
      setIsLoading(false);
    }
  }, [workspaceSlug, memberId]);

  useEffect(() => {
    void fetchAccess();
  }, [fetchAccess]);

  const updateSingleProject = useCallback(
    async (projectId: string, payload: TMemberSingleProjectAccessPayload): Promise<TMemberProjectAccessRow> => {
      if (!workspaceSlug || !memberId) {
        throw { error: "缺少工作区或成员信息" };
      }
      const updated = await workspaceService.updateWorkspaceMemberSingleProjectAccess(
        workspaceSlug,
        memberId,
        projectId,
        payload
      );
      setData((current) =>
        current
          ? {
              ...current,
              projects: current.projects.map((item) => (item.project_id === updated.project_id ? updated : item)),
            }
          : current
      );
      return updated;
    },
    [workspaceSlug, memberId]
  );

  const bulkUpdateProjects = useCallback(
    async (payload: TMemberBulkProjectAccessPayload): Promise<TMemberBulkProjectAccessResponse> => {
      if (!workspaceSlug || !memberId) {
        throw { error: "缺少工作区或成员信息" };
      }
      const response = await workspaceService.bulkUpdateWorkspaceMemberProjectAccess(workspaceSlug, memberId, payload);
      const updatedMap = new Map(response.projects.map((item) => [item.project_id, item]));
      setData((current) =>
        current
          ? {
              ...current,
              projects: current.projects.map((item) => updatedMap.get(item.project_id) ?? item),
            }
          : current
      );
      return response;
    },
    [workspaceSlug, memberId]
  );

  return {
    data,
    isLoading,
    error,
    refetch: fetchAccess,
    updateSingleProject,
    bulkUpdateProjects,
  };
}
