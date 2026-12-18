"use client";

import { cn } from "@plane/utils";

/**
 * 模块树 / 范围树统一的用例库图标：天青蓝双色填充数据库圆柱（侧面 #bae6fd + 顶盖 #7dd3fc + 描边 #0284c7），
 * 与黄色模块文件夹（ModuleFolderIcon）采用同一套双色填充视觉风格。
 */
export const CaseRepositoryIcon = ({ className = "size-3.5" }: { className?: string }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    className={cn("shrink-0", className)}
    stroke="#0284c7"
    strokeWidth={1.5}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M3 5V19A9 3 0 0 0 21 19V5Z" fill="#bae6fd" stroke="none" />
    <ellipse cx={12} cy={5} rx={9} ry={3} fill="#7dd3fc" />
    <path d="M3 5V19A9 3 0 0 0 21 19V5" />
    <path d="M3 12A9 3 0 0 0 21 12" />
  </svg>
);
