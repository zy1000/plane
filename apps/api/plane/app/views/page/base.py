# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

import json
import math
from django.contrib.postgres.aggregates import ArrayAgg
from django.contrib.postgres.fields import ArrayField
from django.core.serializers.json import DjangoJSONEncoder
from django.db.models import (
    Case,
    Count,
    Exists,
    IntegerField,
    Max,
    OuterRef,
    Q,
    UUIDField,
    Value,
    When,
)
from django.db.models.functions import Coalesce
from django.http import StreamingHttpResponse
from django.utils import timezone
from rest_framework import status
from rest_framework.response import Response

from ..base import BaseAPIView, BaseViewSet
from plane.app.permissions import ProjectPagePermission
from plane.app.serializers import (
    PageAttachmentSerializer,
    PageBinaryUpdateSerializer,
    PageDetailSerializer,
    PageMoveSerializer,
    PageSerializer,
)
from plane.bgtasks.copy_s3_object import copy_s3_objects_of_description_and_assets
from plane.bgtasks.page_transaction_task import page_transaction
from plane.bgtasks.page_version_task import track_page_version
from plane.bgtasks.recent_visited_task import recent_visited_task
from plane.db.models import (
    FileAsset,
    Page,
    PageEntityRelation,
    PageLog,
    ProjectPage,
    User,
    UserFavorite,
    UserRecentVisit,
)
from plane.utils.error_codes import ERROR_CODES
from plane.utils.page_errors import PAGE_UNTITLED_NAME, PageErrorCode, page_error_response
from plane.utils.page_notification import notify_page_mentions
from plane.utils.page_relations import (
    soft_delete_page_entity_relations_for_page,
    sync_page_entity_relations,
)
from plane.utils.page_tree import (
    archive_page_subtree,
    can_manage_page_access,
    get_scoped_page,
    has_locked_descendants,
    has_other_owner_in_subtree,
    unarchive_page_subtree,
    update_page_subtree_access,
    validate_page_hierarchy,
)
from plane.utils.visibility import visible_project_scope


ALLOWED_PAGE_ORDER_FIELDS = {
    "name",
    "-name",
    "created_at",
    "-created_at",
    "updated_at",
    "-updated_at",
    "sort_order",
    "-sort_order",
}


def _visible_pages_q(user, slug):
    """文档挂在项目上（M2M ``projects``）：能看到其中任一项目就能看到文档。"""
    scope = visible_project_scope(user, slug)
    return Q() if scope.all else Q(projects__in=list(scope.ids))


