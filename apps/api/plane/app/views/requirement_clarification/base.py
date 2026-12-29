"""需求澄清（Q&A）项目侧与产品侧共用的 CRUD、options、批量操作与附件视图。

权限口径：沿用 ``PermissionKey.PROJECT_REQUIREMENT_{VIEW, CREATE, EDIT, DELETE, EXPORT}``：
- 项目路由走 ``resolve_project_grant``；
- 产品路由先调 ``get_scoped_product`` 做不可见产品 404 门禁，再走 ``has_product_permission``（内部即
  ``_get_user_product_permission_keys``，与 ``level="PRODUCT"`` 完全一致）。
"""

from django.conf import settings
from django.db.models import Subquery
from rest_framework import status
from rest_framework.response import Response

from plane.app.permissions import PermissionKey
from plane.app.permissions.base import PROJECT_DENIED, PRODUCT_DENIED, resolve_project_grant
from plane.app.serializers.data_dictionary import DataDictionarySerializer
from plane.app.serializers.requirement_clarification import (
    RequirementClarificationBulkAssigneeSerializer,
    RequirementClarificationBulkDeleteSerializer,
    RequirementClarificationBulkStatusSerializer,
    RequirementClarificationDetailSerializer,
    RequirementClarificationListSerializer,
    RequirementClarificationWriteSerializer,
    _serialize_asset,
)
from plane.app.views.base import BaseAPIView, BaseViewSet
from plane.app.views.requirement.mixins import get_scoped_product
from plane.bgtasks.storage_metadata_task import get_asset_object_metadata
from plane.db.models import (
    DataDictionary,
    FileAsset,
    Project,
    RequirementClarification,
    User,
    Workspace,
    WorkspaceMember,
)
from plane.settings.storage import S3Storage
from plane.utils.adjacent import find_adjacent_objects
from plane.utils.asset_upload import presigned_post_for_asset
from plane.utils.data_dictionary import ensure_system_dictionaries
from plane.utils.network_zone import ZONE_DOWNLOAD_DENIED, download_disposition
from plane.utils.product import has_product_permission, readable_project_ids
from plane.utils.requirement_clarification import (
    RequirementClarificationError,
    bulk_update_assignee,
    bulk_update_status,
    create_clarification,
    delete_attachment,
    delete_clarifications,
    mark_attachment_uploaded,
    product_clarifications_queryset,
    project_clarifications_queryset,
    update_clarification,
    with_clarification_relations,
)

FILE_ENTITY_TYPE = FileAsset.EntityTypeContext.REQUIREMENT_CLARIFICATION_FILE

VIEW = PermissionKey.PROJECT_REQUIREMENT_VIEW
CREATE = PermissionKey.PROJECT_REQUIREMENT_CREATE
EDIT = PermissionKey.PROJECT_REQUIREMENT_EDIT
DELETE = PermissionKey.PROJECT_REQUIREMENT_DELETE
EXPORT = PermissionKey.PROJECT_REQUIREMENT_EXPORT
CR_VIEW = PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_VIEW


def error_response(exc: RequirementClarificationError):
    return Response({"error": exc.message, "code": exc.code, **exc.detail}, status=status.HTTP_400_BAD_REQUEST)


def _not_found(what="需求澄清"):
    return Response({"error": f"{what}不存在。"}, status=status.HTTP_404_NOT_FOUND)


