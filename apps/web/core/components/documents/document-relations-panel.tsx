/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { cn } from "@plane/utils";
import type {
  TPageRelatedEntityItem,
  TPageRelationEntityType,
  TPageRelationsResponse,
} from "@/services/page/page-relation.service";
import { translatePageError } from "./page-errors";

type Props = {
  relations: TPageRelationsResponse;
  isLoading: boolean;
  isEditable: boolean;
  onClose: () => void;
  onOpenPicker: (kind: "issue" | "requirement" | "cycle" | "release") => void;
  onUnlink: (entityType: TPageRelationEntityType, entityId: string) => Promise<void>;
  onClickEntity: (item: TPageRelatedEntityItem) => void;
};

type TSectionDef = {
  key: keyof Pick<TPageRelationsResponse, "issues" | "requirements" | "customer_requirements" | "cycles" | "releases">;
  label: string;
};

const SECTIONS: TSectionDef[] = [
  { key: "issues", label: "工作项" },
  { key: "requirements", label: "研发需求" },
  { key: "customer_requirements", label: "客户需求" },
  { key: "cycles", label: "迭代" },
  { key: "releases", label: "发布" },
];

export function DocumentRelationsPanel(props: Props) {
  const { relations, isLoading, isEditable, onClose, onOpenPicker, onUnlink, onClickEntity } = props;
  const { t } = useTranslation();
  const [unlinkingKey, setUnlinkingKey] = useState<string | null>(null);

  const perms = relations.view_permissions;
  const canPickIssue = isEditable && perms.issue;
  const canPickReq = isEditable && (perms.requirement || perms.customer_requirement);
  const canPickCycle = isEditable && perms.cycle;
  const canPickRelease = isEditable && perms.release;

  const handleUnlink = async (item: TPageRelatedEntityItem) => {
    const k = `${item.entity_type}:${item.entity_id}`;
    if (unlinkingKey) return;
    setUnlinkingKey(k);
    try {
      await onUnlink(item.entity_type, item.entity_id);
      setToast({ type: TOAST_TYPE.SUCCESS, title: "已解除关联" });
    } catch (error) {
      setToast({
        type: TOAST_TYPE.ERROR,
        title: "解除关联失败",
        message: translatePageError(t, error, "请稍后重试"),
      });
    } finally {
      setUnlinkingKey(null);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-[50px] shrink-0 items-center justify-between border-b border-subtle pr-3 pl-4.5">
        <span className="text-[14.5px] font-semibold text-primary">关联研发项（{relations.total_count}）</span>
        <button
          type="button"
          onClick={onClose}
          title="关闭关联研发项面板"
          className="grid size-7 place-items-center rounded-md text-secondary transition-colors hover:bg-layer-1 hover:text-primary"
        >
          <X className="size-4" />
        </button>
      </div>

      {(canPickIssue || canPickReq || canPickCycle || canPickRelease) && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-subtle px-4 py-3">
          {canPickIssue && (
            <button
              type="button"
              onClick={() => onOpenPicker("issue")}
              className="h-7.5 rounded-md border border-subtle bg-surface-1 px-2.5 text-[12.5px] font-medium text-primary transition-colors hover:border-strong hover:bg-layer-1"
            >
              关联工作项
            </button>
          )}
          {canPickReq && (
            <button
              type="button"
              onClick={() => onOpenPicker("requirement")}
              className="h-7.5 rounded-md border border-subtle bg-surface-1 px-2.5 text-[12.5px] font-medium text-primary transition-colors hover:border-strong hover:bg-layer-1"
            >
              关联需求
            </button>
          )}
          {canPickCycle && (
            <button
              type="button"
              onClick={() => onOpenPicker("cycle")}
              className="h-7.5 rounded-md border border-subtle bg-surface-1 px-2.5 text-[12.5px] font-medium text-primary transition-colors hover:border-strong hover:bg-layer-1"
            >
              关联迭代
            </button>
          )}
          {canPickRelease && (
            <button
              type="button"
              onClick={() => onOpenPicker("release")}
              className="h-7.5 rounded-md border border-subtle bg-surface-1 px-2.5 text-[12.5px] font-medium text-primary transition-colors hover:border-strong hover:bg-layer-1"
            >
              关联发布
            </button>
          )}
        </div>
      )}

      <div className="vertical-scrollbar scrollbar-sm flex-1 space-y-4 overflow-y-auto p-4">
        {isLoading ? (
          <div className="py-10 text-center text-[13px] text-tertiary">正在加载关联研发项...</div>
        ) : relations.total_count === 0 ? (
          <div className="rounded-lg border border-dashed border-subtle bg-layer-1/50 px-4 py-8 text-center">
            <p className="text-[13.5px] font-medium text-primary">暂无关联研发项</p>
            <p className="mt-1.5 text-[12px] leading-relaxed text-tertiary">
              在正文输入 @ 或 / 插入引用，或通过上方按钮手动关联
            </p>
          </div>
        ) : (
          SECTIONS.map((sec) => {
            const list = relations[sec.key];
            if (!list.length) return null;
            return (
              <div key={sec.key} className="space-y-2">
                <div className="flex items-center justify-between text-[12px] font-medium text-tertiary">
                  <span>
                    {sec.label}（{list.length}）
                  </span>
                </div>

                <div className="space-y-2">
                  {list.map((item) => {
                    const key = `${item.entity_type}:${item.entity_id}`;
                    const isInline = item.source === "mention" || Boolean(item.has_inline_ref);
                    return (
                      <div
                        key={key}
                        role="button"
                        tabIndex={0}
                        onClick={() => onClickEntity(item)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onClickEntity(item);
                          }
                        }}
                        className="cursor-pointer rounded-lg border border-subtle bg-surface-1 p-3 transition-colors hover:border-[#3370FF]/40 hover:bg-layer-1/40"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-mono text-[12px] font-medium text-tertiary">
                            {item.code || item.type_name}
                          </span>
                          {item.status_label && (
                            <span
                              className={cn(
                                "shrink-0 rounded px-1.5 py-0.5 text-[11px] leading-none font-medium",
                                !item.status_color && "bg-layer-2 text-secondary"
                              )}
                              style={
                                item.status_color
                                  ? {
                                      backgroundColor: `${item.status_color}18`,
                                      color: item.status_color,
                                    }
                                  : undefined
                              }
                            >
                              {item.status_label}
                            </span>
                          )}
                        </div>

                        <div className="mt-1.5 line-clamp-2 text-[13px] leading-snug font-medium text-primary">
                          {item.title}
                        </div>

                        <div className="mt-2.5 flex items-center justify-between gap-2 text-[11.5px]">
                          <div className="flex min-w-0 items-center gap-1.5">
                            {item.assignee_name && (
                              <span className="max-w-[72px] truncate text-tertiary">{item.assignee_name}</span>
                            )}
                            {item.assignee_name && <span className="text-placeholder">·</span>}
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

                          {isInline ? (
                            <span className="shrink-0 text-[11.5px] text-tertiary">随正文同步</span>
                          ) : isEditable ? (
                            <button
                              type="button"
                              disabled={unlinkingKey === key}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleUnlink(item);
                              }}
                              className="shrink-0 text-[12px] font-medium text-danger-primary hover:underline disabled:opacity-50"
                            >
                              解除关联
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
