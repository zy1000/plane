import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import type { TPage, TPageAttachment, TPageVersion } from "@plane/types";
import { translatePageError } from "@/components/documents/page-errors";
import { ProjectPageService, ProjectPageVersionService } from "@/services/page";

const pageService = new ProjectPageService();
const versionService = new ProjectPageVersionService();

export const useDocumentDetail = (workspaceSlug?: string, projectId?: string, pageId?: string | null) => {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const [detail, setDetail] = useState<TPage | null>(null);
  const [isDetailLoading, setIsDetailLoading] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [attachments, setAttachments] = useState<TPageAttachment[]>([]);
  const [isAttachmentsLoading, setIsAttachmentsLoading] = useState<boolean>(false);
  const [isUploadingAttachment, setIsUploadingAttachment] = useState<boolean>(false);

  const [versions, setVersions] = useState<TPageVersion[]>([]);
  const [isVersionsLoading, setIsVersionsLoading] = useState<boolean>(false);
  const [previewVersion, setPreviewVersion] = useState<TPageVersion | null>(null);
  const [isPreviewVersionLoading, setIsPreviewVersionLoading] = useState<boolean>(false);
  const [isRestoringVersion, setIsRestoringVersion] = useState<boolean>(false);

  // 用 Set 缓存当前仍存活的附件 ID，方便编辑器内附件卡片瞬时判断是否已从底部删除
  const activeAttachmentIdsRef = useRef<Set<string>>(new Set());
  const hasLoadedAttachmentsRef = useRef<boolean>(false);

  // 防止快速切换文档时旧请求晚到覆写新文档状态
  const activePageIdRef = useRef<string | null>(pageId ?? null);
  activePageIdRef.current = pageId ?? null;
  const detailReqIdRef = useRef<number>(0);
  const attReqIdRef = useRef<number>(0);
  const verReqIdRef = useRef<number>(0);
  const previewReqIdRef = useRef<number>(0);

  const fetchDetail = useCallback(async () => {
    const targetPageId = pageId ?? null;
    const reqId = ++detailReqIdRef.current;
    if (!workspaceSlug || !projectId || !targetPageId) {
      setDetail(null);
      setDetailError(null);
      setIsDetailLoading(false);
      return;
    }
    setIsDetailLoading(true);
    setDetailError(null);
    try {
      const res = await pageService.fetchById(workspaceSlug, projectId, targetPageId, true);
      if (detailReqIdRef.current !== reqId || activePageIdRef.current !== targetPageId) return;
      setDetail(res);
    } catch (err: any) {
      if (detailReqIdRef.current !== reqId || activePageIdRef.current !== targetPageId) return;
      setDetailError(translatePageError(tRef.current, err, tRef.current("project_page.errors.PAGE_NOT_FOUND_OR_FORBIDDEN")));
      setDetail(null);
    } finally {
      if (detailReqIdRef.current === reqId && activePageIdRef.current === targetPageId) {
        setIsDetailLoading(false);
      }
    }
  }, [workspaceSlug, projectId, pageId]);

  const fetchAttachments = useCallback(async () => {
    const targetPageId = pageId ?? null;
    const reqId = ++attReqIdRef.current;
    if (!workspaceSlug || !projectId || !targetPageId) {
      setAttachments([]);
      activeAttachmentIdsRef.current = new Set();
      hasLoadedAttachmentsRef.current = false;
      setIsAttachmentsLoading(false);
      return;
    }
    setIsAttachmentsLoading(true);
    try {
      const list = await pageService.fetchAttachments(workspaceSlug, projectId, targetPageId);
      if (attReqIdRef.current !== reqId || activePageIdRef.current !== targetPageId) return;
      const normalized = Array.isArray(list) ? list : [];
      setAttachments(normalized);
      activeAttachmentIdsRef.current = new Set(normalized.map((a) => a.id));
      hasLoadedAttachmentsRef.current = true;
    } catch {
      if (attReqIdRef.current !== reqId || activePageIdRef.current !== targetPageId) return;
      setAttachments([]);
    } finally {
      if (attReqIdRef.current === reqId && activePageIdRef.current === targetPageId) {
        setIsAttachmentsLoading(false);
      }
    }
  }, [workspaceSlug, projectId, pageId]);

  const fetchVersions = useCallback(async () => {
    const targetPageId = pageId ?? null;
    const reqId = ++verReqIdRef.current;
    if (!workspaceSlug || !projectId || !targetPageId) {
      setVersions([]);
      setIsVersionsLoading(false);
      return;
    }
    setIsVersionsLoading(true);
    try {
      const list = await versionService.fetchAllVersions(workspaceSlug, projectId, targetPageId);
      if (verReqIdRef.current !== reqId || activePageIdRef.current !== targetPageId) return;
      setVersions(Array.isArray(list) ? list : []);
    } catch {
      if (verReqIdRef.current !== reqId || activePageIdRef.current !== targetPageId) return;
      setVersions([]);
    } finally {
      if (verReqIdRef.current === reqId && activePageIdRef.current === targetPageId) {
        setIsVersionsLoading(false);
      }
    }
  }, [workspaceSlug, projectId, pageId]);

  useEffect(() => {
    // 切换文档或作用域时立即作废在途异步响应并清空上一文档残留态
    detailReqIdRef.current += 1;
    attReqIdRef.current += 1;
    verReqIdRef.current += 1;
    previewReqIdRef.current += 1;
    setDetail(null);
    setDetailError(null);
    setPreviewVersion(null);
    setIsPreviewVersionLoading(false);
    setVersions([]);
    setIsVersionsLoading(false);
    setAttachments([]);
    setIsUploadingAttachment(false);
    activeAttachmentIdsRef.current = new Set();
    hasLoadedAttachmentsRef.current = false;
    void fetchDetail();
    void fetchAttachments();
  }, [fetchDetail, fetchAttachments]);

  const uploadAttachment = useCallback(
    async (file: File): Promise<TPageAttachment | null> => {
      const targetPageId = pageId ?? null;
      if (!workspaceSlug || !projectId || !targetPageId) return null;
      setIsUploadingAttachment(true);
      try {
        const { assetId } = await pageService.uploadAttachment(workspaceSlug, projectId, targetPageId, file);
        const list = await pageService.fetchAttachments(workspaceSlug, projectId, targetPageId);
        const normalized = Array.isArray(list) ? list : [];
        if (activePageIdRef.current === targetPageId) {
          attReqIdRef.current += 1;
          setAttachments(normalized);
          activeAttachmentIdsRef.current = new Set(normalized.map((a) => a.id));
          hasLoadedAttachmentsRef.current = true;
        }
        setToast({ type: TOAST_TYPE.SUCCESS, title: `已上传附件「${file.name}」` });
        return (
          normalized.find((a) => a.id === assetId) ?? {
            id: assetId,
            name: file.name,
            size: file.size,
            mime_type: file.type || "application/octet-stream",
            asset_url: pageService.getAttachmentUrl(workspaceSlug, projectId, assetId),
            is_restricted: false,
            created_at: new Date().toISOString(),
            created_by: "",
          }
        );
      } catch (err: any) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: "上传附件失败",
          message: translatePageError(tRef.current, err, "请检查文件大小或权限后重试"),
        });
        return null;
      } finally {
        if (activePageIdRef.current === targetPageId) {
          setIsUploadingAttachment(false);
        }
      }
    },
    [workspaceSlug, projectId, pageId]
  );

  const removeAttachment = useCallback(
    async (assetId: string): Promise<boolean> => {
      const targetPageId = pageId ?? null;
      if (!workspaceSlug || !projectId) return false;
      try {
        await pageService.deleteAttachment(workspaceSlug, projectId, assetId);
        if (activePageIdRef.current === targetPageId) {
          setAttachments((prev) => {
            const next = prev.filter((a) => a.id !== assetId);
            activeAttachmentIdsRef.current = new Set(next.map((a) => a.id));
            return next;
          });
        }
        setToast({ type: TOAST_TYPE.SUCCESS, title: "已删除附件" });
        return true;
      } catch (err: any) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: "删除附件失败",
          message: translatePageError(tRef.current, err, "请稍后重试"),
        });
        return false;
      }
    },
    [workspaceSlug, projectId, pageId]
  );

  const checkAttachmentRemoved = useCallback((assetId: string): boolean => {
    if (!hasLoadedAttachmentsRef.current || !assetId) return false;
    return !activeAttachmentIdsRef.current.has(assetId);
  }, []);

  const selectVersionForPreview = useCallback(
    async (versionId: string | null) => {
      const targetPageId = pageId ?? null;
      const reqId = ++previewReqIdRef.current;
      if (!versionId || !workspaceSlug || !projectId || !targetPageId) {
        setPreviewVersion(null);
        setIsPreviewVersionLoading(false);
        return;
      }
      setIsPreviewVersionLoading(true);
      try {
        const ver = await versionService.fetchVersionById(workspaceSlug, projectId, targetPageId, versionId);
        if (previewReqIdRef.current !== reqId || activePageIdRef.current !== targetPageId) return;
        setPreviewVersion(ver);
      } catch {
        if (previewReqIdRef.current !== reqId || activePageIdRef.current !== targetPageId) return;
        setToast({ type: TOAST_TYPE.ERROR, title: "加载历史版本内容失败" });
      } finally {
        if (previewReqIdRef.current === reqId && activePageIdRef.current === targetPageId) {
          setIsPreviewVersionLoading(false);
        }
      }
    },
    [workspaceSlug, projectId, pageId]
  );

  const createNamedVersion = useCallback(
    async (payload: {
      version_name: string;
      version_note?: string;
      description_html?: string;
      description_json?: object | null;
      description_binary?: string;
    }): Promise<TPageVersion | null> => {
      const targetPageId = pageId ?? null;
      if (!workspaceSlug || !projectId || !targetPageId) return null;
      try {
        const created = await versionService.createNamedVersion(workspaceSlug, projectId, targetPageId, payload);
        if (activePageIdRef.current === targetPageId) {
          setVersions((prev) => [created, ...prev.filter((v) => v.id !== created.id)]);
        }
        setToast({ type: TOAST_TYPE.SUCCESS, title: `已创建命名版本「${created.version_name || payload.version_name}」` });
        return created;
      } catch (err: any) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: "创建版本失败",
          message: translatePageError(tRef.current, err, tRef.current("project_page.toasts.version_create_hint")),
        });
        return null;
      }
    },
    [workspaceSlug, projectId, pageId]
  );

  const updateVersionMeta = useCallback(
    async (
      versionId: string,
      payload: { is_named: boolean; version_name?: string; version_note?: string }
    ): Promise<TPageVersion | null> => {
      const targetPageId = pageId ?? null;
      if (!workspaceSlug || !projectId || !targetPageId) return null;
      try {
        const updated = await versionService.updateVersionMeta(workspaceSlug, projectId, targetPageId, versionId, payload);
        if (activePageIdRef.current === targetPageId) {
          setVersions((prev) => prev.map((v) => (v.id === versionId ? { ...v, ...updated } : v)));
          setPreviewVersion((prev) => (prev && prev.id === versionId ? { ...prev, ...updated } : prev));
        }
        setToast({
          type: TOAST_TYPE.SUCCESS,
          title: payload.is_named
            ? `已保存命名版本「${updated.version_name || payload.version_name || ""}」`
            : "已取消命名版本标记",
        });
        return updated;
      } catch (err: any) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: "更新版本信息失败",
          message: translatePageError(tRef.current, err, "请稍后重试"),
        });
        return null;
      }
    },
    [workspaceSlug, projectId, pageId]
  );

  const restoreVersionById = useCallback(
    async (targetVersionId?: string): Promise<string | null> => {
      const targetPageId = pageId ?? null;
      const vid = targetVersionId || previewVersion?.id;
      if (!vid || !workspaceSlug || !projectId || !targetPageId) return null;
      setIsRestoringVersion(true);
      try {
        const restored = await versionService.restoreVersion(workspaceSlug, projectId, targetPageId, vid);
        const html = restored?.description_html ?? previewVersion?.description_html ?? "<p></p>";
        if (activePageIdRef.current === targetPageId) {
          setDetail((prev) => (prev ? { ...prev, ...restored, description_html: html } : restored));
          setPreviewVersion(null);
          void fetchVersions();
        }
        setToast({
          type: TOAST_TYPE.SUCCESS,
          title: "已还原至所选历史版本",
          message: "还原前内容已自动留存为历史记录",
        });
        return html;
      } catch (err: any) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: "还原历史版本失败",
          message: translatePageError(tRef.current, err, tRef.current("project_page.toasts.version_restore_hint")),
        });
        return null;
      } finally {
        if (activePageIdRef.current === targetPageId) {
          setIsRestoringVersion(false);
        }
      }
    },
    [previewVersion, workspaceSlug, projectId, pageId, fetchVersions]
  );

  const copyVersionAsDocument = useCallback(
    async (versionId: string, name: string): Promise<TPage | null> => {
      if (!workspaceSlug || !projectId || !pageId) return null;
      try {
        const created = await versionService.copyVersionAsDocument(workspaceSlug, projectId, pageId, versionId, {
          name,
        });
        setToast({
          type: TOAST_TYPE.SUCCESS,
          title: tRef.current("project_page.toasts.saved_as_copy", { name: created.name || name }),
        });
        return created;
      } catch (err: any) {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: "另存为副本失败",
          message: translatePageError(tRef.current, err, tRef.current("project_page.toasts.version_copy_hint")),
        });
        return null;
      }
    },
    [workspaceSlug, projectId, pageId]
  );

  const getAttachmentUrl = useCallback(
    (assetId: string) => {
      if (!workspaceSlug || !projectId) return "";
      return pageService.getAttachmentUrl(workspaceSlug, projectId, assetId);
    },
    [workspaceSlug, projectId]
  );

  const getAttachmentDownloadUrl = useCallback(
    (assetId: string) => {
      if (!workspaceSlug || !projectId) return "";
      return pageService.getAttachmentDownloadUrl(workspaceSlug, projectId, assetId);
    },
    [workspaceSlug, projectId]
  );

  return {
    detail,
    isDetailLoading,
    detailError,
    attachments,
    isAttachmentsLoading,
    isUploadingAttachment,
    versions,
    isVersionsLoading,
    previewVersion,
    isPreviewVersionLoading,
    isRestoringVersion,
    fetchDetail,
    fetchAttachments,
    fetchVersions,
    uploadAttachment,
    removeAttachment,
    checkAttachmentRemoved,
    selectVersionForPreview,
    createNamedVersion,
    updateVersionMeta,
    restoreVersionById,
    copyVersionAsDocument,
    getAttachmentUrl,
    getAttachmentDownloadUrl,
  };
};
