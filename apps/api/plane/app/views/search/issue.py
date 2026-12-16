# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

import uuid
from typing import Optional, Union

# Django imports
from django.db.models import Count, Q, QuerySet

# Third party imports
from rest_framework import status
from rest_framework.response import Response

# Module imports
from .base import BaseAPIView
from plane.db.seed_data.issue_scheme import BUG, EPIC, FEATURE, STORY, TASK
from plane.db.models import (
    CustomerRequirementIssue,
    Issue,
    IssueRelation,
    IssueType,
    PageEntityRelation,
    RequirementIssue,
    IssueAssignee,
    ReleaseIssue,
    CycleIssue,
    ModuleIssue,
)
from plane.utils.issue_search import search_issues
from plane.utils.project_stage import load_tree
from plane.utils.work_item_picker import build_picker_rows, order_picker_issues
from plane.utils.visibility import visible_projects_q


class IssueSearchEndpoint(BaseAPIView):
    # 父子候选按类型系统标识（seed_data/issue_scheme.py）取，不按名字：
    # 改名不影响，「缺陷(软件)」也能被认成缺陷。自建类型（无标识）走默认，也不会出现在候选里。
    TYPE_CHILDREN_MAP = {
        EPIC: [FEATURE],
        FEATURE: [STORY],
        STORY: [BUG, TASK],
    }

    TYPE_CHILDREN_DEFAULT = [BUG, TASK]

    TYPE_PARENTS_MAP = {
        EPIC: [],
        FEATURE: [EPIC],
        STORY: [FEATURE],
    }

    TYPE_PARENTS_DEFAULT = [BUG, TASK, STORY]

    def filter_issues_by_project(self, project_id: int, issues: QuerySet) -> QuerySet:
        """
        Filter issues by project
        """

        issues = issues.filter(project_id=project_id)

        return issues

    def search_issues_by_query(self, query: str, issues: QuerySet) -> QuerySet:
        """
        Search issues by query
        """

        issues = search_issues(query, issues)

        return issues

    def search_issues_and_excluding_parent(self, issues: QuerySet, issue_id: str) -> QuerySet:
        """
        Search issues and epics by query excluding the parent
        """

        issue = Issue.issue_objects.filter(pk=issue_id).first()
        if issue:
            issues = issues.filter(~Q(pk=issue_id), ~Q(pk=issue.parent_id), ~Q(parent_id=issue_id))
        return issues

    def filter_issues_excluding_related_issues(self, issue_id: str, issues: QuerySet) -> QuerySet:
        """
        Filter issues excluding related issues
        """

        issue = Issue.issue_objects.filter(pk=issue_id).first()
        related_issue_ids = (
            IssueRelation.objects.filter(Q(related_issue=issue) | Q(issue=issue))
            .values_list("issue_id", "related_issue_id")
            .distinct()
        )

        related_issue_ids = [item for sublist in related_issue_ids for item in sublist]
        related_issue_ids.append(issue_id)

        if issue:
            issues = issues.exclude(pk__in=related_issue_ids)

        return issues

    def filter_root_issues_only(self, issue_id: str, issues: QuerySet) -> QuerySet:
        """
        Filter root issues only
        """
        issue = Issue.issue_objects.filter(pk=issue_id).first()
        if issue:
            issues = issues.filter(~Q(pk=issue_id), parent__isnull=True)
        if issue.parent:
            issues = issues.filter(~Q(pk=issue.parent_id))
        return issues

    def exclude_issues_in_cycles(self, issues: QuerySet) -> QuerySet:
        """
        Exclude issues in cycles
        """
        issues = issues.exclude(
            Q(issue_cycle__isnull=False) & Q(issue_cycle__deleted_at__isnull=True))

        return issues

    def exclude_issues_in_cycle(self, issues: QuerySet, cycle_id: str) -> QuerySet:
        """
        只排除已在**这个**迭代里的（打开「包含已在其他迭代中的」时用）。

        用 id__in 子查询而不是 exclude(Q(a__x) & Q(a__y))：后者会编成两个独立的 EXISTS，
        「曾从本迭代移除、现挂别的迭代」的工作项会被误排除。CycleIssue.objects 只看 live 行。
        """
        return issues.exclude(
            id__in=CycleIssue.objects.filter(cycle_id=cycle_id).order_by().values_list("issue_id", flat=True)
        )

    def exclude_issues_in_release(self, issues: QuerySet, release_id: str) -> QuerySet:
        """
        只排除已在**这个**发布里的（发布与工作项多对多，用 id__in 避免两个 NOT EXISTS 落在不同关联行上）
        """
        return issues.exclude(
            id__in=ReleaseIssue.objects.filter(release_id=release_id).order_by().values_list("issue_id", flat=True)
        )

    def exclude_issues_in_releases(self, issues: QuerySet) -> QuerySet:
        """
        Exclude issues already linked to releases
        """
        issues = issues.exclude(
            Q(issue_release__isnull=False) & Q(issue_release__deleted_at__isnull=True))

        return issues

    def exclude_issues_linked_to_requirement(self, issues: QuerySet, requirement_id: str) -> QuerySet:
        """
        排除已挂**这条**需求的工作项（需求 ↔ 工作项是多对多，挂过别的需求不算）。

        用 id__in 子查询而不是 exclude(Q(a__x) & Q(a__y))：后者会被编成两个独立的
        NOT EXISTS，条件不落在同一行关联行上，多对多 + 软删下会把「曾挂本需求已解除、
        现挂别的需求」的工作项错误排除。RequirementIssue.objects 是软删 manager，只看 live 行。
        """
        issues = issues.exclude(
            id__in=RequirementIssue.objects.filter(requirement_id=requirement_id)
            .order_by()
            .values_list("issue_id", flat=True)
        )

        return issues

    def exclude_issues_linked_to_customer_requirement(self, issues: QuerySet, customer_requirement_id: str) -> QuerySet:
        """排除已挂这条客户需求的工作项（多对多，写法同 exclude_issues_linked_to_requirement）。"""
        return issues.exclude(
            id__in=CustomerRequirementIssue.objects.filter(customer_requirement_id=customer_requirement_id)
            .order_by()
            .values_list("issue_id", flat=True)
        )

    def exclude_issues_linked_to_page(self, issues: QuerySet, page_id: str) -> QuerySet:
        """排除已关联到该文档的工作项。"""
        return issues.exclude(
            id__in=PageEntityRelation.objects.filter(
                page_id=page_id,
                entity_type=PageEntityRelation.EntityType.ISSUE,
            )
            .order_by()
            .values_list("entity_id", flat=True)
        )

    def exclude_issues_in_module(self, issues: QuerySet, module: str) -> QuerySet:
        """
        Exclude issues in a module

        同 exclude_issues_in_cycle：子查询只取 live 的 ModuleIssue，避免「曾从本模块移除、
        现挂别的模块」被两个独立 EXISTS 误排除。
        """
        issues = issues.exclude(
            id__in=ModuleIssue.objects.filter(module_id=module).order_by().values_list("issue_id", flat=True)
        )
        return issues

    def filter_issues_addable_to_stage(
        self, issues: QuerySet, project_id: str, stage_id: Optional[str], include_other: bool
    ) -> QuerySet:
        """
        阶段详情页「添加已有工作项」的候选。

        默认只列没挂阶段的；打开「包含已在其他阶段中的」后也列挂在别的阶段上的（加进来即从原阶段移走）。
        本阶段及其子阶段下的工作项已经在该页列表里，始终不出现。
        """
        if not include_other or not stage_id:
            return issues.filter(stage_id__isnull=True)
        try:
            root_id = uuid.UUID(str(stage_id))
        except ValueError:
            return issues.filter(stage_id__isnull=True)
        return issues.exclude(stage_id__in=load_tree(project_id).subtree_ids(root_id))

    def filter_issues_without_target_date(self, issues: QuerySet) -> QuerySet:
        """
        Filter issues without a target date
        """
        issues = issues.filter(target_date__isnull=True)
        return issues

    def get_child_optional_types(self, system_key: Optional[str]) -> list:
        return self.TYPE_CHILDREN_MAP.get(system_key, self.TYPE_CHILDREN_DEFAULT)

    def get_parent_optional_types(self, system_key: Optional[str]) -> list:
        return self.TYPE_PARENTS_MAP.get(system_key, self.TYPE_PARENTS_DEFAULT)

    def filter_issues_by_id(self, issues: QuerySet, issue_id: str, type_filter: str) -> QuerySet:
        issue = Issue.issue_objects.filter(pk=issue_id).first()
        method = self.get_child_optional_types if type_filter == 'child' else self.get_parent_optional_types
        return issues.filter(type__system_key__in=method(system_key=issue.type.system_key))

    def filter_issues_by_type(
        self,
        issues: QuerySet,
        issue_type_id: str,
        project_id: str,
        type_filter: str = 'parent',
    ) -> QuerySet:
        issue_type = IssueType.objects.get(pk=issue_type_id, scheme__projects=project_id)
        method = self.get_child_optional_types if type_filter == 'child' else self.get_parent_optional_types
        return issues.filter(type__system_key__in=method(system_key=issue_type.system_key))

    def parse_int_query_param(
        self,
        value: Union[str, int, None],
        default: int,
        *,
        minimum: Optional[int] = None,
        maximum: Optional[int] = None,
    ) -> int:
        try:
            parsed = int(value)
        except (TypeError, ValueError):
            parsed = default

        if minimum is not None:
            parsed = max(minimum, parsed)
        if maximum is not None:
            parsed = min(maximum, parsed)

        return parsed

    def parse_csv_query_param(self, value: Optional[str]) -> list:
        return [item.strip() for item in (value or "").split(",") if item.strip()]

    def get(self, request, slug, project_id):
        query = request.query_params.get("search", False)
        workspace_search = request.query_params.get("workspace_search", "false")
        parent = request.query_params.get("parent", "false")
        issue_relation = request.query_params.get("issue_relation", "false")
        cycle = request.query_params.get("cycle", "false")
        release = request.query_params.get("release", "false")
        exclude_requirement_id = request.query_params.get("exclude_requirement_id")
        exclude_customer_requirement_id = request.query_params.get("exclude_customer_requirement_id")
        exclude_page_id = request.query_params.get("exclude_page_id")
        module = request.query_params.get("module", False)
        sub_issue = request.query_params.get("sub_issue", "false")
        target_date = request.query_params.get("target_date", True)
        issue_id = request.query_params.get("issue_id", False)
        type_name = request.query_params.get("type_name", False)
        type_filter = request.query_params.get("type_filter", False)
        issue_type_id = request.query_params.get("issue_type_id", False)
        my_work_items = request.query_params.get("my_work_items", "false")
        type_ids = request.query_params.get("type_ids", "")
        # 「添加工作项」表格弹窗用的参数
        paginated = request.query_params.get("paginated", "false")
        # 工时「选择任务」：分页模式下顺带各类型条数（不含 type_ids 筛选，其余条件照算）
        with_type_counts = paginated == "true" and request.query_params.get("with_type_counts") == "true"
        cycle_id = request.query_params.get("cycle_id")
        include_other_cycles = request.query_params.get("include_other_cycles", "false")
        release_id = request.query_params.get("release_id")
        include_other_releases = request.query_params.get("include_other_releases", "false")
        stage = request.query_params.get("stage", "false")
        stage_id = request.query_params.get("stage_id")
        include_other_stages = request.query_params.get("include_other_stages", "false")
        state_groups = self.parse_csv_query_param(request.query_params.get("state_groups"))
        priorities = self.parse_csv_query_param(request.query_params.get("priorities"))
        assignee_ids = self.parse_csv_query_param(request.query_params.get("assignee_ids"))
        order_by = request.query_params.get("order_by", "created_at")
        order = request.query_params.get("order", "desc")
        limit = self.parse_int_query_param(request.query_params.get("limit"), 100, minimum=1, maximum=1000)
        offset = self.parse_int_query_param(request.query_params.get("offset"), 0, minimum=0)

        issues = Issue.issue_objects.filter(
            visible_projects_q(self.request.user, slug, "project"),
            workspace__slug=slug,
            project__archived_at__isnull=True,
        )

        if workspace_search == "false":
            issues = self.filter_issues_by_project(project_id, issues)

        if query:
            issues = self.search_issues_by_query(query, issues)

        if parent == "true" and issue_id:
            issues = self.search_issues_and_excluding_parent(issues, issue_id)
            issues = self.filter_issues_by_id(issues, issue_id, type_filter='parent')

        if issue_relation == "true" and issue_id:
            issues = self.filter_issues_excluding_related_issues(issue_id, issues)

        if sub_issue == "true" and issue_id:
            issues = self.filter_root_issues_only(issue_id, issues)
            issues = self.filter_issues_by_id(issues, issue_id, type_filter='child')

        if issue_type_id:
            issues = self.filter_issues_by_type(issues, issue_type_id, project_id)

        parsed_type_ids = self.parse_csv_query_param(type_ids)
        if parsed_type_ids and not with_type_counts:
            issues = issues.filter(type_id__in=parsed_type_ids)

        if my_work_items == "true":
            issues = issues.filter(Q(created_by=self.request.user) | Q(assignees=self.request.user)).distinct()

        if state_groups:
            issues = issues.filter(state__group__in=state_groups)

        if priorities:
            issues = issues.filter(priority__in=priorities)

        if assignee_ids:
            issues = issues.filter(
                id__in=IssueAssignee.objects.filter(assignee_id__in=assignee_ids).order_by().values_list(
                    "issue_id", flat=True
                )
            )

        if cycle == "true":
            if include_other_cycles == "true" and cycle_id:
                issues = self.exclude_issues_in_cycle(issues, cycle_id)
            else:
                issues = self.exclude_issues_in_cycles(issues)

        if release == "true":
            if include_other_releases == "true" and release_id:
                issues = self.exclude_issues_in_release(issues, release_id)
            else:
                issues = self.exclude_issues_in_releases(issues)

        if stage == "true":
            issues = self.filter_issues_addable_to_stage(
                issues, project_id, stage_id, include_other_stages == "true"
            )

        if exclude_requirement_id:
            issues = self.exclude_issues_linked_to_requirement(issues, exclude_requirement_id)

        if exclude_customer_requirement_id:
            issues = self.exclude_issues_linked_to_customer_requirement(issues, exclude_customer_requirement_id)

        if exclude_page_id:
            issues = self.exclude_issues_linked_to_page(issues, exclude_page_id)

        if module:
            issues = self.exclude_issues_in_module(issues, module)

        if target_date == "none":
            issues = self.filter_issues_without_target_date(issues)

        if type_name and type_filter:
            issues = self.filter_issues_by_id(issues, type_name, type_filter)

        if paginated == "true":
            payload = {}
            if with_type_counts:
                payload["type_counts"] = {
                    str(row["type_id"]): row["count"]
                    for row in issues.order_by().values("type_id").annotate(count=Count("id", distinct=True))
                    if row["type_id"]
                }
                if parsed_type_ids:
                    issues = issues.filter(type_id__in=parsed_type_ids)
            issues = order_picker_issues(issues, order_by, order)
            page_ids = list(issues.values_list("id", flat=True)[offset : offset + limit])
            return Response(
                {"results": build_picker_rows(page_ids), "total_count": issues.count(), **payload},
                status=status.HTTP_200_OK,
            )

        issues = issues.order_by("-created_at")

        return Response(
            issues.values(
                "name",
                "id",
                "start_date",
                "sequence_id",
                "project__name",
                "project__identifier",
                "project_id",
                "workspace__slug",
                "state__name",
                "state__group",
                "state__color",
                'type_id'
            )[offset:offset + limit],
            status=status.HTTP_200_OK,
        )
