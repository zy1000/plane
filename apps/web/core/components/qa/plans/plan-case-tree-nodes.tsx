"use client";

import { Shapes, UserX } from "lucide-react";
import { cn } from "@plane/utils";
import { ButtonAvatars } from "@/components/dropdowns/member/avatar";
import type { TModuleTreeNode } from "@/components/qa/module-tree";
import type { TPlanAssigneeTree, TPlanGroupTree, TPlanGroupTreeNode } from "@/services/qa/plan.service";
import { CasePriorityBadge } from "@/components/qa/shared/case-priority-badge";

/** 后端下发的颜色名 → 色点配色（与列表标签同色系） */
const DOT_COLOR_CLASS: Record<string, string> = {
  green: "bg-success-primary",
  red: "bg-danger-primary",
  gold: "bg-warning-primary",
  orange: "bg-warning-primary",
  blue: "bg-accent-primary",
  gray: "bg-layer-3 ring-1 ring-strong ring-inset",
  default: "bg-layer-3 ring-1 ring-strong ring-inset",
};

const RESULT_FALLBACK_COLOR: Record<string, string> = {
  成功: "green",
  通过: "green",
  失败: "red",
  不通过: "red",
  阻塞: "gold",
  复核中: "blue",
};

const Dot = ({ color }: { color?: string }) => (
  <span className={cn("size-2 rounded-full", DOT_COLOR_CLASS[color || "default"] ?? DOT_COLOR_CLASS.default)} />
);

/** 按模块（计划 → 用例库 → 模块）的节点构建已挪到 module-tree/repository-module-nodes，与评审详情页共用 */

/** 按执行人：各执行人（头像）+ 未分配 */
export const buildPlanCaseAssigneeNodes = (tree: TPlanAssigneeTree | null): TModuleTreeNode[] => {
  if (!tree) return [];
  return (tree.children || []).map((node) => ({
    key: node.kind === "unassigned" ? "unassigned" : `assignee:${node.id}`,
    label: node.name || "-",
    count: node.count,
    muted: node.kind === "unassigned",
    leading:
      node.kind === "unassigned" ? (
        <span className="flex size-3.5 items-center justify-center rounded-full bg-layer-3 text-tertiary">
          <UserX className="size-2.5" strokeWidth={2} />
        </span>
      ) : (
        <ButtonAvatars showTooltip={false} userIds={String(node.id)} size="sm" />
      ),
  }));
};

/** 按类型 / 优先级 / 执行结果 / 复核状态：优先级用色块，结果与复核状态用色点，类型用统一图标（不能落到默认的文件夹图标） */
export const buildPlanCaseGroupNodes = (
  tree: TPlanGroupTree | null,
  resultColors?: Record<string, string>,
  reviewStatusColors?: Record<string, string>
): TModuleTreeNode[] => {
  if (!tree) return [];
  const leadingFor = (node: TPlanGroupTreeNode) => {
    const name = node.name || node.id;
    if (node.kind === "priority") return <CasePriorityBadge value={node.id} className="size-4 text-10" />;
    if (node.kind === "result") return <Dot color={resultColors?.[name] ?? RESULT_FALLBACK_COLOR[name]} />;
    if (node.kind === "review_status") return <Dot color={reviewStatusColors?.[name] ?? RESULT_FALLBACK_COLOR[name]} />;
    return <Shapes className="size-3.5" />;
  };
  return (tree.children || []).map((node) => ({
    key: `${node.kind}:${node.id}`,
    label: node.name || "-",
    count: node.count,
    leading: leadingFor(node),
  }));
};
