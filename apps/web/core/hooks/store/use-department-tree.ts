import { useCallback, useEffect, useState } from "react";
import type { TDepartmentTree } from "@plane/types";
import { DepartmentService } from "@/services/department.service";
import { ExternalIntegrationService } from "@/services/external-integration.service";

const departmentService = new DepartmentService();
const externalIntegrationService = new ExternalIntegrationService();

/**
 * 合并后的「成员」页专用：只拉部门树与主数据同步状态，不重复拉取 departments/people/（人员列表统一走 WorkspaceMemberStore）。
 * 传 undefined 表示当前无权限，不发请求。
 */
export const useDepartmentTree = (workspaceSlug: string | undefined, onSynced?: () => Promise<unknown> | void) => {
  const [tree, setTree] = useState<TDepartmentTree | null>(null);
  const [isTreeLoading, setIsTreeLoading] = useState(Boolean(workspaceSlug));
  const [treeError, setTreeError] = useState<unknown>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  const fetchTree = useCallback(async () => {
    if (!workspaceSlug) return null;
    setIsTreeLoading(true);
    setTreeError(null);
    try {
      const response = await departmentService.fetchTree(workspaceSlug);
      setTree(response);
      return response;
    } catch (error) {
      setTreeError(error ?? true);
      return null;
    } finally {
      setIsTreeLoading(false);
    }
  }, [workspaceSlug]);

  useEffect(() => {
    void fetchTree();
  }, [fetchTree]);

  /** 触发 MDM 人员同步，成功后同时刷新部门树与成员列表；失败时重拉树状态并抛出错误体由调用方提示 */
  const sync = useCallback(async () => {
    if (!workspaceSlug || !tree) return null;
    setIsSyncing(true);
    try {
      const response = await externalIntegrationService.sync(workspaceSlug, tree.sync.integration_key);
      await Promise.all([fetchTree(), onSynced?.()]);
      return response;
    } catch (error) {
      void fetchTree();
      throw error;
    } finally {
      setIsSyncing(false);
    }
  }, [workspaceSlug, tree, fetchTree, onSynced]);

  return { tree, isTreeLoading, treeError, fetchTree, isSyncing, sync };
};
