# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from __future__ import annotations

import uuid

from rest_framework import status
from rest_framework.response import Response

from plane.app.permissions import ProjectPagePermission
from plane.app.permissions.base import has_project_issue_permission, resolve_project_grant
from plane.app.permissions.keys import PermissionKey
from plane.app.serializers.page_relation import (
    EntityManualPageCreateSerializer,
    PageManualRelationCreateSerializer,
    ResolvePageEntitiesSerializer,
)
from plane.app.views.base import BaseAPIView, BaseViewSet
from plane.db.models import (
    CustomerRequirement,
    Cycle,
    Issue,
    Page,
    PageEntityRelation,
    Release,
    Requirement,
    RequirementProject,
    Workspace,
)
from plane.utils.page_relations import (
    SUPPORTED_ENTITY_TYPES,
    add_manual_pages_for_entity,
    add_manual_relations_for_page,
    can_view_project_issue,
    get_linkable_pages_for_user,
    remove_manual_relation,
    resolve_entities_metadata,
    serialize_linked_pages_for_entity,
    serialize_page_relations_for_page,
)
from plane.utils.page_errors import PageErrorCode, page_error_response
from plane.utils.page_tree import get_scoped_page, is_project_id_page_enabled


def _can_view_docs(user, slug: str, project_id) -> bool:
    if not is_project_id_page_enabled(slug, project_id):
        return False
    grant = resolve_project_grant(user, slug, str(project_id))
    return bool(
        grant.is_member and (grant.passthrough or PermissionKey.PROJECT_PAGE_VIEW.value in grant.keys)
    )


def _can_view_entity_module(user, slug: str, project_id, entity_type: str) -> bool:
    grant = resolve_project_grant(user, slug, str(project_id))
    if not grant.is_member:
        return False
    if grant.passthrough:
        return True
    if entity_type == "issue":
        return (
            PermissionKey.PROJECT_ISSUE_VIEW.value in grant.keys
            or PermissionKey.PROJECT_DEFECT_VIEW.value in grant.keys
        )
    if entity_type == "requirement":
        return PermissionKey.PROJECT_REQUIREMENT_VIEW.value in grant.keys
    if entity_type == "customer_requirement":
        return PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_VIEW.value in grant.keys
    if entity_type == "cycle":
        return PermissionKey.PROJECT_CYCLE_VIEW.value in grant.keys
    if entity_type == "release":
        return PermissionKey.PROJECT_RELEASE_VIEW.value in grant.keys
    return False


# ---------------------------------------------------------------------------
# 文档侧：查看 / 手动关联 / 解除关联 / 批量水合实体元数据
# ---------------------------------------------------------------------------


