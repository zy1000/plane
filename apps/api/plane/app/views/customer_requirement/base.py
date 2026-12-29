"""客户需求的接口。使用独立权限组 ``project.customer_requirement.*``：

看 = view，新建 = create，改内容 / 模块 / 状态 / 附件 = edit，删除 = delete，提交与撤回评审 = submit 或 edit；
给评审结论只认「这一轮指定的评审人」，持有 view 即可。只有新建权限的人只能给自己建的需求传附件
（新建弹窗建完后上传），别人的需求动不了。

规则在 ``utils/customer_requirement.py``，视图只取对象、调规则、出响应，口径同风险。
列表全量返回（不带两段富文本），筛选 / 分页在前端做。
"""

from django.conf import settings
from django.db.models import Prefetch
from rest_framework import status
from rest_framework.response import Response

from plane.app.permissions import PermissionKey, allow_fine_permission, has_workspace_permission
from plane.app.permissions.base import resolve_project_grant
from plane.app.serializers.customer_requirement import (
    CustomerRequirementActivitySerializer,
    CustomerRequirementBulkDeleteSerializer,
    CustomerRequirementBulkModuleSerializer,
    CustomerRequirementBulkStatusSerializer,
    CustomerRequirementBulkSubmitReviewSerializer,
    CustomerRequirementConfigurationWriteSerializer,
    CustomerRequirementDetailSerializer,
    CustomerRequirementListSerializer,
    CustomerRequirementReviewDecisionSerializer,
    CustomerRequirementReviewSerializer,
    CustomerRequirementWriteSerializer,
)
from plane.app.serializers.data_dictionary import DataDictionarySerializer
from plane.app.serializers.requirement import RequirementConfigurationConflict
from plane.app.serializers.user import UserLiteSerializer
from plane.app.views.base import BaseAPIView, BaseViewSet
from plane.app.views.requirement.type import is_workspace_member
from plane.bgtasks.storage_metadata_task import get_asset_object_metadata
from plane.db.models import (
    CustomerRequirement,
    CustomerRequirementActivity,
    CustomerRequirementReview,
    CustomerRequirementReviewer,
    DataDictionary,
    FileAsset,
    Project,
    Workspace,
)
from plane.settings.storage import S3Storage
from plane.utils.asset_upload import presigned_post_for_asset
from plane.utils.customer_requirement import (
    CustomerRequirementError,
    assert_attachments_editable,
    change_status,
    create_requirement,
    decide_review,
    delete_attachment,
    delete_requirements,
    mark_attachment_uploaded,
    set_module,
    submit_review,
    update_requirement,
    withdraw_review,
)
from plane.utils.customer_requirement_schema import (
    count_customer_requirement_field_values,
    ensure_customer_requirement_schema_config,
    resolve_customer_builtin_field_layout,
    serialize_customer_requirement_field_tree,
)
from plane.utils.data_dictionary import CUSTOMER_REQUIREMENT_DICTIONARY_FIELD_KEYS, ensure_system_dictionaries
from plane.utils.network_zone import ZONE_DOWNLOAD_DENIED, can_download_asset, download_disposition
from plane.utils.requirement import RequirementDataLossError

FILE_ENTITY_TYPE = FileAsset.EntityTypeContext.CUSTOMER_REQUIREMENT_FILE
#: 这些错误是「你不该做这件事」，其余都是 400
FORBIDDEN_CODES = {"CUSTOMER_REQUIREMENT_NOT_REVIEWER", "CUSTOMER_REQUIREMENT_NOT_SUBMITTER"}

VIEW = PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_VIEW
CREATE = PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_CREATE
EDIT = PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_EDIT
DELETE = PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_DELETE
SUBMIT = PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_SUBMIT


def error_response(exc: CustomerRequirementError):
    code = status.HTTP_403_FORBIDDEN if exc.code in FORBIDDEN_CODES else status.HTTP_400_BAD_REQUEST
    return Response({"error": exc.message, "code": exc.code, **exc.detail}, status=code)