class ClarificationScopeMixin:
    """统一解析项目路由或产品路由的作用域、权限与互通查询集。"""

    def _resolve_scope(self, request, slug, project_id=None, product_id=None, required_keys=()):
        workspace = Workspace.objects.filter(slug=slug).first()
        if workspace is None:
            return None, _not_found("工作区")

        if project_id is not None:
            project = Project.objects.filter(id=project_id, workspace=workspace).first()
            if project is None:
                return None, _not_found("项目")
            grant_keys = set(resolve_project_grant(request.user, slug, project_id).keys)
            wanted = {k.value if hasattr(k, "value") else k for k in required_keys}
            if wanted and not (grant_keys & wanted):
                return None, Response({"error": PROJECT_DENIED}, status=status.HTTP_403_FORBIDDEN)
            return {
                "kind": "project",
                "workspace": workspace,
                "project": project,
                "product": None,
                "permission_keys": grant_keys,
            }, None

        product = get_scoped_product(request.user, slug=slug, product_id=product_id)
        if product is None:
            return None, _not_found("产品")
        if required_keys and not has_product_permission(request.user, product, *required_keys):
            return None, Response({"error": PRODUCT_DENIED}, status=status.HTTP_403_FORBIDDEN)
        perm_keys = {
            k.value
            for k in (VIEW, CREATE, EDIT, DELETE, EXPORT)
            if has_product_permission(request.user, product, k)
        }
        return {
            "kind": "product",
            "workspace": workspace,
            "project": None,
            "product": product,
            "permission_keys": perm_keys,
        }, None

    def _scope_queryset(self, scope):
        if scope["kind"] == "project":
            return project_clarifications_queryset(scope["workspace"].slug, scope["project"].id)
        return product_clarifications_queryset(scope["workspace"].slug, scope["product"].id)

    def _visible_customer_req_project_ids(self, request, scope, clarifications):
        """避免跨私有项目泄露客户需求标题：项目侧仅限当前项目，产品侧仅限用户有权看客户需求的项目。"""
        if scope["kind"] == "project":
            if CR_VIEW.value in scope["permission_keys"]:
                return {scope["project"].id}
            return set()
        proj_ids = set()
        for item in clarifications:
            for link in item.customer_requirement_links.all():
                if link.customer_requirement_id and link.customer_requirement.deleted_at is None:
                    proj_ids.add(link.customer_requirement.project_id)
        if not proj_ids:
            return set()
        return set(readable_project_ids(request.user, scope["workspace"].slug, proj_ids, CR_VIEW))

    def _serialize_list(self, request, scope, clarifications):
        rows = list(clarifications)
        vis_proj_ids = self._visible_customer_req_project_ids(request, scope, rows)
        return RequirementClarificationListSerializer(
            rows,
            many=True,
            context={"request": request, "visible_project_ids": vis_proj_ids},
        ).data

    def _serialize_detail(self, request, scope, clarification):
        vis_proj_ids = self._visible_customer_req_project_ids(request, scope, [clarification])
        return RequirementClarificationDetailSerializer(
            clarification,
            context={"request": request, "visible_project_ids": vis_proj_ids},
        ).data


class RequirementClarificationOptionsEndpoint(ClarificationScopeMixin, BaseAPIView):
    """返回「产品类别」系统字典与当前作用域操作权限。"""

    def get(self, request, slug, project_id=None, product_id=None):
        scope, err = self._resolve_scope(request, slug, project_id=project_id, product_id=product_id, required_keys=(VIEW,))
        if err:
            return err
        workspace = scope["workspace"]
        ensure_system_dictionaries(workspace)
        cat_dict = (
            DataDictionary.objects.filter(workspace=workspace, key="product_category")
            .prefetch_related("items", "categories")
            .first()
        )
        keys = scope["permission_keys"]
        return Response(
            {
                "product_category": DataDictionarySerializer(cat_dict).data if cat_dict else None,
                "permissions": {
                    "can_view": VIEW.value in keys,
                    "can_create": CREATE.value in keys,
                    "can_edit": EDIT.value in keys,
                    "can_delete": DELETE.value in keys,
                    "can_export": EXPORT.value in keys,
                },
            },
            status=status.HTTP_200_OK,
        )


