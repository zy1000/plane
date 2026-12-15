import { useCallback, useEffect, useMemo, useState } from "react";
import { observer } from "mobx-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useTheme } from "next-themes";
import {
  PROJECT_NOTES_CREATE_PERMISSION_KEY,
  PROJECT_NOTES_DELETE_PERMISSION_KEY,
  PROJECT_NOTES_EDIT_PERMISSION_KEY,
  PROJECT_NOTES_VIEW_PERMISSION_KEY,
  PROJECT_SETTINGS_EDIT_PERMISSION_KEY,
} from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { EPageAccess } from "@plane/types";
import type { TPage } from "@plane/types";
import { AlertModalCore } from "@plane/ui";
import { isProjectFeatureEnabled } from "@plane/utils";
import darkPagesAsset from "@/app/assets/empty-state/disabled-feature/pages-dark.webp?url";
import lightPagesAsset from "@/app/assets/empty-state/disabled-feature/pages-light.webp?url";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { LogoSpinner } from "@/components/common/logo-spinner";
import { PageHead } from "@/components/core/page-title";
import { DetailedEmptyState } from "@/components/empty-state/detailed-empty-state-root";
import { IssuePeekOverview } from "@/components/issues/peek-overview";
import { buildProjectSettingsPath, getPathWithSearch } from "@/components/settings/project/navigation";
import {
  buildAncestorChain,
  collectDescendantIds,
  useDocumentAttachmentPreview,
  useDocumentDetail,
  useDocumentRelations,
  useProjectDocuments,
} from "@/hooks/documents";
import { useProject } from "@/hooks/store/use-project";
import { useUser, useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { DocumentArchivedTable } from "./document-archived-table";
import { DocumentEditorPane } from "./document-editor-pane";
import { DocumentEntityMetaProvider } from "./document-entity-meta-context";
import { DocumentListHome } from "./document-list-home";
import { DocumentTreeSidebar } from "./document-tree-sidebar";
import type { TFolderFormTarget } from "./modals/folder-form-modal";
import { FolderFormModal } from "./modals/folder-form-modal";
import { ImportMarkdownModal } from "./modals/import-markdown-modal";
import { MoveDocumentModal } from "./modals/move-document-modal";

type Props = {
  workspaceSlug: string;
  projectId: string;
  activePageId?: string;
};

export const ProjectDocumentsWorkbench = observer(function ProjectDocumentsWorkbench(props: Props) {
  const { workspaceSlug, projectId, activePageId } = props;
  const router = useAppRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { resolvedTheme } = useTheme();
  const { t } = useTranslation();

  const { data: currentUser } = useUser();
  const { getProjectById, currentProjectDetails } = useProject();
  const { allowProjectPermissionKeys, workspaceUserInfo } = useUserPermissions();

  const project = getProjectById(projectId);
  const canView = allowProjectPermissionKeys([PROJECT_NOTES_VIEW_PERMISSION_KEY], workspaceSlug, projectId);
  const canCreate = allowProjectPermissionKeys([PROJECT_NOTES_CREATE_PERMISSION_KEY], workspaceSlug, projectId);
  const canEdit = allowProjectPermissionKeys([PROJECT_NOTES_EDIT_PERMISSION_KEY], workspaceSlug, projectId);
  const canDelete = allowProjectPermissionKeys([PROJECT_NOTES_DELETE_PERMISSION_KEY], workspaceSlug, projectId);
  const canEditProjectSettings = allowProjectPermissionKeys(
    [PROJECT_SETTINGS_EDIT_PERMISSION_KEY],
    workspaceSlug,
    projectId
  );

  const isArchivedParam = searchParams.get("type") === "archived";
  const folderParam = searchParams.get("folder") || null;
  const [isArchivedView, setIsArchivedView] = useState(isArchivedParam);
  const [activeFolderId, setActiveFolderId] = useState<string | null>(
    !activePageId && !isArchivedParam ? folderParam : null
  );
  const [isTreeCollapsed, setIsTreeCollapsed] = useState(false);
  const [folderModalTarget, setFolderModalTarget] = useState<TFolderFormTarget | null>(null);
  const [moveModalTarget, setMoveModalTarget] = useState<TPage | null>(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [accessToggleTarget, setAccessToggleTarget] = useState<TPage | null>(null);
  const [isUpdatingAccess, setIsUpdatingAccess] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<TPage | null>(null);
  const [isDeletingToTrash, setIsDeletingToTrash] = useState(false);
  const [archivedRefreshTick, setArchivedRefreshTick] = useState(0);

  // URL 查询参数与路径变化时同步视图状态（含文件夹 ?folder= 同步）
  useEffect(() => {
    if (activePageId) {
      setIsArchivedView(false);
      setActiveFolderId(null);
    } else if (isArchivedParam) {
      setIsArchivedView(true);
      setActiveFolderId(null);
    } else {
      setIsArchivedView(false);
      setActiveFolderId(folderParam);
    }
  }, [activePageId, isArchivedParam, folderParam]);

  const docs = useProjectDocuments(workspaceSlug, projectId);

  // 仅当 URL 显式指定了 activePageId 且非文件夹时加载详情，进入裸路径 `/pages` 默认展示文档列表主页
  const resolvedPageId = useMemo(() => {
    if (isArchivedView || !activePageId) return null;
    const matched = docs.getNodeById(activePageId);
    if (matched?.is_folder) return null;
    return activePageId;
  }, [isArchivedView, activePageId, docs]);

  // 若直接访问 /pages/<folderId>，识别后规范跳转到列表页对应文件夹 URL
  useEffect(() => {
    if (!activePageId || isArchivedView) return;
    const matched = docs.getNodeById(activePageId);
    if (matched?.is_folder) {
      router.replace(`/${workspaceSlug}/projects/${projectId}/pages?folder=${encodeURIComponent(activePageId)}`);
    }
  }, [activePageId, isArchivedView, docs, router, workspaceSlug, projectId]);

  const isListHomeView = !isArchivedView && !resolvedPageId;

  const docDetail = useDocumentDetail(workspaceSlug, projectId, resolvedPageId);
  const docRelations = useDocumentRelations(workspaceSlug, projectId, resolvedPageId, Boolean(resolvedPageId));

  const { requestPreview, previewModals } = useDocumentAttachmentPreview({
    workspaceSlug,
    projectId,
    getFileURL: docDetail.getAttachmentUrl,
  });

  const navigateToDoc = useCallback(
    (targetPageId: string) => {
      setIsArchivedView(false);
      router.push(`/${workspaceSlug}/projects/${projectId}/pages/${targetPageId}`);
    },
    [router, workspaceSlug, projectId]
  );

  const navigateToListHome = useCallback(
    (folderId: string | null = null) => {
      setIsArchivedView(false);
      setActiveFolderId(folderId);
      const nextUrl = folderId
        ? `/${workspaceSlug}/projects/${projectId}/pages?folder=${encodeURIComponent(folderId)}`
        : `/${workspaceSlug}/projects/${projectId}/pages`;
      if (activePageId || isArchivedParam || folderParam !== folderId) {
        router.push(nextUrl);
      }
    },
    [activePageId, isArchivedParam, folderParam, router, workspaceSlug, projectId]
  );

  const handleSelectArchived = useCallback(() => {
    setIsArchivedView(true);
    setActiveFolderId(null);
    router.push(`/${workspaceSlug}/projects/${projectId}/pages?type=archived`);
  }, [router, workspaceSlug, projectId]);

  const handleCreateDocument = useCallback(
    async (parentId: string | null, access: EPageAccess) => {
      const created = await docs.createDocument({ parent: parentId, access });
      if (created?.id) {
        navigateToDoc(created.id);
      }
    },
    [docs, navigateToDoc]
  );

  const handleArchiveNode = useCallback(
    async (targetId: string) => {
      const affected = await docs.archiveNode(targetId);
      if (affected.length > 0) {
        setArchivedRefreshTick((tick) => tick + 1);
      }
      if (affected.length > 0 && resolvedPageId && affected.includes(resolvedPageId)) {
        router.push(`/${workspaceSlug}/projects/${projectId}/pages`);
      }
      if (affected.length > 0 && activeFolderId && affected.includes(activeFolderId)) {
        setActiveFolderId(null);
      }
      return affected;
    },
    [docs, resolvedPageId, activeFolderId, router, workspaceSlug, projectId]
  );

  const handleDuplicate = useCallback(
    async (targetId: string) => {
      const created = await docs.duplicateDocument(targetId);
      if (created?.id) {
        navigateToDoc(created.id);
      }
      return created;
    },
    [docs, navigateToDoc]
  );

  const handleCopyVersionAsDocument = useCallback(
    async (versionId: string, name: string) => {
      const created = await docDetail.copyVersionAsDocument(versionId, name);
      if (created?.id) {
        docs.appendNode(created);
        navigateToDoc(created.id);
      }
      return created;
    },
    [docDetail, docs, navigateToDoc]
  );

  const currentTreeDoc = resolvedPageId ? docs.getNodeById(resolvedPageId) : undefined;
  const activePage: TPage | null = useMemo(() => {
    if (!resolvedPageId) return null;
    const matchedDetail = docDetail.detail?.id === resolvedPageId ? docDetail.detail : null;
    if (currentTreeDoc && matchedDetail) {
      const detailTime = matchedDetail.updated_at ? Date.parse(matchedDetail.updated_at) : 0;
      const treeTime = currentTreeDoc.updated_at ? Date.parse(currentTreeDoc.updated_at) : 0;
      return {
        ...matchedDetail,
        ...currentTreeDoc,
        description_html: matchedDetail.description_html,
        updated_at: detailTime >= treeTime ? matchedDetail.updated_at : currentTreeDoc.updated_at,
      };
    }
    return currentTreeDoc ?? matchedDetail ?? null;
  }, [resolvedPageId, currentTreeDoc, docDetail.detail]);

  const ancestors = useMemo(() => buildAncestorChain(docs.nodes, activePage), [docs.nodes, activePage]);

  const subDocCount = useMemo(() => {
    if (!activePage?.id) return 0;
    return collectDescendantIds(docs.nodes, activePage.id).filter((id) => !docs.getNodeById(id)?.is_folder).length;
  }, [docs.nodes, activePage, docs]);

  const directSubDocs = useMemo(() => {
    if (!activePage?.id) return [];
    return docs.nodes
      .filter((n) => !n.is_folder && String(n.parent ?? "") === activePage.id)
      .sort((a, b) => (a.sort_order ?? 65535) - (b.sort_order ?? 65535));
  }, [docs.nodes, activePage?.id]);

  const accessToggleDescendantCount = useMemo(() => {
    if (!accessToggleTarget?.id) return 0;
    return collectDescendantIds(docs.nodes, accessToggleTarget.id).length;
  }, [docs.nodes, accessToggleTarget]);

  const deleteDescendantCount = useMemo(() => {
    if (!deleteTarget?.id) return 0;
    return collectDescendantIds(docs.nodes, deleteTarget.id).length;
  }, [docs.nodes, deleteTarget]);

  const requestDeleteById = useCallback(
    (targetId: string) => {
      const node = docs.getNodeById(targetId) ?? (activePage?.id === targetId ? activePage : undefined);
      if (node) setDeleteTarget(node);
    },
    [docs, activePage]
  );

  // 权限与功能开关门禁
  if (workspaceUserInfo && !canView) {
    return <NotAuthorizedView section="general" isProjectView className="h-auto" />;
  }

  if (currentProjectDetails && !isProjectFeatureEnabled(currentProjectDetails, "page_view")) {
    const resolvedAsset = resolvedTheme === "light" ? lightPagesAsset : darkPagesAsset;
    const currentPath = getPathWithSearch(pathname, searchParams);
    return (
      <div className="flex h-full w-full items-center justify-center">
        <DetailedEmptyState
          title={t("disabled_project.empty_state.page.title")}
          description={t("disabled_project.empty_state.page.description")}
          assetPath={resolvedAsset}
          primaryButton={{
            text: t("disabled_project.empty_state.page.primary_button.text"),
            onClick: () => {
              router.push(
                buildProjectSettingsPath({
                  workspaceSlug,
                  projectId,
                  settingsPath: "/features",
                  currentPath,
                })
              );
            },
            disabled: !canEditProjectSettings,
          }}
        />
      </div>
    );
  }

  const projectDisplayName =
    project?.name?.trim() || currentProjectDetails?.name?.trim() || t("project_page.default_space");

  const headTitle = activePage?.name?.trim()
    ? t("project_page.labels.head_title", { name: activePage.name.trim() })
    : project?.name
      ? t("project_page.labels.head_title", { name: project.name })
      : t("project_page.name");

  return (
    <>
      <PageHead title={headTitle} />
      <div className="flex h-full w-full overflow-hidden bg-surface-1">
        <DocumentTreeSidebar
          workspaceSlug={workspaceSlug}
          projectId={projectId}
          collapsed={isTreeCollapsed}
          projectName={projectDisplayName}
          allNodes={docs.nodes}
          publicTree={docs.publicTree}
          privateTree={docs.privateTree}
          publicDocCount={docs.publicDocCount}
          privateDocCount={docs.privateDocCount}
          archivedCount={docs.archivedCount}
          selectedPageId={resolvedPageId}
          activeFolderId={isListHomeView ? activeFolderId : null}
          isListHomeView={isListHomeView}
          isArchivedView={isArchivedView}
          canCreate={canCreate}
          canEdit={canEdit}
          currentUserId={currentUser?.id}
          canAdminManageAccess={canEditProjectSettings}
          onCollapseTree={() => setIsTreeCollapsed(true)}
          onSelectHome={() => navigateToListHome(null)}
          onSelectFolder={(folderId) => navigateToListHome(folderId)}
          onSelectDocument={navigateToDoc}
          onSelectArchivedView={handleSelectArchived}
          onCreateDocument={(parentId, access) => void handleCreateDocument(parentId, access)}
          onOpenCreateFolder={(defaultLocation) =>
            setFolderModalTarget({ mode: "create", defaultLocation })
          }
          onOpenRenameNode={(node) => setFolderModalTarget({ mode: "rename", node })}
          onOpenMoveNode={(node) => setMoveModalTarget(node)}
          onOpenImportModal={() => setIsImportModalOpen(true)}
          onMoveNode={(id, parentId, order) => void docs.moveTreeNode(id, parentId, order)}
          onDuplicateDocument={(id) => void handleDuplicate(id)}
          onToggleLock={(id, nextLocked) => void docs.toggleLock(id, nextLocked)}
          onToggleFavorite={(node) => void docs.toggleFavorite(node)}
          onRequestToggleAccess={(node) => setAccessToggleTarget(node)}
          onArchiveNode={(id) => requestDeleteById(id)}
        />

        {isArchivedView ? (
          <DocumentArchivedTable
            workspaceSlug={workspaceSlug}
            projectId={projectId}
            refreshKey={archivedRefreshTick}
            isTreeCollapsed={isTreeCollapsed}
            onExpandTree={() => setIsTreeCollapsed(false)}
            canEdit={canEdit}
            canDelete={canDelete}
            onRestore={docs.restoreArchivedNode}
            onPermanentDelete={docs.deleteArchivedNodePermanently}
          />
        ) : isListHomeView ? (
          <DocumentListHome
            workspaceSlug={workspaceSlug}
            projectId={projectId}
            nodes={docs.nodes}
            isLoading={docs.isLoading}
            isTreeCollapsed={isTreeCollapsed}
            activeFolderId={activeFolderId}
            canCreate={canCreate}
            canEdit={canEdit}
            currentUserId={currentUser?.id}
            canAdminManageAccess={canEditProjectSettings}
            onExpandTree={() => setIsTreeCollapsed(false)}
            onSelectFolder={(fid) => navigateToListHome(fid)}
            onSelectDocument={navigateToDoc}
            onCreateDocument={(parentId, access) => void handleCreateDocument(parentId, access)}
            onOpenCreateFolder={(defaultLocation) =>
              setFolderModalTarget({ mode: "create", defaultLocation })
            }
            onOpenImportModal={() => setIsImportModalOpen(true)}
            onMoveNode={(id, parentId, order) => void docs.moveTreeNode(id, parentId, order)}
            onOpenRenameNode={(node) => setFolderModalTarget({ mode: "rename", node })}
            onOpenMoveNode={(node) => setMoveModalTarget(node)}
            onDuplicateDocument={(id) => void handleDuplicate(id)}
            onToggleFavorite={(node) => void docs.toggleFavorite(node)}
            onToggleLock={(id, nextLocked) => void docs.toggleLock(id, nextLocked)}
            onRequestToggleAccess={(node) => setAccessToggleTarget(node)}
            onArchiveNode={(id) => requestDeleteById(id)}
          />
        ) : (docs.isLoading || docDetail.isDetailLoading) && !activePage ? (
          <div className="grid flex-1 place-items-center">
            <LogoSpinner />
          </div>
        ) : activePage && !activePage.is_folder && !docDetail.detailError ? (
          <DocumentEntityMetaProvider
            workspaceSlug={workspaceSlug}
            projectId={projectId}
            entityMetaMap={docRelations.entityMetaMap}
          >
            <DocumentEditorPane
              workspaceSlug={workspaceSlug}
              projectId={projectId}
              page={activePage}
              ancestors={ancestors}
              directSubDocs={directSubDocs}
              subDocumentCount={subDocCount}
              canEdit={canEdit}
              canCreate={canCreate}
              canManageAccess={
                (activePage.access ?? 0) === EPageAccess.PUBLIC
                  ? activePage.owned_by === currentUser?.id
                  : canEditProjectSettings || activePage.owned_by === currentUser?.id
              }
              isTreeCollapsed={isTreeCollapsed}
              onToggleTree={() => setIsTreeCollapsed((c) => !c)}
              onNavigateHome={() => navigateToListHome(null)}
              onSelectFolder={(folderId) => navigateToListHome(folderId)}
              onSelectDocument={navigateToDoc}
              onLocalTitleChange={docs.updateLocalTitle}
              onToggleLock={docs.toggleLock}
              onToggleFavorite={docs.toggleFavorite}
              onDuplicateDocument={handleDuplicate}
              onRequestToggleAccess={(p) => setAccessToggleTarget(p)}
              onArchiveDocument={async (id) => {
                requestDeleteById(id);
                return [];
              }}
              onOpenRenameModal={(p) => setFolderModalTarget({ mode: "rename", node: p })}
              onOpenMoveModal={(p) => setMoveModalTarget(p)}
              onUpdateFullWidth={(id, fw) => void docs.updateViewProps(id, fw)}
              attachments={docDetail.attachments}
              isUploadingAttachment={docDetail.isUploadingAttachment}
              onUploadAttachment={docDetail.uploadAttachment}
              onRemoveAttachment={docDetail.removeAttachment}
              onRefreshAttachments={docDetail.fetchAttachments}
              checkAttachmentRemoved={docDetail.checkAttachmentRemoved}
              onPreviewAttachment={(att) => requestPreview(att)}
              getAttachmentUrl={docDetail.getAttachmentUrl}
              getAttachmentDownloadUrl={docDetail.getAttachmentDownloadUrl}
              versions={docDetail.versions}
              isVersionsLoading={docDetail.isVersionsLoading}
              previewVersion={docDetail.previewVersion}
              isPreviewVersionLoading={docDetail.isPreviewVersionLoading}
              isRestoringVersion={docDetail.isRestoringVersion}
              onFetchVersions={docDetail.fetchVersions}
              onSelectVersion={(vid) => void docDetail.selectVersionForPreview(vid)}
              onCreateNamedVersion={docDetail.createNamedVersion}
              onUpdateVersionMeta={docDetail.updateVersionMeta}
              onRestoreVersionById={docDetail.restoreVersionById}
              onCopyVersionAsDocument={handleCopyVersionAsDocument}
              relations={docRelations.relations}
              isRelationsLoading={docRelations.isLoading}
              onRefreshRelations={docRelations.refresh}
              onAddManualRelations={docRelations.addManualLinks}
              onRemoveManualRelation={docRelations.removeManualLink}
            />
          </DocumentEntityMetaProvider>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <h3 className="text-[16px] font-semibold text-primary">{t("project_page.states.not_found_title")}</h3>
            <p className="mt-2 text-[13px] text-secondary">{t("project_page.states.not_found_desc")}</p>
            <button
              type="button"
              onClick={() => navigateToListHome(null)}
              className="mt-4 h-8 rounded-md bg-[#3370FF] px-4 text-[13px] font-medium text-white transition-colors hover:bg-[#245BDB]"
            >
              {t("project_page.actions.back_all")}
            </button>
          </div>
        )}
      </div>

      {/* 新建文件夹 / 重命名弹窗 */}
      <FolderFormModal
        isOpen={Boolean(folderModalTarget)}
        target={folderModalTarget}
        folders={docs.nodes}
        onClose={() => setFolderModalTarget(null)}
        onCreateFolder={docs.createFolder}
        onRenameNode={docs.renameNode}
      />

      {/* 移动文档 / 文件夹弹窗 */}
      <MoveDocumentModal
        isOpen={Boolean(moveModalTarget)}
        target={moveModalTarget}
        nodes={docs.nodes}
        onClose={() => setMoveModalTarget(null)}
        onMoveNode={docs.moveTreeNode}
      />

      {/* 导入 Markdown 文档弹窗（支持单选与批量导入） */}
      <ImportMarkdownModal
        isOpen={isImportModalOpen}
        nodes={docs.nodes}
        defaultLocation={activeFolderId || "root:public"}
        onClose={() => setIsImportModalOpen(false)}
        onImportOne={(payload) => docs.createDocument({ ...payload, silent: true })}
        onBatchFinished={({ createdPages, targetParentId, targetNode }) => {
          if (createdPages.length === 1 && createdPages[0]?.id) {
            navigateToDoc(createdPages[0].id);
            return;
          }
          if (createdPages.length > 1) {
            if (targetNode?.id && !targetNode.is_folder) {
              navigateToDoc(targetNode.id);
            } else {
              navigateToListHome(targetParentId);
            }
          }
        }}
      />

      {/* 切换公开/私有分区（含子树联动）确认弹窗 */}
      <AlertModalCore
        isOpen={Boolean(accessToggleTarget)}
        handleClose={() => setAccessToggleTarget(null)}
        handleSubmit={async () => {
          if (!accessToggleTarget?.id) return;
          const nextAccess =
            (accessToggleTarget.access ?? 0) === EPageAccess.PUBLIC ? EPageAccess.PRIVATE : EPageAccess.PUBLIC;
          setIsUpdatingAccess(true);
          try {
            const ok = await docs.changeAccess(accessToggleTarget.id, nextAccess);
            if (ok) setAccessToggleTarget(null);
          } finally {
            setIsUpdatingAccess(false);
          }
        }}
        isSubmitting={isUpdatingAccess}
        title={
          (accessToggleTarget?.access ?? 0) === EPageAccess.PUBLIC
            ? t("project_page.actions.move_to_private_section")
            : t("project_page.actions.move_to_public_section")
        }
        content={
          accessToggleDescendantCount > 0
            ? `「${accessToggleTarget?.name?.trim() || "未命名项"}」下包含 ${accessToggleDescendantCount} 个子项，确认后整棵子树将一并移入目标分区根目录。`
            : t("project_page.states.access_move_confirm", {
                name: accessToggleTarget?.name?.trim() || "未命名项",
                section:
                  (accessToggleTarget?.access ?? 0) === EPageAccess.PUBLIC
                    ? t("project_page.sections.private")
                    : t("project_page.sections.public"),
              })
        }
        primaryButtonText={{ loading: "处理中", default: "确定" }}
      />

      {/* 删除（移入回收站）二次确认弹窗 */}
      <AlertModalCore
        isOpen={Boolean(deleteTarget)}
        handleClose={() => setDeleteTarget(null)}
        handleSubmit={async () => {
          if (!deleteTarget?.id) return;
          setIsDeletingToTrash(true);
          try {
            const affected = await handleArchiveNode(deleteTarget.id);
            if (affected.length > 0) setDeleteTarget(null);
          } finally {
            setIsDeletingToTrash(false);
          }
        }}
        isSubmitting={isDeletingToTrash}
        variant="danger"
        hideIcon
        title={`删除「${
          deleteTarget?.name?.trim() ||
          (deleteTarget?.is_folder ? t("project_page.untitled_folder") : t("project_page.untitled"))
        }」？`}
        content={
          deleteDescendantCount > 0
            ? `该项下包含 ${deleteDescendantCount} 个子项，删除后将一并移入回收站，可在回收站中随时恢复或彻底删除。`
            : "删除后将移入回收站，可在回收站中随时恢复或彻底删除。"
        }
        primaryButtonText={{ loading: "删除中", default: "移入回收站" }}
        secondaryButtonText="取消"
      />

      {/* OnlyOffice / XMind / 图片预览弹窗 + 工作项抽屉 */}
      {previewModals}
      <IssuePeekOverview />
    </>
  );
});
