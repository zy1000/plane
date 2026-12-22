"""客户需求（Requirement.project） ↔ 工作项 / 研发需求的关联接口。

三处入口用同一套规则（``utils/customer_requirement_link.py``）：
- 客户需求详情：``customer-requirements/<id>/issues/``、``customer-requirements/<id>/dev-requirements/``
- 工作项详情：``issues/<id>/customer-requirements/``
- 研发需求详情（项目侧；产品侧按需求进过的项目逐个调）：``requirements/<id>/customer-requirements/``

权限沿用客户需求那组 key：看 = ``project.customer_requirement.view``，加 / 解关联 = ``project.customer_requirement.edit``。
"""

from rest_framework import status
from rest_framework.response import Response

from plane.app.permissions import PermissionKey, allow_fine_permission
from plane.app.serializers.user import UserLiteSerializer
from plane.app.views.base import BaseViewSet
from plane.app.views.customer_requirement.base import EDIT, VIEW, error_response
from plane.app.views.requirement.container import BaseRequirementContainerViewSet
from plane.app.views.requirement.issue import lightweight_issue_rows
from plane.app.views.requirement.row_base import annotate_pending
from plane.db.models import (
    CustomerRequirementDevRequirement,
    CustomerRequirementIssue,
    Issue,
    Requirement,
)
from plane.utils.customer_requirement import CustomerRequirementError
from plane.utils.customer_requirement_link import (
    link_dev_requirements,
    link_issues,
    unlink_dev_requirement,
    unlink_issue,
)
from plane.utils.requirement import requirement_display_id


def _payload_ids(request, key):
    values = request.data.get(key)
    if not isinstance(values, list):
        return []
    return [str(value) for value in values if value]


def _missing(key):
    return Response({"error": f"{key} is required."}, status=status.HTTP_400_BAD_REQUEST)


def _link_not_found():
    return Response({"error": "Link not found."}, status=status.HTTP_404_NOT_FOUND)


def _linked_customer_requirement_rows(slug, project_id, queryset):
    rows = list(
        annotate_pending(
            queryset.filter(workspace__slug=slug, project_id=project_id).select_related(
                "project", "assignee", "module", "requirement_type"
            )
        ).order_by("-created_at")
    )
    results = []
    for row in rows:
        display_id = requirement_display_id(row) or ""
        assignee_detail = UserLiteSerializer(row.assignee).data if row.assignee_id else None
        results.append(
            {
                "id": str(row.id),
                "project_id": str(row.project_id),
                "code": display_id,
                "display_id": display_id,
                "title": row.title,
                "status": row.status,
                "approval_state": row.approval_state,
                "approved_version": row.approved_version,
                "review_status": row.approval_state,
                "priority": row.priority,
                "requirement_type_id": str(row.requirement_type_id),
                "requirement_type_name": (
                    row.requirement_type.name if row.requirement_type_id else ""
                ),
                "module_id": str(row.module_id) if row.module_id else None,
                "module_name": row.module.name if row.module_id and row.module else None,
                "assignee_id": str(row.assignee_id) if row.assignee_id else None,
                "assignee_detail": assignee_detail,
                # 兼容字段：工作项/研发需求关联行旧组件仍可能读取 owner_id / owner_detail
                "owner_id": str(row.assignee_id) if row.assignee_id else None,
                "owner_detail": assignee_detail,
                "created_at": row.created_at,
                "updated_at": row.updated_at,
            }
        )
    return results


class CustomerRequirementIssueViewSet(BaseViewSet):
    """客户需求 → 工作项（客户需求详情的「工作项」块）。"""

    model = CustomerRequirementIssue

    @allow_fine_permission(VIEW)
    def list(self, request, slug, project_id, requirement_id):
        rows = lightweight_issue_rows(
            Issue.objects.filter(
                workspace__slug=slug,
                project_id=project_id,
                customer_requirement_links__customer_requirement_id=requirement_id,
                customer_requirement_links__deleted_at__isnull=True,
            )
        )
        return Response(rows, status=status.HTTP_200_OK)

    @allow_fine_permission(EDIT)
    def create(self, request, slug, project_id, requirement_id):
        issue_ids = _payload_ids(request, "issues")
        if not issue_ids:
            return _missing("issues")
        try:
            link_issues(
                project_id=project_id,
                customer_requirement_ids=[requirement_id],
                issue_ids=issue_ids,
                actor=request.user,
            )
        except CustomerRequirementError as exc:
            return error_response(exc)
        return Response({"message": "success"}, status=status.HTTP_201_CREATED)

    @allow_fine_permission(EDIT)
    def destroy(self, request, slug, project_id, requirement_id, issue_id):
        try:
            found = unlink_issue(
                project_id=project_id,
                customer_requirement_id=requirement_id,
                issue_id=issue_id,
                actor=request.user,
            )
        except CustomerRequirementError as exc:
            return error_response(exc)
        return Response(status=status.HTTP_204_NO_CONTENT) if found else _link_not_found()