class RequirementClarificationViewSet(ClarificationScopeMixin, BaseViewSet):
    model = RequirementClarification

    def list(self, request, slug, project_id=None, product_id=None):
        scope, err = self._resolve_scope(request, slug, project_id=project_id, product_id=product_id, required_keys=(VIEW,))
        if err:
            return err
        qs = with_clarification_relations(self._scope_queryset(scope)).order_by("-created_at")
        return Response(self._serialize_list(request, scope, qs), status=status.HTTP_200_OK)

    def create(self, request, slug, project_id=None, product_id=None):
        scope, err = self._resolve_scope(request, slug, project_id=project_id, product_id=product_id, required_keys=(CREATE,))
        if err:
            return err
        serializer = RequirementClarificationWriteSerializer(
            data=request.data,
            context={
                "workspace": scope["workspace"],
                "project": scope["project"],
                "product": scope["product"],
                "is_update": False,
            },
        )
        serializer.is_valid(raise_exception=True)
        try:
            clarif = create_clarification(
                workspace=scope["workspace"],
                project=scope["project"],
                product=scope["product"],
                actor=request.user,
                data=serializer.validated_data,
            )
        except RequirementClarificationError as exc:
            return error_response(exc)
        fresh = with_clarification_relations(
            RequirementClarification.objects.filter(pk=clarif.pk), include_detail=True
        ).first()
        return Response(self._serialize_detail(request, scope, fresh), status=status.HTTP_201_CREATED)

    def retrieve(self, request, slug, pk, project_id=None, product_id=None):
        scope, err = self._resolve_scope(request, slug, project_id=project_id, product_id=product_id, required_keys=(VIEW,))
        if err:
            return err
        clarif = with_clarification_relations(
            self._scope_queryset(scope).filter(pk=pk), include_detail=True
        ).first()
        if clarif is None:
            return _not_found()
        return Response(self._serialize_detail(request, scope, clarif), status=status.HTTP_200_OK)

    def adjacent(self, request, slug, pk, project_id=None, product_id=None):
        """按默认倒序（-created_at, -id）返回当前需求澄清的上一条与下一条。"""
        scope, err = self._resolve_scope(
            request, slug, project_id=project_id, product_id=product_id, required_keys=(VIEW,)
        )
        if err:
            return err
        scope_qs = self._scope_queryset(scope)
        current = scope_qs.filter(pk=pk).only("id", "created_at").first()
        if current is None:
            return _not_found()

        dedup_qs = RequirementClarification.objects.filter(
            id__in=Subquery(scope_qs.values("id"))
        )
        prev_obj, next_obj = find_adjacent_objects(
            dedup_qs,
            current,
            [("created_at", "desc"), ("id", "desc")],
            only_fields=("id", "code", "question_stripped", "created_at"),
        )

        def _serialize(item):
            if item is None:
                return None
            return {
                "id": str(item.id),
                "identifier": item.code or "",
                "title": (item.question_stripped or "").strip()[:120],
            }

        return Response(
            {"prev": _serialize(prev_obj), "next": _serialize(next_obj)},
            status=status.HTTP_200_OK,
        )

    def partial_update(self, request, slug, pk, project_id=None, product_id=None):
        scope, err = self._resolve_scope(request, slug, project_id=project_id, product_id=product_id, required_keys=(EDIT,))
        if err:
            return err
        clarif = self._scope_queryset(scope).filter(pk=pk).first()
        if clarif is None:
            return _not_found()
        serializer = RequirementClarificationWriteSerializer(
            data=request.data,
            context={
                "workspace": scope["workspace"],
                "project": scope["project"],
                "product": scope["product"],
                "is_update": True,
            },
        )
        serializer.is_valid(raise_exception=True)
        try:
            update_clarification(clarif, actor=request.user, data=serializer.validated_data)
        except RequirementClarificationError as exc:
            return error_response(exc)
        fresh = with_clarification_relations(
            RequirementClarification.objects.filter(pk=clarif.pk), include_detail=True
        ).first()
        return Response(self._serialize_detail(request, scope, fresh), status=status.HTTP_200_OK)

    def destroy(self, request, slug, pk, project_id=None, product_id=None):
        scope, err = self._resolve_scope(request, slug, project_id=project_id, product_id=product_id, required_keys=(DELETE,))
        if err:
            return err
        clarif = self._scope_queryset(scope).filter(pk=pk).first()
        if clarif is None:
            return _not_found()
        delete_clarifications([clarif])
        return Response(status=status.HTTP_204_NO_CONTENT)


