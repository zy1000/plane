# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Third party imports
import urllib.parse

from django.http import StreamingHttpResponse
from rest_framework import status
from rest_framework.response import Response
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser

from plane.utils.minio_utils import get_minio_utils
# Module imports
from ..base import BaseAPIView, BaseViewSet
from plane.db.models import FileAsset, Workspace, File
from plane.utils.network_zone import ZONE_DOWNLOAD_DENIED, legacy_file_restricted
from plane.app.permissions import (
    PermissionKey,
    has_workspace_permission,
    is_real_project_member,
    is_workspace_member,
)
from plane.app.views.asset.v2 import DEDICATED_DELETE_ENTITY_TYPES, _can_access_product_asset
from plane.app.serializers import FileAssetSerializer


def _resolve_asset_by_key(asset_key: str, *, workspace_id=None, created_by=None):
    """按完整 storage_key 反查 FileAsset。

    storage_key 现在由 ``FilePath`` 树 + ``FileAsset.filename`` 派生，无法直接做
    ``asset=`` 等值过滤。该旧接口仅供少量历史调用方使用，做一次性反查即可。
    """
    qs = FileAsset.objects.all()
    if workspace_id is not None:
        qs = qs.filter(workspace_id=workspace_id)
    if created_by is not None:
        qs = qs.filter(created_by=created_by)
    return [fa for fa in qs if fa.storage_key == asset_key]


def _can_mutate_legacy_workspace_asset(user, file_asset: FileAsset) -> bool:
    if not file_asset.workspace_id:
        return file_asset.created_by_id == user.id
    workspace = Workspace.objects.filter(id=file_asset.workspace_id).first()
    if workspace is None or not is_workspace_member(user, workspace.slug):
        return False
    if file_asset.entity_type in DEDICATED_DELETE_ENTITY_TYPES:
        return False
    if not _can_access_product_asset(user, file_asset, manage=True):
        return False
    if file_asset.entity_type == FileAsset.EntityTypeContext.WORKSPACE_LOGO:
        return has_workspace_permission(user, workspace.slug, PermissionKey.WORKSPACE_SETTINGS_EDIT)
    if file_asset.project_id:
        if not is_real_project_member(user, workspace.slug, str(file_asset.project_id)):
            return False
    return file_asset.created_by_id == user.id or has_workspace_permission(
        user, workspace.slug, PermissionKey.WORKSPACE_SETTINGS_EDIT
    )


class FileAssetEndpoint(BaseAPIView):
    parser_classes = (MultiPartParser, FormParser, JSONParser)

    """旧版 FileAsset 接口：仅保留带权限校验的 DELETE 供历史编辑器兜底，下线无调用的 GET/POST。"""

    def get(self, request, workspace_id, asset_key):
        return Response({"error": "Endpoint deprecated."}, status=status.HTTP_405_METHOD_NOT_ALLOWED)

    def post(self, request, slug):
        return Response({"error": "Endpoint deprecated."}, status=status.HTTP_405_METHOD_NOT_ALLOWED)

    def delete(self, request, workspace_id, asset_key):
        asset_key = str(workspace_id) + "/" + asset_key
        files = _resolve_asset_by_key(asset_key, workspace_id=workspace_id)
        if not files:
            return Response(status=status.HTTP_404_NOT_FOUND)
        file_asset = files[0]
        if not _can_mutate_legacy_workspace_asset(request.user, file_asset):
            return Response({"error": "You do not have permission to delete this asset."}, status=status.HTTP_403_FORBIDDEN)
        file_asset.is_deleted = True
        file_asset.save(update_fields=["is_deleted"])
        return Response(status=status.HTTP_204_NO_CONTENT)


class FileAssetViewSet(BaseViewSet):
    def restore(self, request, workspace_id, asset_key):
        asset_key = str(workspace_id) + "/" + asset_key
        files = _resolve_asset_by_key(asset_key, workspace_id=workspace_id)
        if not files:
            return Response(status=status.HTTP_404_NOT_FOUND)
        file_asset = files[0]
        if not _can_mutate_legacy_workspace_asset(request.user, file_asset):
            return Response({"error": "You do not have permission to restore this asset."}, status=status.HTTP_403_FORBIDDEN)
        file_asset.is_deleted = False
        file_asset.save(update_fields=["is_deleted"])
        return Response(status=status.HTTP_204_NO_CONTENT)


class UserAssetsEndpoint(BaseAPIView):
    parser_classes = (MultiPartParser, FormParser)

    def get(self, request, asset_key):
        return Response({"error": "Endpoint deprecated."}, status=status.HTTP_405_METHOD_NOT_ALLOWED)

    def post(self, request):
        return Response({"error": "Endpoint deprecated."}, status=status.HTTP_405_METHOD_NOT_ALLOWED)

    def delete(self, request, asset_key):
        files = _resolve_asset_by_key(asset_key, created_by=request.user)
        if not files:
            return Response(status=status.HTTP_404_NOT_FOUND)
        file_asset = files[0]
        file_asset.is_deleted = True
        file_asset.save(update_fields=["is_deleted"])
        return Response(status=status.HTTP_204_NO_CONTENT)


class FileAPIView(BaseAPIView):
    """遗留 File 接口已全仓下线（0 调用），拒绝所有请求。"""

    def post(self, request):
        return Response({"error": "Endpoint deprecated."}, status=status.HTTP_405_METHOD_NOT_ALLOWED)

    def delete(self, request):
        return Response({"error": "Endpoint deprecated."}, status=status.HTTP_405_METHOD_NOT_ALLOWED)
