/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { Link } from "react-router";
import { FileText } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { cn } from "@plane/utils";
import { formatDocDateTimeFull } from "@/components/documents/document-ui.helper";
import { DocumentPickerModal } from "@/components/documents/modals/document-picker-modal";
import { translatePageError } from "@/components/documents/page-errors";
import { useEntityPages } from "@/hooks/store/use-entity-pages";

type Props = {
  workspaceSlug: string;
  projectId: string;
  cycleId: string;
  cycleName?: string;
  canManage: boolean;
};

export function CycleDocumentsCard(props: Props) {
  const { workspaceSlug, projectId, cycleId, cycleName, canManage } = props;
  const { t } = useTranslation();
  const { pages, docsEnabled, canViewDocs, isLoading, linkPages, unlinkPage } = useEntityPages({
    entityType: "cycle",
    workspaceSlug,
    projectId,
    entityId: cycleId,
  });

  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [unlinkingId, setUnlinkingId] = useState<string | null>(null);

  if (!isLoading && (!docsEnabled || !canViewDocs)) return null;

  const canOperate = canManage && docsEnabled && canViewDocs;

  const handleLink = async (pageIds: string[]) => {
    await linkPages(pageIds);
    setToast({ type: TOAST_TYPE.SUCCESS, title: t("project_page.toasts.linked_count", { count: pageIds.length }) });
  };

  const handleUnlink = async (pageId: string) => {
    if (unlinkingId) return;
    setUnlinkingId(pageId);
    try {
      await unlinkPage(pageId);
      setToast({ type: TOAST_TYPE.SUCCESS, title: "已解除关联" });
    } catch (error) {
      setToast({
        type: TOAST_TYPE.ERROR,
        title: "解除关联失败",
        message: translatePageError(t, error, "请稍后重试"),
      });
    } finally {
      setUnlinkingId(null);
    }
  };

  return (
    <>
      <div className="flex min-h-[220px] flex-col rounded-lg border border-subtle bg-surface-1 p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileText className="h-3.5 w-3.5 text-placeholder" />
            <span className="text-sm font-medium text-primary">{t("project_page.actions.link")}</span>
            <span className="text-xs text-placeholder">{pages.length}</span>
          </div>
          {canOperate && (
            <button
              type="button"
              onClick={() => setIsPickerOpen(true)}
              className="h-7 rounded-md border border-subtle bg-surface-1 px-2.5 text-12.5 font-medium text-primary transition-colors hover:border-strong hover:bg-layer-1"
            >
              {t("project_page.actions.link")}
            </button>
          )}
        </div>

        {isLoading ? (
          <div className="grid min-h-[140px] place-items-center text-sm text-placeholder">加载中...</div>
        ) : pages.length === 0 ? (
          <div className="flex min-h-[140px] flex-col items-center justify-center gap-1 text-center">
            <span className="text-sm font-medium text-secondary">{t("project_page.states.no_linked")}</span>
            <span className="text-xs text-placeholder">{t("project_page.states.cycle_empty_linked_hint")}</span>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-x-auto vertical-scrollbar scrollbar-sm">
            <table className="min-w-full table-fixed">
              <thead>
                <tr className="text-left text-xs text-secondary [&>th]:sticky [&>th]:top-0 [&>th]:z-10 [&>th]:bg-surface-1 [&>th]:shadow-[inset_0_-1px_0_var(--border-subtle)]">
                  <th className="px-2 py-2 text-xs font-medium text-tertiary">{t("project_page.labels.name")}</th>
                  <th className="w-[200px] px-2 py-2 text-xs font-medium text-tertiary">所在目录</th>
                  <th className="w-[100px] px-2 py-2 text-xs font-medium text-tertiary">关联方式</th>
                  <th className="w-[100px] px-2 py-2 text-xs font-medium text-tertiary">创建人</th>
                  <th className="w-[156px] px-2 py-2 text-xs font-medium text-tertiary">最近更新</th>
                  <th className="w-[140px] px-2 py-2 text-xs font-medium text-tertiary">操作</th>
                </tr>
              </thead>
              <tbody>
                {pages.map((doc) => {
                  const href = `/${workspaceSlug}/projects/${doc.project_id || projectId}/pages/${doc.page_id}`;
                  const isInline = doc.source === "mention" || doc.has_inline_ref;
                  return (
                    <tr key={doc.page_id} className="border-b border-subtle last:border-b-0 hover:bg-layer-1">
                      <td className="px-2 py-2.5 text-sm">
                        <Link
                          to={href}
                          className="block truncate font-medium text-primary hover:text-accent-primary hover:underline"
                          title={doc.name}
                        >
                          {doc.name}
                        </Link>
                      </td>
                      <td className="px-2 py-2.5 text-xs text-secondary">
                        <span className="block truncate" title={doc.folder_path}>
                          {doc.folder_path}
                        </span>
                      </td>
                      <td className="px-2 py-2.5 text-xs">
                        <span
                          className={cn(
                            "inline-flex items-center rounded px-1.5 py-0.5 text-[11px] leading-none font-medium",
                            isInline
                              ? "bg-layer-2 text-secondary"
                              : "bg-[#3370FF]/10 text-[#245BDB] dark:bg-[#5B8CFF]/20 dark:text-[#8FB0FF]"
                          )}
                        >
                          {isInline ? "正文引用" : "手动关联"}
                        </span>
                      </td>
                      <td className="px-2 py-2.5 text-xs text-secondary">
                        <span className="block truncate">{doc.owner_display_name || "—"}</span>
                      </td>
                      <td className="px-2 py-2.5 text-xs whitespace-nowrap text-tertiary">
                        {doc.updated_at ? formatDocDateTimeFull(doc.updated_at) : "—"}
                      </td>
                      <td className="px-2 py-2.5 text-xs">
                        <div className="flex items-center gap-3 whitespace-nowrap">
                          <Link
                            to={href}
                            className="shrink-0 font-medium text-accent-primary hover:underline"
                          >
                            打开
                          </Link>
                          {!isInline && canOperate && (
                            <button
                              type="button"
                              disabled={unlinkingId === doc.page_id}
                              onClick={() => void handleUnlink(doc.page_id)}
                              className="shrink-0 font-medium text-danger-primary hover:underline disabled:opacity-50"
                            >
                              解除关联
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <DocumentPickerModal
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        isOpen={isPickerOpen}
        targetLabel={cycleName}
        excludePageIds={pages.map((doc) => doc.page_id)}
        onClose={() => setIsPickerOpen(false)}
        onSubmit={handleLink}
      />
    </>
  );
}
