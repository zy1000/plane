/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect } from "react";
import { cn } from "@plane/utils";
import { useDocumentEntityMeta } from "@/components/documents/document-entity-meta-context";
import type { TPageRelationEntityType } from "@/services/page/page-relation.service";

type Props = {
  entityType: TPageRelationEntityType;
  entityId: string;
  fallbackCode?: string;
  fallbackTitle?: string;
};

const CHIP_STYLES: Record<TPageRelationEntityType, string> = {
  issue:
    "bg-[#3370FF]/[0.09] text-[#245BDB] border-[#3370FF]/20 hover:bg-[#3370FF]/[0.16] dark:bg-[#5B8CFF]/15 dark:text-[#8FB0FF] dark:border-[#5B8CFF]/30",
  requirement:
    "bg-[#722ED1]/[0.08] text-[#6222BD] border-[#722ED1]/20 hover:bg-[#722ED1]/[0.14] dark:bg-purple-500/15 dark:text-purple-300 dark:border-purple-500/30",
  customer_requirement:
    "bg-[#FF7D00]/[0.09] text-[#B85600] border-[#FF7D00]/25 hover:bg-[#FF7D00]/[0.15] dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/30",
  cycle:
    "bg-[#00A870]/[0.09] text-[#007A52] border-[#00A870]/20 hover:bg-[#00A870]/[0.15] dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30",
  release:
    "bg-[#0EA5E9]/[0.09] text-[#0369A1] border-[#0EA5E9]/25 hover:bg-[#0EA5E9]/[0.16] dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30",
};

const FALLBACK_TYPE_LABELS: Record<TPageRelationEntityType, string> = {
  issue: "工作项",
  requirement: "研发需求",
  customer_requirement: "客户需求",
  cycle: "迭代",
  release: "发布",
};

export function EditorEntityMention(props: Props) {
  const { entityType, entityId, fallbackCode, fallbackTitle } = props;
  const ctx = useDocumentEntityMeta();
  const meta = ctx?.getEntityMeta(entityType, entityId);

  useEffect(() => {
    if (!meta && ctx && entityId) {
      ctx.requestResolve(entityType, entityId);
    }
  }, [ctx, entityId, entityType, meta]);

  const code = meta?.code || fallbackCode || "";
  const title = meta?.title || fallbackTitle || `${FALLBACK_TYPE_LABELS[entityType]}`;

  return (
    <button
      type="button"
      contentEditable={false}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        ctx?.openEntity(entityType, entityId, meta);
      }}
      className={cn(
        "mx-0.5 inline-flex max-w-[360px] cursor-pointer items-center gap-1 rounded-[5px] border px-1.5 py-0.5 align-baseline text-[13px] leading-[1.45] font-medium transition-colors select-none",
        CHIP_STYLES[entityType]
      )}
      title={[code, title].filter(Boolean).join(" ")}
    >
      {code && <span className="shrink-0 font-mono text-[12px] opacity-85">{code}</span>}
      <span className="truncate">{title}</span>
    </button>
  );
}
