# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Python imports
import re

# Django imports
from django.db import models
from django.db.models import (
    Q,
    OuterRef,
    Subquery,
    Value,
    UUIDField,
    CharField,
    When,
    Case,
)
from django.contrib.postgres.aggregates import ArrayAgg
from django.contrib.postgres.fields import ArrayField
from django.db.models.functions import Coalesce, Concat
from django.utils import timezone

# Third party imports
from rest_framework import status
from rest_framework.response import Response

# Module imports
from plane.app.views.base import BaseAPIView
from plane.utils.pinyin_search import match_user_ids_by_pinyin, parse_search_terms
from plane.db.models import (
    CustomerRequirement,
    Workspace,
    Project,
    Issue,
    Cycle,
    Module,
    Page,
    IssueView,
    ProjectMember,
    ProjectPage,
    Release,
    Requirement,
    RequirementProject,
    WorkspaceMember,
)
from plane.db.models.release import ReleaseStatus
from plane.utils.requirement_scope import converted_display_id, origin_identifier_map
from plane.utils.visibility import visible_project_scope, visible_projects_q


def _visible_pages_q(user, slug):
    """页面挂在多个项目上（M2M ``projects``），visible_projects_q 只认到项目的 FK 字段名，这里按 id 集合拼。"""
    scope = visible_project_scope(user, slug)
    return Q() if scope.all else Q(projects__in=list(scope.ids))


