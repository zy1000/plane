"use client";

import { Folder } from "lucide-react";
import { cn } from "@plane/utils";

const FOLDER_PATH =
  "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z";

const FOLDER_COLOR = "#F5A623";

/**
 * 模块树统一的实心橙黄文件夹图标（与「项目-笔记」目录树一致：#F5A623 实心填充）。
 * locked 为 true 时（产品模板 / 研发模式受控一级模块）在完整文件夹右下角叠加小锁徽标。
 */
export const ModuleFolderIcon = ({
  locked = false,
  className = "size-3.5",
}: {
  locked?: boolean;
  className?: string;
}) => {
  if (!locked) {
    return <Folder className={cn("shrink-0", className)} color={FOLDER_COLOR} fill={FOLDER_COLOR} />;
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      <path
        d={FOLDER_PATH}
        fill={FOLDER_COLOR}
        stroke={FOLDER_COLOR}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M20 16.2v-1.7a2 2 0 1 0-4 0v1.7"
        stroke="var(--bg-surface-1, #ffffff)"
        strokeWidth={3}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect
        width={8}
        height={4.8}
        x={14}
        y={16.2}
        rx={1}
        fill="var(--bg-surface-1, #ffffff)"
        stroke="var(--bg-surface-1, #ffffff)"
        strokeWidth={2.2}
      />
      <path
        d="M20 16.2v-1.7a2 2 0 1 0-4 0v1.7"
        stroke="#92400e"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect width={8} height={4.8} x={14} y={16.2} rx={1} fill="#FFF7E8" stroke="#92400e" strokeWidth={1.5} />
    </svg>
  );
};
