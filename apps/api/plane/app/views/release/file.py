"""Release 附件接口（已重构为 FileAsset 体系）。"""

import json
from uuid import UUID

from django.conf import settings
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.response import Response

from plane.app.permissions import allow_fine_permission, PermissionKey
from plane.app.views.base import ActionOnlyViewSet
from plane.bgtasks.release_activities_task import release_activity as release_activity_task
from plane.bgtasks.storage_metadata_task import get_asset_object_metadata
from plane.db.models import Release, FileAsset, Workspace, ReleaseStatus
from plane.settings.storage import S3Storage
from plane.utils.network_zone import ZONE_DOWNLOAD_DENIED, can_download_asset, download_disposition, split_downloadable
from plane.utils.asset_upload import presigned_post_for_asset
from plane.utils.asset_zip import build_assets_zip_response
from plane.utils.paginator import CustomPaginator
from plane.utils.response import list_response

RELEASE_FILE_ENTITY_TYPE = FileAsset.EntityTypeContext.RELEASE_FILE


def _parse_asset_ids(raw: str) -> list[UUID]:
    """把逗号分隔的 asset_ids 解析成 UUID 列表，非法值直接抛 ValueError。"""
    return [UUID(item.strip()) for item in (raw or "").split(",") if item.strip()]


def _serialize_asset(asset: FileAsset, request=None) -> dict:
    """``request`` 传了才算 can_download（列表用）；上传响应是本人刚传的，不用算。"""
    from plane.utils.attachment_field import user_display_name

    attrs = asset.attributes or {}
    return {
        "can_download": can_download_asset(request, asset) if request is not None else True,
        "id": str(asset.id),
        "name": attrs.get("name") or "",
        "description": getattr(asset, "description", "") or "",
        "size": int(asset.size or 0),
        "type": attrs.get("type") or "",
        "is_uploaded": bool(asset.is_uploaded),
        "created_at": asset.created_at,
        "updated_at": asset.updated_at,
        "created_by_id": str(asset.created_by_id) if asset.created_by_id else None,
        "created_by_name": user_display_name(asset.created_by) if asset.created_by_id else "",
    }


