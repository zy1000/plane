# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Third party modules
from rest_framework import status
from rest_framework.response import Response

# Django modules
from django.db.models import Q
from django.db import IntegrityError

# Module imports
from plane.app.views.base import BaseAPIView
from plane.db.models import UserFavorite, Workspace
from plane.app.serializers import UserFavoriteSerializer
from plane.app.permissions import allow_workspace_member
from plane.app.permissions.base import _get_workspace
from plane.utils.visibility import visible_projects_q


def _workspace_favorites_queryset(request, workspace):
    return UserFavorite.objects.filter(user=request.user, workspace_id=workspace.id).filter(
        (Q(project__isnull=True) & ~Q(entity_type="page"))
        | (Q(project__isnull=False) & visible_projects_q(request.user, workspace, "project"))
    )


class WorkspaceFavoriteEndpoint(BaseAPIView):
    use_read_replica = True

    @allow_workspace_member
    def get(self, request, slug):
        workspace = _get_workspace(slug, request.user)
        if workspace is None:
            return Response([], status=status.HTTP_200_OK)
        favorites = _workspace_favorites_queryset(request, workspace)
        if str(request.GET.get("all", "")).lower() != "true":
            favorites = favorites.filter(parent__isnull=True)
        serializer = UserFavoriteSerializer(favorites, many=True, context={"request": request})
        return Response(serializer.data, status=status.HTTP_200_OK)

    @allow_workspace_member
    def post(self, request, slug):
        try:
            workspace = Workspace.objects.get(slug=slug)

            if request.data.get("entity_type") == "page":
                from plane.app.permissions.base import resolve_project_grant
                from plane.app.permissions.keys import PermissionKey
                from plane.db.models import Page
                from plane.utils.page_errors import PageErrorCode, page_error_response
                from plane.utils.page_tree import get_scoped_page, is_project_id_page_enabled

                target_page_id = request.data.get("entity_identifier")
                target_project_id = request.data.get("project_id")
                if not target_page_id or not target_project_id:
                    return page_error_response(PageErrorCode.FAVORITE_MISSING_IDS, status.HTTP_400_BAD_REQUEST)
                if not is_project_id_page_enabled(slug, target_project_id):
                    return page_error_response(PageErrorCode.FEATURE_DISABLED, status.HTTP_403_FORBIDDEN)
                grant = resolve_project_grant(request.user, slug, str(target_project_id))
                if not grant.is_member or PermissionKey.PROJECT_PAGE_VIEW.value not in grant.keys:
                    return page_error_response(PageErrorCode.FAVORITE_FORBIDDEN, status.HTTP_403_FORBIDDEN)
                page_obj = get_scoped_page(slug, target_project_id, target_page_id)
                if (
                    page_obj is None
                    or page_obj.is_folder
                    or (page_obj.access == Page.PRIVATE_ACCESS and page_obj.owned_by_id != request.user.id)
                ):
                    return page_error_response(PageErrorCode.FAVORITE_NOT_FOUND_OR_FORBIDDEN, status.HTTP_403_FORBIDDEN)

            # If the favorite exists return
            if request.data.get("entity_identifier"):
                user_favorites = UserFavorite.objects.filter(
                    workspace=workspace,
                    user_id=request.user.id,
                    entity_type=request.data.get("entity_type"),
                    entity_identifier=request.data.get("entity_identifier"),
                ).first()

                # If the favorite exists return
                if user_favorites:
                    serializer = UserFavoriteSerializer(user_favorites, context={"request": request})
                    return Response(serializer.data, status=status.HTTP_200_OK)

            # else create a new favorite
            serializer = UserFavoriteSerializer(data=request.data, context={"request": request})
            if serializer.is_valid():
                serializer.save(
                    user_id=request.user.id,
                    workspace=workspace,
                    project_id=request.data.get("project_id", None),
                )
                return Response(serializer.data, status=status.HTTP_200_OK)
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
        except IntegrityError:
            return Response({"error": "Favorite already exists"}, status=status.HTTP_400_BAD_REQUEST)

    @allow_workspace_member
    def patch(self, request, slug, favorite_id):
        favorite = UserFavorite.objects.get(user=request.user, workspace__slug=slug, pk=favorite_id)
        serializer = UserFavoriteSerializer(favorite, data=request.data, partial=True)
        if serializer.is_valid():
            serializer.save()
            return Response(serializer.data, status=status.HTTP_200_OK)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    @allow_workspace_member
    def delete(self, request, slug, favorite_id):
        favorite = UserFavorite.objects.get(user=request.user, workspace__slug=slug, pk=favorite_id)
        favorite.delete(soft=False)
        return Response(status=status.HTTP_204_NO_CONTENT)


class WorkspaceFavoriteGroupEndpoint(BaseAPIView):
    use_read_replica = True

    @allow_workspace_member
    def get(self, request, slug, favorite_id):
        workspace = _get_workspace(slug, request.user)
        if workspace is None:
            return Response([], status=status.HTTP_200_OK)
        favorites = _workspace_favorites_queryset(request, workspace).filter(parent_id=favorite_id)
        serializer = UserFavoriteSerializer(favorites, many=True, context={"request": request})
        return Response(serializer.data, status=status.HTTP_200_OK)