class GlobalSearchEndpoint(BaseAPIView):
    """Endpoint to search across multiple fields in the workspace and
    also show related workspace if found
    """

    def filter_workspaces(self, query, _slug, _project_id, _workspace_search):
        fields = ["name"]
        q = Q()
        if query:
            for field in fields:
                q |= Q(**{f"{field}__icontains": query})
        return (
            Workspace.objects.filter(q, workspace_member__member=self.request.user)
            .order_by("-created_at")
            .distinct()
            .values("name", "id", "slug")
        )

    def filter_projects(self, query, slug, _project_id, _workspace_search):
        fields = ["name", "identifier", "rd_project_no"]
        q = Q()
        if query:
            for field in fields:
                q |= Q(**{f"{field}__icontains": query})
        return (
            Project.objects.filter(
                q,
                visible_projects_q(self.request.user, slug, None),
                archived_at__isnull=True,
                workspace__slug=slug,
            )
            .order_by("-created_at")
            .distinct()
            .values("name", "id", "identifier", "rd_project_no", "workspace__slug")
        )

    def filter_issues(self, query, slug, project_id, workspace_search):
        fields = ["name", "sequence_id", "project__identifier"]
        q = Q()
        if query:
            for field in fields:
                if field == "sequence_id":
                    # Match whole integers only (exclude decimal numbers)
                    sequences = re.findall(r"\b\d+\b", query)
                    for sequence_id in sequences:
                        q |= Q(**{"sequence_id": sequence_id})
                else:
                    q |= Q(**{f"{field}__icontains": query})

        issues = Issue.issue_objects.filter(
            q,
            visible_projects_q(self.request.user, slug, "project"),
            project__archived_at__isnull=True,
            workspace__slug=slug,
        )

        if workspace_search == "false" and project_id:
            issues = issues.filter(project_id=project_id)

        return issues.distinct().values(
            "name",
            "id",
            "sequence_id",
            "project__identifier",
            "project_id",
            "workspace__slug",
        )[:100]

    def filter_cycles(self, query, slug, project_id, workspace_search):
        fields = ["name"]
        q = Q()
        if query:
            for field in fields:
                q |= Q(**{f"{field}__icontains": query})

        cycles = Cycle.objects.filter(
            q,
            visible_projects_q(self.request.user, slug, "project"),
            project__archived_at__isnull=True,
            workspace__slug=slug,
        )

        if workspace_search == "false" and project_id:
            cycles = cycles.filter(project_id=project_id)

        return (
            cycles.order_by("-created_at")
            .distinct()
            .values("name", "id", "project_id", "project__identifier", "workspace__slug")
        )

    def filter_modules(self, query, slug, project_id, workspace_search):
        fields = ["name"]
        q = Q()
        if query:
            for field in fields:
                q |= Q(**{f"{field}__icontains": query})

        modules = Module.objects.filter(
            q,
            visible_projects_q(self.request.user, slug, "project"),
            project__archived_at__isnull=True,
            workspace__slug=slug,
        )

        if workspace_search == "false" and project_id:
            modules = modules.filter(project_id=project_id)

        return (
            modules.order_by("-created_at")
            .distinct()
            .values("name", "id", "project_id", "project__identifier", "workspace__slug")
        )

    def filter_pages(self, query, slug, project_id, workspace_search):
        from plane.app.permissions.base import bulk_project_permission_keys
        from plane.app.permissions.keys import PermissionKey

        fields = ["name", "description_stripped"]
        q = Q()
        if query:
            for field in fields:
                q |= Q(**{f"{field}__icontains": query})

        workspace = Workspace.objects.filter(slug=slug).first()
        if not workspace:
            return Page.objects.none()

        candidate_projects = Project.objects.filter(
            workspace=workspace,
            archived_at__isnull=True,
            page_view=True,
        ).exclude(dev_mode__features__page_view=False)
        if workspace_search == "false" and project_id:
            candidate_projects = candidate_projects.filter(id=project_id)

        candidate_project_ids = [str(pid) for pid in candidate_projects.values_list("id", flat=True)]
        if not candidate_project_ids:
            return Page.objects.none()

        perm_map = bulk_project_permission_keys(
            self.request.user,
            workspace,
            candidate_project_ids,
            [PermissionKey.PROJECT_PAGE_VIEW.value],
        )
        allowed_project_ids = [
            pid for pid, keys in perm_map.items() if PermissionKey.PROJECT_PAGE_VIEW.value in keys
        ]
        if not allowed_project_ids:
            return Page.objects.none()

        pages = (
            Page.objects.filter(
                q,
                Q(owned_by=self.request.user) | Q(access=Page.PUBLIC_ACCESS),
                _visible_pages_q(self.request.user, slug),
                project_pages__project_id__in=allowed_project_ids,
                project_pages__deleted_at__isnull=True,
                archived_at__isnull=True,
                is_folder=False,
                workspace__slug=slug,
            )
            .annotate(
                project_ids=Coalesce(
                    ArrayAgg("projects__id", distinct=True, filter=~Q(projects__id__isnull=True)),
                    Value([], output_field=ArrayField(UUIDField())),
                )
            )
            .annotate(
                project_identifiers=Coalesce(
                    ArrayAgg(
                        "projects__identifier",
                        distinct=True,
                        filter=~Q(projects__id__isnull=True),
                    ),
                    Value([], output_field=ArrayField(CharField())),
                )
            )
        )

        return (
            pages.order_by("-created_at")
            .distinct()
            .values("name", "id", "project_ids", "project_identifiers", "workspace__slug")
        )

    def filter_views(self, query, slug, project_id, workspace_search):
        fields = ["name"]
        q = Q()
        if query:
            for field in fields:
                q |= Q(**{f"{field}__icontains": query})

        # 搜索结果跳的是 /views/<id> 详情页，只有工作项视图有那一页；缺陷 / 需求页的视图不进搜索
        issue_views = IssueView.objects.filter(
            q,
            visible_projects_q(self.request.user, slug, "project"),
            scope="issues",
            project__archived_at__isnull=True,
            workspace__slug=slug,
        )

        if workspace_search == "false" and project_id:
            issue_views = issue_views.filter(project_id=project_id)

        return (
            issue_views.order_by("-created_at")
            .distinct()
            .values("name", "id", "project_id", "project__identifier", "workspace__slug")
        )

    def filter_intakes(self, query, slug, project_id, workspace_search):
        fields = ["name", "sequence_id", "project__identifier"]
        q = Q()
        if query:
            for field in fields:
                if field == "sequence_id":
                    # Match whole integers only (exclude decimal numbers)
                    sequences = re.findall(r"\b\d+\b", query)
                    for sequence_id in sequences:
                        q |= Q(**{"sequence_id": sequence_id})
                else:
                    q |= Q(**{f"{field}__icontains": query})

        issues = Issue.objects.filter(
            q,
            visible_projects_q(self.request.user, slug, "project"),
            project__archived_at__isnull=True,
            workspace__slug=slug,
        ).filter(models.Q(issue_intake__status=0) | models.Q(issue_intake__status=-2))

        if workspace_search == "false" and project_id:
            issues = issues.filter(project_id=project_id)

        return (
            issues.order_by("-created_at")
            .distinct()
            .values(
                "name",
                "id",
                "sequence_id",
                "project__identifier",
                "project_id",
                "workspace__slug",
            )[:100]
        )

    def get(self, request, slug):
        query = request.query_params.get("search", False)
        entities_param = request.query_params.get("entities")
        workspace_search = request.query_params.get("workspace_search", "false")
        project_id = request.query_params.get("project_id", False)

        MODELS_MAPPER = {
            "workspace": self.filter_workspaces,
            "project": self.filter_projects,
            "issue": self.filter_issues,
            "cycle": self.filter_cycles,
            "module": self.filter_modules,
            "issue_view": self.filter_views,
            "page": self.filter_pages,
            "intake": self.filter_intakes,
        }

        # Determine which entities to search
        if entities_param:
            requested_entities = [e.strip() for e in entities_param.split(",") if e.strip()]
            requested_entities = [e for e in requested_entities if e in MODELS_MAPPER]
        else:
            requested_entities = list(MODELS_MAPPER.keys())

        results = {}

        for entity in requested_entities:
            func = MODELS_MAPPER.get(entity)
            if func:
                results[entity] = func(query or None, slug, project_id, workspace_search)

        return Response({"results": results}, status=status.HTTP_200_OK)


