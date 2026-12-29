/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Fragment, useCallback, useMemo, useRef, useState, useEffect } from "react";
import { isEmpty } from "lodash-es";
import { observer } from "mobx-react";
import { useTheme } from "next-themes";
// headless ui
import { Tab } from "@headlessui/react";
// plane imports
import {
  PROJECT_ERROR_MESSAGES,
  PROJECT_SPRINTS_FILE_DELETE_PERMISSION_KEY,
  PROJECT_SPRINTS_FILE_DOWNLOAD_PERMISSION_KEY,
  PROJECT_SPRINTS_FILE_UPLOAD_PERMISSION_KEY,
  isProjectPermissionError,
} from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { useRouter } from "next/navigation";
import type { TWorkItemFilterCondition } from "@plane/shared-state";
import type { ICycle } from "@plane/types";
import { EIssuesStoreType } from "@plane/types";
// ui
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Loader, Avatar } from "@plane/ui";
import { cn, getFileURL } from "@plane/utils";
// assets
import darkAssigneeAsset from "@/app/assets/empty-state/active-cycle/assignee-dark.webp?url";
import lightAssigneeAsset from "@/app/assets/empty-state/active-cycle/assignee-light.webp?url";
import darkPriorityAsset from "@/app/assets/empty-state/active-cycle/priority-dark.webp?url";
import lightPriorityAsset from "@/app/assets/empty-state/active-cycle/priority-light.webp?url";
import userImage from "@/app/assets/user.png?url";
import { Modal, Tag, Tooltip, Typography } from "antd";
// components
import {
  type TUniversalAttachmentItem,
  UniversalAttachmentPanel,
  isAttachmentImage,
} from "@/components/common/custom-attachment";
import { PaginationBar } from "@/components/common/pagination-bar";
import { SingleProgressStats } from "@/components/core/sidebar/single-progress-stats";
import { SimpleEmptyState } from "@/components/empty-state/simple-empty-state-root";
// helpers
import { canDownloadFile, getDownloadErrorMessage } from "@/helpers/network-zone.helper";
// hooks
import { useIssues } from "@/hooks/store/use-issues";
import { useUserPermissions } from "@/hooks/store/user";
import { useIntersectionObserver } from "@/hooks/use-intersection-observer";
import useLocalStorage from "@/hooks/use-local-storage";
import { CycleService } from "@/services/cycle.service";
// store
import type { ActiveCycleIssueDetails } from "@/store/issue/cycle";

export type ActiveCycleStatsProps = {
  workspaceSlug: string;
  projectId: string;
  cycle: ICycle | null;
  cycleId?: string | null;
  handleFiltersUpdate: (conditions: TWorkItemFilterCondition[]) => void;
  cycleIssueDetails?: ActiveCycleIssueDetails | { nextPageResults: boolean };
};