class PageRelationsViewSet(BaseViewSet):
    permission_classes = [ProjectPagePermission]

    def _get_page(self, request, slug, project_id, page_id) -> Page | None:
        return getattr(request, "_target_page", None) or get_scoped_page(slug, project_id, page_id)

    def list(self, request, slug, project_id, page_id):
        page = self._get_page(request, slug, project_id, page_id)
        if page is None or page.is_folder:
            return page_error_response(PageErrorCode.NOT_FOUND, status.HTTP_404_NOT_FOUND)

        data = serialize_page_relations_for_page(
            page=page,
            project_id=project_id,
            user=request.user,
            slug=slug,
        )
        return Response(data, status=status.HTTP_200_OK)

    def create(self, request, slug, project_id, page_id):
        page = self._get_page(request, slug, project_id, page_id)
        if page is None or page.is_folder:
            return page_error_response(PageErrorCode.NOT_FOUND, status.HTTP_404_NOT_FOUND)
        if page.archived_at is not None:
            return page_error_response(PageErrorCode.RELATION_ARCHIVED, status.HTTP_400_BAD_REQUEST)
        if page.is_locked:
            return page_error_response(PageErrorCode.RELATION_LOCKED, status.HTTP_400_BAD_REQUEST)

        serializer = PageManualRelationCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        entity_type = serializer.validated_data["entity_type"]
        entity_ids = serializer.validated_data["entity_ids"]

        if not _can_view_entity_module(request.user, slug, project_id, entity_type):
            return Response({"error": "您没有查看该类研发项的权限"}, status=status.HTTP_403_FORBIDDEN)

        # 若是工作项，进一步逐条校验工作项/缺陷细分查看权限
        if entity_type == PageEntityRelation.EntityType.ISSUE:
            allowed_ids = []
            for issue in Issue.objects.filter(project_id=project_id, id__in=entity_ids).values("id", "type_id"):
                if can_view_project_issue(
                    user=request.user,
                    slug=slug,
                    project_id=str(project_id),
                    issue_type_id=issue["type_id"],
                ):
                    allowed_ids.append(issue["id"])
            entity_ids = allowed_ids

        added = add_manual_relations_for_page(
            page=page,
            project_id=project_id,
            entity_type=entity_type,
            entity_ids=entity_ids,
            actor_id=request.user.id,
        )
        if added == 0:
            return Response({"error": "未找到可关联的有效研发项"}, status=status.HTTP_400_BAD_REQUEST)

        data = serialize_page_relations_for_page(
            page=page,
            project_id=project_id,
            user=request.user,
            slug=slug,
        )
        return Response(data, status=status.HTTP_201_CREATED)

    def destroy(self, request, slug, project_id, page_id, entity_type, entity_id):
        page = self._get_page(request, slug, project_id, page_id)
        if page is None or page.is_folder:
            return page_error_response(PageErrorCode.NOT_FOUND, status.HTTP_404_NOT_FOUND)
        if page.archived_at is not None:
            return page_error_response(PageErrorCode.RELATION_ARCHIVED, status.HTTP_400_BAD_REQUEST)
        if page.is_locked:
            return page_error_response(PageErrorCode.RELATION_LOCKED, status.HTTP_400_BAD_REQUEST)
        if entity_type not in SUPPORTED_ENTITY_TYPES:
            return Response({"error": "不支持的关联类型"}, status=status.HTTP_400_BAD_REQUEST)

        ok, err = remove_manual_relation(
            project_id=project_id,
            page_id=page.id,
            entity_type=entity_type,
            entity_id=entity_id,
            actor_id=request.user.id,
        )
        if not ok:
            return page_error_response(err, status.HTTP_400_BAD_REQUEST)

        data = serialize_page_relations_for_page(
            page=page,
            project_id=project_id,
            user=request.user,
            slug=slug,
        )
        return Response(data, status=status.HTTP_200_OK)


class PageResolveEntitiesEndpoint(BaseAPIView):
    """批量水合正文引用/卡片中出现的实体元数据（兜底历史版本预览等未命中当前关联列表的场景）。"""

    permission_classes = [ProjectPagePermission]

    def post(self, request, slug, project_id):
        serializer = ResolvePageEntitiesSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        items = serializer.validated_data["items"]
        resolved = resolve_entities_metadata(
            project_id=project_id,
            user=request.user,
            slug=slug,
            items=items,
        )
        return Response({"results": resolved}, status=status.HTTP_200_OK)


# ---------------------------------------------------------------------------
# 研发实体侧：统一反查关联文档 & 手动挂接 / 解除关联
# ---------------------------------------------------------------------------