class SearchEndpoint(BaseAPIView):
    def get(self, request, slug):
        query = request.query_params.get("query", False)
        query_types = request.query_params.get("query_type", "user_mention").split(",")
        query_types = [qt.strip() for qt in query_types]
        count = int(request.query_params.get("count", 5))
        project_id = request.query_params.get("project_id", None)

        response_data = {}

        if project_id:
            from plane.app.permissions.base import DEFECT_CATEGORY_NAME, resolve_project_grant
            from plane.app.permissions.keys import PermissionKey
            from plane.utils.page_tree import is_project_id_page_enabled

            project_grant = resolve_project_grant(self.request.user, slug, str(project_id))

            for query_type in query_types:
                if query_type == "user_mention":
                    if not project_grant.is_member:
                        response_data["user_mention"] = []
                        continue

                    fields = [
                        "member__first_name",
                        "member__last_name",
                        "member__display_name",
                    ]
                    base_members = ProjectMember.objects.filter(
                        is_active=True,
                        workspace__slug=slug,
                        member__is_bot=False,
                        project_id=project_id,
                    )
                    q = Q()

                    if query:
                        for field in fields:
                            q |= Q(**{f"{field}__icontains": query})
                        pinyin_ids = match_user_ids_by_pinyin(
                            base_members.values_list("member_id", "member__display_name"),
                            parse_search_terms(query),
                        )
                        if pinyin_ids:
                            q |= Q(member_id__in=pinyin_ids)

                    users = (
                        base_members.filter(q)
                        .annotate(
                            member__avatar_url=Case(
                                When(
                                    member__avatar_asset__isnull=False,
                                    then=Concat(
                                        Value("/api/assets/v2/static/"),
                                        "member__avatar_asset",
                                        Value("/"),
                                    ),
                                ),
                                When(
                                    member__avatar_asset__isnull=True,
                                    then="member__avatar",
                                ),
                                default=Value(None),
                                output_field=CharField(),
                            )
                        )
                        .order_by("-created_at")
                    )

                    users = users.distinct().values(
                        "member__avatar_url",
                        "member__display_name",
                        "member__id",
                    )

                    response_data["user_mention"] = list(users[:count])

                elif query_type == "project":
                    fields = ["name", "identifier", "rd_project_no"]
                    q = Q()

                    if query:
                        for field in fields:
                            q |= Q(**{f"{field}__icontains": query})
                    projects = (
                        Project.objects.filter(
                            q,
                            visible_projects_q(self.request.user, slug, None),
                            workspace__slug=slug,
                        )
                        .order_by("-created_at")
                        .distinct()
                        .values("name", "id", "identifier", "rd_project_no", "logo_props", "workspace__slug")[:count]
                    )
                    response_data["project"] = list(projects)

                elif query_type == "issue":
                    can_view_issue = project_grant.is_member and (
                        project_grant.passthrough
                        or PermissionKey.PROJECT_ISSUE_VIEW.value in project_grant.keys
                    )
                    can_view_defect = project_grant.is_member and (
                        project_grant.passthrough
                        or PermissionKey.PROJECT_DEFECT_VIEW.value in project_grant.keys
                    )
                    if not can_view_issue and not can_view_defect:
                        response_data["issue"] = []
                        continue

                    fields = ["name", "sequence_id", "project__identifier"]
                    q = Q()

                    if query:
                        for field in fields:
                            if field == "sequence_id":
                                sequences = re.findall(r"\b\d+\b", query)
                                for sequence_id in sequences:
                                    seq_val = int(sequence_id)
                                    if 1 <= seq_val <= 2147483647:
                                        q |= Q(sequence_id=seq_val)
                            else:
                                q |= Q(**{f"{field}__icontains": query})

                    issue_qs = Issue.issue_objects.filter(
                        q,
                        visible_projects_q(self.request.user, slug, "project"),
                        workspace__slug=slug,
                        project_id=project_id,
                    )
                    if can_view_issue and not can_view_defect:
                        issue_qs = issue_qs.exclude(type__category__name=DEFECT_CATEGORY_NAME)
                    elif can_view_defect and not can_view_issue:
                        issue_qs = issue_qs.filter(type__category__name=DEFECT_CATEGORY_NAME)

                    response_data["issue"] = list(
                        issue_qs.order_by("-created_at")
                        .distinct()
                        .values(
                            "name",
                            "id",
                            "sequence_id",
                            "project__identifier",
                            "project_id",
                            "priority",
                            "state_id",
                            "state__name",
                            "state__color",
                            "state__group",
                            "type_id",
                            "type__name",
                        )[:count]
                    )

                elif query_type == "requirement":
                    can_view_req = project_grant.is_member and (
                        project_grant.passthrough
                        or PermissionKey.PROJECT_REQUIREMENT_VIEW.value in project_grant.keys
                    )
                    if not can_view_req:
                        response_data["requirement"] = []
                        continue

                    linked_req_ids = RequirementProject.objects.filter(
                        workspace__slug=slug,
                        project_id=project_id,
                    ).values_list("requirement_id", flat=True)
                    q = Q()
                    if query:
                        q |= Q(title__icontains=query) | Q(product__identifier__icontains=query) | Q(code__icontains=query)
                        for seq in re.findall(r"\b\d+\b", query):
                            seq_val = int(seq)
                            if 1 <= seq_val <= 2147483647:
                                q |= Q(sequence_id=seq_val) | Q(origin_sequence_id=seq_val)

                    req_rows = list(
                        Requirement.objects.filter(
                            q,
                            id__in=linked_req_ids,
                        )
                        .select_related("product", "assignee", "requirement_type")
                        .order_by("-updated_at")[:count]
                    )
                    origin_ids = origin_identifier_map(req_rows)
                    req_results = []
                    for req in req_rows:
                        conv = converted_display_id(req, origin_ids)
                        if conv:
                            display_id = conv
                        elif req.product_id and req.product:
                            display_id = f"{req.product.identifier}-{req.sequence_id}"
                        else:
                            display_id = req.code or str(req.sequence_id)
                        req_results.append(
                            {
                                "id": req.id,
                                "title": req.title or "",
                                "display_id": display_id,
                                "status": req.status,
                                "priority": req.priority,
                                "product_id": req.product_id,
                                "project_id": project_id,
                                "type_name": req.requirement_type.name if req.requirement_type else "研发需求",
                                "assignee_name": (
                                    req.assignee.display_name
                                    or f"{req.assignee.first_name or ''} {req.assignee.last_name or ''}".strip()
                                )
                                if req.assignee
                                else "",
                            }
                        )
                    response_data["requirement"] = req_results

                elif query_type == "customer_requirement":
                    can_view_cr = project_grant.is_member and (
                        project_grant.passthrough
                        or PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_VIEW.value in project_grant.keys
                    )
                    if not can_view_cr:
                        response_data["customer_requirement"] = []
                        continue

                    from plane.utils.requirement import requirement_display_id

                    q = Q()
                    if query:
                        q |= Q(title__icontains=query)
                        tail = query.strip().rsplit("-", 1)[-1]
                        if tail.isdigit():
                            q |= Q(sequence_id=int(tail))

                    cr_rows = list(
                        Requirement.objects.filter(
                            q,
                            workspace__slug=slug,
                            project_id=project_id,
                        )
                        .select_related("project", "assignee")
                        .order_by("-updated_at")[:count]
                    )
                    response_data["customer_requirement"] = [
                        {
                            "id": cr.id,
                            "code": requirement_display_id(cr) or "",
                            "title": cr.title or "",
                            "status": cr.status,
                            "project_id": cr.project_id,
                            "owner_name": (
                                cr.assignee.display_name
                                or f"{cr.assignee.first_name or ''} {cr.assignee.last_name or ''}".strip()
                            )
                            if cr.assignee
                            else "",
                        }
                        for cr in cr_rows
                    ]

                elif query_type == "cycle":
                    can_view_cycle = project_grant.is_member and (
                        project_grant.passthrough
                        or PermissionKey.PROJECT_CYCLE_VIEW.value in project_grant.keys
                    )
                    if not can_view_cycle:
                        response_data["cycle"] = []
                        continue

                    fields = ["name"]
                    q = Q()

                    if query:
                        for field in fields:
                            q |= Q(**{f"{field}__icontains": query})

                    cycles = (
                        Cycle.objects.filter(
                            q,
                            visible_projects_q(self.request.user, slug, "project"),
                            workspace__slug=slug,
                            project_id=project_id,
                            archived_at__isnull=True,
                        )
                        .order_by("-created_at")
                        .distinct()
                        .values(
                            "name",
                            "id",
                            "project_id",
                            "project__identifier",
                            "status",
                            "workspace__slug",
                            "owned_by__display_name",
                        )[:count]
                    )
                    response_data["cycle"] = list(cycles)

                elif query_type == "release":
                    can_view_release = project_grant.is_member and (
                        project_grant.passthrough
                        or PermissionKey.PROJECT_RELEASE_VIEW.value in project_grant.keys
                    )
                    if not can_view_release:
                        response_data["release"] = []
                        continue

                    q = Q()
                    if query:
                        q |= Q(name__icontains=query)

                    release_status_labels = dict(ReleaseStatus.choices)
                    release_rows = list(
                        Release.objects.filter(
                            q,
                            visible_projects_q(self.request.user, slug, "project"),
                            workspace__slug=slug,
                            project_id=project_id,
                            archived_at__isnull=True,
                        )
                        .select_related("lead")
                        .order_by("-created_at")[:count]
                    )
                    response_data["release"] = [
                        {
                            "id": rel.id,
                            "name": rel.name or "",
                            "project_id": rel.project_id,
                            "product_id": rel.product_id,
                            "status": rel.status,
                            "status_label": release_status_labels.get(rel.status, rel.status or ""),
                            "lead_name": (
                                rel.lead.display_name
                                or f"{rel.lead.first_name or ''} {rel.lead.last_name or ''}".strip()
                            )
                            if rel.lead
                            else "",
                        }
                        for rel in release_rows
                    ]

                elif query_type == "module":
                    fields = ["name"]
                    q = Q()

                    if query:
                        for field in fields:
                            q |= Q(**{f"{field}__icontains": query})

                    modules = (
                        Module.objects.filter(
                            q,
                            visible_projects_q(self.request.user, slug, "project"),
                            workspace__slug=slug,
                            project_id=project_id,
                        )
                        .order_by("-created_at")
                        .distinct()
                        .values(
                            "name",
                            "id",
                            "project_id",
                            "project__identifier",
                            "status",
                            "workspace__slug",
                        )[:count]
                    )
                    response_data["module"] = list(modules)

                elif query_type == "page":
                    if (
                        not is_project_id_page_enabled(slug, project_id)
                        or not (project_grant.passthrough or PermissionKey.PROJECT_PAGE_VIEW.value in project_grant.keys)
                    ):
                        response_data["page"] = []
                        continue

                    fields = ["name"]
                    q = Q()

                    if query:
                        for field in fields:
                            q |= Q(**{f"{field}__icontains": query})

                    pages = (
                        Page.objects.filter(
                            q,
                            Q(owned_by=self.request.user) | Q(access=Page.PUBLIC_ACCESS),
                            _visible_pages_q(self.request.user, slug),
                            project_pages__project_id=project_id,
                            project_pages__deleted_at__isnull=True,
                            archived_at__isnull=True,
                            is_folder=False,
                            workspace__slug=slug,
                        )
                        .order_by("-created_at")
                        .distinct()
                        .values(
                            "name",
                            "id",
                            "logo_props",
                            "projects__id",
                            "workspace__slug",
                        )[:count]
                    )
                    response_data["page"] = list(pages)
            return Response(response_data, status=status.HTTP_200_OK)

        else:
            for query_type in query_types:
                if query_type == "user_mention":
                    fields = [
                        "member__first_name",
                        "member__last_name",
                        "member__display_name",
                    ]
                    base_members = WorkspaceMember.objects.filter(
                        is_active=True,
                        workspace__slug=slug,
                        member__is_bot=False,
                    )
                    q = Q()

                    if query:
                        for field in fields:
                            q |= Q(**{f"{field}__icontains": query})
                        pinyin_ids = match_user_ids_by_pinyin(
                            base_members.values_list("member_id", "member__display_name"),
                            parse_search_terms(query),
                        )
                        if pinyin_ids:
                            q |= Q(member_id__in=pinyin_ids)
                    users = (
                        base_members.filter(q)
                        .annotate(
                            member__avatar_url=Case(
                                When(
                                    member__avatar_asset__isnull=False,
                                    then=Concat(
                                        Value("/api/assets/v2/static/"),
                                        "member__avatar_asset",
                                        Value("/"),
                                    ),
                                ),
                                When(
                                    member__avatar_asset__isnull=True,
                                    then="member__avatar",
                                ),
                                default=Value(None),
                                output_field=models.CharField(),
                            )
                        )
                        .order_by("-created_at")
                        .values("member__avatar_url", "member__display_name", "member__id")[:count]
                    )
                    response_data["user_mention"] = list(users)

                elif query_type == "project":
                    fields = ["name", "identifier", "rd_project_no"]
                    q = Q()

                    if query:
                        for field in fields:
                            q |= Q(**{f"{field}__icontains": query})
                    projects = (
                        Project.objects.filter(
                            q,
                            visible_projects_q(self.request.user, slug, None),
                            workspace__slug=slug,
                        )
                        .order_by("-created_at")
                        .distinct()
                        .values("name", "id", "identifier", "rd_project_no", "logo_props", "workspace__slug")[:count]
                    )
                    response_data["project"] = list(projects)

                elif query_type == "issue":
                    fields = ["name", "sequence_id", "project__identifier"]
                    q = Q()

                    if query:
                        for field in fields:
                            if field == "sequence_id":
                                sequences = re.findall(r"\b\d+\b", query)
                                for sequence_id in sequences:
                                    q |= Q(**{"sequence_id": sequence_id})
                            else:
                                q |= Q(**{f"{field}__icontains": query})

                    issues = (
                        Issue.issue_objects.filter(
                            q,
                            visible_projects_q(self.request.user, slug, "project"),
                            workspace__slug=slug,
                        )
                        .order_by("-created_at")
                        .distinct()
                        .values(
                            "name",
                            "id",
                            "sequence_id",
                            "project__identifier",
                            "project_id",
                            "priority",
                            "state_id",
                            "type_id",
                        )[:count]
                    )
                    response_data["issue"] = list(issues)

                elif query_type == "cycle":
                    fields = ["name"]
                    q = Q()

                    if query:
                        for field in fields:
                            q |= Q(**{f"{field}__icontains": query})

                    cycles = (
                        Cycle.objects.filter(
                            q,
                            visible_projects_q(self.request.user, slug, "project"),
                            workspace__slug=slug,
                            archived_at__isnull=True,
                        )
                        .order_by("-created_at")
                        .distinct()
                        .values(
                            "name",
                            "id",
                            "project_id",
                            "project__identifier",
                            "status",
                            "workspace__slug",
                        )[:count]
                    )
                    response_data["cycle"] = list(cycles)

                elif query_type == "release":
                    from plane.app.permissions.base import bulk_project_permission_keys
                    from plane.app.permissions.keys import PermissionKey

                    workspace = Workspace.objects.filter(slug=slug).first()
                    if not workspace:
                        response_data["release"] = []
                        continue

                    candidate_project_ids = [
                        str(pid)
                        for pid in Project.objects.filter(
                            visible_projects_q(self.request.user, slug, None),
                            workspace=workspace,
                            archived_at__isnull=True,
                        ).values_list("id", flat=True)
                    ]
                    if not candidate_project_ids:
                        response_data["release"] = []
                        continue

                    perm_map = bulk_project_permission_keys(
                        self.request.user,
                        workspace,
                        candidate_project_ids,
                        [PermissionKey.PROJECT_RELEASE_VIEW.value],
                    )
                    allowed_project_ids = [
                        pid for pid, keys in perm_map.items() if PermissionKey.PROJECT_RELEASE_VIEW.value in keys
                    ]
                    if not allowed_project_ids:
                        response_data["release"] = []
                        continue

                    q = Q()
                    if query:
                        q |= Q(name__icontains=query)

                    release_status_labels = dict(ReleaseStatus.choices)
                    release_rows = list(
                        Release.objects.filter(
                            q,
                            workspace=workspace,
                            project_id__in=allowed_project_ids,
                            archived_at__isnull=True,
                        )
                        .select_related("lead")
                        .order_by("-created_at")[:count]
                    )
                    response_data["release"] = [
                        {
                            "id": rel.id,
                            "name": rel.name or "",
                            "project_id": rel.project_id,
                            "product_id": rel.product_id,
                            "status": rel.status,
                            "status_label": release_status_labels.get(rel.status, rel.status or ""),
                            "lead_name": (
                                rel.lead.display_name
                                or f"{rel.lead.first_name or ''} {rel.lead.last_name or ''}".strip()
                            )
                            if rel.lead
                            else "",
                        }
                        for rel in release_rows
                    ]

                elif query_type == "module":
                    fields = ["name"]
                    q = Q()

                    if query:
                        for field in fields:
                            q |= Q(**{f"{field}__icontains": query})

                    modules = (
                        Module.objects.filter(
                            q,
                            visible_projects_q(self.request.user, slug, "project"),
                            workspace__slug=slug,
                        )
                        .order_by("-created_at")
                        .distinct()
                        .values(
                            "name",
                            "id",
                            "project_id",
                            "project__identifier",
                            "status",
                            "workspace__slug",
                        )[:count]
                    )
                    response_data["module"] = list(modules)

                elif query_type == "page":
                    fields = ["name"]
                    q = Q()

                    if query:
                        for field in fields:
                            q |= Q(**{f"{field}__icontains": query})

                    pages = (
                        Page.objects.filter(
                            q,
                            _visible_pages_q(self.request.user, slug),
                            workspace__slug=slug,
                            access=0,
                            is_global=True,
                        )
                        .order_by("-created_at")
                        .distinct()
                        .values(
                            "name",
                            "id",
                            "logo_props",
                            "projects__id",
                            "workspace__slug",
                        )[:count]
                    )
                    response_data["page"] = list(pages)
            return Response(response_data, status=status.HTTP_200_OK)
