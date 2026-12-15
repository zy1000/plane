# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from rest_framework.permissions import SAFE_METHODS, BasePermission

from plane.app.permissions.base import resolve_project_grant
from plane.app.permissions.keys import PermissionKey
from plane.db.models import Page
from plane.utils.page_tree import get_scoped_page, is_project_id_page_enabled


class ProjectPagePermission(BasePermission):
    """项目文档权限校验：
    1. 项目必须开启「文档」功能开关（研发模式开关 AND 项目开关）；
    2. 要求可访问本项目（is_member）；
    3. 必须具备动作对应的 project.page.* 细粒度权限（真实成员或工作区权限组授予对应 key，纯只读访客因无写 key 自动被拒）；
    4. 私有文档/文件夹仅所有者本人可访问与操作。
    """

    def has_permission(self, request, view):
        if request.user.is_anonymous:
            return False
        slug = view.kwargs.get("slug")
        project_id = view.kwargs.get("project_id")
        page_id = view.kwargs.get("page_id")

        if not is_project_id_page_enabled(slug, project_id):
            return False

        grant = resolve_project_grant(request.user, slug, str(project_id or ""))
        if not grant.is_member:
            return False

        if self._required_key(request, view) not in grant.keys:
            return False

        if page_id:
            page = get_scoped_page(slug, project_id, page_id)
            if not page:
                return False
            if page.access == Page.PRIVATE_ACCESS and page.owned_by_id != request.user.id:
                return False
            request._target_page = page
        return True

    def _required_key(self, request, view) -> str:
        action = getattr(view, "action", None)
        name = view.__class__.__name__
        if name == "PageFavoriteViewSet":
            return PermissionKey.PROJECT_PAGE_VIEW.value
        if name == "PageVersionEndpoint":
            if request.method in SAFE_METHODS:
                return PermissionKey.PROJECT_PAGE_VIEW.value
            return PermissionKey.PROJECT_PAGE_EDIT.value
        if name == "PageAttachmentEndpoint":
            return PermissionKey.PROJECT_PAGE_VIEW.value
        if name == "PageResolveEntitiesEndpoint":
            return PermissionKey.PROJECT_PAGE_VIEW.value
        if name == "PageRelationsViewSet":
            if request.method in SAFE_METHODS:
                return PermissionKey.PROJECT_PAGE_VIEW.value
            return PermissionKey.PROJECT_PAGE_EDIT.value
        if name in {"PageDuplicateEndpoint", "PageVersionCopyEndpoint"} or action == "create":
            return PermissionKey.PROJECT_PAGE_CREATE.value
        if action in {"list", "retrieve", "summary", "archived", "attachments", "search"}:
            return PermissionKey.PROJECT_PAGE_VIEW.value
        if action == "destroy":
            return PermissionKey.PROJECT_PAGE_DELETE.value
        if request.method in SAFE_METHODS:
            return PermissionKey.PROJECT_PAGE_VIEW.value
        return PermissionKey.PROJECT_PAGE_EDIT.value