def _not_found(what="Customer requirement"):
    return Response({"error": f"{what} not found."}, status=status.HTTP_404_NOT_FOUND)


def _reviewers_prefetch(path):
    return Prefetch(
        path,
        queryset=CustomerRequirementReviewer.objects.select_related("reviewer", "reviewer__avatar_asset").order_by(
            "created_at"
        ),
    )


def _requirement_queryset(slug, project_id):
    return (
        CustomerRequirement.objects.filter(workspace__slug=slug, project_id=project_id)
        # 头像走 User.avatar_url → avatar_asset；字典值的彩色开关在字典头上
        .select_related(
            "owner",
            "owner__avatar_asset",
            "source__dictionary",
            "requirement_type__dictionary",
            "priority__dictionary",
            "close_reason__dictionary",
            "current_review",
            "current_review__submitted_by",
            "current_review__submitted_by__avatar_asset",
        )
        .prefetch_related(_reviewers_prefetch("current_review__reviewers"))
    )


def _plain(slug, project_id, pk):
    """只为调规则取对象：不带 join。"""
    return CustomerRequirement.objects.filter(workspace__slug=slug, project_id=project_id, pk=pk).first()


def _detail_response(slug, project_id, pk, http_status=status.HTTP_200_OK):
    requirement = _requirement_queryset(slug, project_id).filter(pk=pk).first()
    return Response(CustomerRequirementDetailSerializer(requirement).data, status=http_status)


def _rows(slug, project_id, ids, request=None):
    from plane.utils.attachment_field import prefetch_requirement_assets
    from plane.utils.network_zone import requester_restricted

    rows = list(_requirement_queryset(slug, project_id).filter(pk__in=ids))
    zone_restricted = requester_restricted(request) if request is not None else False
    return CustomerRequirementListSerializer(
        rows,
        many=True,
        context={
            "request": request,
            "zone_restricted": zone_restricted,
            "assets_by_id": prefetch_requirement_assets(
                rows, request=request, zone_restricted=zone_restricted
            ),
        },
    ).data


class CustomerRequirementOptionsEndpoint(BaseAPIView):
    """新建 / 编辑 / 筛选用的四本字典（来源 / 需求类型 / 优先级 / 关闭原因）。

    走项目权限而不是工作区的字典权限：能看需求的人就得选得了这些值。第一次用到时顺手把系统字典补上。
    """

    @allow_fine_permission(VIEW)
    def get(self, request, slug, project_id):
        workspace = Workspace.objects.filter(slug=slug).first()
        if workspace is None:
            return _not_found("Workspace")
        ensure_system_dictionaries(workspace)
        dictionaries = {
            dictionary.key: dictionary
            for dictionary in DataDictionary.objects.filter(
                workspace=workspace, key__in=CUSTOMER_REQUIREMENT_DICTIONARY_FIELD_KEYS.values()
            ).prefetch_related("items", "categories")
        }
        config = ensure_customer_requirement_schema_config(workspace)
        return Response(
            {
                **{
                    field: DataDictionarySerializer(dictionaries[key]).data if key in dictionaries else None
                    for field, key in CUSTOMER_REQUIREMENT_DICTIONARY_FIELD_KEYS.items()
                },
                "fields": serialize_customer_requirement_field_tree(workspace.id),
                "builtin_fields": resolve_customer_builtin_field_layout(config),
            },
            status=status.HTTP_200_OK,
        )