class RequirementClarificationBulkStatusEndpoint(ClarificationScopeMixin, BaseAPIView):
    def post(self, request, slug, project_id=None, product_id=None):
        scope, err = self._resolve_scope(request, slug, project_id=project_id, product_id=product_id, required_keys=(EDIT,))
        if err:
            return err
        serializer = RequirementClarificationBulkStatusSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        items = list(self._scope_queryset(scope).filter(pk__in=serializer.validated_data["clarification_ids"]))
        updated_ids, skipped = bulk_update_status(
            items, actor=request.user, target_status=serializer.validated_data["status"]
        )
        refreshed = with_clarification_relations(self._scope_queryset(scope).filter(pk__in=updated_ids))
        return Response(
            {
                "updated_ids": updated_ids,
                "skipped": skipped,
                "items": self._serialize_list(request, scope, refreshed),
            },
            status=status.HTTP_200_OK,
        )


class RequirementClarificationBulkAssigneeEndpoint(ClarificationScopeMixin, BaseAPIView):
    def post(self, request, slug, project_id=None, product_id=None):
        scope, err = self._resolve_scope(request, slug, project_id=project_id, product_id=product_id, required_keys=(EDIT,))
        if err:
            return err
        serializer = RequirementClarificationBulkAssigneeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        assignee_id = serializer.validated_data["assignee_id"]
        if not WorkspaceMember.objects.filter(
            workspace=scope["workspace"], is_active=True, member_id=assignee_id
        ).exists():
            return Response({"error": "负责人必须是当前工作区活跃成员。"}, status=status.HTTP_400_BAD_REQUEST)
        assignee = User.objects.get(id=assignee_id)
        items = list(self._scope_queryset(scope).filter(pk__in=serializer.validated_data["clarification_ids"]))
        updated_ids, skipped = bulk_update_assignee(items, actor=request.user, assignee=assignee)
        refreshed = with_clarification_relations(self._scope_queryset(scope).filter(pk__in=updated_ids))
        return Response(
            {
                "updated_ids": updated_ids,
                "skipped": skipped,
                "items": self._serialize_list(request, scope, refreshed),
            },
            status=status.HTTP_200_OK,
        )


class RequirementClarificationBulkDeleteEndpoint(ClarificationScopeMixin, BaseAPIView):
    def post(self, request, slug, project_id=None, product_id=None):
        scope, err = self._resolve_scope(request, slug, project_id=project_id, product_id=product_id, required_keys=(DELETE,))
        if err:
            return err
        serializer = RequirementClarificationBulkDeleteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        items = list(self._scope_queryset(scope).filter(pk__in=serializer.validated_data["clarification_ids"]))
        deleted_ids = delete_clarifications(items)
        return Response({"deleted_ids": deleted_ids}, status=status.HTTP_200_OK)