class ReleaseFileAPI(ActionOnlyViewSet):
    model = FileAsset
    pagination_class = CustomPaginator

    @action(detail=False, methods=["post"], url_path="upload")
    @allow_fine_permission(PermissionKey.PROJECT_RELEASE_EDIT)
    def upload(self, request, slug, project_id):
        release_id = request.data.get("release_id")
        name = request.data.get("name")
        file_type = request.data.get("type") or "application/octet-stream"
        size = int(request.data.get("size", settings.FILE_SIZE_LIMIT))
        size_limit = min(size, settings.FILE_SIZE_LIMIT)

        if not release_id or not name:
            return Response(
                {"error": "release_id and name are required"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        release = Release.objects.get(id=release_id, workspace__slug=slug, project_id=project_id)
        workspace = Workspace.objects.get(slug=slug)

        description = str(request.data.get("description") or "").strip()[:500]
        asset = FileAsset.objects.create(
            attributes={"name": name, "type": file_type, "size": size_limit},
            description=description,
            size=size_limit,
            workspace_id=workspace.id,
            project_id=project_id,
            release_id=release.id,
            created_by=request.user,
            entity_type=RELEASE_FILE_ENTITY_TYPE,
        )

        presigned_url = presigned_post_for_asset(
            request=request, asset=asset, file_type=file_type, file_size=size_limit
        )

        return Response(
            {"upload_data": presigned_url, "asset_id": str(asset.id), "asset": _serialize_asset(asset)},
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["patch"], url_path="(?P<asset_id>[^/.]+)/uploaded")
    @allow_fine_permission(PermissionKey.PROJECT_RELEASE_EDIT)
    def mark_uploaded(self, request, slug, project_id, asset_id):
        asset = FileAsset.objects.get(
            pk=asset_id,
            workspace__slug=slug,
            project_id=project_id,
            entity_type=RELEASE_FILE_ENTITY_TYPE,
            is_deleted=False,
        )
        asset.is_uploaded = True
        if not asset.storage_metadata:
            get_asset_object_metadata.delay(asset_id=str(asset.id))
        attributes = request.data.get("attributes")
        if attributes:
            asset.attributes = attributes
        asset.save(update_fields=["is_uploaded", "attributes"])

        release_id = getattr(asset, "release_id", None)
        if release_id:
            file_name = (asset.attributes or {}).get("name") or ""
            release_activity_task.delay(
                type="release_attachment.activity.created",
                requested_data=None,
                current_instance=json.dumps({"id": str(asset.id), "name": file_name}),
                release_id=str(release_id),
                actor_id=str(request.user.id),
                project_id=str(project_id),
                epoch=int(timezone.now().timestamp()),
            )
        return Response(status=status.HTTP_204_NO_CONTENT)

    @allow_fine_permission(PermissionKey.PROJECT_RELEASE_EDIT)
    def update_metadata(self, request, slug, project_id, file_id):
        from plane.utils.attachment_field import update_file_asset_metadata

        asset = (
            FileAsset.objects.select_related("created_by", "release")
            .filter(
                pk=file_id,
                workspace__slug=slug,
                project_id=project_id,
                entity_type=RELEASE_FILE_ENTITY_TYPE,
                is_deleted=False,
                is_uploaded=True,
            )
            .first()
        )
        if not asset:
            return Response({"error": "File not found"}, status=status.HTTP_404_NOT_FOUND)
        if asset.release and asset.release.status not in [
            ReleaseStatus.NOT_STARTED,
            ReleaseStatus.IN_PROGRESS,
        ]:
            return Response({"error": "当前状态下不可以修改附件信息"}, status=status.HTTP_400_BAD_REQUEST)
        _, meta_err = update_file_asset_metadata(
            asset,
            name=request.data.get("name"),
            description=request.data.get("description"),
            has_name="name" in request.data,
            has_description="description" in request.data,
            actor=request.user,
        )
        if meta_err:
            return Response({"error": meta_err}, status=status.HTTP_400_BAD_REQUEST)
        return Response(_serialize_asset(asset, request), status=status.HTTP_200_OK)

    @action(detail=False, methods=["get"], url_path="list")
    @allow_fine_permission(PermissionKey.PROJECT_RELEASE_VIEW)
    def file_list(self, request, slug, project_id):
        release_id = request.query_params.get("release_id")
        if not release_id:
            return Response({"error": "release_id is required"}, status=status.HTTP_400_BAD_REQUEST)
        assets = (
            FileAsset.objects.filter(
                release_id=release_id,
                workspace__slug=slug,
                project_id=project_id,
                entity_type=RELEASE_FILE_ENTITY_TYPE,
                is_deleted=False,
                is_uploaded=True,
            )
            .select_related("created_by")
            .order_by("-created_at")
        )
        paginator = self.pagination_class()
        paginated = paginator.paginate_queryset(assets, request)
        return list_response(
            data=[_serialize_asset(a, request) for a in (paginated or [])],
            count=assets.count(),
        )

    @allow_fine_permission(PermissionKey.PROJECT_RELEASE_EDIT)
    def delete_file(self, request, slug, project_id, file_id):
        asset = FileAsset.objects.filter(
            pk=file_id,
            workspace__slug=slug,
            project_id=project_id,
            entity_type=RELEASE_FILE_ENTITY_TYPE,
            is_deleted=False,
        ).first()
        if not asset:
            return Response({"error": "File not found"}, status=status.HTTP_404_NOT_FOUND)

        # 状态为未开始、进行中的附件才可以删除
        if asset.release.status not in [ReleaseStatus.NOT_STARTED, ReleaseStatus.IN_PROGRESS]:
            return Response({"error": "当前状态下不可以删除附件"}, status=status.HTTP_404_NOT_FOUND)

        asset.is_deleted = True
        asset.deleted_at = timezone.now()
        asset.save(update_fields=["is_deleted", "deleted_at"])

        release_id = getattr(asset, "release_id", None)
        if release_id:
            file_name = (asset.attributes or {}).get("name") or ""
            release_activity_task.delay(
                type="release_attachment.activity.deleted",
                requested_data=None,
                current_instance=json.dumps({"id": str(asset.id), "name": file_name}),
                release_id=str(release_id),
                actor_id=str(request.user.id),
                project_id=str(project_id),
                epoch=int(timezone.now().timestamp()),
            )

        try:
            storage = S3Storage(request=request)
            storage.delete_files(object_names=[asset.storage_key])
        except Exception:
            pass
        return Response(status=status.HTTP_200_OK)

    @action(detail=False, methods=["get"], url_path="batch-download")
    @allow_fine_permission(PermissionKey.PROJECT_RELEASE_VIEW)
    def batch_download(self, request, slug, project_id):
        release_id = request.query_params.get("release_id")
        if not release_id:
            return Response({"error": "release_id is required"}, status=status.HTTP_400_BAD_REQUEST)

        try:
            asset_ids = _parse_asset_ids(request.query_params.get("asset_ids", ""))
        except ValueError:
            return Response({"error": "Invalid asset_ids"}, status=status.HTTP_400_BAD_REQUEST)

        if not asset_ids:
            return Response({"error": "asset_ids is required"}, status=status.HTTP_400_BAD_REQUEST)

        assets = list(
            FileAsset.objects.filter(
                pk__in=asset_ids,
                release_id=release_id,
                workspace__slug=slug,
                project_id=project_id,
                entity_type=RELEASE_FILE_ENTITY_TYPE,
                is_deleted=False,
                is_uploaded=True,
            ).order_by("-created_at")
        )
        if not assets:
            return Response({"error": "No downloadable files found"}, status=status.HTTP_404_NOT_FOUND)

        assets, skipped = split_downloadable(request, assets)
        if not assets:
            return Response({"error": ZONE_DOWNLOAD_DENIED}, status=status.HTTP_403_FORBIDDEN)

        return build_assets_zip_response(
            request=request,
            assets=assets,
            zip_filename="release-attachments.zip",
            skipped=len(skipped),
        )

    @allow_fine_permission(PermissionKey.PROJECT_RELEASE_VIEW)
    def download(self, request, slug, project_id, file_id):
        try:
            asset = FileAsset.objects.get(
                pk=file_id,
                workspace__slug=slug,
                project_id=project_id,
                entity_type=RELEASE_FILE_ENTITY_TYPE,
                is_uploaded=True,
                is_deleted=False,
            )
        except FileAsset.DoesNotExist:
            return Response({"error": "File not found"}, status=status.HTTP_404_NOT_FOUND)

        disposition = download_disposition(request, asset)
        if disposition is None:
            return Response({"error": ZONE_DOWNLOAD_DENIED}, status=status.HTTP_403_FORBIDDEN)

        storage = S3Storage(request=request)
        signed_url = storage.generate_presigned_url(
            object_name=asset.storage_key,
            disposition=disposition,
            filename=(asset.attributes or {}).get("name"),
        )
        return Response({"download_url": signed_url})