class CustomerRequirementConfigurationAPIView(BaseAPIView):
    """工作区级客户需求全局自定义字段与内置列布局读写入口（模板中心「需求模板 › 客户需求」使用）。"""

    def _response_payload(self, workspace, config_obj, created_field_ids=None):
        return {
            "updated_at": config_obj.updated_at,
            "fields": serialize_customer_requirement_field_tree(workspace.id),
            "builtin_fields": resolve_customer_builtin_field_layout(config_obj),
            "created_field_ids": created_field_ids or {},
            "field_value_counts": count_customer_requirement_field_values(workspace.id),
        }

    def get(self, request, slug):
        if not is_workspace_member(request.user, slug):
            return Response({"error": "您不是该工作区的成员。"}, status=status.HTTP_403_FORBIDDEN)
        workspace = Workspace.objects.filter(slug=slug).first()
        if workspace is None:
            return _not_found("Workspace")
        config_obj = ensure_customer_requirement_schema_config(workspace)
        return Response(self._response_payload(workspace, config_obj), status=status.HTTP_200_OK)

    def put(self, request, slug):
        if not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_REQUIREMENT_TYPE_MANAGE):
            return Response(
                {"error": "You do not have permission to maintain requirement types."},
                status=status.HTTP_403_FORBIDDEN,
            )
        workspace = Workspace.objects.filter(slug=slug).first()
        if workspace is None:
            return _not_found("Workspace")
        serializer = CustomerRequirementConfigurationWriteSerializer(
            data=request.data,
            context={"request": request, "workspace": workspace},
        )
        serializer.is_valid(raise_exception=True)
        try:
            config_obj, created_field_ids = serializer.save()
        except RequirementConfigurationConflict:
            return Response(
                {
                    "error": "The customer requirement configuration was updated by another request.",
                    "code": "REQUIREMENT_CONFIGURATION_CONFLICT",
                },
                status=status.HTTP_409_CONFLICT,
            )
        except RequirementDataLossError as exc:
            return Response(
                {
                    "error": "Saving this structure will remove existing values.",
                    "code": "REQUIREMENT_SCHEMA_DATA_LOSS",
                    "affected_requirement_count": exc.affected_row_count,
                },
                status=status.HTTP_409_CONFLICT,
            )
        except ValueError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(
            self._response_payload(workspace, config_obj, created_field_ids),
            status=status.HTTP_200_OK,
        )


class CustomerRequirementViewSet(BaseViewSet):
    model = CustomerRequirement

    def get_queryset(self):
        return _requirement_queryset(self.kwargs.get("slug"), self.kwargs.get("project_id"))

    @allow_fine_permission(VIEW)
    def list(self, request, slug, project_id):
        from plane.utils.attachment_field import prefetch_requirement_assets
        from plane.utils.network_zone import requester_restricted

        requirements = list(self.get_queryset().order_by("-created_at"))
        zone_restricted = requester_restricted(request)
        return Response(
            CustomerRequirementListSerializer(
                requirements,
                many=True,
                context={
                    "request": request,
                    "zone_restricted": zone_restricted,
                    "assets_by_id": prefetch_requirement_assets(
                        requirements, request=request, zone_restricted=zone_restricted
                    ),
                },
            ).data,
            status=status.HTTP_200_OK,
        )

    @allow_fine_permission(VIEW)
    def retrieve(self, request, slug, project_id, pk):
        if _plain(slug, project_id, pk) is None:
            return _not_found()
        return _detail_response(slug, project_id, pk)

    @allow_fine_permission(CREATE)
    def create(self, request, slug, project_id):
        project = Project.objects.filter(workspace__slug=slug, pk=project_id).first()
        if project is None:
            return _not_found("Project")
        serializer = CustomerRequirementWriteSerializer(
            data=request.data, context={"project_id": project.id, "workspace_id": project.workspace_id}
        )
        serializer.is_valid(raise_exception=True)
        requirement = create_requirement(project, request.user, dict(serializer.validated_data))
        return _detail_response(slug, project_id, requirement.pk, status.HTTP_201_CREATED)

    @allow_fine_permission(EDIT)
    def partial_update(self, request, slug, project_id, pk):
        requirement = _plain(slug, project_id, pk)
        if requirement is None:
            return _not_found()
        serializer = CustomerRequirementWriteSerializer(
            requirement,
            data=request.data,
            partial=True,
            context={"project_id": requirement.project_id, "workspace_id": requirement.workspace_id},
        )
        serializer.is_valid(raise_exception=True)
        try:
            update_requirement(requirement, request.user, dict(serializer.validated_data))
        except CustomerRequirementError as exc:
            return error_response(exc)
        return _detail_response(slug, project_id, pk)

    @allow_fine_permission(DELETE)
    def destroy(self, request, slug, project_id, pk):
        requirement = _plain(slug, project_id, pk)
        if requirement is None:
            return _not_found()
        delete_requirements([requirement])
        return Response(status=status.HTTP_204_NO_CONTENT)