class CustomerRequirementDevRequirementViewSet(BaseRequirementContainerViewSet):
    """客户需求 → 研发需求（客户需求详情的「研发需求」块）。"""

    model = CustomerRequirementDevRequirement
    container_model = Requirement
    link_model = CustomerRequirementDevRequirement
    container_attr = "customer_requirement"
    read_permission_keys = (
        VIEW,
        PermissionKey.PROJECT_REQUIREMENT_VIEW,
        PermissionKey.PROJECT_REQUIREMENT_EDIT,
    )

    @allow_fine_permission(EDIT)
    def create(self, request, slug, project_id, container_id):
        requirement_ids = _payload_ids(request, "requirements")
        if not requirement_ids:
            return _missing("requirements")
        try:
            link_dev_requirements(
                project_id=project_id,
                customer_requirement_ids=[container_id],
                requirement_ids=requirement_ids,
                actor=request.user,
            )
        except CustomerRequirementError as exc:
            return error_response(exc)
        return Response({"message": "success"}, status=status.HTTP_201_CREATED)

    @allow_fine_permission(EDIT)
    def destroy(self, request, slug, project_id, container_id, requirement_id):
        try:
            found = unlink_dev_requirement(
                project_id=project_id,
                customer_requirement_id=container_id,
                requirement_id=requirement_id,
                actor=request.user,
            )
        except CustomerRequirementError as exc:
            return error_response(exc)
        return Response(status=status.HTTP_204_NO_CONTENT) if found else _link_not_found()


class IssueCustomerRequirementViewSet(BaseViewSet):
    """工作项 → 客户需求（工作项详情的「关联客户需求」区块）。"""

    model = CustomerRequirementIssue

    @allow_fine_permission(VIEW)
    def list(self, request, slug, project_id, issue_id):
        queryset = Requirement.objects.filter(
            customer_issue_links__issue_id=issue_id,
            customer_issue_links__deleted_at__isnull=True,
        )
        return Response(
            _linked_customer_requirement_rows(slug, project_id, queryset),
            status=status.HTTP_200_OK,
        )

    @allow_fine_permission(EDIT)
    def create(self, request, slug, project_id, issue_id):
        customer_requirement_ids = _payload_ids(request, "customer_requirements")
        if not customer_requirement_ids:
            return _missing("customer_requirements")
        try:
            link_issues(
                project_id=project_id,
                customer_requirement_ids=customer_requirement_ids,
                issue_ids=[issue_id],
                actor=request.user,
            )
        except CustomerRequirementError as exc:
            return error_response(exc)
        return Response({"message": "success"}, status=status.HTTP_201_CREATED)

    @allow_fine_permission(EDIT)
    def destroy(self, request, slug, project_id, issue_id, customer_requirement_id):
        try:
            found = unlink_issue(
                project_id=project_id,
                customer_requirement_id=customer_requirement_id,
                issue_id=issue_id,
                actor=request.user,
            )
        except CustomerRequirementError as exc:
            return error_response(exc)
        return Response(status=status.HTTP_204_NO_CONTENT) if found else _link_not_found()


class RequirementCustomerRequirementViewSet(BaseViewSet):
    """研发需求 → 客户需求（研发需求详情的「客户需求」块，按项目取）。"""

    model = CustomerRequirementDevRequirement

    @allow_fine_permission(VIEW)
    def list(self, request, slug, project_id, requirement_id):
        queryset = Requirement.objects.filter(
            dev_requirement_links__requirement_id=requirement_id,
            dev_requirement_links__deleted_at__isnull=True,
        )
        return Response(
            _linked_customer_requirement_rows(slug, project_id, queryset),
            status=status.HTTP_200_OK,
        )

    @allow_fine_permission(EDIT)
    def create(self, request, slug, project_id, requirement_id):
        customer_requirement_ids = _payload_ids(request, "customer_requirements")
        if not customer_requirement_ids:
            return _missing("customer_requirements")
        try:
            link_dev_requirements(
                project_id=project_id,
                customer_requirement_ids=customer_requirement_ids,
                requirement_ids=[requirement_id],
                actor=request.user,
            )
        except CustomerRequirementError as exc:
            return error_response(exc)
        return Response({"message": "success"}, status=status.HTTP_201_CREATED)

    @allow_fine_permission(EDIT)
    def destroy(self, request, slug, project_id, requirement_id, customer_requirement_id):
        try:
            found = unlink_dev_requirement(
                project_id=project_id,
                customer_requirement_id=customer_requirement_id,
                requirement_id=requirement_id,
                actor=request.user,
            )
        except CustomerRequirementError as exc:
            return error_response(exc)
        return Response(status=status.HTTP_204_NO_CONTENT) if found else _link_not_found()
