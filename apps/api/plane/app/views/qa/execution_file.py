"""测试用例执行附件接口（已重构为 FileAsset 体系）。"""

from django.conf import settings
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.response import Response

from plane.app.permissions import PermissionKey, resolve_project_grant
from plane.app.views.base import ActionOnlyViewSet
from plane.bgtasks.storage_metadata_task import get_asset_object_metadata
from plane.db.models import FileAsset, Workspace
from plane.db.models.qa import PlanCaseRecord
from plane.settings.storage import S3Storage
from plane.utils.network_zone import ZONE_DOWNLOAD_DENIED, can_download_asset
from plane.utils.asset_upload import presigned_post_for_asset
from plane.utils.paginator import CustomPaginator
from plane.utils.response import list_response


PLAN_RECORD_ENTITY_TYPE = FileAsset.EntityTypeContext.PLAN_CASE_RECORD_FILE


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


def _resolve_record_scope(record: PlanCaseRecord):
    plan_case = record.plan_case
    plan = getattr(plan_case, "plan", None) if plan_case else None
    project_id = getattr(plan, "project_id", None) if plan else None
    workspace_id = getattr(plan, "workspace_id", None) if plan else None
    return workspace_id, project_id


def _record_permission_error(request, slug, record: PlanCaseRecord, *, write: bool = False):
    """按执行记录归属的计划/项目做权限校验：
    - 读（list/download）：项目成员且持有 PROJECT_TEST_PLAN_VIEW 或 PROJECT_TEST_PLAN_EDIT；
    - 写（upload/uploaded/delete）：持有 PROJECT_TEST_PLAN_EDIT，或仍是真实项目成员且为该计划用例执行人本人。
    """
    _, project_id = _resolve_record_scope(record)
    if not project_id:
        return Response({"error": "Plan case record scope not found."}, status=status.HTTP_404_NOT_FOUND)
    grant = resolve_project_grant(request.user, slug, str(project_id))
    if not grant.is_member:
        return Response({"error": "您没有所需的项目权限。"}, status=status.HTTP_403_FORBIDDEN)
    if not write:
        if (
            PermissionKey.PROJECT_TEST_PLAN_VIEW.value in grant.keys
            or PermissionKey.PROJECT_TEST_PLAN_EDIT.value in grant.keys
        ):
            return None
        return Response({"error": "您没有查看测试计划的权限。"}, status=status.HTTP_403_FORBIDDEN)
    if PermissionKey.PROJECT_TEST_PLAN_EDIT.value in grant.keys:
        return None
    plan_case = record.plan_case
    if (
        grant.is_real_member
        and plan_case is not None
        and plan_case.assignee_id
        and str(plan_case.assignee_id) == str(request.user.id)
    ):
        return None
    return Response({"error": "您没有维护该执行记录附件的权限。"}, status=status.HTTP_403_FORBIDDEN)