class CustomerRequirementBulkEndpoint(BaseViewSet):
    """列表勾选后的批量操作，详情里的单条操作也走这里（ids 只给一个）。

    逐条判定：不符合条件的跳过并说明原因。响应 ``{"results": [改了的行], "skipped": [...]}``。
    """

    model = CustomerRequirement

    def _targets(self, slug, project_id, ids):
        found = {
            requirement.pk: requirement
            for requirement in CustomerRequirement.objects.filter(
                workspace__slug=slug, project_id=project_id, pk__in=ids
            )
        }
        # 保持请求里的顺序；不在本项目里的 id 直接忽略
        return [found[pk] for pk in ids if pk in found]

    def _context(self, slug, project_id):
        workspace = Workspace.objects.filter(slug=slug).first()
        return {"project_id": project_id, "workspace_id": workspace.id if workspace else None}

    def _result(self, slug, project_id, updated, skipped):
        return Response(
            {"results": _rows(slug, project_id, updated, request=self.request), "skipped": skipped},
            status=status.HTTP_200_OK,
        )

    @allow_fine_permission(EDIT)
    def set_module(self, request, slug, project_id):
        serializer = CustomerRequirementBulkModuleSerializer(data=request.data, context=self._context(slug, project_id))
        serializer.is_valid(raise_exception=True)
        updated, skipped = set_module(
            self._targets(slug, project_id, serializer.validated_data["ids"]),
            request.user,
            serializer.validated_data["module"],
        )
        return self._result(slug, project_id, updated, skipped)

    @allow_fine_permission(EDIT)
    def set_status(self, request, slug, project_id):
        serializer = CustomerRequirementBulkStatusSerializer(data=request.data, context=self._context(slug, project_id))
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        updated, skipped = change_status(
            self._targets(slug, project_id, data["ids"]),
            request.user,
            data["status"],
            close_reason=data["close_reason"],
            close_reason_note=data.get("close_reason_note", ""),
        )
        return self._result(slug, project_id, updated, skipped)

    @allow_fine_permission(SUBMIT, EDIT)
    def submit_review(self, request, slug, project_id):
        serializer = CustomerRequirementBulkSubmitReviewSerializer(
            data=request.data, context=self._context(slug, project_id)
        )
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        updated, skipped = submit_review(
            self._targets(slug, project_id, data["ids"]),
            request.user,
            reviewers=data["reviewer_ids"],
            approval_type=data["approval_type"],
            required_count=data.get("required_count"),
        )
        return self._result(slug, project_id, updated, skipped)

    @allow_fine_permission(DELETE)
    def bulk_delete(self, request, slug, project_id):
        serializer = CustomerRequirementBulkDeleteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        deleted = delete_requirements(self._targets(slug, project_id, serializer.validated_data["ids"]))
        return Response({"deleted_ids": deleted}, status=status.HTTP_200_OK)