class BaseEntityPageRelationViewSet(BaseViewSet):
    entity_type: str = ""
    entity_kwarg: str = ""

    def _get_host(self, slug: str, project_id, entity_id):
        raise NotImplementedError

    def _can_view_host(self, user, slug: str, project_id, host) -> bool:
        raise NotImplementedError

    def _can_edit_host(self, user, slug: str, project_id, host) -> tuple[bool, str | None]:
        raise NotImplementedError

    def _get_workspace_id(self, slug: str, host) -> uuid.UUID:
        ws_id = getattr(host, "workspace_id", None)
        if ws_id:
            return ws_id
        return Workspace.objects.only("id").get(slug=slug).id

    def list(self, request, slug, project_id, **kwargs):
        entity_id = kwargs[self.entity_kwarg]
        host = self._get_host(slug, project_id, entity_id)
        if host is None:
            return Response({"error": "目标对象不存在"}, status=status.HTTP_404_NOT_FOUND)
        if not self._can_view_host(request.user, slug, project_id, host):
            return Response({"error": "您没有查看权限"}, status=status.HTTP_403_FORBIDDEN)

        data = serialize_linked_pages_for_entity(
            entity_type=self.entity_type,
            entity_id=entity_id,
            project_id=project_id,
            user=request.user,
            slug=slug,
        )
        return Response(data, status=status.HTTP_200_OK)

    def create(self, request, slug, project_id, **kwargs):
        entity_id = kwargs[self.entity_kwarg]
        host = self._get_host(slug, project_id, entity_id)
        if host is None:
            return Response({"error": "目标对象不存在"}, status=status.HTTP_404_NOT_FOUND)

        can_edit, edit_err = self._can_edit_host(request.user, slug, project_id, host)
        if not can_edit:
            return page_error_response(
                edit_err or "您没有修改关联的权限",
                status.HTTP_403_FORBIDDEN if not edit_err else status.HTTP_400_BAD_REQUEST,
            )

        if not _can_view_docs(request.user, slug, project_id):
            return page_error_response(PageErrorCode.RELATION_VIEW_FORBIDDEN, status.HTTP_403_FORBIDDEN)

        serializer = EntityManualPageCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        pages = get_linkable_pages_for_user(
            slug=slug,
            project_id=project_id,
            page_ids=serializer.validated_data["page_ids"],
            user=request.user,
        )
        if not pages:
            return page_error_response(PageErrorCode.RELATION_NO_VALID_PAGES, status.HTTP_400_BAD_REQUEST)

        add_manual_pages_for_entity(
            workspace_id=self._get_workspace_id(slug, host),
            project_id=project_id,
            entity_type=self.entity_type,
            entity_id=entity_id,
            pages=pages,
            actor_id=request.user.id,
        )
        data = serialize_linked_pages_for_entity(
            entity_type=self.entity_type,
            entity_id=entity_id,
            project_id=project_id,
            user=request.user,
            slug=slug,
        )
        return Response(data, status=status.HTTP_201_CREATED)

    def destroy(self, request, slug, project_id, page_id, **kwargs):
        entity_id = kwargs[self.entity_kwarg]
        host = self._get_host(slug, project_id, entity_id)
        if host is None:
            return Response({"error": "目标对象不存在"}, status=status.HTTP_404_NOT_FOUND)

        can_edit, edit_err = self._can_edit_host(request.user, slug, project_id, host)
        if not can_edit:
            return page_error_response(
                edit_err or "您没有修改关联的权限",
                status.HTTP_403_FORBIDDEN if not edit_err else status.HTTP_400_BAD_REQUEST,
            )

        if not _can_view_docs(request.user, slug, project_id):
            return page_error_response(PageErrorCode.RELATION_VIEW_FORBIDDEN, status.HTTP_403_FORBIDDEN)

        # 防止越权操作他人私有笔记的关联行
        target_page = get_scoped_page(slug, project_id, page_id)
        if target_page and target_page.access == Page.PRIVATE_ACCESS and target_page.owned_by_id != request.user.id:
            return page_error_response(PageErrorCode.RELATION_PRIVATE_FORBIDDEN, status.HTTP_403_FORBIDDEN)

        ok, err = remove_manual_relation(
            project_id=project_id,
            page_id=page_id,
            entity_type=self.entity_type,
            entity_id=entity_id,
            actor_id=request.user.id,
        )
        if not ok:
            return page_error_response(err, status.HTTP_400_BAD_REQUEST)

        data = serialize_linked_pages_for_entity(
            entity_type=self.entity_type,
            entity_id=entity_id,
            project_id=project_id,
            user=request.user,
            slug=slug,
        )
        return Response(data, status=status.HTTP_200_OK)


class IssuePageRelationViewSet(BaseEntityPageRelationViewSet):
    entity_type = PageEntityRelation.EntityType.ISSUE.value
    entity_kwarg = "issue_id"

    def _get_host(self, slug, project_id, entity_id):
        return (
            Issue.objects.filter(workspace__slug=slug, project_id=project_id, pk=entity_id)
            .prefetch_related("assignees")
            .first()
        )

    def _can_view_host(self, user, slug, project_id, host) -> bool:
        return can_view_project_issue(
            user=user,
            slug=slug,
            project_id=str(project_id),
            issue_type_id=host.type_id,
        )

    def _can_edit_host(self, user, slug, project_id, host):
        if host.archived_at is not None:
            return False, PageErrorCode.RELATION_ISSUE_ARCHIVED
        assignee_ids = [a.id for a in host.assignees.all()]
        allowed = has_project_issue_permission(
            user=user,
            workspace_slug=slug,
            project_id=str(project_id),
            action="edit",
            issue_type_id=str(host.type_id) if host.type_id else None,
            issue_assignee_ids=assignee_ids,
        )
        return allowed, None


