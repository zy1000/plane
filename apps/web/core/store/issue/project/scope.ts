/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/**
 * 项目下按工作项类别切分的页面。
 *
 * 这些字符串会作为 `scope` 查询参数发给后端（见 issue.store.ts），并与
 * `apps/api/plane/app/views/issue/base.py` 的 PROJECT_ISSUE_PAGE_SCOPE_* 两张表
 * 逐字对应 —— 改这里必须同时改那里，否则后端认不出 scope，会**同时**跳过权限校验
 * 和类别过滤，页面静默列出项目全部工作项。
 *
 * 产品需求实体页在 /projects/:id/requirements，与本枚举无关。原先还有一档
 * `dev_requirements`（研发需求工作项视图），页面已下线；后端 scope 表里的对应
 * 条目保留不删 —— 前端不再发这个值，留着无害，删了反而可能影响外部调用方。
 *
 * `stage` 是阶段详情页（/projects/:id/stages/:stageId）：不按类别切，列的是挂在该阶段
 * （含子阶段）上的工作项，阶段条件由页面并进筛选表达式。
 */
export type TProjectIssueScope = "issues" | "defects" | "stage";

export const DEFAULT_PROJECT_ISSUE_SCOPE: TProjectIssueScope = "issues";

export const getProjectIssueScopeKey = (
  projectId: string,
  scope: TProjectIssueScope = DEFAULT_PROJECT_ISSUE_SCOPE
): string => `${projectId}__${scope}`;

export const getProjectIssueScopeFromPathname = (pathname: string | null | undefined): TProjectIssueScope => {
  // /requirements 是产品需求页 —— 那个页面没有工作项 store，不能落到任何
  // typed scope 上，所以它走默认分支。
  if (pathname?.includes("/defects")) return "defects";
  // 只认带阶段 id 的详情页；阶段列表页 /stages 没有工作项 store
  if (pathname && /\/stages\/[^/]+/.test(pathname)) return "stage";
  return DEFAULT_PROJECT_ISSUE_SCOPE;
};

/** 工作项 adjacent 接口的 scope：路径优先，否则按当前条目的缺陷类别收窄（全页详情直链时常用）。 */
export const resolveIssueAdjacentPageScope = (
  pathname: string | null | undefined,
  options?: { isDefectCategory?: boolean }
): TProjectIssueScope => {
  const fromPath = getProjectIssueScopeFromPathname(pathname);
  if (fromPath !== DEFAULT_PROJECT_ISSUE_SCOPE) return fromPath;
  if (options?.isDefectCategory) return "defects";
  return fromPath;
};