class CustomerRequirementReviewViewSet(BaseViewSet):
    """一条客户需求的评审：全部轮次、撤回、给结论。"""

    model = CustomerRequirementReview

    @allow_fine_permission(VIEW)
    def list(self, request, slug, project_id, requirement_id):
        if _plain(slug, project_id, requirement_id) is None:
            return _not_found()
        reviews = (
            CustomerRequirementReview.objects.filter(
                workspace__slug=slug, project_id=project_id, requirement_id=requirement_id
            )
            .select_related("submitted_by", "submitted_by__avatar_asset")
            .prefetch_related(_reviewers_prefetch("reviewers"))
            .order_by("-round")
        )
        return Response(CustomerRequirementReviewSerializer(reviews, many=True).data, status=status.HTTP_200_OK)

    @allow_fine_permission(SUBMIT, EDIT)
    def withdraw(self, request, slug, project_id, requirement_id):
        requirement = _plain(slug, project_id, requirement_id)
        if requirement is None:
            return _not_found()
        try:
            withdraw_review(requirement, request.user)
        except CustomerRequirementError as exc:
            return error_response(exc)
        return _detail_response(slug, project_id, requirement_id)

    @allow_fine_permission(VIEW)
    def decide(self, request, slug, project_id, requirement_id):
        requirement = _plain(slug, project_id, requirement_id)
        if requirement is None:
            return _not_found()
        serializer = CustomerRequirementReviewDecisionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            decide_review(
                requirement,
                request.user,
                serializer.validated_data["decision"],
                serializer.validated_data["comment"],
                review_id=serializer.validated_data["review_id"],
            )
        except CustomerRequirementError as exc:
            return error_response(exc)
        return _detail_response(slug, project_id, requirement_id)


class CustomerRequirementActivityEndpoint(BaseAPIView):
    """变更历史。按时间升序全量返回。"""

    @allow_fine_permission(VIEW)
    def get(self, request, slug, project_id, requirement_id):
        activities = (
            CustomerRequirementActivity.objects.filter(
                workspace__slug=slug, project_id=project_id, requirement_id=requirement_id
            )
            .select_related("actor", "actor__avatar_asset")
            .order_by("created_at")
        )
        return Response(CustomerRequirementActivitySerializer(activities, many=True).data, status=status.HTTP_200_OK)


