from __future__ import annotations

import io
import os
from uuid import UUID
import zipfile

from django.conf import settings
from django.db.models import Count, Sum
from django.http import StreamingHttpResponse
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.response import Response

from plane.app.permissions import PermissionKey, allow_fine_permission
from plane.app.serializers.filestore_explorer import (
    AssetRenameSerializer,
    BatchCopySerializer,
    BatchDeleteSerializer,
    BatchMoveSerializer,
    FilestoreSearchQuerySerializer,
    FolderBreadcrumbQuerySerializer,
    FolderCreateSerializer,
    FolderListQuerySerializer,
    FolderRenameSerializer,
    MarkUploadedSerializer,
    UploadAssetSerializer,
)
from plane.app.views.base import BaseViewSet
from plane.bgtasks.storage_metadata_task import get_asset_object_metadata
from plane.db.models import FileAsset, Project
from plane.db.models.asset import FilePath
from plane.settings.storage import S3Storage
from plane.utils.network_zone import ZONE_DOWNLOAD_DENIED, can_download_asset, split_downloadable
from plane.utils.asset_path import _sanitize_filename
from plane.utils.asset_upload import presigned_post_for_asset
from plane.utils.asset_versions import (
    ensure_uploads_bucket_versioning,
    mark_asset_physically_deleted,
    mark_asset_temporarily_deleted,
    record_latest_object_version,
    summarize_assets_version_and_modifier,
)
from plane.utils.folder_ops import (
    FILESTORE_ENTITY_TYPE,
    FILESTORE_ROOT_ENTITY_TYPE,
    USER_FOLDER_ENTITY_TYPE,
    copy_assets,
    copy_folders,
    create_user_folder,
    delete_user_folder,
    detect_asset_conflicts,
    detect_folder_conflicts,
    ensure_filestore_root,
    is_folder_in_filestore_scope,
    move_assets,
    move_folders,
    prune_nested_selection,
    rename_asset_file,
    rename_user_folder,
)
from plane.utils.onlyoffice_sessions import has_active_session
from plane.utils.paginator import CustomPaginator


def _user_display_name(user) -> str | None:
    if not user:
        return None
    return getattr(user, "display_name", None) or getattr(user, "email", None)


def _serialize_asset(
    asset: FileAsset,
    request=None,
    summary: dict | None = None,
) -> dict:
    """``request`` 传了才算 can_download（列表 / 搜索用）；单个响应默认 True。"""
    attrs = asset.attributes or {}
    if summary is None:
        summary = summarize_assets_version_and_modifier([asset]).get(str(asset.id)) or {}
    created_by = asset.created_by
    updated_by = summary.get("updated_by") or getattr(asset, "updated_by", None) or created_by
    version_number = int(summary.get("version_number") or 1)
    current_version_alias = summary.get("current_version_alias")
    current_version_label = summary.get("current_version_label") or f"V{version_number}"
    return {
        "can_download": can_download_asset(request, asset) if request is not None else True,
        "id": str(asset.id),
        "name": asset.filename or attrs.get("name") or "",
        "filename": asset.filename or "",
        "size": int(asset.size or attrs.get("size") or 0),
        "type": attrs.get("type") or "",
        "attributes": attrs,
        "is_uploaded": bool(asset.is_uploaded),
        "version_id": asset.version_id,
        "version_number": version_number,
        "current_version_alias": current_version_alias,
        "current_version_label": current_version_label,
        "created_at": asset.created_at,
        "updated_at": asset.updated_at,
        "created_by_id": str(asset.created_by_id) if asset.created_by_id else None,
        "created_by_name": _user_display_name(created_by),
        "created_by_avatar": created_by.avatar_url if created_by else None,
        "updated_by_id": str(updated_by.id) if updated_by else None,
        "updated_by_name": _user_display_name(updated_by),
        "updated_by_avatar": updated_by.avatar_url if updated_by else None,
        "parent_folder_id": asset.path_id,
    }


def _serialize_folder(folder: FilePath) -> dict:
    return {
        "id": folder.pk,
        "name": folder.name,
        "entity_type": folder.entity_type,
        "parent_id": folder.parent_id,
        "updated_at": None,
        "is_root": folder.entity_type == FILESTORE_ROOT_ENTITY_TYPE,
    }


def _build_relative_path(
    folder_id: int | None,
    node_map: dict[int, tuple[str, int | None, str]],
) -> str:
    """从 ``folder_id`` 沿 parent 链上溯到 FILESTORE_ROOT（不含），返回 ``A/B`` 形态。

    ``node_map`` 形如 ``{id: (name, parent_id, entity_type)}``，已在调用前一次性预热。
    """
    segments: list[str] = []
    cur = folder_id
    while cur is not None:
        item = node_map.get(cur)
        if item is None:
            break
        name, parent_id, etype = item
        if etype == FILESTORE_ROOT_ENTITY_TYPE:
            break
        if name:
            segments.append(name)
        cur = parent_id
    segments.reverse()
    return "/".join(segments)


