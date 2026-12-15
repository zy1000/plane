/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { cn } from "@plane/utils";
import type { TEntityLinkedPageItem } from "@/services/page/page-relation.service";
import { formatDocDateTimeFull } from "./document-ui.helper";
import { translatePageError } from "./page-errors";

type Props = {
  workspaceSlug: string;
  projectId: string;
  items: TEntityLinkedPageItem[];
  /** 传了才在手动关联行尾展示「解除关联」按钮 */
  onUnlink?: (pageId: string) => Promise<void>;
};

export function EntityLinkedDocumentsList(props: Props) {
  const { workspaceSlug, projectId, items, onUnlink } = props;
  const { t } = useTranslation();
  const [unlinkingId, setUnlinkingId] = useState<string | null>(null);

  const handleUnlink = async (pageId: string) => {
    if (!onUnlink || unlinkingId) return;
    setUnlinkingId(pageId);
    try {
      await onUnlink(pageId);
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
    <div className="pb-1">
      {items.map((doc) => {
        const href = `/${workspaceSlug}/projects/${doc.project_id || projectId}/pages/${doc.page_id}`;
        const isInline = doc.source === "mention" || doc.has_inline_ref;
        return (
          <div
            key={doc.page_id}
            className="flex min-h-11 w-full items-center justify-between gap-3 py-1.5 pr-2 pl-[26px] transition-colors hover:bg-surface-2"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Link
                to={href}
                className="min-w-0 truncate text-13 font-medium text-primary hover:text-accent-primary hover:underline"
                title={doc.name}
              >
                {doc.name}
              </Link>
              <span
                className={cn(
                  "shrink-0 rounded px-1.5 py-0.5 text-[11px] leading-none font-medium",
                  isInline
                    ? "bg-layer-2 text-secondary"
                    : "bg-[#3370FF]/10 text-[#245BDB] dark:bg-[#5B8CFF]/20 dark:text-[#8FB0FF]"
                )}
              >
                {isInline ? "正文引用" : "手动关联"}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-3 text-12">
              <span className="hidden max-w-[180px] truncate text-tertiary md:inline" title={doc.folder_path}>
                {doc.folder_path}
              </span>
              {doc.updated_at && (
                <span className="hidden whitespace-nowrap text-tertiary sm:inline">
                  {formatDocDateTimeFull(doc.updated_at)}
                </span>
              )}
              {isInline || !onUnlink ? (
                <Link
                  to={href}
                  className="shrink-0 whitespace-nowrap text-12.5 font-medium text-accent-primary hover:underline"
                >
                  {t("project_page.actions.view")}
                </Link>
              ) : (
                <button
                  type="button"
                  disabled={unlinkingId === doc.page_id}
                  onClick={() => void handleUnlink(doc.page_id)}
                  className="shrink-0 whitespace-nowrap text-12.5 font-medium text-danger-primary hover:underline disabled:opacity-50"
                >
                  解除关联
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