class RequirementPageRelationViewSet(BaseEntityPageRelationViewSet):
    entity_type = PageEntityRelation.EntityType.REQUIREMENT.value
    entity_kwarg = "requirement_id"

    def _get_host(self, slug, project_id, entity_id):
        linked = RequirementProject.objects.filter(
            workspace__slug=slug,
            project_id=project_id,
            requirement_id=entity_id,
            requirement__deleted_at__isnull=True,
        ).select_related("requirement").first()
        return linked.requirement if linked else None

    def _can_view_host(self, user, slug, project_id, host) -> bool:
        grant = resolve_project_grant(user, slug, str(project_id))
        return bool(
            grant.is_member
            and (grant.passthrough or PermissionKey.PROJECT_REQUIREMENT_VIEW.value in grant.keys)
        )

    def _can_edit_host(self, user, slug, project_id, host):
        if host.status == "closed":
            return False, PageErrorCode.RELATION_REQUIREMENT_CLOSED
        grant = resolve_project_grant(user, slug, str(project_id))
        allowed = bool(
            grant.is_member
            and (grant.passthrough or PermissionKey.PROJECT_REQUIREMENT_EDIT.value in grant.keys)
        )
        return allowed, None


class CustomerRequirementPageRelationViewSet(BaseEntityPageRelationViewSet):
    entity_type = PageEntityRelation.EntityType.CUSTOMER_REQUIREMENT.value
    entity_kwarg = "customer_requirement_id"

    def _get_host(self, slug, project_id, entity_id):
        return CustomerRequirement.objects.filter(
            workspace__slug=slug,
            project_id=project_id,
            pk=entity_id,
        ).first()

    def _can_view_host(self, user, slug, project_id, host) -> bool:
        grant = resolve_project_grant(user, slug, str(project_id))
        return bool(
            grant.is_member
            and (grant.passthrough or PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_VIEW.value in grant.keys)
        )

    def _can_edit_host(self, user, slug, project_id, host):
        if host.status == "closed":
            return False, PageErrorCode.RELATION_CUSTOMER_REQUIREMENT_CLOSED
        grant = resolve_project_grant(user, slug, str(project_id))
        allowed = bool(
            grant.is_member
            and (grant.passthrough or PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_EDIT.value in grant.keys)
        )
        return allowed, None


class CyclePageRelationViewSet(BaseEntityPageRelationViewSet):
    entity_type = PageEntityRelation.EntityType.CYCLE.value
    entity_kwarg = "cycle_id"

    def _get_host(self, slug, project_id, entity_id):
        return Cycle.objects.filter(
            workspace__slug=slug,
            project_id=project_id,
            pk=entity_id,
        ).first()

    def _can_view_host(self, user, slug, project_id, host) -> bool:
        grant = resolve_project_grant(user, slug, str(project_id))
        return bool(
            grant.is_member
            and (grant.passthrough or PermissionKey.PROJECT_CYCLE_VIEW.value in grant.keys)
        )

    def _can_edit_host(self, user, slug, project_id, host):
        if host.archived_at is not None:
            return False, PageErrorCode.RELATION_CYCLE_ARCHIVED
        grant = resolve_project_grant(user, slug, str(project_id))
        allowed = bool(
            grant.is_member
            and (grant.passthrough or PermissionKey.PROJECT_CYCLE_EDIT.value in grant.keys)
        )
        return allowed, None


class ReleasePageRelationViewSet(BaseEntityPageRelationViewSet):
    entity_type = PageEntityRelation.EntityType.RELEASE.value
    entity_kwarg = "release_id"

    def _get_host(self, slug, project_id, entity_id):
        return Release.objects.filter(
            workspace__slug=slug,
            project_id=project_id,
            pk=entity_id,
        ).first()

    def _can_view_host(self, user, slug, project_id, host) -> bool:
        grant = resolve_project_grant(user, slug, str(project_id))
        return bool(
            grant.is_member
            and (grant.passthrough or PermissionKey.PROJECT_RELEASE_VIEW.value in grant.keys)
        )

    def _can_edit_host(self, user, slug, project_id, host):
        if host.archived_at is not None:
            return False, PageErrorCode.RELATION_RELEASE_ARCHIVED
        grant = resolve_project_grant(user, slug, str(project_id))
        allowed = bool(
            grant.is_member
            and (grant.passthrough or PermissionKey.PROJECT_RELEASE_EDIT.value in grant.keys)
        )
        return allowed, None