export const ActiveCycleStats = observer(function ActiveCycleStats(props: ActiveCycleStatsProps) {
  const { workspaceSlug, projectId, cycle, cycleId, handleFiltersUpdate, cycleIssueDetails } = props;
  const router = useRouter();
  const cycleService = useRef(new CycleService());
  const [testPlans, setTestPlans] = useState<any[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [cycleFiles, setCycleFiles] = useState<any[]>([]);
  const [cycleFilesLoading, setCycleFilesLoading] = useState(false);
  const [cycleFilesError, setCycleFilesError] = useState<string | null>(null);
  const [cycleFilesPage, setCycleFilesPage] = useState(1);
  const [cycleFilesTotal, setCycleFilesTotal] = useState(0);
  const [cycleFilesPageSize, setCycleFilesPageSize] = useState(5);
  const [previewImage, setPreviewImage] = useState<{ src: string; name: string } | null>(null);
  const cycleFilesPageSizeRef = useRef(5);
  // local storage
  const { storedValue: tab, setValue: setTab } = useLocalStorage("activeCycleTab", "Assignees");
  // refs
  const issuesContainerRef = useRef<HTMLDivElement | null>(null);
  // states
  const [issuesLoaderElement] = useState<HTMLDivElement | null>(null);
  // theme hook
  const { resolvedTheme } = useTheme();
  // plane hooks
  const { t } = useTranslation();
  const { allowProjectPermissionKeys } = useUserPermissions();
  // derived values
  const priorityResolvedPath = resolvedTheme === "light" ? lightPriorityAsset : darkPriorityAsset;
  const assigneesResolvedPath = resolvedTheme === "light" ? lightAssigneeAsset : darkAssigneeAsset;
  const isCycleArchived = Boolean(cycle?.archived_at);
  const canUploadCycleFile =
    allowProjectPermissionKeys([PROJECT_SPRINTS_FILE_UPLOAD_PERMISSION_KEY], workspaceSlug, projectId) &&
    !isCycleArchived;
  const canDeleteCycleFile =
    allowProjectPermissionKeys([PROJECT_SPRINTS_FILE_DELETE_PERMISSION_KEY], workspaceSlug, projectId) &&
    !isCycleArchived;
  const canDownloadCycleFile = allowProjectPermissionKeys(
    [PROJECT_SPRINTS_FILE_DOWNLOAD_PERMISSION_KEY],
    workspaceSlug,
    projectId
  );

  const currentValue = (tab: string | null) => {
    switch (tab) {
      case "Priority-Issues":
        return 0;
      case "Assignees":
        return 1;
      case "Files":
        return 2;
      default:
        return 0;
    }
  };
  const {
    issues: { fetchNextActiveCycleIssues },
  } = useIssues(EIssuesStoreType.CYCLE);
  const loadMoreIssues = useCallback(() => {
    if (!cycleId) return;
    fetchNextActiveCycleIssues(workspaceSlug, projectId, cycleId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceSlug, projectId, cycleId, issuesLoaderElement, cycleIssueDetails?.nextPageResults]);

  useIntersectionObserver(issuesContainerRef, issuesLoaderElement, loadMoreIssues, `0% 0% 100% 0%`);

  const showCycleFileApiError = (error: unknown, genericTitle: string, genericMessage: string) => {
    if (isProjectPermissionError(error)) {
      setToast({
        type: TOAST_TYPE.ERROR,
        title: t(PROJECT_ERROR_MESSAGES.permissionError.i18n_title),
        message: PROJECT_ERROR_MESSAGES.permissionError.i18n_message
          ? t(PROJECT_ERROR_MESSAGES.permissionError.i18n_message)
          : undefined,
      });
    } else {
      setToast({ type: TOAST_TYPE.ERROR, title: genericTitle, message: genericMessage });
    }
  };

  const fetchCycleFiles = useCallback(
    async (page = 1, size = cycleFilesPageSizeRef.current, options?: { silent?: boolean }) => {
      if (!workspaceSlug || !projectId || !cycleId) return;
      const silent = Boolean(options?.silent);
      try {
        if (!silent) setCycleFilesLoading(true);
        setCycleFilesError(null);
        const res = await cycleService.current.getCycleFileList(workspaceSlug, projectId, cycleId, {
          page,
          page_size: size,
        });
        const list = Array.isArray(res?.data) ? res.data : [];
        const count = Number(res?.count ?? 0);
        const totalPages = Math.max(Math.ceil(count / size), 1);
        const safePage = Math.min(Math.max(page, 1), totalPages);
        if (safePage !== page) {
          await fetchCycleFiles(safePage, size, options);
          return;
        }
        cycleFilesPageSizeRef.current = size;
        setCycleFiles(list);
        setCycleFilesTotal(count);
        setCycleFilesPage(page);
        setCycleFilesPageSize(size);
      } catch (e: unknown) {
        if (!silent) {
          if (isProjectPermissionError(e)) {
            setCycleFilesError(t(PROJECT_ERROR_MESSAGES.permissionError.i18n_title));
          } else {
            const err = e as { detail?: string; error?: string };
            setCycleFilesError(err?.detail || err?.error || "获取文件列表失败");
          }
        }
      } finally {
        if (!silent) setCycleFilesLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspaceSlug, projectId, cycleId]
  );

  const handleDownloadCycleFile = async (fileId: string) => {
    const target = cycleFiles.find((file) => file.id === fileId);
    if (target && !canDownloadFile(target)) return;
    try {
      const url = await cycleService.current.downloadCycleFile(workspaceSlug, projectId, fileId);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (e: unknown) {
      showCycleFileApiError(e, "下载失败", getDownloadErrorMessage(e, "请稍后重试"));
    }
  };

  const handleUploadCycleFile = async (selectedFile: File, onProgress: (percent: number) => void) => {
    if (!cycleId || !canUploadCycleFile) return;
    await cycleService.current.uploadCycleFile(workspaceSlug, projectId, cycleId, selectedFile, (event) => {
      if (event.total) onProgress(Math.round((event.loaded / event.total) * 100));
    });
  };

  const handleCycleUploadBatchComplete = async () => {
    await fetchCycleFiles(1, cycleFilesPageSizeRef.current, { silent: true });
  };

  const handleUpdateCycleFileMeta = async (fileId: string, patch: { name: string; description: string }) => {
    const updated = await cycleService.current.updateCycleFileMetadata(workspaceSlug, projectId, fileId, patch);
    setCycleFiles((prev) =>
      prev.map((file) =>
        file.id === fileId
          ? {
              ...file,
              name: updated?.name ?? patch.name,
              description: updated?.description ?? patch.description,
              updated_at: updated?.updated_at ?? file.updated_at,
            }
          : file
      )
    );
  };

  const handleDeleteCycleFile = async (fileId: string) => {
    try {
      await cycleService.current.deleteCycleFile(workspaceSlug, projectId, fileId);
      await fetchCycleFiles(cycleFilesPage, cycleFilesPageSizeRef.current, { silent: true });
    } catch (e: unknown) {
      showCycleFileApiError(e, "删除失败", "请稍后重试");
    }
  };

  const handleResolveCycleFileUrl = useCallback(
    async (fileId: string): Promise<string | null> =>
      cycleService.current.downloadCycleFile(workspaceSlug, projectId, fileId),
    [projectId, workspaceSlug]
  );

  const cycleFileItems = useMemo<TUniversalAttachmentItem[]>(
    () =>
      cycleFiles.map((file) => ({
        id: file.id,
        name: file.name,
        description: file.description ?? "",
        size: Number(file.size ?? 0),
        type: file.type ?? "",
        created_by: file.created_by_id ?? null,
        created_by_name: file.created_by_name ?? "",
        created_at: file.created_at,
        updated_at: file.updated_at ?? file.created_at,
        can_download: file.can_download,
      })),
    [cycleFiles]
  );

  const handlePreviewCycleImage = async (item: TUniversalAttachmentItem) => {
    try {
      const src = await handleResolveCycleFileUrl(item.id);
      if (!src) throw new Error();
      setPreviewImage({ src, name: item.name });
    } catch {
      setToast({ type: TOAST_TYPE.ERROR, title: "图片预览加载失败" });
    }
  };

    // 渲染测试计划状态
  const renderState = (state: any) => {
    const colorMap: Record<string, string> = {
      未开始: "default",
      进行中: "processing",
      已完成: "success",
    };
    const color = colorMap[state] || "default";
    const text = state ? state.toString() : "-";
    return <Tag color={color}>{text}</Tag>;
  };

  // 渲染通过率
  const renderPassRate = (passRate: any) => {
    if (!passRate) return "-";

    const orderKeys = ["成功", "失败", "阻塞",'无效', "未执行"];
    const totalCount = orderKeys.reduce((s, k) => s + Number(passRate?.[k] || 0), 0);
    const passed = Number(passRate?.["成功"] || 0);
    const percent = totalCount > 0 ? Math.floor((passed / totalCount) * 100) : 0;

    const colorHexMap: Record<string, string> = {
      green: "#52c41a",
      red: "#ff4d4f",
      gold: "#faad14",
      blue: "#1677ff",
      gray: "#bfbfbf",
      mediumBlue: "#3b5999",
      default: "#d9d9d9",
    };

    const categoryColor: Record<string, string> = {
      成功: colorHexMap.green,
      失败: colorHexMap.red,
      阻塞: colorHexMap.gold,
      无效: colorHexMap.mediumBlue,
      未执行: colorHexMap.gray,
    };

    const segments = orderKeys.map((k) => {
      const count = Number(passRate?.[k] || 0);
      const color = categoryColor[k] || colorHexMap.default;
      const widthPct = totalCount > 0 ? (count / totalCount) * 100 : 0;
      return { key: k, count, color, widthPct };
    });

    const tooltipContent = (
      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        {orderKeys.map((k) => (
          <div key={k} style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <span
              style={{
                width: "10px",
                height: "10px",
                borderRadius: "2px",
                backgroundColor: categoryColor[k] || colorHexMap.default,
                display: "inline-block",
              }}
            />
            <span style={{ fontSize: "12px", color: "var(--text-color-primary)" }}>{k}</span>
            <span style={{ marginLeft: "auto", fontSize: "12px", color: "#8c8c8c" }}>{Number(passRate?.[k] || 0)}</span>
          </div>
        ))}
      </div>
    );

    return (
      <Tooltip mouseEnterDelay={0.25} title={tooltipContent} color="#fff" overlayInnerStyle={{ color: "#333" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: "80px" }}>
          <div style={{ flex: "1", minWidth: "50px" }}>
            <div
              style={{
                width: "100%",
                height: "5px",
                border: "1px solid #e8e8e8",
                borderRadius: "5px",
                overflow: "hidden",
                display: "flex",
              }}
            >
              {segments.map((seg, idx) => (
                <div
                  key={`${seg.key}-${idx}`}
                  style={{ width: `${seg.widthPct}%`, backgroundColor: seg.color, height: "100%" }}
                />
              ))}
            </div>
          </div>
          <span style={{ fontSize: "11px", color: "var(--text-color-primary)", minWidth: "25px" }}>{percent}%</span>
        </div>
      </Tooltip>
    );
  };

  // 从 cycle 数据中获取测试计划
  useEffect(() => {
    if (cycle && cycle.plans) {
      setTestPlans(cycle.plans);
      setLoading(false);
    } else {
      setTestPlans([]);
      setLoading(false);
    }
  }, [cycle]);

  useEffect(() => {
    if (!cycleId) return;
    fetchCycleFiles(1);
  }, [cycleId, fetchCycleFiles]);

  const loaders = (
    <Loader className="space-y-3">
      <Loader.Item height="30px" />
      <Loader.Item height="30px" />
      <Loader.Item height="30px" />
    </Loader>
  );

  return cycleId ? (
    <div className="col-span-1 flex min-h-[17rem] flex-col gap-4 overflow-hidden rounded-lg border border-subtle bg-surface-1 p-4 lg:col-span-2 xl:col-span-1">
      <Tab.Group
        as={Fragment}
        defaultIndex={currentValue(tab)}
        onChange={(i) => {
          switch (i) {
            case 0:
              return setTab("Priority-Issues");
            case 1:
              return setTab("Assignees");
            case 2:
              return setTab("Files");

            default:
              return setTab("Priority-Issues");
          }
        }}
      >
        <Tab.List
          as="div"
          className="relative grid rounded-sm border-[0.5px] border-subtle bg-layer-1 p-[1px]"
          style={{
            gridTemplateColumns: `repeat(3, 1fr)`,
          }}
        >
          <Tab
            className={({ selected }) =>
              cn(
                "relative z-[1] rounded-[3px] py-1.5 text-11 font-semibold text-placeholder transition duration-500 focus:outline-none",
                {
                  "bg-surface-1 text-tertiary": selected,
                  "hover:text-tertiary": !selected,
                }
              )
            }
          >
            测试计划
          </Tab>
          <Tab
            className={({ selected }) =>
              cn(
                "relative z-[1] rounded-[3px] py-1.5 text-11 font-semibold text-placeholder transition duration-500 focus:outline-none",
                {
                  "bg-surface-1 text-tertiary": selected,
                  "hover:text-tertiary": !selected,
                }
              )
            }
          >
            {t("project_cycles.active_cycle.assignees")}
          </Tab>
          <Tab
            className={({ selected }) =>
              cn(
                "relative z-[1] rounded-[3px] py-1.5 text-11 font-semibold text-placeholder transition duration-500 focus:outline-none",
                {
                  "bg-surface-1 text-tertiary": selected,
                  "hover:text-tertiary": !selected,
                }
              )
            }
          >
            文件
          </Tab>
        </Tab.List>

        <Tab.Panels as={Fragment}>
          <Tab.Panel as="div" className="flex h-52 w-full flex-col overflow-hidden text-secondary">
            {loading ? (
              <div className="h-full w-full p-4 overflow-y-auto vertical-scrollbar scrollbar-sm">{loaders}</div>
            ) : error ? (
              <div className="flex items-center justify-center h-full w-full">
                <div className="text-sm text-tertiary">{error}</div>
              </div>
            ) : testPlans.length > 0 ? (
              <div className="flex flex-col h-full w-full">
                {/* 表格头部 */}
                <div className="grid grid-cols-3 gap-2 px-2 py-1 text-xs font-medium text-placeholder border-b border-subtle shrink-0 bg-surface-1">                  <div>测试计划</div>
                  <div>状态</div>
                  <div>通过率</div>
                </div>

                {/* 表格内容 */}
                <div
                  ref={issuesContainerRef}
                  className="flex-1 overflow-y-auto vertical-scrollbar scrollbar-sm divide-y divide-subtle"
                >
                  {testPlans.map((plan) => (
                    <div
                      key={plan.id}
                      className="grid grid-cols-3 gap-2 px-2 py-2 text-sm hover:bg-surface-2 cursor-pointer"                      onClick={() => {
                        const planId = plan?.id;
                        const repo = plan?.repository;
                        const repositoryId = typeof repo === "string" ? repo : repo?.id;
                        if (!planId || !repositoryId) return;
                        router.push(
                          `/${workspaceSlug}/projects/${projectId}/testhub/plan-cases/?planId=${planId}&repositoryId=${repositoryId}`
                        );
                      }}
                    >
                      <div className="truncate text-primary" title={plan.name}>
                        {plan.name}
                      </div>
                      <div className="flex items-center">{renderState(plan.state)}</div>
                      <div className="flex items-center">{renderPassRate(plan.pass_rate)}</div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-center h-full w-full">
                <SimpleEmptyState title="暂无关联测试计划" assetPath={priorityResolvedPath} />
              </div>
            )}
          </Tab.Panel>

          <Tab.Panel
            as="div"
            className="vertical-scrollbar flex scrollbar-sm h-52 w-full flex-col gap-1 overflow-y-auto text-secondary"
          >
            {cycle && !isEmpty(cycle.distribution) ? (
              cycle?.distribution?.assignees && cycle.distribution.assignees.length > 0 ? (
                cycle.distribution?.assignees?.map((assignee, index) => {
                  if (assignee.assignee_id)
                    return (
                      <SingleProgressStats
                        key={assignee.assignee_id}
                        title={
                          <div className="flex items-center gap-2">
                            <Avatar
                              name={assignee?.display_name ?? undefined}
                              src={getFileURL(assignee?.avatar_url ?? "")}
                            />

                            <span>{assignee.display_name}</span>
                          </div>
                        }
                        completed={assignee.completed_issues}
                        total={assignee.total_issues}
                        onClick={() => {
                          if (assignee.assignee_id) {
                            handleFiltersUpdate([
                              { property: "assignee_id", operator: "in", value: [assignee.assignee_id] },
                            ]);
                          }
                        }}
                      />
                    );
                  else
                    return (
                      <SingleProgressStats
                        key={`unassigned-${index}`}
                        title={
                          <div className="flex items-center gap-2">
                            <div className="h-5 w-5 rounded-full border-2 border-subtle bg-layer-1">
                              <img src={userImage} height="100%" width="100%" className="rounded-full" alt="User" />
                            </div>
                            <span>{t("no_assignee")}</span>
                          </div>
                        }
                        completed={assignee.completed_issues}
                        total={assignee.total_issues}
                      />
                    );
                })
              ) : (
                <div className="flex h-full w-full items-center justify-center">
                  <SimpleEmptyState
                    title={t("active_cycle.empty_state.assignee.title")}
                    assetPath={assigneesResolvedPath}
                  />
                </div>
              )
            ) : (
              loaders
            )}
          </Tab.Panel>

          <Tab.Panel as="div" className="flex min-h-52 max-h-[340px] w-full min-w-0 flex-col text-primary">
            {cycleFilesError && (
              <div className="mb-2 rounded-md border border-danger-subtle bg-danger-subtle/30 p-2 text-12 text-danger-primary">
                {cycleFilesError}
              </div>
            )}
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="vertical-scrollbar scrollbar-sm min-h-0 flex-1 overflow-y-auto">
                <UniversalAttachmentPanel
                  items={cycleFileItems}
                  compact
                  canUpload={canUploadCycleFile}
                  canEditMeta={canUploadCycleFile}
                  canDelete={canDeleteCycleFile}
                  onUploadFile={handleUploadCycleFile}
                  onUploadBatchComplete={handleCycleUploadBatchComplete}
                  onUpdateMeta={handleUpdateCycleFileMeta}
                  onDelete={async (item) => {
                    await handleDeleteCycleFile(item.id);
                  }}
                  confirmDelete
                  onDownload={canDownloadCycleFile ? (item) => void handleDownloadCycleFile(item.id) : undefined}
                  canPreviewItem={(item) => isAttachmentImage({ name: item.name, type: item.type ?? "" })}
                  onPreview={(item) => void handlePreviewCycleImage(item)}
                  resolveThumbnailUrl={(item) => handleResolveCycleFileUrl(item.id)}
                  isLoading={cycleFilesLoading}
                />
              </div>
              {cycleFilesTotal > cycleFilesPageSize && (
                <PaginationBar
                  current={cycleFilesPage}
                  pageSize={cycleFilesPageSize}
                  total={cycleFilesTotal}
                  pageSizeOptions={[5, 10, 20, 50]}
                  onChange={(p, s) => void fetchCycleFiles(p, s)}
                  className="px-2 py-2"
                />
              )}
            </div>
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
          </Tab.Panel>
        </Tab.Panels>
      </Tab.Group>
    </div>
  ) : (
    <Loader className="col-span-1 flex min-h-[17rem] flex-col gap-4 overflow-hidden bg-surface-1 lg:col-span-2 xl:col-span-1">
      <Loader.Item width="100%" height="17rem" />
    </Loader>
  );
});