class PlanCaseRecordFileAPI(ActionOnlyViewSet):
    model = FileAsset
    pagination_class = CustomPaginator

    @action(detail=False, methods=['post'], url_path='upload')
    def upload(self, request, slug):
        record_id = request.data.get('record_id')
        name = request.data.get('name')
        file_type = request.data.get('type') or 'application/octet-stream'
        size = int(request.data.get('size', settings.FILE_SIZE_LIMIT))
        size_limit = min(size, settings.FILE_SIZE_LIMIT)

        if not record_id or not name:
            return Response({'error': 'record_id and name are required'}, status=status.HTTP_400_BAD_REQUEST)

        record = (
            PlanCaseRecord.objects.select_related('plan_case__plan')
            .filter(id=record_id, plan_case__plan__project__workspace__slug=slug)
            .first()
        )
        if record is None:
            return Response({'error': 'Plan case record not found'}, status=status.HTTP_404_NOT_FOUND)
        error = _record_permission_error(request, slug, record, write=True)
        if error is not None:
            return error

        workspace = Workspace.objects.get(slug=slug)
        _, project_id = _resolve_record_scope(record)
        if not project_id:
            project_id = None

        description = str(request.data.get('description') or '').strip()[:500]
        asset = FileAsset.objects.create(
            attributes={'name': name, 'type': file_type, 'size': size_limit},
            description=description,
            size=size_limit,
            workspace_id=workspace.id,
            project_id=project_id,
            plan_case_record_id=record.id,
            created_by=request.user,
            entity_type=PLAN_RECORD_ENTITY_TYPE,
        )

        presigned_url = presigned_post_for_asset(
            request=request, asset=asset, file_type=file_type, file_size=size_limit
        )

        return Response(
            {'upload_data': presigned_url, 'asset_id': str(asset.id), 'asset': _serialize_asset(asset)},
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=['patch'], url_path=r'(?P<asset_id>[^/.]+)/uploaded')
    def mark_uploaded(self, request, slug, asset_id):
        asset = (
            FileAsset.objects.select_related('plan_case_record__plan_case__plan')
            .filter(
                pk=asset_id,
                workspace__slug=slug,
                entity_type=PLAN_RECORD_ENTITY_TYPE,
                is_deleted=False,
            )
            .first()
        )
        if asset is None or asset.plan_case_record is None:
            return Response({'error': 'File not found'}, status=status.HTTP_404_NOT_FOUND)
        error = _record_permission_error(request, slug, asset.plan_case_record, write=True)
        if error is not None:
            return error
        asset.is_uploaded = True
        if not asset.storage_metadata:
            get_asset_object_metadata.delay(asset_id=str(asset.id))
        attributes = request.data.get('attributes')
        if attributes:
            asset.attributes = attributes
        asset.save(update_fields=['is_uploaded', 'attributes'])
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=False, methods=['patch'], url_path=r'(?P<asset_id>[^/.]+)/metadata')
    def update_metadata(self, request, slug, asset_id):
        from plane.utils.attachment_field import update_file_asset_metadata

        asset = (
            FileAsset.objects.select_related('plan_case_record__plan_case__plan', 'created_by')
            .filter(
                pk=asset_id,
                workspace__slug=slug,
                entity_type=PLAN_RECORD_ENTITY_TYPE,
                is_deleted=False,
                is_uploaded=True,
            )
            .first()
        )
        if asset is None or asset.plan_case_record is None:
            return Response({'error': 'File not found'}, status=status.HTTP_404_NOT_FOUND)
        error = _record_permission_error(request, slug, asset.plan_case_record, write=True)
        if error is not None:
            return error
        _, meta_err = update_file_asset_metadata(
            asset,
            name=request.data.get('name'),
            description=request.data.get('description'),
            has_name='name' in request.data,
            has_description='description' in request.data,
            actor=request.user,
        )
        if meta_err:
            return Response({'error': meta_err}, status=status.HTTP_400_BAD_REQUEST)
        return Response(_serialize_asset(asset, request), status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='list')
    def file_list(self, request, slug):
        record_id = request.query_params.get('record_id')
        if not record_id:
            return Response({'error': 'record_id is required'}, status=status.HTTP_400_BAD_REQUEST)
        record = (
            PlanCaseRecord.objects.select_related('plan_case__plan')
            .filter(id=record_id, plan_case__plan__project__workspace__slug=slug)
            .first()
        )
        if record is None:
            return Response({'error': 'Plan case record not found'}, status=status.HTTP_404_NOT_FOUND)
        error = _record_permission_error(request, slug, record, write=False)
        if error is not None:
            return error
        assets = (
            FileAsset.objects.filter(
                plan_case_record_id=record_id,
                workspace__slug=slug,
                entity_type=PLAN_RECORD_ENTITY_TYPE,
                is_deleted=False,
                is_uploaded=True,
            )
            .select_related('created_by')
            .order_by('-created_at')
        )
        paginator = self.pagination_class()
        paginated = paginator.paginate_queryset(assets, request)
        return list_response(
            data=[_serialize_asset(a, request) for a in (paginated or [])],
            count=assets.count(),
        )

    @action(detail=False, methods=['delete'], url_path='delete')
    def delete_file(self, request, slug):
        asset_id = request.data.get('asset_id') or request.data.get('file_id')
        if not asset_id:
            return Response({'error': 'asset_id is required'}, status=status.HTTP_400_BAD_REQUEST)
        asset = (
            FileAsset.objects.select_related('plan_case_record__plan_case__plan')
            .filter(
                pk=asset_id,
                workspace__slug=slug,
                entity_type=PLAN_RECORD_ENTITY_TYPE,
                is_deleted=False,
            )
            .first()
        )
        if not asset or asset.plan_case_record is None:
            return Response({'error': 'File not found'}, status=status.HTTP_404_NOT_FOUND)
        error = _record_permission_error(request, slug, asset.plan_case_record, write=True)
        if error is not None:
            return error

        asset.is_deleted = True
        asset.deleted_at = timezone.now()
        asset.save(update_fields=['is_deleted', 'deleted_at'])
        try:
            storage = S3Storage(request=request)
            storage.delete_files(object_names=[asset.storage_key])
        except Exception:
            pass
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=False, methods=['get'], url_path='download')
    def download(self, request, slug):
        asset_id = request.query_params.get('asset_id') or request.query_params.get('file_id')
        if not asset_id:
            return Response({'error': 'asset_id is required'}, status=status.HTTP_400_BAD_REQUEST)
        asset = (
            FileAsset.objects.select_related('plan_case_record__plan_case__plan')
            .filter(
                pk=asset_id,
                workspace__slug=slug,
                entity_type=PLAN_RECORD_ENTITY_TYPE,
                is_uploaded=True,
                is_deleted=False,
            )
            .first()
        )
        if asset is None or asset.plan_case_record is None:
            return Response({'error': 'File not found'}, status=status.HTTP_404_NOT_FOUND)
        error = _record_permission_error(request, slug, asset.plan_case_record, write=False)
        if error is not None:
            return error

        from plane.utils.network_zone import download_disposition

        disposition = download_disposition(request, asset)
        if disposition is None:
            return Response({"error": ZONE_DOWNLOAD_DENIED}, status=status.HTTP_403_FORBIDDEN)

        storage = S3Storage(request=request)
        signed_url = storage.generate_presigned_url(
            object_name=asset.storage_key,
            disposition=disposition,
            filename=(asset.attributes or {}).get('name'),
        )
        return Response({"download_url": signed_url})
