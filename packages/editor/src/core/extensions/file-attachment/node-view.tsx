/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { NodeViewProps } from "@tiptap/react";
import { NodeViewWrapper } from "@tiptap/react";
import React, { useEffect, useState } from "react";
import type { TFileHandler } from "@/types";

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 10 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

function resolveExtBadge(name: string): { label: string; bg: string; color: string } {
  const rawExt = (name.split(".").pop() || "").toLowerCase();
  if (["doc", "docx", "odt", "rtf"].includes(rawExt)) {
    return { label: rawExt.toUpperCase(), bg: "#DBEAFE", color: "#1D4ED8" };
  }
  if (["xls", "xlsx", "csv", "ods"].includes(rawExt)) {
    return { label: rawExt.toUpperCase(), bg: "#D1FAE5", color: "#047857" };
  }
  if (rawExt === "pdf") {
    return { label: "PDF", bg: "#FEE2E2", color: "#B91C1C" };
  }
  if (["ppt", "pptx", "odp"].includes(rawExt)) {
    return { label: rawExt.toUpperCase(), bg: "#FFEDD5", color: "#C2410C" };
  }
  if (["zip", "rar", "7z", "tar", "gz"].includes(rawExt)) {
    return { label: rawExt.toUpperCase(), bg: "#FEF3C7", color: "#B45309" };
  }
  return {
    label: (rawExt ? rawExt.slice(0, 4) : "FILE").toUpperCase(),
    bg: "#E5E7EB",
    color: "#374151",
  };
}

export type TFileAttachmentNodeViewProps = NodeViewProps & {
  extension: NodeViewProps["extension"] & {
    options: {
      fileHandler: TFileHandler;
    };
  };
};

export function FileAttachmentNodeView(props: TFileAttachmentNodeViewProps) {
  const { node, editor, deleteNode, selected, extension } = props;
  const fileHandler = extension.options.fileHandler;
  const assetId = String(node.attrs.assetId || "");
  const name = String(node.attrs.name || "附件");
  const size = Number(node.attrs.size || 0);
  const mimeType = String(node.attrs.mimeType || "application/octet-stream");
  const status = String(node.attrs.status || "uploaded");
  const [, setRefreshTick] = useState(0);
  const labels = fileHandler?.getAttachmentLabels?.();

  useEffect(() => {
    const onTr = ({ transaction }: { transaction: any }) => {
      if (transaction?.getMeta?.("attachmentsRefresh") || transaction?.getMeta?.("editableChange") !== undefined) {
        setRefreshTick((n) => n + 1);
      }
    };
    editor.on("transaction", onTr);
    return () => {
      editor.off("transaction", onTr);
    };
  }, [editor]);

  const isRemoved = Boolean(assetId && fileHandler?.checkAttachmentRemoved?.(assetId));
  const badge = resolveExtBadge(name);
  const isEditable = editor.isEditable;

  const handlePreview = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!assetId) return;
    if (fileHandler?.onPreviewAttachment) {
      fileHandler.onPreviewAttachment({ assetId, name, size, mimeType });
      return;
    }
    const url = await fileHandler?.getAssetDownloadSrc?.(assetId);
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleDownload = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!assetId) return;
    if (fileHandler?.onDownloadAttachment) {
      fileHandler.onDownloadAttachment({ assetId, name, size, mimeType });
      return;
    }
    const url = await fileHandler?.getAssetDownloadSrc?.(assetId);
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  };

  if (status === "uploading") {
    return (
      <NodeViewWrapper className="my-3 select-none" contentEditable={false}>
        <div className="flex items-center justify-between gap-3 rounded-lg border border-subtle bg-surface-2 px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-3">
            <div
              className="grid size-8 shrink-0 place-items-center rounded-md text-[10.5px] font-bold"
              style={{ backgroundColor: badge.bg, color: badge.color }}
            >
              {badge.label}
            </div>
            <div className="min-w-0">
              <div className="truncate text-13 font-medium text-primary">{name}</div>
              <div className="text-12 text-tertiary">正在上传附件...</div>
            </div>
          </div>
        </div>
      </NodeViewWrapper>
    );
  }

  if (isRemoved || (!assetId && status !== "uploading")) {
    return (
      <NodeViewWrapper className="my-3 select-none" contentEditable={false}>
        <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-strong bg-surface-2 px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="grid size-8 shrink-0 place-items-center rounded-md bg-layer-3 text-[11px] font-semibold text-tertiary">
              —
            </div>
            <div className="min-w-0">
              <div className="truncate text-13 font-medium text-tertiary">
                {!assetId
                  ? `附件上传未完成（${name}）`
                  : (labels?.removedTitle?.(name) ?? `附件已移除（${name}）`)}
              </div>
              <div className="text-12 text-placeholder">
                {!assetId
                  ? "上传过程中断，请移除此卡片后重新上传"
                  : (labels?.removedDescription ?? "该附件已在附件区删除")}
              </div>
            </div>
          </div>
          {isEditable && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!editor.isEditable) return;
                deleteNode();
              }}
              className="shrink-0 whitespace-nowrap text-12 font-medium text-tertiary hover:text-primary hover:underline"
            >
              移除卡片
            </button>
          )}
        </div>
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper className="my-3 select-none" contentEditable={false}>
      <div
        className={`flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 transition-colors ${
          selected
            ? "border-accent-strong bg-accent-subtle/40"
            : "border-subtle bg-surface-2 hover:border-accent-subtle hover:bg-surface-1"
        }`}
      >
        <div className="flex min-w-0 items-center gap-3">
          <div
            className="grid size-8 shrink-0 place-items-center rounded-md text-[10.5px] font-bold"
            style={{ backgroundColor: badge.bg, color: badge.color }}
          >
            {badge.label}
          </div>
          <div className="min-w-0">
            <div className="truncate text-13 font-medium text-primary">{name}</div>
            <div className="text-12 text-tertiary">{formatFileSize(size)}</div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-3 whitespace-nowrap">
          <button
            type="button"
            onClick={(e) => void handlePreview(e)}
            className="shrink-0 whitespace-nowrap text-12 font-medium text-accent-primary hover:underline"
          >
            预览
          </button>
          <button
            type="button"
            onClick={(e) => void handleDownload(e)}
            className="shrink-0 whitespace-nowrap text-12 font-medium text-accent-primary hover:underline"
          >
            下载
          </button>
          {isEditable && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!editor.isEditable) return;
                deleteNode();
              }}
              title={labels?.removeReferenceTooltip ?? "仅移除正文卡片，不删除附件"}
              className="shrink-0 whitespace-nowrap text-12 font-medium text-tertiary hover:text-primary hover:underline"
            >
              移除引用
            </button>
          )}
        </div>
      </div>
    </NodeViewWrapper>
  );
}