class RequirementClarificationFileAPI(ClarificationScopeMixin, BaseViewSet):
    """需求澄清专属附件两步预签名上传、下载与删除。"""

    model = FileAsset

    def _can_upload(self, request, scope, clarif):
        return EDIT.value in scope["permission_keys"] or clarif.created_by_id == request.user.id

    def _asset(self, clarif, asset_id, **extra):
        return FileAsset.objects.filter(
            pk=asset_id,
            workspace_id=clarif.workspace_id,
            requirement_clarification_id=clarif.id,
            entity_type=FILE_ENTITY_TYPE,
            is_deleted=False,
            **extra,
        ).first()

    def list(self, request, slug, clarification_id, project_id=None, product_id=None):
        scope, err = self._resolve_scope(request, slug, project_id=project_id, product_id=product_id, required_keys=(VIEW,))
        if err:
            return err
        clarif = self._scope_queryset(scope).filter(pk=clarification_id).first()
        if clarif is None:
            return _not_found()
        assets = (
            FileAsset.objects.filter(
                requirement_clarification_id=clarif.id,
                entity_type=FILE_ENTITY_TYPE,
                is_deleted=False,
                is_uploaded=True,
            )
            .select_related("created_by")
            .order_by("created_at")
        )
        return Response([_serialize_asset(a, request=request) for a in assets], status=status.HTTP_200_OK)

    def upload(self, request, slug, clarification_id, project_id=None, product_id=None):
        scope, err = self._resolve_scope(
            request, slug, project_id=project_id, product_id=product_id, required_keys=(EDIT, CREATE)
        )
        if err:
            return err
        clarif = self._scope_queryset(scope).filter(pk=clarification_id).first()
        if clarif is None:
            return _not_found()
        if not self._can_upload(request, scope, clarif):
            return Response({"error": PROJECT_DENIED if scope["kind"] == "project" else PRODUCT_DENIED}, status=status.HTTP_403_FORBIDDEN)
        name = request.data.get("name")
        if not name:
            return Response({"error": "name is required"}, status=status.HTTP_400_BAD_REQUEST)
        file_type = request.data.get("type") or "application/octet-stream"
        size = int(request.data.get("size", settings.FILE_SIZE_LIMIT))
        size_limit = min(size, settings.FILE_SIZE_LIMIT)
        description = str(request.data.get("description") or "").strip()[:500]

        asset = FileAsset.objects.create(
            attributes={"name": name, "type": file_type, "size": size_limit},
            description=description,
            size=size_limit,
            workspace_id=clarif.workspace_id,
            project_id=clarif.project_id,
            product_id=clarif.product_id,
            requirement_clarification_id=clarif.id,
            created_by=request.user,
            entity_type=FILE_ENTITY_TYPE,
        )
        upload_data = presigned_post_for_asset(
            request=request, asset=asset, file_type=file_type, file_size=size_limit
        )
        return Response(
            {"upload_data": upload_data, "asset_id": str(asset.id), "asset": _serialize_asset(asset, request=request)},
            status=status.HTTP_200_OK,
        )

    def mark_uploaded(self, request, slug, clarification_id, asset_id, project_id=None, product_id=None):
        from plane.utils.attachment_field import update_file_asset_metadata

        scope, err = self._resolve_scope(
            request, slug, project_id=project_id, product_id=product_id, required_keys=(EDIT, CREATE)
        )
        if err:
            return err
        clarif = self._scope_queryset(scope).filter(pk=clarification_id).first()
        if clarif is None:
            return _not_found()
        if not self._can_upload(request, scope, clarif):
            return Response({"error": PROJECT_DENIED if scope["kind"] == "project" else PRODUCT_DENIED}, status=status.HTTP_403_FORBIDDEN)
        existing = self._asset(clarif, asset_id)
        if existing is None:
            return _not_found("附件")

        has_meta_update = "name" in request.data or "description" in request.data
        if not existing.is_uploaded:
            try:
                asset = mark_attachment_uploaded(clarif, asset_id, actor=request.user)
            except RequirementClarificationError as exc:
                return error_response(exc)
            if not asset.storage_metadata:
                get_asset_object_metadata.delay(asset_id=str(asset.id))
        else:
            asset = existing

        if has_meta_update:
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
        return Response(_serialize_asset(asset, request=request), status=status.HTTP_200_OK)

    def destroy(self, request, slug, clarification_id, asset_id, project_id=None, product_id=None):
        scope, err = self._resolve_scope(request, slug, project_id=project_id, product_id=product_id, required_keys=(EDIT,))
        if err:
            return err
        clarif = self._scope_queryset(scope).filter(pk=clarification_id).first()
        if clarif is None:
            return _not_found()
        try:
            asset = delete_attachment(clarif, asset_id, actor=request.user)
        except RequirementClarificationError as exc:
            return error_response(exc)
        try:
            S3Storage(request=request).delete_files(object_names=[asset.storage_key])
        except Exception:
            pass
        return Response(status=status.HTTP_204_NO_CONTENT)

    def download(self, request, slug, clarification_id, asset_id, project_id=None, product_id=None):
        scope, err = self._resolve_scope(request, slug, project_id=project_id, product_id=product_id, required_keys=(VIEW,))
        if err:
            return err
        clarif = self._scope_queryset(scope).filter(pk=clarification_id).first()
        if clarif is None:
            return _not_found()
        asset = self._asset(clarif, asset_id, is_uploaded=True)
        if asset is None:
            return _not_found("附件")
        disposition = download_disposition(request, asset)
        if disposition is None:
            return Response({"error": ZONE_DOWNLOAD_DENIED}, status=status.HTTP_403_FORBIDDEN)
        signed_url = S3Storage(request=request).generate_presigned_url(
            object_name=asset.storage_key,
            disposition=disposition,
            filename=(asset.attributes or {}).get("name"),
        )
        return Response({"download_url": signed_url}, status=status.HTTP_200_OK)