class PageViewSet(BaseViewSet):
    serializer_class = PageSerializer
    model = Page
    permission_classes = [ProjectPagePermission]
    search_fields = ["name"]

    def _base_scoped_queryset(self, *, defer_content: bool = True):
        slug = self.kwargs.get("slug")
        project_id = self.kwargs.get("project_id")
        subquery = UserFavorite.objects.filter(
            user=self.request.user,
            entity_type="page",
            entity_identifier=OuterRef("pk"),
            workspace__slug=slug,
        )
        qs = (
            super()
            .get_queryset()
            .filter(
                workspace__slug=slug,
                project_pages__project_id=project_id,
                project_pages__deleted_at__isnull=True,
            )
            .filter(
                _visible_pages_q(self.request.user, slug),
                projects__archived_at__isnull=True,
            )
            .filter(Q(owned_by=self.request.user) | Q(access=Page.PUBLIC_ACCESS))
            .select_related("owned_by", "parent")
            .annotate(is_favorite=Exists(subquery))
            .annotate(
                label_ids=Coalesce(
                    ArrayAgg(
                        "page_labels__label_id",
                        distinct=True,
                        filter=Q(
                            page_labels__label_id__isnull=False,
                            page_labels__deleted_at__isnull=True,
                        ),
                    ),
                    Value([], output_field=ArrayField(UUIDField())),
                ),
                project_ids=Coalesce(
                    ArrayAgg(
                        "projects__id",
                        distinct=True,
                        filter=~Q(projects__id__isnull=True),
                    ),
                    Value([], output_field=ArrayField(UUIDField())),
                ),
            )
        )
        if defer_content:
            qs = qs.defer(
                "description_binary",
                "description_json",
                "description_html",
                "description_stripped",
            )

        requested_order = self.request.GET.get("order_by")
        if requested_order in ALLOWED_PAGE_ORDER_FIELDS:
            qs = qs.order_by(requested_order, "created_at")
        else:
            qs = qs.order_by("sort_order", "created_at")

        return qs.distinct()

    def get_queryset(self):
        return self.filter_queryset(self._base_scoped_queryset(defer_content=True))

    def _resolve_target_page(self, request, slug, project_id, page_id):
        cached = getattr(request, "_target_page", None)
        if cached is not None and str(cached.id) == str(page_id):
            return cached
        return get_scoped_page(slug, project_id, page_id)

    def create(self, request, slug, project_id):
        is_folder = bool(request.data.get("is_folder", False))
        raw_access = request.data.get("access", Page.PUBLIC_ACCESS)
        try:
            access_val = int(raw_access)
        except (TypeError, ValueError):
            return Response({"error": "无效的可见范围取值"}, status=status.HTTP_400_BAD_REQUEST)

        parent_id = request.data.get("parent") or None
        _, hierarchy_err = validate_page_hierarchy(
            slug=slug,
            project_id=project_id,
            parent_id=parent_id,
            access=access_val,
            is_folder=is_folder,
            owner_id=request.user.id,
        )
        if hierarchy_err:
            return page_error_response(hierarchy_err, status.HTTP_400_BAD_REQUEST)

        payload = request.data.copy() if hasattr(request.data, "copy") else dict(request.data)
        if "sort_order" not in payload or payload.get("sort_order") is None:
            max_order = (
                Page.objects.filter(
                    workspace__slug=slug,
                    project_pages__project_id=project_id,
                    project_pages__deleted_at__isnull=True,
                    parent_id=parent_id,
                    access=access_val,
                    archived_at__isnull=True,
                ).aggregate(m=Max("sort_order"))["m"]
            )
            payload["sort_order"] = (max_order + 1000.0) if max_order is not None else 1000.0

        serializer = PageSerializer(
            data=payload,
            context={
                "project_id": project_id,
                "owned_by_id": request.user.id,
                "description_json": request.data.get("description_json", {}),
                "description_binary": request.data.get("description_binary", None),
                "description_html": request.data.get("description_html", "<p></p>"),
            },
        )

        if serializer.is_valid():
            created = serializer.save()
            if not created.is_folder:
                sync_page_entity_relations(created, project_id=project_id, actor_id=request.user.id)
                notify_page_mentions(
                    page=created,
                    project_id=project_id,
                    actor=request.user,
                    old_html=None,
                    new_html=created.description_html,
                    workspace_slug=slug,
                )
                page_transaction.delay(
                    new_description_html=created.description_html or "<p></p>",
                    old_description_html=None,
                    page_id=created.id,
                )
            page = self._base_scoped_queryset(defer_content=False).get(pk=created.id)
            return Response(PageDetailSerializer(page).data, status=status.HTTP_201_CREATED)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    def partial_update(self, request, slug, project_id, page_id):
        page = self._resolve_target_page(request, slug, project_id, page_id)
        if page is None:
            return page_error_response(PageErrorCode.NOT_FOUND, status.HTTP_404_NOT_FOUND)

        if page.archived_at is not None:
            return page_error_response(PageErrorCode.ARCHIVED, status.HTTP_400_BAD_REQUEST)

        if page.is_locked:
            return page_error_response(PageErrorCode.LOCKED, status.HTTP_400_BAD_REQUEST)

        if "parent" in request.data:
            parent_id = request.data.get("parent") or None
            _, hierarchy_err = validate_page_hierarchy(
                slug=slug,
                project_id=project_id,
                parent_id=parent_id,
                access=page.access,
                is_folder=page.is_folder,
                self_page_id=page.id,
                owner_id=page.owned_by_id,
            )
            if hierarchy_err:
                return Response({"error": hierarchy_err}, status=status.HTTP_400_BAD_REQUEST)

        old_description_html = page.description_html
        serializer = PageDetailSerializer(
            page,
            data=request.data,
            partial=True,
            context={"project_id": project_id},
        )
        if serializer.is_valid():
            updated = serializer.save()
            if not updated.is_folder and "description_html" in request.data:
                sync_page_entity_relations(updated, project_id=project_id, actor_id=request.user.id)
                notify_page_mentions(
                    page=updated,
                    project_id=project_id,
                    actor=request.user,
                    old_html=old_description_html,
                    new_html=updated.description_html,
                    workspace_slug=slug,
                )
                page_transaction.delay(
                    new_description_html=updated.description_html or "<p></p>",
                    old_description_html=old_description_html,
                    page_id=page_id,
                )
            refreshed = self._base_scoped_queryset(defer_content=False).get(pk=page_id)
            return Response(PageDetailSerializer(refreshed).data, status=status.HTTP_200_OK)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    def retrieve(self, request, slug, project_id, page_id=None):
        page = self._base_scoped_queryset(defer_content=False).filter(pk=page_id).first()
        track_visit = request.query_params.get("track_visit", "true").lower() == "true"

        if page is None:
            return page_error_response(PageErrorCode.NOT_FOUND, status.HTTP_404_NOT_FOUND)

        issue_ids = list(
            PageEntityRelation.objects.filter(
                project_id=project_id,
                page_id=page_id,
                entity_type=PageEntityRelation.EntityType.ISSUE,
            ).values_list("entity_id", flat=True)
        )
        from plane.app.permissions.base import resolve_project_grant
        from plane.app.permissions.keys import PermissionKey

        grant = resolve_project_grant(request.user, slug, str(project_id))
        can_edit_page = bool(
            grant.is_member
            and (grant.passthrough or PermissionKey.PROJECT_PAGE_EDIT.value in grant.keys)
        )
        data = PageDetailSerializer(page).data
        data["issue_ids"] = issue_ids
        data["can_edit"] = can_edit_page
        if track_visit and not page.is_folder:
            recent_visited_task.delay(
                slug=slug,
                entity_name="page",
                entity_identifier=page_id,
                user_id=request.user.id,
                project_id=project_id,
            )
        return Response(data, status=status.HTTP_200_OK)

    def move(self, request, slug, project_id, page_id):
        page = self._resolve_target_page(request, slug, project_id, page_id)
        if page is None:
            return page_error_response(PageErrorCode.NOT_FOUND, status.HTTP_404_NOT_FOUND)
        if page.archived_at is not None:
            return Response({"error": "已归档项不可移动"}, status=status.HTTP_400_BAD_REQUEST)
        if page.is_locked:
            return page_error_response(PageErrorCode.LOCKED_MOVE_FORBIDDEN, status.HTTP_400_BAD_REQUEST)

        serializer = PageMoveSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        has_parent_key = "parent" in serializer.validated_data
        target_parent_id = (
            serializer.validated_data.get("parent") if has_parent_key else page.parent_id
        )
        _, hierarchy_err = validate_page_hierarchy(
            slug=slug,
            project_id=project_id,
            parent_id=target_parent_id,
            access=page.access,
            is_folder=page.is_folder,
            self_page_id=page.id,
            owner_id=page.owned_by_id,
        )
        if hierarchy_err:
            return page_error_response(hierarchy_err, status.HTTP_400_BAD_REQUEST)

        update_fields = ["updated_at", "updated_by"]
        page.updated_by = request.user
        if has_parent_key:
            page.parent_id = target_parent_id
            update_fields.append("parent")
        if "sort_order" in serializer.validated_data:
            page.sort_order = serializer.validated_data["sort_order"]
            update_fields.append("sort_order")
        page.save(update_fields=update_fields)

        refreshed = self._base_scoped_queryset(defer_content=True).get(pk=page.id)
        return Response(PageSerializer(refreshed).data, status=status.HTTP_200_OK)

    def lock(self, request, slug, project_id, page_id):
        page = self._resolve_target_page(request, slug, project_id, page_id)
        if page is None:
            return page_error_response(PageErrorCode.NOT_FOUND, status.HTTP_404_NOT_FOUND)
        if page.is_folder:
            return Response({"error": "文件夹不支持锁定操作"}, status=status.HTTP_400_BAD_REQUEST)
        if page.archived_at is not None:
            return page_error_response(PageErrorCode.ARCHIVED_LOCK_FORBIDDEN, status.HTTP_400_BAD_REQUEST)

        page.is_locked = True
        page.updated_by = request.user
        page.save(update_fields=["is_locked", "updated_by", "updated_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)

    def unlock(self, request, slug, project_id, page_id):
        page = self._resolve_target_page(request, slug, project_id, page_id)
        if page is None:
            return page_error_response(PageErrorCode.NOT_FOUND, status.HTTP_404_NOT_FOUND)

        page.is_locked = False
        page.updated_by = request.user
        page.save(update_fields=["is_locked", "updated_by", "updated_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)

    def access(self, request, slug, project_id, page_id):
        page = self._resolve_target_page(request, slug, project_id, page_id)
        if page is None:
            return page_error_response(PageErrorCode.NOT_FOUND, status.HTTP_404_NOT_FOUND)
        if page.archived_at is not None:
            return Response({"error": "已归档项不可变更可见范围"}, status=status.HTTP_400_BAD_REQUEST)
        if page.is_locked:
            return page_error_response(PageErrorCode.LOCKED_ACCESS_FORBIDDEN, status.HTTP_400_BAD_REQUEST)

        if not can_manage_page_access(request.user, slug, project_id, page):
            return Response(
                {"error": "仅创建人或项目管理员可变更可见范围"},
                status=status.HTTP_403_FORBIDDEN,
            )

        raw_access = request.data.get("access", Page.PUBLIC_ACCESS)
        try:
            target_access = int(raw_access)
        except (TypeError, ValueError):
            return Response({"error": "无效的可见范围取值"}, status=status.HTTP_400_BAD_REQUEST)
        if target_access not in (Page.PUBLIC_ACCESS, Page.PRIVATE_ACCESS):
            return Response({"error": "无效的可见范围取值"}, status=status.HTTP_400_BAD_REQUEST)
        if has_locked_descendants(page.id):
            return page_error_response(
                PageErrorCode.DESCENDANT_LOCKED_ACCESS,
                status.HTTP_400_BAD_REQUEST,
            )
        if target_access == Page.PRIVATE_ACCESS:
            if page.owned_by_id != request.user.id:
                return page_error_response(
                    PageErrorCode.PRIVATE_OWNER_ONLY,
                    status.HTTP_403_FORBIDDEN,
                )
            if has_other_owner_in_subtree(page, page.owned_by_id):
                return page_error_response(
                    PageErrorCode.SUBTREE_OTHER_OWNER,
                    status.HTTP_400_BAD_REQUEST,
                )

        affected_ids = update_page_subtree_access(
            page=page, target_access=target_access, slug=slug
        )
        return Response(
            {"access": target_access, "affected_ids": affected_ids},
            status=status.HTTP_200_OK,
        )

    def list(self, request, slug, project_id):
        include_archived = request.query_params.get("include_archived", "false").lower() == "true"
        queryset = self.get_queryset()
        if not include_archived:
            queryset = queryset.filter(archived_at__isnull=True)
        pages = PageSerializer(queryset, many=True).data
        return Response(pages, status=status.HTTP_200_OK)

    def search(self, request, slug, project_id):
        """项目文档标题与正文全文检索，返回命中 ID 与正文摘录片段。"""
        query = (request.query_params.get("q") or request.query_params.get("search") or "").strip()
        if not query:
            return Response({"results": []}, status=status.HTTP_200_OK)

        rows = (
            Page.objects.filter(
                workspace__slug=slug,
                project_pages__project_id=project_id,
                project_pages__deleted_at__isnull=True,
                archived_at__isnull=True,
            )
            .filter(
                _visible_pages_q(request.user, slug),
                projects__archived_at__isnull=True,
            )
            .filter(Q(owned_by=request.user) | Q(access=Page.PUBLIC_ACCESS))
            .filter(Q(name__icontains=query) | Q(description_stripped__icontains=query))
            .distinct()
            .order_by("-updated_at")
            .values("id", "name", "description_stripped", "is_folder")[:200]
        )

        q_lower = query.lower()
        results = []
        for row in rows:
            title_hit = q_lower in (row.get("name") or "").lower()
            raw_body = row.get("description_stripped") or ""
            normalized_body = " ".join(raw_body.split()) if raw_body else ""
            idx = normalized_body.lower().find(q_lower) if normalized_body else -1
            content_hit = idx >= 0

            snippet = ""
            if content_hit:
                start = max(0, idx - 36)
                end = min(len(normalized_body), idx + len(query) + 72)
                snippet = (
                    ("…" if start > 0 else "")
                    + normalized_body[start:end]
                    + ("…" if end < len(normalized_body) else "")
                )

            if title_hit and content_hit:
                match_in = "both"
            elif content_hit:
                match_in = "content"
            else:
                match_in = "title"

            results.append(
                {
                    "id": str(row["id"]),
                    "match_in": match_in,
                    "snippet": snippet,
                }
            )

        return Response({"results": results}, status=status.HTTP_200_OK)

    def archived(self, request, slug, project_id):
        search = (request.query_params.get("search") or "").strip()
        try:
            page_num = max(1, int(request.query_params.get("page", 1)))
        except (TypeError, ValueError):
            page_num = 1
        try:
            per_page = min(100, max(1, int(request.query_params.get("per_page", 20))))
        except (TypeError, ValueError):
            per_page = 20

        qs = (
            self._base_scoped_queryset(defer_content=True)
            .filter(archived_at__isnull=False)
            .order_by("-archived_at", "-updated_at")
        )
        if search:
            qs = qs.filter(Q(name__icontains=search) | Q(description_stripped__icontains=search))

        total = qs.count()
        total_pages = max(1, math.ceil(total / per_page)) if total else 1
        offset = (page_num - 1) * per_page
        items = qs[offset : offset + per_page]

        return Response(
            {
                "count": total,
                "page": page_num,
                "per_page": per_page,
                "total_pages": total_pages,
                "results": PageSerializer(items, many=True).data,
            },
            status=status.HTTP_200_OK,
        )

    def archive(self, request, slug, project_id, page_id):
        page = self._resolve_target_page(request, slug, project_id, page_id)
        if page is None:
            return page_error_response(PageErrorCode.NOT_FOUND, status.HTTP_404_NOT_FOUND)
        if page.is_locked:
            return page_error_response(PageErrorCode.LOCKED_ARCHIVE_FORBIDDEN, status.HTTP_400_BAD_REQUEST)
        if has_locked_descendants(page.id):
            return page_error_response(
                PageErrorCode.DESCENDANT_LOCKED_ARCHIVE,
                status.HTTP_400_BAD_REQUEST,
            )

        archived_date, affected_ids = archive_page_subtree(page=page, slug=slug)
        return Response(
            {"archived_at": str(archived_date), "affected_ids": affected_ids},
            status=status.HTTP_200_OK,
        )

    def unarchive(self, request, slug, project_id, page_id):
        page = self._resolve_target_page(request, slug, project_id, page_id)
        if page is None:
            return page_error_response(PageErrorCode.NOT_FOUND, status.HTTP_404_NOT_FOUND)

        restored_ids = unarchive_page_subtree(page=page)
        page.refresh_from_db(fields=["parent", "archived_at"])
        return Response(
            {
                "unarchived_ids": restored_ids,
                "parent": str(page.parent_id) if page.parent_id else None,
            },
            status=status.HTTP_200_OK,
        )

    def destroy(self, request, slug, project_id, page_id):
        page = self._resolve_target_page(request, slug, project_id, page_id)
        if page is None:
            return page_error_response(PageErrorCode.NOT_FOUND, status.HTTP_404_NOT_FOUND)

        if page.archived_at is None:
            return Response(
                {"error": "仅支持对已归档项执行永久删除"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if page.is_locked:
            return page_error_response(
                PageErrorCode.LOCKED_DELETE_FORBIDDEN,
                status.HTTP_400_BAD_REQUEST,
            )

        # 将直接子节点的 parent 置空，避免误级联软删仍需保留的子项
        Page.objects.filter(
            parent_id=page_id,
            workspace__slug=slug,
            project_pages__project_id=project_id,
            project_pages__deleted_at__isnull=True,
        ).update(parent=None)

        soft_delete_page_entity_relations_for_page(page_id)
        page.delete()
        UserFavorite.objects.filter(
            workspace__slug=slug,
            entity_identifier=page_id,
            entity_type="page",
        ).delete(soft=False)
        UserRecentVisit.objects.filter(
            project_id=project_id,
            workspace__slug=slug,
            entity_identifier=page_id,
            entity_name="page",
        ).delete(soft=False)
        return Response(status=status.HTTP_204_NO_CONTENT)

    def attachments(self, request, slug, project_id, page_id):
        page = self._resolve_target_page(request, slug, project_id, page_id)
        if page is None:
            return page_error_response(PageErrorCode.NOT_FOUND, status.HTTP_404_NOT_FOUND)

        assets = (
            FileAsset.objects.filter(
                workspace__slug=slug,
                project_id=project_id,
                page_id=page_id,
                entity_type=FileAsset.EntityTypeContext.PAGE_ATTACHMENT,
                is_uploaded=True,
                is_deleted=False,
            )
            .select_related("created_by", "workspace")
            .order_by("-created_at")
        )
        serializer = PageAttachmentSerializer(assets, many=True, context={"request": request})
        return Response(serializer.data, status=status.HTTP_200_OK)

    def mentions(self, request, slug, project_id, page_id):
        """供 apps/live PDF 导出等服务查询文档内提及的用户列表。"""
        user_ids = (
            PageLog.objects.filter(
                workspace__slug=slug,
                page_id=page_id,
                entity_name__in=["users", "user_mention"],
            )
            .exclude(entity_identifier__isnull=True)
            .values_list("entity_identifier", flat=True)
        )
        users = User.objects.filter(id__in=user_ids).values("id", "display_name", "first_name", "last_name")
        result = [
            {
                "id": str(u["id"]),
                "display_name": u["display_name"]
                or f"{u.get('first_name') or ''} {u.get('last_name') or ''}".strip()
                or "成员",
            }
            for u in users
        ]
        return Response(result, status=status.HTTP_200_OK)

    def summary(self, request, slug, project_id):
        queryset = (
            Page.objects.filter(
                workspace__slug=slug,
                project_pages__project_id=project_id,
                project_pages__deleted_at__isnull=True,
            )
            .filter(
                _visible_pages_q(self.request.user, slug),
                projects__archived_at__isnull=True,
            )
            .filter(Q(owned_by=request.user) | Q(access=Page.PUBLIC_ACCESS))
            .distinct()
        )

        stats = queryset.aggregate(
            public_pages=Count(
                Case(
                    When(
                        access=Page.PUBLIC_ACCESS,
                        archived_at__isnull=True,
                        is_folder=False,
                        then=1,
                    ),
                    output_field=IntegerField(),
                )
            ),
            private_pages=Count(
                Case(
                    When(
                        access=Page.PRIVATE_ACCESS,
                        archived_at__isnull=True,
                        is_folder=False,
                        then=1,
                    ),
                    output_field=IntegerField(),
                )
            ),
            archived_pages=Count(
                Case(When(archived_at__isnull=False, then=1), output_field=IntegerField())
            ),
        )
        return Response(stats, status=status.HTTP_200_OK)


class PageFavoriteViewSet(BaseViewSet):
    model = UserFavorite
    permission_classes = [ProjectPagePermission]

    def create(self, request, slug, project_id, page_id):
        page = getattr(request, "_target_page", None) or get_scoped_page(slug, project_id, page_id)
        if page is None or page.is_folder:
            return page_error_response(PageErrorCode.FAVORITE_INVALID, status.HTTP_400_BAD_REQUEST)

        UserFavorite.objects.get_or_create(
            workspace_id=page.workspace_id,
            project_id=project_id,
            entity_identifier=page_id,
            entity_type="page",
            user=request.user,
        )
        return Response(status=status.HTTP_204_NO_CONTENT)

    def destroy(self, request, slug, project_id, page_id):
        UserFavorite.objects.filter(
            project_id=project_id,
            user=request.user,
            workspace__slug=slug,
            entity_identifier=page_id,
            entity_type="page",
        ).delete(soft=False)
        return Response(status=status.HTTP_204_NO_CONTENT)


class PagesDescriptionViewSet(BaseViewSet):
    permission_classes = [ProjectPagePermission]

    def retrieve(self, request, slug, project_id, page_id):
        page = getattr(request, "_target_page", None) or get_scoped_page(slug, project_id, page_id)
        if page is None or page.is_folder:
            return page_error_response(PageErrorCode.NOT_FOUND, status.HTTP_404_NOT_FOUND)

        binary_data = page.description_binary

        def stream_data():
            if binary_data:
                yield binary_data
            else:
                yield b""

        response = StreamingHttpResponse(stream_data(), content_type="application/octet-stream")
        response["Content-Disposition"] = 'attachment; filename="page_description.bin"'
        return response

    def partial_update(self, request, slug, project_id, page_id):
        page = getattr(request, "_target_page", None) or get_scoped_page(slug, project_id, page_id)
        if page is None or page.is_folder:
            return page_error_response(PageErrorCode.NOT_FOUND, status.HTTP_404_NOT_FOUND)

        if page.is_locked:
            return Response(
                {
                    "error_code": ERROR_CODES["PAGE_LOCKED"],
                    "error_message": "PAGE_LOCKED",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        if page.archived_at:
            return Response(
                {
                    "error_code": ERROR_CODES["PAGE_ARCHIVED"],
                    "error_message": "PAGE_ARCHIVED",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        old_description_html = page.description_html
        existing_instance = json.dumps(
            {"description_html": old_description_html}, cls=DjangoJSONEncoder
        )

        serializer = PageBinaryUpdateSerializer(page, data=request.data, partial=True)
        if serializer.is_valid():
            updated = serializer.save(updated_by=request.user)

            if "description_html" in request.data:
                sync_page_entity_relations(updated, project_id=project_id, actor_id=request.user.id)
                notify_page_mentions(
                    page=updated,
                    project_id=project_id,
                    actor=request.user,
                    old_html=old_description_html,
                    new_html=updated.description_html,
                    workspace_slug=slug,
                )
                page_transaction.delay(
                    new_description_html=updated.description_html or "<p></p>",
                    old_description_html=old_description_html,
                    page_id=page_id,
                )

            # 直接同步执行轻量版本快照记录（仅 2 条 SQL 且自带异常隔离），避免开发/单机环境未起 Celery worker 时历史版本一直为空
            track_page_version(
                page_id=str(page_id),
                existing_instance=existing_instance,
                user_id=str(request.user.id),
            )
            return Response({"message": "Updated successfully"})
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


class PageDuplicateEndpoint(BaseAPIView):
    permission_classes = [ProjectPagePermission]

    def post(self, request, slug, project_id, page_id):
        source_page = getattr(request, "_target_page", None) or get_scoped_page(
            slug, project_id, page_id
        )
        if source_page is None:
            return page_error_response(PageErrorCode.NOT_FOUND, status.HTTP_404_NOT_FOUND)
        if source_page.is_folder:
            return Response({"error": "文件夹不支持直接创建副本"}, status=status.HTTP_400_BAD_REQUEST)
        if source_page.access == Page.PRIVATE_ACCESS and source_page.owned_by_id != request.user.id:
            return page_error_response(PageErrorCode.DUPLICATE_PRIVATE_FORBIDDEN, status.HTTP_403_FORBIDDEN)

        source_id = source_page.id
        new_page = Page.objects.create(
            workspace_id=source_page.workspace_id,
            name=f"{source_page.name or PAGE_UNTITLED_NAME}（副本）",
            description_html=source_page.description_html,
            description_json=source_page.description_json,
            description_binary=None,
            owned_by=request.user,
            access=source_page.access,
            color=source_page.color,
            parent_id=source_page.parent_id if not (source_page.parent and source_page.parent.archived_at) else None,
            is_folder=False,
            sort_order=source_page.sort_order + 500.0,
            view_props=source_page.view_props,
            logo_props=source_page.logo_props,
            created_by=request.user,
            updated_by=request.user,
        )

        # 仅挂载到当前授权的 project_id，避免跨项目越权挂载与变量遮蔽 Bug
        ProjectPage.objects.create(
            workspace_id=new_page.workspace_id,
            project_id=project_id,
            page_id=new_page.id,
            created_by_id=request.user.id,
            updated_by_id=request.user.id,
        )

        sync_page_entity_relations(new_page, project_id=project_id, actor_id=request.user.id)
        page_transaction.delay(
            new_description_html=new_page.description_html,
            old_description_html=None,
            page_id=new_page.id,
        )

        copy_s3_objects_of_description_and_assets.delay(
            entity_name="PAGE",
            entity_identifier=new_page.id,
            project_id=project_id,
            slug=slug,
            user_id=request.user.id,
            source_entity_identifier=source_id,
        )

        hydrated = (
            Page.objects.filter(pk=new_page.id)
            .select_related("owned_by", "parent")
            .annotate(
                is_favorite=Value(False),
                label_ids=Value([], output_field=ArrayField(UUIDField())),
                project_ids=Coalesce(
                    ArrayAgg(
                        "projects__id",
                        distinct=True,
                        filter=~Q(projects__id__isnull=True),
                    ),
                    Value([], output_field=ArrayField(UUIDField())),
                ),
            )
            .first()
        )
        return Response(PageDetailSerializer(hydrated).data, status=status.HTTP_201_CREATED)
