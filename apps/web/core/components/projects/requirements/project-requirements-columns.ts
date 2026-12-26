/**
 * 项目需求网格的列定义与显隐偏好。
 *
 * 上一版把八个内置列 + 编号 + 产品 + 阶段 + 审批 + 类型全铺开，固定列宽合计 1800px，
 * 1440px 窗口下要横滚约 850px —— 而被推到屏幕外的恰好是最没用的两列（父项常年显示
 * 「未知需求」、需求类型已经升级成顶部分面）。这里改成「默认 9 列 + 用户可勾回」。
 *
 * 显隐偏好按项目存 localStorage，与产品网格的自定义字段显隐是同一套做法
 * （requirement-grid.tsx 的 hiddenFieldIds + storageKey）。
 */
import { FolderOpenDot, Hash, Layers, ListTodo, MessageCircleQuestion, Package, ShieldCheck } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { TRequirementBuiltinKey } from "@plane/types";

/** 网格里的一列。内置列直接复用 REQUIREMENT_BUILTIN_COLUMNS 的渲染器，其余是本页特有 */
export type TProjectRequirementColumnKey =
  | "display_id"
  | "module"
  | "product"
  | "issues"
  | "clarifications"
  | "approval"
  | "requirement_type"
  | TRequirementBuiltinKey;

/** 默认可见的列 */
export const DEFAULT_VISIBLE_COLUMNS: TProjectRequirementColumnKey[] = [
  "display_id",
  "module",
  "title",
  "product",
  "status",
  "issues",
  "clarifications",
  "approval",
  "priority",
  "assignee_id",
  "target_date",
];

/**
 * 可勾选的全部列。display_id / module / title 可见时依次钉在左侧固定，
 * 其余按此顺序排在后面。
 */
export const TOGGLEABLE_COLUMNS: TProjectRequirementColumnKey[] = [
  "display_id",
  "module",
  "title",
  "product",
  "status",
  "issues",
  "clarifications",
  "approval",
  "priority",
  "assignee_id",
  "target_date",
  "start_date",
  "description_html",
  "parent_id",
  "requirement_type",
];

/** 本页特有列的表头文案；内置列走 REQUIREMENT_BUILTIN_COLUMNS 自己的 labelKey */
export const COLUMN_LABEL_KEYS: Partial<Record<TProjectRequirementColumnKey, string>> = {
  display_id: "requirements.identifier.column",
  module: "requirement_modules.column",
  product: "project_requirements.product_column",
  status: "requirement_fields.builtin.status",
  issues: "project_requirements.issues.column",
  clarifications: "workspace_products.requirements.tabs.clarifications",
  approval: "requirement_approval.column",
  requirement_type: "requirement_detail.requirement_type",
};

/** 本页特有列的表头图标；内置列走 REQUIREMENT_BUILTIN_COLUMNS 自己的 icon */
export const COLUMN_ICONS: Partial<Record<TProjectRequirementColumnKey, LucideIcon>> = {
  display_id: Hash,
  module: FolderOpenDot,
  product: Package,
  issues: ListTodo,
  clarifications: MessageCircleQuestion,
  approval: ShieldCheck,
  requirement_type: Layers,
};

/**
 * 前缀带版本号：v1 时「状态」列默认隐藏，老用户的隐藏集合里已经存了 "status"；
 * 状态列取代阶段列成为默认可见列后，不换 key 的话对他们仍然是隐藏的。
 */
export const getColumnStorageKey = (projectId: string) => `project-requirements-columns-v2__${projectId}`;

/** 存进 localStorage 的是**隐藏**集合：将来新增列时默认可见，不必迁移老用户的偏好 */
export const readHiddenColumns = (projectId: string): TProjectRequirementColumnKey[] => {
  if (typeof window === "undefined") return defaultHiddenColumns();
  try {
    const raw = window.localStorage.getItem(getColumnStorageKey(projectId));
    if (!raw) return defaultHiddenColumns();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TProjectRequirementColumnKey[]) : defaultHiddenColumns();
  } catch {
    return defaultHiddenColumns();
  }
};

export const defaultHiddenColumns = (): TProjectRequirementColumnKey[] =>
  TOGGLEABLE_COLUMNS.filter((key) => !DEFAULT_VISIBLE_COLUMNS.includes(key));
