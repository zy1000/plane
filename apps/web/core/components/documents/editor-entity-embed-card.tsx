/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect } from "react";
import type { TEntityEmbedComponentProps } from "@plane/editor";
import { cn } from "@plane/utils";
import { useDocumentEntityMeta } from "@/components/documents/document-entity-meta-context";
import type { TPageRelationEntityType } from "@/services/page/page-relation.service";

const CARD_STYLE: Record<
  TPageRelationEntityType,
  { bar: string; badge: string; typeLabel: string }
> = {
  issue: {
    bar: "bg-[#3370FF]",
    badge: "bg-[#3370FF]/10 text-[#245BDB] dark:bg-[#5B8CFF]/20 dark:text-[#8FB0FF]",
    typeLabel: "工作项",
  },
  requirement: {
    bar: "bg-[#722ED1]",
    badge: "bg-[#722ED1]/10 text-[#6222BD] dark:bg-purple-500/20 dark:text-purple-300",
    typeLabel: "研发需求",
  },
  customer_requirement: {
    bar: "bg-[#FF7D00]",
    badge: "bg-[#FF7D00]/10 text-[#B85600] dark:bg-orange-500/20 dark:text-orange-300",
    typeLabel: "客户需求",
  },
  cycle: {
    bar: "bg-[#00A870]",
    badge: "bg-[#00A870]/10 text-[#007A52] dark:bg-emerald-500/20 dark:text-emerald-300",
    typeLabel: "迭代",
  },
  release: {
    bar: "bg-[#0EA5E9]",
    badge: "bg-[#0EA5E9]/10 text-[#0369A1] dark:bg-sky-500/20 dark:text-sky-300",
    typeLabel: "发布",
  },
};

export function EditorEntityEmbedCard(props: TEntityEmbedComponentProps) {
  const { entity_identifier, entity_name, entity_code, entity_title, editable, onDelete } = props;
  const entityType: TPageRelationEntityType =
    entity_name === "requirement" ||
    entity_name === "customer_requirement" ||
    entity_name === "cycle" ||
    entity_name === "release"
      ? entity_name
      : "issue";

  const ctx = useDocumentEntityMeta();
  const meta = ctx?.getEntityMeta(entityType, entity_identifier);

  useEffect(() => {
    if (!meta && ctx && entity_identifier) {
      ctx.requestResolve(entityType, entity_identifier);
    }
  }, [ctx, entityType, entity_identifier, meta]);

  const visual = CARD_STYLE[entityType];
  const code = meta?.code || entity_code || "";
  const title = meta?.title || entity_title || "关联项已删除或暂无查看权限";
  const statusLabel = meta?.status_label || "";
  const assigneeName = meta?.assignee_name || "";

  return (
    <div
      contentEditable={false}
      role="button"
      tabIndex={0}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (meta || entity_identifier) {
          ctx?.openEntity(entityType, entity_identifier, meta);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          ctx?.openEntity(entityType, entity_identifier, meta);
        }
      }}
      className="group relative flex w-full cursor-pointer items-center justify-between gap-3 rounded-[10px] border border-subtle bg-surface-1 px-3.5 py-2.5 transition-all select-none hover:border-[#3370FF]/40 hover:shadow-raised-100"
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className={cn("h-9 w-[3px] shrink-0 rounded-full", visual.bar)} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-[11px] leading-none font-medium", visual.badge)}>
              {visual.typeLabel}
            </span>
            {code && <span className="shrink-0 font-mono text-[12px] font-medium text-tertiary">{code}</span>}
            {meta?.is_archived && (
              <span className="shrink-0 rounded bg-layer-2 px-1.5 py-0.5 text-[11px] leading-none text-tertiary">
                已归档
              </span>
            )}
          </div>
          <div className="mt-1 truncate text-[13.5px] font-medium text-primary" title={title}>
            {title}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2.5">
        {statusLabel && (
          <span
            className="inline-flex items-center rounded px-2 py-0.5 text-[11.5px] font-medium"
            style={
              meta?.status_color
                ? {
                    backgroundColor: `${meta.status_color}18`,
                    color: meta.status_color,
                  }
                : undefined
            }
          >
            {statusLabel}
          </span>
        )}
        {assigneeName && <span className="max-w-[84px] truncate text-[12px] text-secondary">{assigneeName}</span>}
        {editable && onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onDelete();
            }}
            className="rounded px-1.5 py-0.5 text-[12px] whitespace-nowrap text-tertiary transition-colors hover:bg-danger-subtle hover:text-danger-primary"
          >
            移除卡片
          </button>
        )}
      </div>
    </div>
  );
}