class FilestoreExplorerViewSet(BaseViewSet):
    model = FileAsset
    pagination_class = CustomPaginator

    def _project_for_scope(self, slug: str, project_id) -> Project:
        return Project.objects.only("id", "workspace_id").get(
            id=project_id, workspace__slug=slug
        )

    def _root_folder(self, slug: str, project_id) -> tuple[Project, FilePath]:
        project = self._project_for_scope(slug=slug, project_id=project_id)
        root = ensure_filestore_root(
            workspace_id=str(project.workspace_id), project_id=str(project.id)
        )
        return project, root

    def _resolve_folder(
        self,
        *,
        slug: str,
        project_id,
        folder_id: int | None,
        allow_root: bool = True,
    ) -> tuple[Project, FilePath]:
        project, root = self._root_folder(slug=slug, project_id=project_id)
        if folder_id is None:
            return project, root

        folder = FilePath.objects.filter(pk=folder_id).select_related("parent").first()
        if folder is None:
            raise FilePath.DoesNotExist
        if not is_folder_in_filestore_scope(
            folder,
            workspace_id=str(project.workspace_id),
            project_id=str(project.id),
        ):
            raise FilePath.DoesNotExist
        if not allow_root and folder.entity_type == FILESTORE_ROOT_ENTITY_TYPE:
            raise ValueError("Filestore root can not be modified")
        return project, folder

    def _serialize_tree(self, root: FilePath, project: Project | None = None) -> dict:
        nodes = list(
            root.get_descendants(include_self=True)
            .filter(
                entity_type__in=[FILESTORE_ROOT_ENTITY_TYPE, USER_FOLDER_ENTITY_TYPE]
            )
            .order_by("lft")
        )
        payload_by_id = {}
        for node in nodes:
            payload = _serialize_folder(node)
            payload["children"] = []
            payload["file_count"] = 0
            payload_by_id[node.pk] = payload

        if project is not None and payload_by_id:
            direct_counts = dict(
                FileAsset.objects.filter(
                    workspace_id=project.workspace_id,
                    project_id=project.id,
                    entity_type=FILESTORE_ENTITY_TYPE,
                    is_deleted=False,
                    is_uploaded=True,
                    path_id__in=payload_by_id.keys(),
                )
                .values_list("path_id")
                .annotate(file_count=Count("id"))
            )
            for folder_id, count in direct_counts.items():
                if folder_id in payload_by_id:
                    payload_by_id[folder_id]["file_count"] = int(count or 0)

        for node in nodes:
            if node.parent_id and node.parent_id in payload_by_id:
                payload_by_id[node.parent_id]["children"].append(payload_by_id[node.pk])

        # 按后序自底向上汇总每个目录的递归文件数，并按名称排序同级子节点
        def _accumulate(item: dict) -> int:
            children = item.get("children", [])
            children.sort(key=lambda child: (child.get("name") or "").lower())
            total = int(item.get("file_count") or 0)
            for child in children:
                total += _accumulate(child)
            item["file_count"] = total
            return total

        root_payload = payload_by_id.get(root.pk) or (
            _serialize_folder(root) | {"children": [], "file_count": 0}
        )
        _accumulate(root_payload)
        return root_payload

    @staticmethod
    def _parse_uuid_list(raw: str) -> list[str]:
        if not raw:
            return []
        output: list[str] = []
        for token in raw.split(","):
            token = token.strip()
            if not token:
                continue
            output.append(str(UUID(token)))
        return output

    @staticmethod
    def _parse_int_list(raw: str) -> list[int]:
        if not raw:
            return []
        output: list[int] = []
        for token in raw.split(","):
            token = token.strip()
            if not token:
                continue
            output.append(int(token))
        return output

    @staticmethod
    def _asset_in_scope(asset: FileAsset, workspace_id: str, project_id: str) -> bool:
        if asset.path is None:
            return False
        return is_folder_in_filestore_scope(
            asset.path, workspace_id=workspace_id, project_id=project_id
        )

    @staticmethod
    def _active_onlyoffice_asset_ids(assets) -> list[str]:
        return [
            str(asset.id)
            for asset in assets
            if has_active_session(asset.attributes)
        ]

    def _active_onlyoffice_assets_in_folder(
        self,
        *,
        folder: FilePath,
        project: Project,
    ) -> list[str]:
        folder_ids = folder.get_descendants(include_self=True).values_list(
            "id", flat=True
        )
        assets = FileAsset.objects.filter(
            workspace_id=project.workspace_id,
            project_id=project.id,
            entity_type=FILESTORE_ENTITY_TYPE,
            is_deleted=False,
            is_uploaded=True,
            path_id__in=folder_ids,
        ).only("id", "attributes")
        return self._active_onlyoffice_asset_ids(assets)

    @staticmethod
    def _editing_conflict(asset_ids: list[str]) -> Response:
        return Response(
            {
                "error": "文件正在在线编辑，暂不能执行此操作",
                "asset_ids": asset_ids,
            },
            status=status.HTTP_409_CONFLICT,
        )

    @staticmethod
    def _build_zip_asset_name(
        asset: FileAsset, root: FilePath, used_names: set[str]
    ) -> str:
        filename = (asset.attributes or {}).get("name") or asset.filename or "file"
        filename = _sanitize_filename(filename)
        segments: list[str] = []
        node = asset.path
        while node is not None and node.pk != root.pk:
            if node.entity_type == USER_FOLDER_ENTITY_TYPE:
                segments.append(_sanitize_filename(node.name or "folder"))
            node = node.parent
        segments.reverse()

        candidate = "/".join([*segments, filename]) if segments else filename
        if candidate not in used_names:
            used_names.add(candidate)
            return candidate

        base, ext = os.path.splitext(candidate)
        counter = 1
        while True:
            deduped = f"{base} ({counter}){ext}"
            if deduped not in used_names:
                used_names.add(deduped)
                return deduped
            counter += 1

    @action(detail=False, methods=["post"], url_path="ensure-root")
    @allow_fine_permission(PermissionKey.PROJECT_FILESTORE_VIEW)
    def ensure_root(self, request, slug, project_id):
        project, root = self._root_folder(slug=slug, project_id=project_id)
        storage = S3Storage(request=request)
        if not ensure_uploads_bucket_versioning(storage):
            return Response(
                {"error": "Failed to enable uploads bucket versioning"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
        return Response(
            {
                "workspace_id": str(project.workspace_id),
                "project_id": str(project.id),
                "root_folder": _serialize_folder(root),
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["get"], url_path="list")
    @allow_fine_permission(PermissionKey.PROJECT_FILESTORE_VIEW)
    def list_folder(self, request, slug, project_id):
        query_serializer = FolderListQuerySerializer(data=request.query_params)
        query_serializer.is_valid(raise_exception=True)
        folder_id = query_serializer.validated_data.get("folder_id")
        name_filter = query_serializer.validated_data.get("name__icontains")

        project, folder = self._resolve_folder(
            slug=slug, project_id=project_id, folder_id=folder_id
        )

        folders = (
            FilePath.objects.filter(parent=folder, entity_type=USER_FOLDER_ENTITY_TYPE)
            .prefetch_related("files")
            .order_by("name")
        )
        if name_filter:
            folders = folders.filter(name__icontains=name_filter)

        file_assets = FileAsset.objects.filter(
            workspace_id=project.workspace_id,
            project_id=project.id,
            entity_type=FILESTORE_ENTITY_TYPE,
            path=folder,
            is_deleted=False,
            is_uploaded=True,
        ).select_related("created_by", "updated_by", "path")
        if name_filter:
            file_assets = file_assets.filter(attributes__name__icontains=name_filter)
        file_assets = file_assets.order_by("-created_at")

        paginator = self.pagination_class()
        paginated = list(paginator.paginate_queryset(file_assets, request) or [])
        summaries = summarize_assets_version_and_modifier(paginated)

        return Response(
            {
                "current_folder": _serialize_folder(folder),
                "folders": [_serialize_folder(item) for item in folders],
                "files": {
                    "count": file_assets.count(),
                    "data": [
                        _serialize_asset(item, request, summary=summaries.get(str(item.id)))
                        for item in paginated
                    ],
                },
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["get"], url_path="tree")
    @allow_fine_permission(PermissionKey.PROJECT_FILESTORE_VIEW)
    def folder_tree(self, request, slug, project_id):
        project, root = self._root_folder(slug=slug, project_id=project_id)
        return Response(
            {"tree": self._serialize_tree(root, project=project)},
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["get"], url_path="breadcrumb")
    @allow_fine_permission(PermissionKey.PROJECT_FILESTORE_VIEW)
    def breadcrumb(self, request, slug, project_id):
        query_serializer = FolderBreadcrumbQuerySerializer(data=request.query_params)
        query_serializer.is_valid(raise_exception=True)
        folder_id = query_serializer.validated_data["folder_id"]
        project, folder = self._resolve_folder(
            slug=slug, project_id=project_id, folder_id=folder_id
        )

        breadcrumbs = []
        node = folder
        while node is not None:
            if node.entity_type in [
                FILESTORE_ROOT_ENTITY_TYPE,
                USER_FOLDER_ENTITY_TYPE,
            ]:
                breadcrumbs.append(_serialize_folder(node))
            if node.entity_type == FILESTORE_ROOT_ENTITY_TYPE:
                break
            node = node.parent

        if (
            not breadcrumbs
            or breadcrumbs[-1]["entity_type"] != FILESTORE_ROOT_ENTITY_TYPE
        ):
            return Response(
                {"error": "Folder is out of filestore scope"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        breadcrumbs.reverse()
        return Response(
            {
                "workspace_id": str(project.workspace_id),
                "project_id": str(project.id),
                "breadcrumbs": breadcrumbs,
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["get"], url_path="folder-stats")
    @allow_fine_permission(PermissionKey.PROJECT_FILESTORE_VIEW)
    def folder_stats(self, request, slug, project_id):
        """
        Recursive size + direct/recursive object counts for a folder.

        - Recursive size & file count walk the MPTT subtree (`get_descendants`).
        - Direct counts only consider this folder's immediate children.
        Used by the MinIO-style header to populate Size / Objects.
        """
        query_serializer = FolderBreadcrumbQuerySerializer(data=request.query_params)
        query_serializer.is_valid(raise_exception=True)
        folder_id = query_serializer.validated_data["folder_id"]

        project, folder = self._resolve_folder(
            slug=slug, project_id=project_id, folder_id=folder_id
        )

        descendant_ids = list(
            folder.get_descendants(include_self=True).values_list("id", flat=True)
        )

        recursive_aggregates = FileAsset.objects.filter(
            workspace_id=project.workspace_id,
            project_id=project.id,
            entity_type=FILESTORE_ENTITY_TYPE,
            is_deleted=False,
            is_uploaded=True,
            path_id__in=descendant_ids,
        ).aggregate(
            recursive_size=Sum("size"),
            recursive_file_count=Count("id"),
        )

        direct_folder_count = FilePath.objects.filter(
            parent=folder,
            entity_type=USER_FOLDER_ENTITY_TYPE,
        ).count()

        direct_file_count = FileAsset.objects.filter(
            workspace_id=project.workspace_id,
            project_id=project.id,
            entity_type=FILESTORE_ENTITY_TYPE,
            path=folder,
            is_deleted=False,
            is_uploaded=True,
        ).count()

        return Response(
            {
                "folder_id": folder.pk,
                "recursive_size": int(recursive_aggregates["recursive_size"] or 0),
                "recursive_file_count": int(
                    recursive_aggregates["recursive_file_count"] or 0
                ),
                "direct_folder_count": int(direct_folder_count),
                "direct_file_count": int(direct_file_count),
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["post"], url_path="folder")
    @allow_fine_permission(PermissionKey.PROJECT_FILESTORE_EDIT)
    def create_folder(self, request, slug, project_id):
        serializer = FolderCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        parent_folder_id = serializer.validated_data["parent_folder_id"]
        folder_name = serializer.validated_data["name"]

        project, parent_folder = self._resolve_folder(
            slug=slug, project_id=project_id, folder_id=parent_folder_id
        )

        try:
            folder = create_user_folder(
                parent=parent_folder,
                name=folder_name,
                workspace_id=str(project.workspace_id),
                project_id=str(project.id),
            )
        except ValueError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        return Response(
            {"folder": _serialize_folder(folder)},
            status=status.HTTP_201_CREATED,
        )

    @allow_fine_permission(PermissionKey.PROJECT_FILESTORE_EDIT)
    def rename_folder(self, request, slug, project_id, folder_id):
        serializer = FolderRenameSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        folder_name = serializer.validated_data["name"]

        folder = FilePath.objects.filter(pk=folder_id).first()
        if folder is None:
            return Response(
                {"error": "Folder not found"}, status=status.HTTP_404_NOT_FOUND
            )
        if folder.entity_type != USER_FOLDER_ENTITY_TYPE:
            return Response(
                {"error": "Only user folder can be renamed"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        project = self._project_for_scope(slug=slug, project_id=project_id)
        active_asset_ids = self._active_onlyoffice_assets_in_folder(
            folder=folder,
            project=project,
        )
        if active_asset_ids:
            return self._editing_conflict(active_asset_ids)
        storage = S3Storage(request=request)
        try:
            folder = rename_user_folder(
                folder=folder,
                new_name=folder_name,
                storage=storage,
                workspace_id=str(project.workspace_id),
                project_id=str(project.id),
                updated_by_id=request.user.id,
            )
        except ValueError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except RuntimeError as exc:
            return Response(
                {"error": str(exc)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

        return Response(
            {"folder": _serialize_folder(folder)}, status=status.HTTP_200_OK
        )

    @allow_fine_permission(PermissionKey.PROJECT_FILESTORE_DELETE)
    def delete_folder(self, request, slug, project_id, folder_id):
        folder = FilePath.objects.filter(pk=folder_id).first()
        if folder is None:
            return Response(
                {"error": "Folder not found"}, status=status.HTTP_404_NOT_FOUND
            )
        if folder.entity_type != USER_FOLDER_ENTITY_TYPE:
            return Response(
                {"error": "Only user folder can be deleted"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        project = self._project_for_scope(slug=slug, project_id=project_id)
        active_asset_ids = self._active_onlyoffice_assets_in_folder(
            folder=folder,
            project=project,
        )
        if active_asset_ids:
            return self._editing_conflict(active_asset_ids)
        storage = S3Storage(request=request)
        try:
            delete_user_folder(
                folder=folder,
                storage=storage,
                workspace_id=str(project.workspace_id),
                project_id=str(project.id),
            )
        except ValueError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=False, methods=["post"], url_path="upload")
    @allow_fine_permission(PermissionKey.PROJECT_FILESTORE_EDIT)
    def upload(self, request, slug, project_id):
        serializer = UploadAssetSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        parent_folder_id = serializer.validated_data["parent_folder_id"]
        _, parent_folder = self._resolve_folder(
            slug=slug, project_id=project_id, folder_id=parent_folder_id
        )
        project = self._project_for_scope(slug=slug, project_id=project_id)

        file_name = serializer.validated_data["name"]
        file_type = serializer.validated_data.get("type") or "application/octet-stream"
        file_size = int(
            serializer.validated_data.get("size") or settings.FILE_SIZE_LIMIT
        )
        size_limit = min(file_size, settings.FILE_SIZE_LIMIT)

        storage = S3Storage(request=request)
        if not ensure_uploads_bucket_versioning(storage):
            return Response(
                {"error": "Failed to enable uploads bucket versioning"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        asset = FileAsset.objects.create(
            attributes={"name": file_name, "type": file_type, "size": size_limit},
            size=size_limit,
            workspace_id=project.workspace_id,
            project_id=project.id,
            created_by=request.user,
            entity_type=FILESTORE_ENTITY_TYPE,
            path=parent_folder,
        )

        presigned_url = presigned_post_for_asset(
            request=request,
            asset=asset,
            file_type=file_type,
            file_size=size_limit,
        )
        return Response(
            {
                "upload_data": presigned_url,
                "asset_id": str(asset.id),
                "asset": _serialize_asset(asset),
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["patch"], url_path="(?P<asset_id>[^/.]+)/uploaded")
    @allow_fine_permission(PermissionKey.PROJECT_FILESTORE_EDIT)
    def mark_uploaded(self, request, slug, project_id, asset_id):
        serializer = MarkUploadedSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        project = self._project_for_scope(slug=slug, project_id=project_id)
        asset = (
            FileAsset.objects.filter(
                pk=asset_id,
                workspace_id=project.workspace_id,
                project_id=project.id,
                entity_type=FILESTORE_ENTITY_TYPE,
                is_deleted=False,
            )
            .select_related("path")
            .first()
        )
        if asset is None:
            return Response(
                {"error": "Asset not found"}, status=status.HTTP_404_NOT_FOUND
            )
        if not self._asset_in_scope(
            asset,
            workspace_id=str(project.workspace_id),
            project_id=str(project.id),
        ):
            return Response(
                {"error": "Asset is out of filestore scope"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if has_active_session(asset.attributes):
            return self._editing_conflict([str(asset.id)])

        asset.is_uploaded = True
        if not asset.storage_metadata:
            get_asset_object_metadata.delay(asset_id=str(asset.id))
        attributes = serializer.validated_data.get("attributes")
        update_fields = ["is_uploaded"]
        if attributes:
            asset.attributes = attributes
            update_fields.append("attributes")
        asset.save(update_fields=update_fields)
        if asset.storage_key:
            storage = S3Storage(request=request)
            if not ensure_uploads_bucket_versioning(storage):
                return Response(
                    {"error": "Failed to enable uploads bucket versioning"},
                    status=status.HTTP_500_INTERNAL_SERVER_ERROR,
                )
            record_latest_object_version(
                asset=asset,
                storage=storage,
                created_by_id=request.user.id,
            )
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=False, methods=["patch"], url_path="(?P<asset_id>[^/.]+)/rename")
    @allow_fine_permission(PermissionKey.PROJECT_FILESTORE_EDIT)
    def rename_asset(self, request, slug, project_id, asset_id):
        serializer = AssetRenameSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        project = self._project_for_scope(slug=slug, project_id=project_id)
        asset = (
            FileAsset.objects.filter(
                pk=asset_id,
                workspace_id=project.workspace_id,
                project_id=project.id,
                entity_type=FILESTORE_ENTITY_TYPE,
                is_deleted=False,
                is_uploaded=True,
            )
            .select_related("path", "created_by", "updated_by")
            .first()
        )
        if asset is None:
            return Response(
                {"error": "Asset not found"}, status=status.HTTP_404_NOT_FOUND
            )
        if not self._asset_in_scope(
            asset,
            workspace_id=str(project.workspace_id),
            project_id=str(project.id),
        ):
            return Response(
                {"error": "Asset is out of filestore scope"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if has_active_session(asset.attributes):
            return self._editing_conflict([str(asset.id)])

        storage = S3Storage(request=request)
        try:
            asset = rename_asset_file(
                asset=asset,
                new_name=serializer.validated_data["name"],
                storage=storage,
                workspace_id=str(project.workspace_id),
                project_id=str(project.id),
                updated_by_id=request.user.id,
            )
            asset.updated_by = request.user
        except FileExistsError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_409_CONFLICT)
        except ValueError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except RuntimeError as exc:
            return Response(
                {"error": str(exc)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

        return Response({"asset": _serialize_asset(asset)}, status=status.HTTP_200_OK)

    @action(detail=False, methods=["post"], url_path="batch-delete")
    @allow_fine_permission(PermissionKey.PROJECT_FILESTORE_DELETE)
    def batch_delete(self, request, slug, project_id):
        serializer = BatchDeleteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        project = self._project_for_scope(slug=slug, project_id=project_id)

        assets = list(
            FileAsset.objects.filter(
                id__in=serializer.validated_data["asset_ids"],
                workspace_id=project.workspace_id,
                project_id=project.id,
                entity_type=FILESTORE_ENTITY_TYPE,
                is_deleted=False,
            ).select_related("path")
        )
        assets = [
            asset
            for asset in assets
            if self._asset_in_scope(
                asset,
                workspace_id=str(project.workspace_id),
                project_id=str(project.id),
            )
        ]
        active_asset_ids = self._active_onlyoffice_asset_ids(assets)
        if active_asset_ids:
            return self._editing_conflict(active_asset_ids)

        deleted_ids = []
        delete_mode = serializer.validated_data.get("delete_mode", "physical")
        storage = S3Storage(request=request) if delete_mode == "physical" else None
        for asset in assets:
            if delete_mode == "temporary":
                mark_asset_temporarily_deleted(asset)
            else:
                if not mark_asset_physically_deleted(asset, storage):
                    return Response(
                        {"error": "Failed to delete object versions"},
                        status=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    )
            deleted_ids.append(str(asset.id))

        return Response({"deleted_ids": deleted_ids}, status=status.HTTP_200_OK)

    def _resolve_user_folders_for_batch(
        self,
        *,
        slug: str,
        project_id,
        folder_ids: list[int],
    ) -> list[FilePath]:
        folders: list[FilePath] = []
        seen: set[int] = set()
        for fid in folder_ids:
            if fid in seen:
                continue
            seen.add(fid)
            _, folder = self._resolve_folder(
                slug=slug,
                project_id=project_id,
                folder_id=fid,
                allow_root=False,
            )
            if folder.entity_type != USER_FOLDER_ENTITY_TYPE:
                raise ValueError("只能操作用户创建的文件夹")
            folders.append(folder)
        return folders

    def _active_onlyoffice_assets_in_batch(
        self,
        *,
        folders: list[FilePath],
        assets: list[FileAsset],
        project: Project,
    ) -> list[str]:
        active_ids: list[str] = list(self._active_onlyoffice_asset_ids(assets))
        seen = set(active_ids)
        for folder in folders:
            for aid in self._active_onlyoffice_assets_in_folder(
                folder=folder, project=project
            ):
                if aid not in seen:
                    seen.add(aid)
                    active_ids.append(aid)
        return active_ids

    @action(detail=False, methods=["post"], url_path="batch-copy")
    @allow_fine_permission(PermissionKey.PROJECT_FILESTORE_EDIT)
    def batch_copy(self, request, slug, project_id):
        serializer = BatchCopySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        project, target_folder = self._resolve_folder(
            slug=slug,
            project_id=project_id,
            folder_id=serializer.validated_data["target_folder_id"],
        )

        asset_ids = serializer.validated_data.get("asset_ids") or []
        folder_ids = serializer.validated_data.get("folder_ids") or []
        on_conflict = serializer.validated_data.get("on_conflict", "rename")

        try:
            folders = self._resolve_user_folders_for_batch(
                slug=slug, project_id=project_id, folder_ids=folder_ids
            )
        except FilePath.DoesNotExist:
            return Response(
                {"error": "文件夹不存在或不属于当前项目"},
                status=status.HTTP_404_NOT_FOUND,
            )
        except ValueError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        assets = []
        if asset_ids:
            raw_assets = list(
                FileAsset.objects.filter(
                    id__in=asset_ids,
                    workspace_id=project.workspace_id,
                    project_id=project.id,
                    entity_type=FILESTORE_ENTITY_TYPE,
                    is_deleted=False,
                    is_uploaded=True,
                ).select_related("path")
            )
            assets = [
                asset
                for asset in raw_assets
                if self._asset_in_scope(
                    asset,
                    workspace_id=str(project.workspace_id),
                    project_id=str(project.id),
                )
            ]

        folders, assets = prune_nested_selection(folders, assets)
        active_asset_ids = self._active_onlyoffice_assets_in_batch(
            folders=folders, assets=assets, project=project
        )
        if active_asset_ids:
            return self._editing_conflict(active_asset_ids)

        if on_conflict == "cancel":
            conflicts = [
                *detect_folder_conflicts(
                    folders=folders, target_folder=target_folder, mode="copy"
                ),
                *detect_asset_conflicts(
                    assets=assets, target_folder=target_folder, mode="copy"
                ),
            ]
            if conflicts:
                return Response(
                    {
                        "copied_ids": [],
                        "copied_folder_ids": [],
                        "conflicts": conflicts,
                    },
                    status=status.HTTP_409_CONFLICT,
                )

        storage = S3Storage(request=request)
        copied_folder_ids: list[int] = []
        copied_ids: list[str] = []
        try:
            if folders:
                folder_res = copy_folders(
                    folders=folders,
                    target_folder=target_folder,
                    storage=storage,
                    workspace_id=str(project.workspace_id),
                    project_id=str(project.id),
                    on_conflict="rename",
                    created_by_id=request.user.id,
                )
                copied_folder_ids.extend(folder_res.get("copied_folder_ids", []))
                copied_ids.extend(folder_res.get("copied_asset_ids", []))
            if assets:
                asset_res = copy_assets(
                    assets=assets,
                    target_folder=target_folder,
                    storage=storage,
                    workspace_id=str(project.workspace_id),
                    project_id=str(project.id),
                    on_conflict="rename",
                    created_by_id=request.user.id,
                )
                copied_ids.extend(asset_res.get("copied_ids", []))
        except ValueError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except RuntimeError as exc:
            return Response(
                {"error": str(exc)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

        return Response(
            {
                "copied_ids": copied_ids,
                "copied_folder_ids": copied_folder_ids,
                "conflicts": [],
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["post"], url_path="batch-move")
    @allow_fine_permission(PermissionKey.PROJECT_FILESTORE_EDIT)
    def batch_move(self, request, slug, project_id):
        serializer = BatchMoveSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        project, target_folder = self._resolve_folder(
            slug=slug,
            project_id=project_id,
            folder_id=serializer.validated_data["target_folder_id"],
        )

        asset_ids = serializer.validated_data.get("asset_ids") or []
        folder_ids = serializer.validated_data.get("folder_ids") or []
        on_conflict = serializer.validated_data.get("on_conflict", "rename")

        try:
            folders = self._resolve_user_folders_for_batch(
                slug=slug, project_id=project_id, folder_ids=folder_ids
            )
        except FilePath.DoesNotExist:
            return Response(
                {"error": "文件夹不存在或不属于当前项目"},
                status=status.HTTP_404_NOT_FOUND,
            )
        except ValueError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        for folder in folders:
            if target_folder.pk == folder.pk or target_folder.is_descendant_of(folder):
                return Response(
                    {"error": "不能将文件夹移动到自身或其子目录下"},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        assets = []
        if asset_ids:
            raw_assets = list(
                FileAsset.objects.filter(
                    id__in=asset_ids,
                    workspace_id=project.workspace_id,
                    project_id=project.id,
                    entity_type=FILESTORE_ENTITY_TYPE,
                    is_deleted=False,
                    is_uploaded=True,
                ).select_related("path")
            )
            assets = [
                asset
                for asset in raw_assets
                if self._asset_in_scope(
                    asset,
                    workspace_id=str(project.workspace_id),
                    project_id=str(project.id),
                )
            ]

        folders, assets = prune_nested_selection(folders, assets)
        active_asset_ids = self._active_onlyoffice_assets_in_batch(
            folders=folders, assets=assets, project=project
        )
        if active_asset_ids:
            return self._editing_conflict(active_asset_ids)

        folder_conflicts = (
            detect_folder_conflicts(
                folders=folders, target_folder=target_folder, mode="move"
            )
            if folders
            else []
        )
        asset_conflicts = (
            detect_asset_conflicts(
                assets=assets, target_folder=target_folder, mode="move"
            )
            if assets
            else []
        )

        if on_conflict == "cancel" and (folder_conflicts or asset_conflicts):
            return Response(
                {
                    "moved_ids": [],
                    "moved_folder_ids": [],
                    "conflicts": [*folder_conflicts, *asset_conflicts],
                },
                status=status.HTTP_409_CONFLICT,
            )

        if on_conflict == "overwrite" and folder_conflicts:
            return Response(
                {"error": "文件夹同名时仅支持自动重命名"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if on_conflict == "overwrite" and assets:
            source_names = {
                asset.filename
                or (asset.attributes or {}).get("name")
                or "file"
                for asset in assets
            }
            overwritten_assets = FileAsset.objects.filter(
                workspace_id=project.workspace_id,
                project_id=project.id,
                entity_type=FILESTORE_ENTITY_TYPE,
                path=target_folder,
                filename__in=source_names,
                is_deleted=False,
            ).exclude(id__in=[asset.id for asset in assets])
            active_overwritten_ids = self._active_onlyoffice_asset_ids(
                overwritten_assets
            )
            if active_overwritten_ids:
                return self._editing_conflict(active_overwritten_ids)

        storage = S3Storage(request=request)
        moved_folder_ids: list[int] = []
        moved_ids: list[str] = []
        try:
            if folders:
                folder_res = move_folders(
                    folders=folders,
                    target_folder=target_folder,
                    storage=storage,
                    workspace_id=str(project.workspace_id),
                    project_id=str(project.id),
                    on_conflict="rename",
                    updated_by_id=request.user.id,
                )
                moved_folder_ids = folder_res.get("moved_folder_ids", [])
            if assets:
                asset_res = move_assets(
                    assets=assets,
                    target_folder=target_folder,
                    storage=storage,
                    workspace_id=str(project.workspace_id),
                    project_id=str(project.id),
                    on_conflict=on_conflict,
                    updated_by_id=request.user.id,
                )
                moved_ids = asset_res.get("moved_ids", [])
        except ValueError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except RuntimeError as exc:
            return Response(
                {"error": str(exc)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

        return Response(
            {
                "moved_ids": moved_ids,
                "moved_folder_ids": moved_folder_ids,
                "conflicts": [],
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["get"], url_path="batch-download")
    @allow_fine_permission(PermissionKey.PROJECT_FILESTORE_VIEW)
    def batch_download(self, request, slug, project_id):
        project, root = self._root_folder(slug=slug, project_id=project_id)

        try:
            asset_ids = self._parse_uuid_list(request.query_params.get("asset_ids", ""))
            folder_ids = self._parse_int_list(
                request.query_params.get("folder_ids", "")
            )
        except ValueError:
            return Response(
                {"error": "Invalid asset_ids/folder_ids"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        selected_assets: dict[str, FileAsset] = {}
        if asset_ids:
            assets = FileAsset.objects.filter(
                id__in=asset_ids,
                workspace_id=project.workspace_id,
                project_id=project.id,
                entity_type=FILESTORE_ENTITY_TYPE,
                is_deleted=False,
                is_uploaded=True,
            ).select_related("path")
            for asset in assets:
                if self._asset_in_scope(
                    asset,
                    workspace_id=str(project.workspace_id),
                    project_id=str(project.id),
                ):
                    selected_assets[str(asset.id)] = asset

        if folder_ids:
            folders = []
            for folder_id in folder_ids:
                _, folder = self._resolve_folder(
                    slug=slug, project_id=project_id, folder_id=folder_id
                )
                folders.append(folder)

            for folder in folders:
                node_ids = list(
                    folder.get_descendants(include_self=True).values_list(
                        "id", flat=True
                    )
                )
                assets = FileAsset.objects.filter(
                    path_id__in=node_ids,
                    workspace_id=project.workspace_id,
                    project_id=project.id,
                    entity_type=FILESTORE_ENTITY_TYPE,
                    is_deleted=False,
                    is_uploaded=True,
                ).select_related("path")
                for asset in assets:
                    if self._asset_in_scope(
                        asset,
                        workspace_id=str(project.workspace_id),
                        project_id=str(project.id),
                    ):
                        selected_assets[str(asset.id)] = asset

        if not selected_assets:
            return Response(
                {"error": "No downloadable assets found"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        # 大网 / 小网：跳过受限文件，全部受限直接拒绝
        downloadable, skipped = split_downloadable(request, selected_assets.values())
        if not downloadable:
            return Response(
                {"error": ZONE_DOWNLOAD_DENIED}, status=status.HTTP_403_FORBIDDEN
            )
        selected_assets = {str(asset.id): asset for asset in downloadable}

        storage = S3Storage(request=request)
        zip_buffer = io.BytesIO()
        used_names: set[str] = set()
        with zipfile.ZipFile(
            zip_buffer,
            mode="w",
            compression=zipfile.ZIP_DEFLATED,
            allowZip64=True,
        ) as archive:
            for asset in selected_assets.values():
                key = asset.storage_key
                if not key:
                    continue
                obj = storage.get_object(object_name=key)
                if not obj or "Body" not in obj:
                    continue
                body = obj["Body"]
                try:
                    content = body.read()
                finally:
                    try:
                        body.close()
                    except Exception:
                        pass
                archive_name = self._build_zip_asset_name(asset, root, used_names)
                archive.writestr(archive_name, content)

        zip_buffer.seek(0)
        response = StreamingHttpResponse(zip_buffer, content_type="application/zip")
        response["Content-Disposition"] = 'attachment; filename="filestore-assets.zip"'
        if skipped:
            response["X-Zone-Skipped"] = str(len(skipped))
            response["Access-Control-Expose-Headers"] = "X-Zone-Skipped"
        return response

    @action(detail=False, methods=["get"], url_path="../search")
    @allow_fine_permission(PermissionKey.PROJECT_FILESTORE_VIEW)
    def search(self, request, slug, project_id):
        query_serializer = FilestoreSearchQuerySerializer(data=request.query_params)
        query_serializer.is_valid(raise_exception=True)
        folder_id = query_serializer.validated_data.get("folder_id")
        name_filter = query_serializer.validated_data.get("name__icontains")

        project, scope_folder = self._resolve_folder(
            slug=slug, project_id=project_id, folder_id=folder_id
        )

        descendant_nodes = list(
            scope_folder.get_descendants(include_self=True)
            .filter(
                entity_type__in=[
                    FILESTORE_ROOT_ENTITY_TYPE,
                    USER_FOLDER_ENTITY_TYPE,
                ]
            )
            .only("id", "name", "parent_id", "entity_type")
        )
        node_map: dict[int, tuple[str, int | None, str]] = {
            node.pk: (node.name, node.parent_id, node.entity_type)
            for node in descendant_nodes
        }
        descendant_ids = list(node_map.keys())

        folder_items = [
            node
            for node in descendant_nodes
            if node.entity_type == USER_FOLDER_ENTITY_TYPE
            and node.pk != scope_folder.pk
        ]
        if name_filter:
            folder_items = [
                node
                for node in folder_items
                if name_filter.lower() in (node.name or "").lower()
            ]
        folder_items.sort(key=lambda node: (node.name or "").lower())

        file_assets = FileAsset.objects.filter(
            workspace_id=project.workspace_id,
            project_id=project.id,
            entity_type=FILESTORE_ENTITY_TYPE,
            is_deleted=False,
            is_uploaded=True,
            path_id__in=descendant_ids,
        ).select_related("created_by", "updated_by", "path")
        if name_filter:
            file_assets = file_assets.filter(attributes__name__icontains=name_filter)
        file_assets = file_assets.order_by("-created_at")

        raw_combined: list[tuple[str, object]] = [
            *(("folder", folder) for folder in folder_items),
            *(("file", asset) for asset in file_assets),
        ]

        paginator = self.pagination_class()
        raw_page = list(paginator.paginate_queryset(raw_combined, request) or [])
        page_assets = [item for kind, item in raw_page if kind == "file"]
        summaries = summarize_assets_version_and_modifier(page_assets)

        page: list[dict] = []
        for kind, item in raw_page:
            if kind == "folder":
                payload = _serialize_folder(item)
                payload["kind"] = "folder"
                payload["path"] = _build_relative_path(item.parent_id, node_map)
                page.append(payload)
            else:
                payload = _serialize_asset(
                    item,
                    request,
                    summary=summaries.get(str(item.id)),
                )
                payload["kind"] = "file"
                payload["path"] = _build_relative_path(item.path_id, node_map)
                page.append(payload)

        return paginator.get_paginated_response(page)
