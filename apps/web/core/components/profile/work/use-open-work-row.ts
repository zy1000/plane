/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
import { useNavigate } from "react-router";
// components
import { customerRequirementDetailPath } from "@/components/customer-requirements/constants";
import { reviewTailoringDetailPath, stageReviewDetailPath } from "@/components/reviews/routes";
// hooks
import { usePagedRecordNavigation } from "@/hooks/use-detail-record-navigation";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import type { TDetailNavItem } from "@/lib/detail-nav-context";
// types
import type { TUserWorkRow } from "@/types/user-work";
import type { TWorkGroup } from "./work-groups";

/**
 * 点一行怎么打开：工作项 / 缺陷 / 工作项审批走 peek（审批动作就在工作项详情里），
 * 其余跳到各自的详情页 —— 评审、裁剪表、迭代、发布有独立页，需求 / 变更单在产品需求页里用 query 定位。
 */
export const useOpenWorkRow = (workspaceSlug: string) => {
  const navigate = useNavigate();
  const { setPeekIssue } = useIssueDetail();

  return useCallback(
    (row: TUserWorkRow) => {
      const meta = row.meta ?? {};
      switch (row.type) {
        case "work_item":
        case "defect":
          if (row.project_id) setPeekIssue({ workspaceSlug, projectId: row.project_id, issueId: row.id });
          return;
        case "issue_approval":
          if (row.project_id && meta.issue_id)
            setPeekIssue({ workspaceSlug, projectId: row.project_id, issueId: meta.issue_id });
          return;
        case "review":
        case "review_activity":
          if (row.project_id) navigate(stageReviewDetailPath(workspaceSlug, row.project_id, row.id));
          return;
        case "tailoring_approval":
          if (row.project_id) navigate(reviewTailoringDetailPath(workspaceSlug, row.project_id, row.id));
          return;
        case "customer_requirement_review":
          if (row.project_id) navigate(customerRequirementDetailPath(workspaceSlug, row.project_id, row.id));
          return;
        case "requirement":
          if (row.product_id) navigate(`/${workspaceSlug}/products/${row.product_id}/requirements?peek=${row.id}`);
          else if (row.project_id) navigate(customerRequirementDetailPath(workspaceSlug, row.project_id, row.id));
          return;
        case "requirement_change":
          if (row.product_id)
            navigate(`/${workspaceSlug}/products/${row.product_id}/requirements?tab=changes&cr=${row.id}`);
          else if (row.project_id)
            navigate(`/${workspaceSlug}/projects/${row.project_id}/requirements?kind=customer&tab=changes&cr=${row.id}`);
          return;
        case "case_execution":
          if (row.project_id && meta.plan_id)
            navigate(
              `/${workspaceSlug}/projects/${row.project_id}/testhub/test-execution?case_id=${meta.case_id ?? ""}&plan_id=${meta.plan_id}`
            );
          return;
        case "plan_review":
          if (row.project_id && meta.plan_id)
            navigate(`/${workspaceSlug}/projects/${row.project_id}/testhub/plan-cases?planId=${meta.plan_id}`);
          return;
        case "case_review":
          if (row.product_id && meta.review_id)
            navigate(
              `/${workspaceSlug}/products/${row.product_id}/testhub/case-review?review_id=${meta.review_id}&case_id=${meta.case_id ?? ""}`
            );
          return;
        case "cycle":
          if (row.project_id) navigate(`/${workspaceSlug}/projects/${row.project_id}/cycles/${row.id}/overview`);
          return;
        case "release":
          if (row.project_id) navigate(`/${workspaceSlug}/projects/${row.project_id}/releases/${row.id}/overview`);
          return;
        default:
          return;
      }
    },
    [navigate, setPeekIssue, workspaceSlug]
  );
};

/**
 * 个人工作台表格内可走 IssuePeekOverview 打开的行（工作项 / 缺陷 / 工作项审批）抽屉上一条/下一条切换。
 */
export const useWorkRowsPeekNavigation = (workspaceSlug: string, groups: TWorkGroup[]) => {
  const { peekIssue, setPeekIssue } = useIssueDetail();

  const items = useMemo<TDetailNavItem[]>(() => {
    const seen = new Set<string>();
    const list: TDetailNavItem[] = [];
    for (const group of groups) {
      for (const row of group.rows) {
        if (!row.project_id) continue;
        let issueId: string | undefined;
        if (row.type === "work_item" || row.type === "defect") {
          issueId = row.id;
        } else if (row.type === "issue_approval") {
          issueId = row.meta?.issue_id;
        }
        if (!issueId || seen.has(issueId)) continue;
        seen.add(issueId);
        list.push({
          id: issueId,
          identifier: row.code ?? undefined,
          title: row.title ?? undefined,
          projectId: row.project_id,
        });
      }
    }
    return list;
  }, [groups]);

  return usePagedRecordNavigation({
    items,
    activeId: peekIssue?.issueId,
    onSelect: (item) => {
      if (!item.projectId) return;
      setPeekIssue({ workspaceSlug, projectId: item.projectId, issueId: item.id });
    },
  });
};