class CustomerRequirementFileAPI(BaseViewSet):
    """客户需求附件，走 FileAsset 的两步预签名上传，口径同风险附件。

    附件算内容：评审中、已关闭时不能增删；已通过后增删，评审回到草稿。
    """

    model = FileAsset

    @staticmethod
    def _can_upload(request, slug, project_id, requirement):
        """上传放开给了「编辑或新建」：有编辑权限的都能传；只有新建权限的，只能传到自己建的需求上。"""
        keys = resolve_project_grant(request.user, slug, project_id).keys
        return EDIT.value in keys or requirement.created_by_id == request.user.id

    def _asset(self, slug, project_id, requirement_id, asset_id, **extra):
        return FileAsset.objects.filter(
            pk=asset_id,
            workspace__slug=slug,
            project_id=project_id,
            customer_requirement_id=requirement_id,
            entity_type=FILE_ENTITY_TYPE,
            is_deleted=False,
            **extra,
        ).first()

    @staticmethod
    def _serialize(asset, request=None):
        attributes = asset.attributes or {}
        return {
            "can_download": can_download_asset(request, asset) if request is not None else True,
            "id": str(asset.id),
            "name": attributes.get("name") or "",
            "size": int(asset.size or 0),
            "type": attributes.get("type") or "",
            "is_uploaded": bool(asset.is_uploaded),
            "created_at": asset.created_at,
            "created_by_id": str(asset.created_by_id) if asset.created_by_id else None,
            "created_by_detail": UserLiteSerializer(asset.created_by).data if asset.created_by_id else None,
        }

    @allow_fine_permission(VIEW)
    def list(self, request, slug, project_id, requirement_id):
        assets = (
            FileAsset.objects.filter(
                customer_requirement_id=requirement_id,
                workspace__slug=slug,
                project_id=project_id,
                entity_type=FILE_ENTITY_TYPE,
                is_deleted=False,
                is_uploaded=True,
            )
            .select_related("created_by")
            .order_by("created_at")
        )
        return Response([self._serialize(asset, request) for asset in assets], status=status.HTTP_200_OK)

    @allow_fine_permission(EDIT, CREATE)
    def upload(self, request, slug, project_id, requirement_id):
        requirement = _plain(slug, project_id, requirement_id)
        if requirement is None:
            return _not_found()
        if not self._can_upload(request, slug, project_id, requirement):
            return Response({"error": "您没有所需的项目权限。"}, status=status.HTTP_403_FORBIDDEN)
        name = request.data.get("name")
        if not name:
            return Response({"error": "name is required"}, status=status.HTTP_400_BAD_REQUEST)
        try:
            assert_attachments_editable(requirement)
        except CustomerRequirementError as exc:
            return error_response(exc)
        file_type = request.data.get("type") or "application/octet-stream"
        size = int(request.data.get("size", settings.FILE_SIZE_LIMIT))
        size_limit = min(size, settings.FILE_SIZE_LIMIT)

        asset = FileAsset.objects.create(
            attributes={"name": name, "type": file_type, "size": size_limit},
            size=size_limit,
            workspace_id=requirement.workspace_id,
            project_id=project_id,
            customer_requirement_id=requirement.id,
            created_by=request.user,
            entity_type=FILE_ENTITY_TYPE,
        )
        upload_data = presigned_post_for_asset(request=request, asset=asset, file_type=file_type, file_size=size_limit)
        return Response(
            {"upload_data": upload_data, "asset_id": str(asset.id), "asset": self._serialize(asset)},
            status=status.HTTP_200_OK,
        )

    @allow_fine_permission(EDIT, CREATE)
    def mark_uploaded(self, request, slug, project_id, requirement_id, asset_id):
        requirement = _plain(slug, project_id, requirement_id)
        if requirement is None:
            return _not_found()
        if not self._can_upload(request, slug, project_id, requirement):
            return Response({"error": "您没有所需的项目权限。"}, status=status.HTTP_403_FORBIDDEN)
        asset = self._asset(slug, project_id, requirement_id, asset_id)
        if asset is None:
            return _not_found("File")
        try:
            # 已经标过的直接原样返回：重复调用不能再把已通过的需求打回草稿
            is_marked = mark_attachment_uploaded(requirement, asset, request.user)
        except CustomerRequirementError as exc:
            return error_response(exc)
        if is_marked and not asset.storage_metadata:
            get_asset_object_metadata.delay(asset_id=str(asset.id))
        return Response(self._serialize(asset), status=status.HTTP_200_OK)

    @allow_fine_permission(EDIT)
    def destroy(self, request, slug, project_id, requirement_id, asset_id):
        requirement = _plain(slug, project_id, requirement_id)
        if requirement is None:
            return _not_found()
        asset = self._asset(slug, project_id, requirement_id, asset_id)
        if asset is None:
            return _not_found("File")
        try:
            delete_attachment(requirement, asset, request.user)
        except CustomerRequirementError as exc:
            return error_response(exc)
        # 物理删除对象，避免 MinIO 累积孤儿
        try:
            S3Storage(request=request).delete_files(object_names=[asset.storage_key])
        except Exception:
            pass
        return Response(status=status.HTTP_204_NO_CONTENT)

    @allow_fine_permission(VIEW)
    def download(self, request, slug, project_id, requirement_id, asset_id):
        asset = self._asset(slug, project_id, requirement_id, asset_id, is_uploaded=True)
        if asset is None:
            return _not_found("File")
        # 大网 / 小网：受限图片给 inline；受限非图片 403
        disposition = download_disposition(request, asset)
        if disposition is None:
            return Response({"error": ZONE_DOWNLOAD_DENIED}, status=status.HTTP_403_FORBIDDEN)
        signed_url = S3Storage(request=request).generate_presigned_url(
            object_name=asset.storage_key,
            disposition=disposition,
            filename=(asset.attributes or {}).get("name"),
        )
        return Response({"download_url": signed_url}, status=status.HTTP_200_OK)
