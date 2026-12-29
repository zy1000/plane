# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Python imports
import uuid

# Django imports
from django.conf import settings
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError
from django.db.models import Q
from django.http import HttpResponseRedirect
from django.utils import timezone

# Third party imports
from rest_framework import status
from rest_framework.response import Response
from rest_framework.permissions import AllowAny

# Module imports
from ..base import BaseAPIView
from plane.db.models import (
    FileAsset,
    Workspace,
    Project,
    Product,
    RequirementLibrary,
    RiskComment,
    User,
    Cycle,
    Release,
    TestCase,
)
from plane.settings.storage import S3Storage
from plane.utils.network_zone import ZONE_DOWNLOAD_DENIED, ZONE_VIEW_DENIED, asset_restricted, can_download_asset, is_image_asset
from plane.app.permissions import (
    PermissionKey,
    allow_project_member,
    allow_workspace_member,
    has_workspace_permission,
    resolve_project_grant,
)
from plane.utils.visibility import can_access_project
from plane.utils.cache import invalidate_cache_directly
from plane.bgtasks.storage_metadata_task import get_asset_object_metadata
from plane.throttles.asset import AssetRateThrottle
from plane.utils.file_path import build_resolver, rebind_asset_to_path
from plane.utils.asset_path import _sanitize_filename
from plane.utils.asset_upload import presigned_post_for_asset
from plane.utils.product import (
    can_create_product,
    can_create_product_set,
    can_manage_product,
    can_view_product,
    has_product_permission,
)


def _resolve_download_filename(request, asset, fallback=None):
    override = (request.query_params.get("filename") or "").strip()
    if override:
        return _sanitize_filename(override)
    return (asset.attributes or {}).get("name") or asset.filename or fallback


def requirement_asset_owner_exists(workspace, entity_identifier):
    """需求附件挂在**网格的归属方**（产品或标准库）上，而不是某一行需求。

    网格允许在还没落库的新行里上传附件，那一刻并没有需求行的 id 可用；归属方在
    整个编辑过程中都是稳定的，也不会因为草稿物化时重建行而失效。
    """
    if not entity_identifier:
        return False
    try:
        return (
            Product.objects.filter(
                id=entity_identifier, workspace=workspace
            ).exists()
            or RequirementLibrary.objects.filter(
                id=entity_identifier, workspace=workspace
            ).exists()
            or Project.objects.filter(
                id=entity_identifier, workspace=workspace
            ).exists()
        )
    except (DjangoValidationError, ValueError):
        return False


def _rebind_assets_to_final_path(assets, request):
    """把仍处于 _temp 节点下的 asset 物理迁移到正式路径，并同步刷新 path/filename。

    用于 bulk 绑定接口在写入 issue_id/case_id 等关联 ID 之后，将先前
    保存到 ``_temp/{asset_id}/`` 下的对象搬运到 ``ws/[proj]/<业务>/<id>/`` 下。
    复制失败的 asset 会保留原 temp 路径，下次绑定可重试。
    """

    if not assets:
        return []

    storage = S3Storage(request=request)
    resolver = build_resolver()
    failed_asset_ids = []
    for asset in assets:
        try:
            rebind_asset_to_path(asset, storage=storage, resolver=resolver)
            if (
                getattr(asset.path, "entity_type", None) == "TEMP"
                and asset.product_id is not None
            ):
                failed_asset_ids.append(str(asset.id))
        except Exception:
            # 单条失败不要影响后续 asset；下次 bulk 还能重试
            failed_asset_ids.append(str(asset.id))
    return failed_asset_ids


def _get_product(workspace, product_id):
    if not product_id:
        return None
    try:
        return (
            Product.objects.select_related("workspace", "workspace__owner", "owner")
            .prefetch_related("reviewers")
            .filter(id=product_id, workspace=workspace)
            .first()
        )
    except (TypeError, ValueError, DjangoValidationError):
        return None


def _is_cross_workspace_product(workspace, product_id):
    if not product_id:
        return False
    try:
        return Product.objects.filter(id=product_id).exclude(workspace=workspace).exists()
    except (TypeError, ValueError, DjangoValidationError):
        return False


def _can_access_requirement_owner(user, workspace, owner_id, *, manage=False):
    """按需求附件归属方（产品或标准库 id）判权。"""
    from plane.db.models import RequirementLibrary

    if not owner_id:
        return False
    try:
        product = (
            Product.objects.filter(id=owner_id, workspace_id=workspace.id).select_related("workspace").first()
        )
        if product is not None:
            if not can_view_product(user, product):
                return False
            keys = (
                (PermissionKey.PROJECT_REQUIREMENT_EDIT, PermissionKey.PROJECT_REQUIREMENT_CREATE)
                if manage
                else (PermissionKey.PROJECT_REQUIREMENT_VIEW,)
            )
            return has_product_permission(user, product, *keys)
        library = RequirementLibrary.objects.filter(id=owner_id, workspace_id=workspace.id).first()
        if library is not None:
            if manage:
                return has_workspace_permission(
                    user, workspace.slug, PermissionKey.WORKSPACE_REQUIREMENT_LIBRARY_MANAGE
                )
            return True
        project = Project.objects.filter(id=owner_id, workspace_id=workspace.id).first()
    except (TypeError, ValueError, DjangoValidationError):
        return False
    if project is None:
        return False
    grant = resolve_project_grant(user, workspace.slug, str(project.id))
    if not grant.is_member:
        return False
    if manage:
        return (
            PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_EDIT.value in grant.keys
            or PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_CREATE.value in grant.keys
        )
    return PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_VIEW.value in grant.keys


def _can_read_cross_product_requirement_asset(user, asset):
    """跨产品复制 / 填充 / 引用转自有时资产按引用共享，原上传产品对当前用户不可见时，
    若本工作区内存在引用该 asset_id 的产品需求且当前用户对该产品可读，则放行只读访问。"""
    from django.db.models import TextField
    from django.db.models.functions import Cast
    from plane.db.models import Requirement

    if not asset.workspace_id:
        return False
    asset_id_str = str(asset.id)
    referenced_product_ids = list(
        Requirement.objects.filter(
            workspace_id=asset.workspace_id,
            product_id__isnull=False,
        )
        .annotate(
            attachments_text=Cast("attachments", output_field=TextField()),
            data_text=Cast("data", output_field=TextField()),
        )
        .filter(
            Q(attachments_text__contains=asset_id_str)
            | Q(description_html__contains=asset_id_str)
            | Q(data_text__contains=asset_id_str)
        )
        .order_by()
        .values_list("product_id", flat=True)
        .distinct()
    )
    if not referenced_product_ids:
        return False
    workspace = asset.workspace
    for product in Product.objects.filter(
        workspace_id=asset.workspace_id, id__in=referenced_product_ids
    ):
        product.workspace = workspace
        if can_view_product(user, product) and has_product_permission(
            user, product, PermissionKey.PROJECT_REQUIREMENT_VIEW
        ):
            return True
    return False


def _can_read_clarification_inline_asset(user, asset):
    """需求澄清在项目侧与产品侧双向互通：若当前用户能查看引用了该富文本内嵌图片的澄清
    （归属项目/产品或任一关联研发需求所属产品/项目具备 PROJECT_REQUIREMENT_VIEW），则放行只读访问。"""
    from plane.db.models import RequirementClarification, RequirementProject

    if not asset.workspace_id or not is_image_asset(asset):
        return False
    asset_id_str = str(asset.id)
    clarifs = list(
        RequirementClarification.objects.filter(workspace_id=asset.workspace_id)
        .filter(
            Q(original_requirement_html__contains=asset_id_str)
            | Q(question_html__contains=asset_id_str)
            | Q(answer_html__contains=asset_id_str)
        )
        .select_related("product", "workspace")
        .prefetch_related("dev_requirement_links__requirement__product")
    )
    if not clarifs:
        return False

    workspace = asset.workspace
    view_key = PermissionKey.PROJECT_REQUIREMENT_VIEW.value
    project_ids = set()
    req_ids = set()
    products_by_id = {}

    for clarif in clarifs:
        if clarif.project_id:
            project_ids.add(clarif.project_id)
        if clarif.product_id and clarif.product:
            products_by_id[clarif.product_id] = clarif.product
        for link in clarif.dev_requirement_links.all():
            req = link.requirement
            if req.deleted_at is not None:
                continue
            req_ids.add(req.id)
            if req.product_id and req.product:
                products_by_id[req.product_id] = req.product

    if req_ids:
        project_ids.update(
            RequirementProject.objects.filter(
                workspace_id=asset.workspace_id,
                requirement_id__in=req_ids,
                deleted_at__isnull=True,
            ).values_list("project_id", flat=True)
        )

    for product in products_by_id.values():
        product.workspace = workspace
        if can_view_product(user, product) and has_product_permission(
            user, product, PermissionKey.PROJECT_REQUIREMENT_VIEW
        ):
            return True

    for pid in project_ids:
        if view_key in resolve_project_grant(user, workspace.slug, str(pid)).keys:
            return True

    return False


def _can_read_review_inline_asset(user, asset):
    """阶段评审与评审裁剪表的非项目成员参与人（审核人 / 负责人 / 签批人）对象级直通：
    仅放行其可访问评审的评论/描述图片，以及其可访问裁剪表的评论图片，严守项目隔离。"""
    from plane.db.models import ReviewTailoringApproval, ReviewTailoringComment, StageReview

    if not asset.workspace_id or not asset.project_id or not is_image_asset(asset):
        return False

    if asset.entity_type == FileAsset.EntityTypeContext.STAGE_REVIEW_COMMENT_DESCRIPTION:
        if not asset.stage_review_id:
            return False
        return (
            StageReview.objects.filter(
                id=asset.stage_review_id,
                workspace_id=asset.workspace_id,
                project_id=asset.project_id,
                project__archived_at__isnull=True,
            )
            .filter(Q(leaders__id=user.id) | Q(auditors__id=user.id))
            .exists()
        )

    if asset.entity_type == FileAsset.EntityTypeContext.PROJECT_DESCRIPTION:
        if asset.created_by_id == user.id and _can_write_review_inline_asset(
            user, asset.workspace.slug, asset.project_id, asset.entity_type, asset=asset
        ):
            return True
        asset_id_str = str(asset.id)
        if (
            StageReview.objects.filter(
                workspace_id=asset.workspace_id,
                project_id=asset.project_id,
                project__archived_at__isnull=True,
                description_html__contains=asset_id_str,
            )
            .filter(Q(leaders__id=user.id) | Q(auditors__id=user.id))
            .exists()
        ):
            return True
        approver_tailoring_ids = ReviewTailoringApproval.objects.filter(
            approver_id=user.id,
            tailoring__workspace_id=asset.workspace_id,
            tailoring__project_id=asset.project_id,
            tailoring__project__archived_at__isnull=True,
            tailoring__deleted_at__isnull=True,
        ).values_list("tailoring_id", flat=True)
        return ReviewTailoringComment.objects.filter(
            workspace_id=asset.workspace_id,
            project_id=asset.project_id,
            tailoring_id__in=approver_tailoring_ids,
            comment_html__contains=asset_id_str,
        ).exists()

    return False


def _can_write_review_inline_asset(
    user, workspace_slug: str, project_id, entity_type: str, *, entity_identifier=None, asset=None
) -> bool:
    """允许非项目成员的阶段评审参与人 / 裁剪表签批人在对应单据评论中上传、确认或清理自己上传的贴图。"""
    from plane.db.models import ReviewTailoringApproval, StageReview

    if asset is not None and asset.created_by_id and asset.created_by_id != user.id:
        return False

    if entity_type == FileAsset.EntityTypeContext.STAGE_REVIEW_COMMENT_DESCRIPTION:
        review_id = asset.stage_review_id if asset is not None else entity_identifier
        if not review_id:
            return False
        return (
            StageReview.objects.filter(
                id=review_id,
                workspace__slug=workspace_slug,
                project_id=project_id,
                project__archived_at__isnull=True,
            )
            .filter(Q(leaders__id=user.id) | Q(auditors__id=user.id))
            .exists()
        )

    if entity_type == FileAsset.EntityTypeContext.PROJECT_DESCRIPTION:
        if (
            StageReview.objects.filter(
                workspace__slug=workspace_slug,
                project_id=project_id,
                project__archived_at__isnull=True,
            )
            .filter(Q(leaders__id=user.id) | Q(auditors__id=user.id))
            .exists()
        ):
            return True
        return ReviewTailoringApproval.objects.filter(
            approver_id=user.id,
            tailoring__workspace__slug=workspace_slug,
            tailoring__project_id=project_id,
            tailoring__project__archived_at__isnull=True,
            tailoring__deleted_at__isnull=True,
        ).exists()

    return False


def _can_access_requirement_asset(user, asset, *, manage=False):
    """需求附件挂在产品或标准库上（entity_identifier）。产品：看要「需求 · 查看」，改要「需求 · 新建 / 编辑」；
    标准库：看只要工作区成员，改要「维护需求标准库」。"""
    owner_id = asset.entity_identifier
    if not owner_id:
        return asset.created_by_id == user.id
    if _can_access_requirement_owner(user, asset.workspace, owner_id, manage=manage):
        return True
    if not manage:
        if _can_read_cross_product_requirement_asset(user, asset):
            return True
        return _can_read_clarification_inline_asset(user, asset)
    return False


def _can_access_case_asset(user, asset, *, manage=False):
    """用例附件 / 用例评论图片：按用例所在库判断（产品库查「用例」权限，模板库查模板 key）。
    还没绑用例的（先传后绑、模板贴图）照旧放行。"""
    from plane.app.views.qa.case_scope import CASE_EDIT, CASE_VIEW, TEMPLATE_MANAGE, TEMPLATE_READ, user_can_access_cases

    if not asset.case_id:
        return True
    if asset.entity_type == FileAsset.EntityTypeContext.TEST_CASE_COMMENT_DESCRIPTION or not manage:
        keys, template_keys = CASE_VIEW, TEMPLATE_READ
    else:
        keys, template_keys = CASE_EDIT, TEMPLATE_MANAGE
    return user_can_access_cases(user, asset.workspace.slug, [asset.case_id], keys=keys, template_keys=template_keys)


#: 项目内非专属资产按 entity_type 对应的项目权限 key（与各自业务写入接口口径一致）：
#: 真实项目成员直接放行（PROJECT_COVER / PAGE_* 走各自专属校验），
#: 通过工作区权限组授权的非项目成员只要持有对应模块权限即可操作，纯只读白名单访客（无对应 key）仍 403。
_PROJECT_ASSET_WRITE_KEYS = {
    FileAsset.EntityTypeContext.ISSUE_DESCRIPTION: (
        PermissionKey.PROJECT_ISSUE_CREATE.value,
        PermissionKey.PROJECT_ISSUE_EDIT.value,
        PermissionKey.PROJECT_DEFECT_CREATE.value,
        PermissionKey.PROJECT_DEFECT_EDIT.value,
        PermissionKey.PROJECT_INTAKE_VIEW.value,
        PermissionKey.PROJECT_INTAKE_MANAGE.value,
    ),
    FileAsset.EntityTypeContext.DRAFT_ISSUE_DESCRIPTION: (
        PermissionKey.PROJECT_ISSUE_CREATE.value,
        PermissionKey.PROJECT_ISSUE_EDIT.value,
        PermissionKey.PROJECT_DEFECT_CREATE.value,
        PermissionKey.PROJECT_DEFECT_EDIT.value,
    ),
    FileAsset.EntityTypeContext.DRAFT_ISSUE_ATTACHMENT: (
        PermissionKey.PROJECT_ISSUE_CREATE.value,
        PermissionKey.PROJECT_ISSUE_EDIT.value,
        PermissionKey.PROJECT_DEFECT_CREATE.value,
        PermissionKey.PROJECT_DEFECT_EDIT.value,
    ),
    FileAsset.EntityTypeContext.COMMENT_DESCRIPTION: (
        PermissionKey.PROJECT_ISSUE_VIEW.value,
        PermissionKey.PROJECT_ISSUE_CREATE.value,
        PermissionKey.PROJECT_ISSUE_EDIT.value,
        PermissionKey.PROJECT_DEFECT_VIEW.value,
        PermissionKey.PROJECT_DEFECT_CREATE.value,
        PermissionKey.PROJECT_DEFECT_EDIT.value,
    ),
    FileAsset.EntityTypeContext.CYCLE_COMMENT_DESCRIPTION: (
        PermissionKey.PROJECT_CYCLE_VIEW.value,
        PermissionKey.PROJECT_CYCLE_CREATE.value,
        PermissionKey.PROJECT_CYCLE_EDIT.value,
    ),
    FileAsset.EntityTypeContext.RELEASE_COMMENT_DESCRIPTION: (
        PermissionKey.PROJECT_RELEASE_VIEW.value,
        PermissionKey.PROJECT_RELEASE_CREATE.value,
        PermissionKey.PROJECT_RELEASE_EDIT.value,
    ),
    FileAsset.EntityTypeContext.STAGE_REVIEW_COMMENT_DESCRIPTION: (
        PermissionKey.PROJECT_STAGE_REVIEW_VIEW.value,
        PermissionKey.PROJECT_STAGE_REVIEW_EDIT.value,
        PermissionKey.PROJECT_REVIEW_TAILORING_VIEW.value,
        PermissionKey.PROJECT_REVIEW_TAILORING_MANAGE.value,
    ),
    FileAsset.EntityTypeContext.RISK_COMMENT_DESCRIPTION: (
        PermissionKey.PROJECT_RISK_VIEW.value,
        PermissionKey.PROJECT_RISK_CREATE.value,
        PermissionKey.PROJECT_RISK_EDIT.value,
    ),
    FileAsset.EntityTypeContext.TEST_CASE_COMMENT_DESCRIPTION: (
        PermissionKey.PROJECT_TEST_CASE_VIEW.value,
        PermissionKey.PROJECT_TEST_CASE_CREATE.value,
        PermissionKey.PROJECT_TEST_CASE_EDIT.value,
    ),
    FileAsset.EntityTypeContext.CASE_ATTACHMENT: (
        PermissionKey.PROJECT_TEST_CASE_CREATE.value,
        PermissionKey.PROJECT_TEST_CASE_EDIT.value,
        PermissionKey.PROJECT_TEST_CASE_REPOSITORY_MANAGE.value,
    ),
    FileAsset.EntityTypeContext.CASE_MINDMAP: (
        PermissionKey.PROJECT_TEST_CASE_CREATE.value,
        PermissionKey.PROJECT_TEST_CASE_EDIT.value,
        PermissionKey.PROJECT_TEST_CASE_REPOSITORY_MANAGE.value,
    ),
    FileAsset.EntityTypeContext.PROJECT_DESCRIPTION: (
        PermissionKey.PROJECT_SETTINGS_EDIT.value,
        PermissionKey.PROJECT_ANNOUNCEMENT_MANAGE.value,
        PermissionKey.PROJECT_CYCLE_CREATE.value,
        PermissionKey.PROJECT_CYCLE_EDIT.value,
        PermissionKey.PROJECT_RELEASE_CREATE.value,
        PermissionKey.PROJECT_RELEASE_EDIT.value,
        PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_CREATE.value,
        PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_EDIT.value,
        PermissionKey.PROJECT_REQUIREMENT_CREATE.value,
        PermissionKey.PROJECT_REQUIREMENT_EDIT.value,
        PermissionKey.PROJECT_STAGE_REVIEW_EDIT.value,
        PermissionKey.PROJECT_REVIEW_TAILORING_VIEW.value,
        PermissionKey.PROJECT_REVIEW_TAILORING_MANAGE.value,
        PermissionKey.PROJECT_TEST_REPORT_CREATE.value,
        PermissionKey.PROJECT_TEST_REPORT_EDIT.value,
    ),
    FileAsset.EntityTypeContext.PROJECT_COVER: (
        PermissionKey.PROJECT_SETTINGS_EDIT.value,
    ),
}


def _can_write_project_asset(user, workspace_slug: str, project_id, entity_type: str) -> bool:
    """判断用户能否写入/修改指定项目的某类通用资产（放行真实成员或持有对应项目权限的非成员，拦截纯只读白名单访客）。"""
    grant = resolve_project_grant(user, workspace_slug, str(project_id))
    if not grant.is_member:
        return False
    if entity_type == FileAsset.EntityTypeContext.PROJECT_COVER:
        return PermissionKey.PROJECT_SETTINGS_EDIT.value in grant.keys
    if entity_type in (
        FileAsset.EntityTypeContext.PAGE_DESCRIPTION,
        FileAsset.EntityTypeContext.PAGE_ATTACHMENT,
    ):
        return PermissionKey.PROJECT_PAGE_EDIT.value in grant.keys
    if grant.is_real_member:
        return True
    required_keys = _PROJECT_ASSET_WRITE_KEYS.get(entity_type)
    if required_keys:
        return any(key in grant.keys for key in required_keys)
    return False


def _can_access_product_asset(user, asset, *, manage=False):
    entity_type = asset.entity_type
    if entity_type == FileAsset.EntityTypeContext.REQUIREMENT_CLARIFICATION_FILE:
        # 需求澄清附件走专属下载与 OnlyOffice 预览端点，禁止走通用 v2 资产端点绕过产品/项目权限
        return False
    if entity_type == FileAsset.EntityTypeContext.REQUIREMENT_ATTACHMENT:
        return _can_access_requirement_asset(user, asset, manage=manage)
    if entity_type in (
        FileAsset.EntityTypeContext.CASE_ATTACHMENT,
        FileAsset.EntityTypeContext.TEST_CASE_COMMENT_DESCRIPTION,
    ):
        return _can_access_case_asset(user, asset, manage=manage)
    if entity_type == FileAsset.EntityTypeContext.PRODUCT_DESCRIPTION:
        if asset.product_id:
            return (
                can_manage_product(user, asset.product)
                if manage
                else can_view_product(user, asset.product)
            )
        return asset.created_by_id == user.id
    if entity_type == FileAsset.EntityTypeContext.WORKSPACE_LOGO:
        if not manage:
            return True
        return has_workspace_permission(user, asset.workspace.slug, PermissionKey.WORKSPACE_SETTINGS_EDIT)
    if entity_type == FileAsset.EntityTypeContext.PROJECT_COVER:
        if not manage:
            return not asset.project_id or can_access_project(user, asset.workspace, asset.project_id)
        if asset.project_id:
            return (
                PermissionKey.PROJECT_SETTINGS_EDIT.value
                in resolve_project_grant(user, asset.workspace.slug, str(asset.project_id)).keys
            )
        return asset.created_by_id == user.id or has_workspace_permission(
            user, asset.workspace.slug, PermissionKey.WORKSPACE_PROJECT_CREATE
        )
    if entity_type in (
        FileAsset.EntityTypeContext.PAGE_DESCRIPTION,
        FileAsset.EntityTypeContext.PAGE_ATTACHMENT,
    ):
        from plane.utils.page_tree import get_scoped_page, is_project_id_page_enabled

        if not asset.project_id or not is_project_id_page_enabled(
            asset.workspace.slug, asset.project_id
        ):
            return False
        grant = resolve_project_grant(user, asset.workspace.slug, str(asset.project_id))
        if manage:
            if not grant.is_member or PermissionKey.PROJECT_PAGE_EDIT.value not in grant.keys:
                return False
        else:
            if not grant.is_member or PermissionKey.PROJECT_PAGE_VIEW.value not in grant.keys:
                return False
        if asset.page_id:
            page = get_scoped_page(asset.workspace.slug, asset.project_id, asset.page_id)
            if page is None:
                return False
            if page.access == page.PRIVATE_ACCESS and page.owned_by_id != user.id:
                return False
            if manage and (page.is_locked or page.archived_at is not None):
                return False
        return True
    if asset.project_id:
        if not manage:
            if can_access_project(user, asset.workspace, asset.project_id):
                return True
            if _can_read_review_inline_asset(user, asset):
                return True
            if asset.entity_type == FileAsset.EntityTypeContext.PROJECT_DESCRIPTION:
                return _can_read_clarification_inline_asset(user, asset)
            return False
        if not _can_write_project_asset(
            user, asset.workspace.slug, asset.project_id, asset.entity_type
        ):
            return False
        if asset.entity_type in (
            FileAsset.EntityTypeContext.ISSUE_DESCRIPTION,
            FileAsset.EntityTypeContext.COMMENT_DESCRIPTION,
            FileAsset.EntityTypeContext.PAGE_DESCRIPTION,
            FileAsset.EntityTypeContext.DRAFT_ISSUE_DESCRIPTION,
            FileAsset.EntityTypeContext.CYCLE_COMMENT_DESCRIPTION,
            FileAsset.EntityTypeContext.RELEASE_COMMENT_DESCRIPTION,
            FileAsset.EntityTypeContext.STAGE_REVIEW_COMMENT_DESCRIPTION,
            FileAsset.EntityTypeContext.RISK_COMMENT_DESCRIPTION,
        ):
            return True
        return (
            asset.created_by_id == user.id
            or PermissionKey.PROJECT_SETTINGS_EDIT.value
            in resolve_project_grant(user, asset.workspace.slug, str(asset.project_id)).keys
        )
    if not manage:
        return True
    return asset.created_by_id == user.id or has_workspace_permission(
        user, asset.workspace.slug, PermissionKey.WORKSPACE_SETTINGS_EDIT
    )


class UserAssetsV2Endpoint(BaseAPIView):
    """This endpoint is used to upload user profile images."""

    def asset_delete(self, asset_id):
        asset = FileAsset.objects.filter(id=asset_id).first()
        if asset is None:
            return
        asset.is_deleted = True
        asset.deleted_at = timezone.now()
        asset.save(update_fields=["is_deleted", "deleted_at"])
        return

    def entity_asset_save(self, asset_id, entity_type, asset, request):
        # User Avatar
        if entity_type == FileAsset.EntityTypeContext.USER_AVATAR:
            user = User.objects.get(id=asset.user_id)
            user.avatar = ""
            # Delete the previous avatar
            if user.avatar_asset_id:
                self.asset_delete(user.avatar_asset_id)
            # Save the new avatar
            user.avatar_asset_id = asset_id
            user.save()
            invalidate_cache_directly(
                path="/api/users/me/", url_params=False, user=True, request=request
            )
            invalidate_cache_directly(
                path="/api/users/me/settings/",
                url_params=False,
                user=True,
                request=request,
            )
            return
        # User Cover
        if entity_type == FileAsset.EntityTypeContext.USER_COVER:
            user = User.objects.get(id=asset.user_id)
            user.cover_image = None
            # Delete the previous cover image
            if user.cover_image_asset_id:
                self.asset_delete(user.cover_image_asset_id)
            # Save the new cover image
            user.cover_image_asset_id = asset_id
            user.save()
            invalidate_cache_directly(
                path="/api/users/me/", url_params=False, user=True, request=request
            )
            invalidate_cache_directly(
                path="/api/users/me/settings/",
                url_params=False,
                user=True,
                request=request,
            )
            return
        return

    def entity_asset_delete(self, entity_type, asset, request):
        # User Avatar
        if entity_type == FileAsset.EntityTypeContext.USER_AVATAR:
            user = User.objects.get(id=asset.user_id)
            user.avatar_asset_id = None
            user.save()
            invalidate_cache_directly(
                path="/api/users/me/", url_params=False, user=True, request=request
            )
            invalidate_cache_directly(
                path="/api/users/me/settings/",
                url_params=False,
                user=True,
                request=request,
            )
            return
        # User Cover
        if entity_type == FileAsset.EntityTypeContext.USER_COVER:
            user = User.objects.get(id=asset.user_id)
            user.cover_image_asset_id = None
            user.save()
            invalidate_cache_directly(
                path="/api/users/me/", url_params=False, user=True, request=request
            )
            invalidate_cache_directly(
                path="/api/users/me/settings/",
                url_params=False,
                user=True,
                request=request,
            )
            return
        return

    def post(self, request):
        # get the asset key
        name = request.data.get("name")
        type = request.data.get("type", "image/jpeg")
        size = int(request.data.get("size", settings.FILE_SIZE_LIMIT))
        entity_type = request.data.get("entity_type", False)

        # Check if the file size is within the limit
        size_limit = min(size, settings.FILE_SIZE_LIMIT)

        #  Check if the entity type is allowed
        if not entity_type or entity_type not in ["USER_AVATAR", "USER_COVER"]:
            return Response(
                {"error": "Invalid entity type.", "status": False},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Check if the file type is allowed
        allowed_types = [
            "image/jpeg",
            "image/png",
            "image/webp",
            "image/jpg",
            "image/gif",
        ]
        if type not in allowed_types:
            return Response(
                {
                    "error": "Invalid file type. Only JPEG, PNG, WebP, JPG and GIF files are allowed.",
                    "status": False,
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Create a File Asset（save() 钩子会自动 resolve path 与 dedup filename）
        asset = FileAsset.objects.create(
            attributes={"name": name, "type": type, "size": size_limit},
            size=size_limit,
            user=request.user,
            created_by=request.user,
            entity_type=entity_type,
        )

        presigned_url = presigned_post_for_asset(
            request=request, asset=asset, file_type=type, file_size=size_limit
        )
        # Return the presigned URL
        return Response(
            {
                "upload_data": presigned_url,
                "asset_id": str(asset.id),
                "asset_url": asset.asset_url,
            },
            status=status.HTTP_200_OK,
        )

    def patch(self, request, asset_id):
        # get the asset id
        asset = FileAsset.objects.get(id=asset_id, user_id=request.user.id)
        if asset.entity_type in (
            FileAsset.EntityTypeContext.PAGE_DESCRIPTION,
            FileAsset.EntityTypeContext.PAGE_ATTACHMENT,
        ):
            if not _can_access_product_asset(request.user, asset, manage=True):
                from plane.utils.page_errors import PageErrorCode, page_error_response

                return page_error_response(PageErrorCode.ASSET_UPDATE_FORBIDDEN, status.HTTP_403_FORBIDDEN)
        # get the storage metadata
        asset.is_uploaded = True
        # get the storage metadata
        if not asset.storage_metadata:
            get_asset_object_metadata.delay(asset_id=str(asset_id))
        # get the entity and save the asset id for the request field
        self.entity_asset_save(
            asset_id=asset_id,
            entity_type=asset.entity_type,
            asset=asset,
            request=request,
        )
        # update the attributes
        asset.attributes = request.data.get("attributes", asset.attributes)
        # save the asset
        asset.save(update_fields=["is_uploaded", "attributes"])
        return Response(status=status.HTTP_204_NO_CONTENT)

    def delete(self, request, asset_id):
        asset = FileAsset.objects.get(id=asset_id, user_id=request.user.id)
        asset.is_deleted = True
        asset.deleted_at = timezone.now()
        # get the entity and save the asset id for the request field
        self.entity_asset_delete(
            entity_type=asset.entity_type, asset=asset, request=request
        )
        asset.save(update_fields=["is_deleted", "deleted_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)


class WorkspaceFileAssetEndpoint(BaseAPIView):
    """This endpoint is used to upload cover images/logos etc for workspace, projects and users."""

    def get_entity_id_field(self, entity_type, entity_id):
        # Workspace Logo
        if entity_type == FileAsset.EntityTypeContext.WORKSPACE_LOGO:
            return {"workspace_id": entity_id}

        # Project Cover
        if entity_type == FileAsset.EntityTypeContext.PROJECT_COVER:
            return {"project_id": entity_id}

        # User Avatar and Cover
        if entity_type in [
            FileAsset.EntityTypeContext.USER_AVATAR,
            FileAsset.EntityTypeContext.USER_COVER,
        ]:
            return {"user_id": entity_id}

        # Issue Attachment and Description
        if entity_type in [
            FileAsset.EntityTypeContext.ISSUE_ATTACHMENT,
            FileAsset.EntityTypeContext.ISSUE_DESCRIPTION,
        ]:
            return {"issue_id": entity_id}

        # Page Description
        if entity_type in [
            FileAsset.EntityTypeContext.PAGE_DESCRIPTION,
            FileAsset.EntityTypeContext.PAGE_ATTACHMENT,
        ]:
            return {"page_id": entity_id}
        if entity_type == FileAsset.EntityTypeContext.CASE_ATTACHMENT:
            # entity_identifier 可能是 ""/False（先传后绑、模板贴图不绑 case），
            # 必须归一为 None，否则 UUIDField 会把 False 变成 UUID(int=0)
            return {"case_id": entity_id or None}

        if entity_type == FileAsset.EntityTypeContext.REQUIREMENT_ATTACHMENT:
            return {"entity_identifier": str(entity_id)}

        # Comment Description
        if entity_type == FileAsset.EntityTypeContext.COMMENT_DESCRIPTION:
            return {"comment_id": entity_id}
        return {}

    def asset_delete(self, asset_id):
        asset = FileAsset.objects.filter(id=asset_id).first()
        # Check if the asset exists
        if asset is None:
            return
        # Mark the asset as deleted
        asset.is_deleted = True
        asset.deleted_at = timezone.now()
        asset.save(update_fields=["is_deleted", "deleted_at"])
        return

    def entity_asset_save(self, asset_id, entity_type, asset, request):
        # Workspace Logo
        if entity_type == FileAsset.EntityTypeContext.WORKSPACE_LOGO:
            workspace = Workspace.objects.filter(id=asset.workspace_id).first()
            if workspace is None:
                return
            # Delete the previous logo
            if workspace.logo_asset_id:
                self.asset_delete(workspace.logo_asset_id)
            # Save the new logo
            workspace.logo = ""
            workspace.logo_asset_id = asset_id
            workspace.save()
            invalidate_cache_directly(
                path="/api/workspaces/", url_params=False, user=False, request=request
            )
            invalidate_cache_directly(
                path="/api/users/me/workspaces/",
                url_params=False,
                user=True,
                request=request,
            )
            invalidate_cache_directly(
                path="/api/instances/", url_params=False, user=False, request=request
            )
            return

        # Project Cover
        elif entity_type == FileAsset.EntityTypeContext.PROJECT_COVER:
            project = Project.objects.filter(id=asset.project_id).first()
            if project is None:
                return
            # Delete the previous cover image
            if project.cover_image_asset_id:
                self.asset_delete(project.cover_image_asset_id)
            # Save the new cover image
            project.cover_image = ""
            project.cover_image_asset_id = asset_id
            project.save()
            return
        else:
            return

    def entity_asset_delete(self, entity_type, asset, request):
        # Workspace Logo
        if entity_type == FileAsset.EntityTypeContext.WORKSPACE_LOGO:
            workspace = Workspace.objects.get(id=asset.workspace_id)
            if workspace is None:
                return
            workspace.logo_asset_id = None
            workspace.save()
            invalidate_cache_directly(
                path="/api/workspaces/", url_params=False, user=False, request=request
            )
            invalidate_cache_directly(
                path="/api/users/me/workspaces/",
                url_params=False,
                user=True,
                request=request,
            )
            invalidate_cache_directly(
                path="/api/instances/", url_params=False, user=False, request=request
            )
            return
        # Project Cover
        elif entity_type == FileAsset.EntityTypeContext.PROJECT_COVER:
            project = Project.objects.filter(id=asset.project_id).first()
            if project is None:
                return
            project.cover_image_asset_id = None
            project.save()
            return
        else:
            return

    @allow_workspace_member
    def post(self, request, slug):
        name = request.data.get("name")
        type = request.data.get("type", "image/jpeg")
        size = int(request.data.get("size", settings.FILE_SIZE_LIMIT))
        entity_type = request.data.get("entity_type")
        entity_identifier = request.data.get("entity_identifier", False)
        project_scope_id = request.data.get("project_id")

        # Check if the entity type is allowed
        if entity_type not in FileAsset.EntityTypeContext.values:
            return Response(
                {"error": "Invalid entity type.", "status": False},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if entity_type in DEDICATED_DELETE_ENTITY_TYPES:
            return Response(
                {"error": "This asset must be uploaded through its own endpoint."},
                status=status.HTTP_403_FORBIDDEN,
            )

        # Get the size limit
        size_limit = min(settings.FILE_SIZE_LIMIT, size)

        # Get the workspace
        workspace = Workspace.objects.get(slug=slug)

        if entity_type == FileAsset.EntityTypeContext.WORKSPACE_LOGO:
            if not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_SETTINGS_EDIT):
                return Response(
                    {"error": "You do not have permission to update workspace logo."},
                    status=status.HTTP_403_FORBIDDEN,
                )

        # PROJECT_COVER 兼容旧请求：前端通常把 project_id 放在 entity_identifier。
        if (
            entity_type == FileAsset.EntityTypeContext.PROJECT_COVER
            and not project_scope_id
            and entity_identifier
        ):
            project_scope_id = str(entity_identifier)

        if entity_type == FileAsset.EntityTypeContext.PROJECT_COVER:
            if project_scope_id:
                if (
                    PermissionKey.PROJECT_SETTINGS_EDIT.value
                    not in resolve_project_grant(request.user, slug, str(project_scope_id)).keys
                ):
                    return Response(
                        {"error": "You do not have permission to update project cover."},
                        status=status.HTTP_403_FORBIDDEN,
                    )
            elif not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_PROJECT_CREATE):
                return Response(
                    {"error": "You do not have permission to create project cover."},
                    status=status.HTTP_403_FORBIDDEN,
                )

        entity_id_fields = self.get_entity_id_field(
            entity_type=entity_type, entity_id=entity_identifier
        )
        if entity_type == FileAsset.EntityTypeContext.REQUIREMENT_ATTACHMENT:
            if not requirement_asset_owner_exists(workspace, entity_identifier):
                return Response(
                    {"error": "Requirement owner not found."},
                    status=status.HTTP_404_NOT_FOUND,
                )
            if not _can_access_requirement_owner(request.user, workspace, entity_identifier, manage=True):
                return Response(
                    {"error": "You do not have permission to upload requirement attachments."},
                    status=status.HTTP_403_FORBIDDEN,
                )
        if entity_type == FileAsset.EntityTypeContext.PRODUCT_DESCRIPTION:
            product = _get_product(workspace, entity_identifier)
            if product is not None:
                if not can_manage_product(request.user, product):
                    return Response(
                        {"error": "You do not have permission to edit this product."},
                        status=status.HTTP_403_FORBIDDEN,
                    )
                entity_id_fields["product_id"] = product.id
            elif _is_cross_workspace_product(workspace, entity_identifier):
                return Response(
                    {"error": "Product not found."},
                    status=status.HTTP_404_NOT_FOUND,
                )
            elif not (can_create_product(request.user, workspace) or can_create_product_set(request.user, workspace)):
                return Response(
                    {"error": "You do not have permission to create product assets."},
                    status=status.HTTP_403_FORBIDDEN,
                )
        if entity_type in (
            FileAsset.EntityTypeContext.PAGE_DESCRIPTION,
            FileAsset.EntityTypeContext.PAGE_ATTACHMENT,
        ):
            from plane.utils.page_errors import PageErrorCode, page_error_response
            from plane.utils.page_tree import get_scoped_page, is_project_id_page_enabled

            if not project_scope_id:
                return page_error_response(
                    PageErrorCode.ASSET_PROJECT_REQUIRED,
                    status.HTTP_400_BAD_REQUEST,
                )
            if not is_project_id_page_enabled(slug, project_scope_id):
                return page_error_response(
                    PageErrorCode.FEATURE_DISABLED,
                    status.HTTP_403_FORBIDDEN,
                )
            if not _can_write_project_asset(request.user, slug, project_scope_id, entity_type):
                return page_error_response(
                    PageErrorCode.ASSET_UPLOAD_FORBIDDEN,
                    status.HTTP_403_FORBIDDEN,
                )
            if entity_identifier:
                target_page = get_scoped_page(slug, project_scope_id, entity_identifier)
                if (
                    target_page is None
                    or target_page.is_folder
                    or target_page.is_locked
                    or target_page.archived_at is not None
                    or (target_page.access == target_page.PRIVATE_ACCESS and target_page.owned_by_id != request.user.id)
                ):
                    return page_error_response(
                        PageErrorCode.ASSET_TARGET_UNWRITABLE,
                        status.HTTP_403_FORBIDDEN,
                    )
        if project_scope_id and entity_type not in (
            FileAsset.EntityTypeContext.PRODUCT_DESCRIPTION,
            FileAsset.EntityTypeContext.PROJECT_COVER,
            FileAsset.EntityTypeContext.REQUIREMENT_ATTACHMENT,
            FileAsset.EntityTypeContext.PAGE_DESCRIPTION,
            FileAsset.EntityTypeContext.PAGE_ATTACHMENT,
        ):
            if not _can_write_project_asset(request.user, slug, project_scope_id, entity_type):
                return Response(
                    {"error": "You do not have permission to upload assets to this project."},
                    status=status.HTTP_403_FORBIDDEN,
                )
        if project_scope_id and entity_type != FileAsset.EntityTypeContext.PRODUCT_DESCRIPTION:
            entity_id_fields["project_id"] = project_scope_id

        # Create a File Asset（save() 钩子根据 entity_type + 各 FK 自动落 path/filename）
        description = str(request.data.get("description") or "").strip()[:500]
        asset = FileAsset.objects.create(
            attributes={"name": name, "type": type, "size": size_limit},
            description=description,
            size=size_limit,
            workspace=workspace,
            created_by=request.user,
            entity_type=entity_type,
            **entity_id_fields,
        )

        presigned_url = presigned_post_for_asset(
            request=request, asset=asset, file_type=type, file_size=size_limit
        )
        # Return the presigned URL
        return Response(
            {
                "upload_data": presigned_url,
                "asset_id": str(asset.id),
                "asset_url": asset.asset_url,
            },
            status=status.HTTP_200_OK,
        )

    @allow_workspace_member
    def patch(self, request, slug, asset_id):
        # get the asset id
        asset = FileAsset.objects.get(id=asset_id, workspace__slug=slug)
        if not _can_access_product_asset(request.user, asset, manage=True):
            return Response(
                {"error": "You do not have permission to update this asset."},
                status=status.HTTP_403_FORBIDDEN,
            )
        # 同 ProjectAssetEndpoint.patch：有专属接口的附件不许从通用入口标记上传 / 改属性
        if asset.entity_type in DEDICATED_DELETE_ENTITY_TYPES:
            return Response(
                {"error": "This asset must be updated through its own endpoint."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if asset.entity_type in (
            FileAsset.EntityTypeContext.PAGE_DESCRIPTION,
            FileAsset.EntityTypeContext.PAGE_ATTACHMENT,
        ):
            if not _can_access_product_asset(request.user, asset, manage=True):
                from plane.utils.page_errors import PageErrorCode, page_error_response

                return page_error_response(PageErrorCode.ASSET_UPDATE_FORBIDDEN, status.HTTP_403_FORBIDDEN)
        from plane.utils.attachment_field import update_file_asset_metadata, user_display_name

        has_meta_update = "name" in request.data or "description" in request.data
        if has_meta_update:
            if not asset.is_uploaded:
                asset.is_uploaded = True
                if not asset.storage_metadata:
                    get_asset_object_metadata.delay(asset_id=str(asset_id))
                self.entity_asset_save(
                    asset_id=asset_id,
                    entity_type=asset.entity_type,
                    asset=asset,
                    request=request,
                )
                asset.save(update_fields=["is_uploaded"])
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
            attrs = asset.attributes or {}
            return Response(
                {
                    "id": str(asset.id),
                    "name": attrs.get("name") or asset.filename or "",
                    "description": asset.description or "",
                    "attributes": attrs,
                    "size": int(asset.size or 0),
                    "created_at": asset.created_at,
                    "updated_at": asset.updated_at,
                    "created_by": str(asset.created_by_id) if asset.created_by_id else None,
                    "created_by_name": user_display_name(asset.created_by) if asset.created_by_id else "",
                    "can_download": can_download_asset(request, asset),
                },
                status=status.HTTP_200_OK,
            )

        # get the storage metadata
        asset.is_uploaded = True
        # get the storage metadata
        if not asset.storage_metadata:
            get_asset_object_metadata.delay(asset_id=str(asset_id))
        # get the entity and save the asset id for the request field
        self.entity_asset_save(
            asset_id=asset_id,
            entity_type=asset.entity_type,
            asset=asset,
            request=request,
        )
        # update the attributes
        asset.attributes = request.data.get("attributes", asset.attributes)
        # save the asset
        asset.save(update_fields=["is_uploaded", "attributes"])
        return Response(status=status.HTTP_204_NO_CONTENT)

    @allow_workspace_member
    def put(self, request, slug, asset_id):
        # get the asset id
        asset = FileAsset.objects.get(id=asset_id, workspace__slug=slug)
        if not _can_access_product_asset(request.user, asset, manage=True):
            return Response(
                {"error": "You do not have permission to update this asset."},
                status=status.HTTP_403_FORBIDDEN,
            )
        case_id = request.data.get("case_id")
        if case_id:
            # 绑到的用例也要有编辑权限，不能把附件挂到看不到 / 改不了的用例上
            from plane.app.views.qa.case_scope import CASE_EDIT, TEMPLATE_MANAGE, user_can_access_cases

            if not user_can_access_cases(
                request.user, slug, [case_id], keys=CASE_EDIT, template_keys=TEMPLATE_MANAGE
            ):
                return Response(
                    {"error": "You do not have permission to update this asset."},
                    status=status.HTTP_403_FORBIDDEN,
                )
        asset.case_id = case_id
        asset.save()

        # 如果这条 asset 是 CASE_ATTACHMENT 且当前还挂在 _temp 节点下，绑定 case 后立即物理迁移
        if asset.entity_type == FileAsset.EntityTypeContext.CASE_ATTACHMENT and case_id:
            asset.refresh_from_db(fields=["filename", "path", "case_id", "project_id"])
            _rebind_assets_to_final_path([asset], request=request)

        return Response(status=status.HTTP_204_NO_CONTENT)

    @allow_workspace_member
    def delete(self, request, slug, asset_id):
        asset = FileAsset.objects.get(id=asset_id, workspace__slug=slug)
        if not _can_access_product_asset(request.user, asset, manage=True):
            return Response(
                {"error": "You do not have permission to delete this asset."},
                status=status.HTTP_403_FORBIDDEN,
            )
        # 同 ProjectAssetEndpoint.delete：有专属删除接口的附件不走这个通用入口
        if asset.entity_type in DEDICATED_DELETE_ENTITY_TYPES:
            return Response(
                {"error": "This asset must be deleted through its own endpoint."},
                status=status.HTTP_403_FORBIDDEN,
            )
        asset.is_deleted = True
        asset.deleted_at = timezone.now()
        # get the entity and save the asset id for the request field
        self.entity_asset_delete(
            entity_type=asset.entity_type, asset=asset, request=request
        )
        asset.save(update_fields=["is_deleted", "deleted_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)

    @allow_workspace_member
    def get(self, request, slug, asset_id):
        # get the asset id
        asset = FileAsset.objects.get(id=asset_id, workspace__slug=slug)
        if not _can_access_product_asset(request.user, asset):
            return Response(
                {"error": "You do not have permission to view this asset."},
                status=status.HTTP_403_FORBIDDEN,
            )

        # Check if the asset is uploaded
        if not asset.is_uploaded:
            return Response(
                {"error": "The requested asset could not be found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        if asset.entity_type in (
            FileAsset.EntityTypeContext.PAGE_DESCRIPTION,
            FileAsset.EntityTypeContext.PAGE_ATTACHMENT,
        ):
            if not _can_access_product_asset(request.user, asset, manage=False):
                from plane.utils.page_errors import PageErrorCode, page_error_response

                return page_error_response(PageErrorCode.ASSET_VIEW_FORBIDDEN, status.HTTP_403_FORBIDDEN)

        # 大网 / 小网：受限文件只有图片能看（inline 显示），其余 403
        if asset_restricted(request, asset):
            if not is_image_asset(asset):
                return Response(
                    {"error": ZONE_VIEW_DENIED}, status=status.HTTP_403_FORBIDDEN
                )
            disposition = "inline"
        else:
            disposition = "attachment"
        # Get the presigned URL
        storage = S3Storage(request=request)
        # Generate a presigned URL to share an S3 object
        signed_url = storage.generate_presigned_url(
            object_name=asset.storage_key,
            disposition=disposition,
            filename=_resolve_download_filename(request, asset),
        )
        # Redirect to the signed URL
        return HttpResponseRedirect(signed_url)


class WorkspaceBulkAssetEndpoint(BaseAPIView):

    @allow_workspace_member
    def post(self, request, slug, entity_id):
        asset_ids = request.data.get("asset_ids", [])

        # Check if the asset ids are provided
        if not asset_ids:
            return Response(
                {"error": "No asset ids provided."}, status=status.HTTP_400_BAD_REQUEST
            )

        workspace = Workspace.objects.filter(slug=slug).first()
        product = _get_product(workspace, entity_id) if workspace else None

        # get the asset id
        assets = FileAsset.objects.filter(id__in=asset_ids, workspace__slug=slug)

        asset_types = set(assets.values_list("entity_type", flat=True))
        if (
            FileAsset.EntityTypeContext.PRODUCT_DESCRIPTION in asset_types
            and asset_types != {FileAsset.EntityTypeContext.PRODUCT_DESCRIPTION}
        ):
            return Response(
                {"error": "Product assets cannot be mixed with other asset types."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Get the first asset
        asset = assets.first()

        if not asset:
            return Response(
                {"error": "The requested asset could not be found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        if asset.entity_type == FileAsset.EntityTypeContext.PRODUCT_DESCRIPTION:
            if product is None:
                return Response(
                    {"error": "Product not found."}, status=status.HTTP_404_NOT_FOUND
                )
            if (
                not can_manage_product(request.user, product)
                and product.created_by_id != request.user.id
            ):
                return Response(
                    {"error": "You do not have permission to edit this product."},
                    status=status.HTTP_403_FORBIDDEN,
                )

            product_assets = assets.filter(
                entity_type=FileAsset.EntityTypeContext.PRODUCT_DESCRIPTION,
                created_by=request.user,
            ).filter(Q(product__isnull=True) | Q(product=product))
            if product_assets.count() != len(set(asset_ids)):
                return Response(
                    {"error": "One or more assets cannot be bound to this product."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            product_assets.update(product=product)
            refreshed_assets = list(
                FileAsset.objects.filter(
                    id__in=asset_ids,
                    workspace__slug=slug,
                    product=product,
                )
            )
            failed_asset_ids = _rebind_assets_to_final_path(
                refreshed_assets, request=request
            )
            if failed_asset_ids:
                return Response(
                    {
                        "error": "One or more product assets could not be moved to the final path.",
                        "asset_ids": failed_asset_ids,
                    },
                    status=status.HTTP_409_CONFLICT,
                )

        if asset.entity_type == FileAsset.EntityTypeContext.CASE_ATTACHMENT:
            # For some cases, the bulk api is called after the issue is deleted creating
            # an integrity error
            try:
                assets.update(case_id=entity_id)
            except IntegrityError:
                pass

            # case 绑定后把 _temp 节点下的对象迁移到正式路径（resolver 会重新算 path）
            refreshed_assets = list(
                FileAsset.objects.filter(id__in=asset_ids, workspace__slug=slug)
            )
            _rebind_assets_to_final_path(refreshed_assets, request=request)

        return Response(status=status.HTTP_204_NO_CONTENT)


class StaticFileAssetEndpoint(BaseAPIView):
    """This endpoint is used to get the signed URL for a static asset."""

    permission_classes = [AllowAny]

    def get(self, request, asset_id):
        # get the asset id
        asset = FileAsset.objects.get(id=asset_id)

        # Check if the asset is uploaded
        if not asset.is_uploaded:
            return Response(
                {"error": "The requested asset could not be found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        if asset.entity_type in (
            FileAsset.EntityTypeContext.PAGE_DESCRIPTION,
            FileAsset.EntityTypeContext.PAGE_ATTACHMENT,
        ):
            if not _can_access_product_asset(request.user, asset, manage=False):
                from plane.utils.page_errors import PageErrorCode, page_error_response

                return page_error_response(PageErrorCode.ASSET_VIEW_FORBIDDEN, status.HTTP_403_FORBIDDEN)

        # Check if the entity type is allowed
        if asset.entity_type not in [
            FileAsset.EntityTypeContext.USER_AVATAR,
            FileAsset.EntityTypeContext.USER_COVER,
            FileAsset.EntityTypeContext.WORKSPACE_LOGO,
            FileAsset.EntityTypeContext.PROJECT_COVER,
        ]:
            return Response(
                {"error": "Invalid entity type.", "status": False},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Get the presigned URL
        storage = S3Storage(request=request)
        # Generate a presigned URL to share an S3 object
        signed_url = storage.generate_presigned_url(object_name=asset.storage_key)
        # Redirect to the signed URL
        return HttpResponseRedirect(signed_url)


class AssetRestoreEndpoint(BaseAPIView):
    """Endpoint to restore a deleted assets."""

    @allow_workspace_member
    def post(self, request, slug, asset_id):
        asset = FileAsset.all_objects.get(id=asset_id, workspace__slug=slug)
        if asset.entity_type in DEDICATED_DELETE_ENTITY_TYPES:
            return Response(
                {"error": "This asset must be managed through its own endpoint."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if not _can_access_product_asset(request.user, asset, manage=True):
            return Response(
                {"error": "You do not have permission to restore this asset."},
                status=status.HTTP_403_FORBIDDEN,
            )
        asset.is_deleted = False
        asset.deleted_at = None
        asset.save(update_fields=["is_deleted", "deleted_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)


#: 有专属接口的附件类型：通用资产接口对它们的上传、删除、标记上传 / 改属性 / 恢复一律拒绝
#: 这些附件各自按细粒度权限鉴权，通用入口放过去会旁路各模块的细粒度权限与业务状态规则
DEDICATED_DELETE_ENTITY_TYPES = (
    FileAsset.EntityTypeContext.RISK_FILE,
    FileAsset.EntityTypeContext.STAGE_REVIEW_FILE,
    FileAsset.EntityTypeContext.CUSTOMER_REQUIREMENT_FILE,
    FileAsset.EntityTypeContext.REQUIREMENT_CLARIFICATION_FILE,
    FileAsset.EntityTypeContext.PROJECT_FILESTORE,
    FileAsset.EntityTypeContext.ISSUE_ATTACHMENT,
    FileAsset.EntityTypeContext.CYCLE_FILE,
    FileAsset.EntityTypeContext.RELEASE_FILE,
    FileAsset.EntityTypeContext.PLAN_CASE_RECORD_FILE,
)


class ProjectAssetEndpoint(BaseAPIView):
    """This endpoint is used to upload cover images/logos etc for workspace, projects and users."""

    def infer_entity_type(self, entity_type, entity_id, slug, project_id):
        if entity_type:
            return entity_type

        try:
            related_entity_id = uuid.UUID(str(entity_id))
        except (TypeError, ValueError, AttributeError):
            return entity_type

        if Cycle.objects.filter(
            id=related_entity_id, workspace__slug=slug, project_id=project_id
        ).exists():
            return FileAsset.EntityTypeContext.CYCLE_COMMENT_DESCRIPTION

        if Release.objects.filter(
            id=related_entity_id, workspace__slug=slug, project_id=project_id
        ).exists():
            return FileAsset.EntityTypeContext.RELEASE_COMMENT_DESCRIPTION

        if TestCase.objects.filter(
            id=related_entity_id, repository__project_id=project_id, deleted_at__isnull=True
        ).exists():
            return FileAsset.EntityTypeContext.TEST_CASE_COMMENT_DESCRIPTION

        return entity_type

    def get_entity_id_field(self, entity_type, entity_id):
        if entity_type == FileAsset.EntityTypeContext.WORKSPACE_LOGO:
            return {"workspace_id": entity_id}

        if entity_type == FileAsset.EntityTypeContext.PROJECT_COVER:
            return {"project_id": entity_id}

        if entity_type in [
            FileAsset.EntityTypeContext.USER_AVATAR,
            FileAsset.EntityTypeContext.USER_COVER,
        ]:
            return {"user_id": entity_id}

        if entity_type in [
            FileAsset.EntityTypeContext.ISSUE_ATTACHMENT,
            FileAsset.EntityTypeContext.ISSUE_DESCRIPTION,
        ]:
            return {"issue_id": entity_id}

        if entity_type in [
            FileAsset.EntityTypeContext.PAGE_DESCRIPTION,
            FileAsset.EntityTypeContext.PAGE_ATTACHMENT,
        ]:
            return {"page_id": entity_id}
        if entity_type == FileAsset.EntityTypeContext.CASE_ATTACHMENT:
            return {"case_id": entity_id}

        if entity_type == FileAsset.EntityTypeContext.COMMENT_DESCRIPTION:
            return {"comment_id": entity_id}

        if entity_type == FileAsset.EntityTypeContext.DRAFT_ISSUE_DESCRIPTION:
            return {"draft_issue_id": entity_id}

        # 上传阶段 ReleaseComment 尚未创建，entity_identifier 是 release_id，先以 release
        # 作为 path 父级；bulk 阶段再回填 release_comment_id（不需要再 rebind path）。
        if entity_type == FileAsset.EntityTypeContext.RELEASE_COMMENT_DESCRIPTION:
            return {"release_id": entity_id}

        # 上传阶段 CycleComment 尚未创建，entity_identifier 是 cycle_id，先以 cycle
        # 作为 path 父级；bulk 阶段再回填 cycle_comment_id（不需要再 rebind path）。
        if entity_type == FileAsset.EntityTypeContext.CYCLE_COMMENT_DESCRIPTION:
            return {"cycle_id": entity_id}

        # 上传阶段 TestCaseComment 尚未创建，entity_identifier 是 case_id，先以 case
        # 作为 path 父级；bulk 阶段再回填 test_case_comment_id。
        if entity_type == FileAsset.EntityTypeContext.TEST_CASE_COMMENT_DESCRIPTION:
            return {"case_id": entity_id}

        # 上传阶段 StageReviewComment 尚未创建，entity_identifier 是 stage_review_id，
        # 先以评审作为 path 父级；bulk 阶段再回填 stage_review_comment_id
        # （与 STAGE_REVIEW_FILE 共享同一存储目录，不需要 rebind）。
        if entity_type == FileAsset.EntityTypeContext.STAGE_REVIEW_COMMENT_DESCRIPTION:
            return {"stage_review_id": entity_id}

        # 上传阶段 RiskComment 尚未创建，entity_identifier 是 risk_id，先以风险作为 path
        # 父级；bulk 阶段再回填 risk_comment_id（与 RISK_FILE 共享同一存储目录）。
        if entity_type == FileAsset.EntityTypeContext.RISK_COMMENT_DESCRIPTION:
            return {"risk_id": entity_id}

        return {}

    @allow_workspace_member
    def post(self, request, slug, project_id):
        name = request.data.get("name")
        type = request.data.get("type", "image/jpeg")
        size = int(request.data.get("size", settings.FILE_SIZE_LIMIT))
        entity_type = request.data.get("entity_type", "")
        entity_identifier = request.data.get("entity_identifier")
        entity_type = self.infer_entity_type(
            entity_type=entity_type,
            entity_id=entity_identifier,
            slug=slug,
            project_id=project_id,
        )

        # Check if the entity type is allowed
        if entity_type not in FileAsset.EntityTypeContext.values:
            return Response(
                {"error": "Invalid entity type.", "status": False},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if entity_type in DEDICATED_DELETE_ENTITY_TYPES:
            return Response(
                {"error": "This asset must be uploaded through its own endpoint."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if entity_type == FileAsset.EntityTypeContext.PROJECT_COVER:
            if (
                PermissionKey.PROJECT_SETTINGS_EDIT.value
                not in resolve_project_grant(request.user, slug, str(project_id)).keys
            ):
                return Response(
                    {"error": "You do not have permission to update project cover."},
                    status=status.HTTP_403_FORBIDDEN,
                )
        elif entity_type in (
            FileAsset.EntityTypeContext.PAGE_DESCRIPTION,
            FileAsset.EntityTypeContext.PAGE_ATTACHMENT,
        ):
            from plane.utils.page_errors import PageErrorCode, page_error_response
            from plane.utils.page_tree import get_scoped_page, is_project_id_page_enabled

            if not is_project_id_page_enabled(slug, project_id):
                return page_error_response(PageErrorCode.FEATURE_DISABLED, status.HTTP_403_FORBIDDEN)
            grant = resolve_project_grant(request.user, slug, str(project_id))
            if not grant.is_member or PermissionKey.PROJECT_PAGE_EDIT.value not in grant.keys:
                return page_error_response(PageErrorCode.ASSET_UPLOAD_FILE_FORBIDDEN, status.HTTP_403_FORBIDDEN)
            if entity_identifier:
                target_page = get_scoped_page(slug, project_id, entity_identifier)
                if (
                    target_page is None
                    or target_page.is_folder
                    or target_page.is_locked
                    or target_page.archived_at is not None
                    or (target_page.access == target_page.PRIVATE_ACCESS and target_page.owned_by_id != request.user.id)
                ):
                    return page_error_response(PageErrorCode.ASSET_TARGET_ATTACHMENT_UNWRITABLE, status.HTTP_403_FORBIDDEN)
        elif not _can_write_project_asset(request.user, slug, project_id, entity_type) and not _can_write_review_inline_asset(
            request.user, slug, project_id, entity_type, entity_identifier=entity_identifier
        ):
            return Response(
                {"error": "You do not have permission to upload assets to this project."},
                status=status.HTTP_403_FORBIDDEN,
            )

        # 注：项目作用域下接受任意 MIME；头像/Logo 等图片限制走专用 endpoint。

        # Get the size limit
        size_limit = min(settings.FILE_SIZE_LIMIT, size)

        # Get the workspace
        workspace = Workspace.objects.get(slug=slug)

        entity_id_fields = self.get_entity_id_field(entity_type, entity_identifier)
        entity_id_fields["project_id"] = project_id

        # Create a File Asset（save() 钩子按 entity_type + FK 自动 resolve path 与 filename）
        asset = FileAsset.objects.create(
            attributes={"name": name, "type": type, "size": size_limit},
            size=size_limit,
            workspace=workspace,
            created_by=request.user,
            entity_type=entity_type,
            **entity_id_fields,
        )

        presigned_url = presigned_post_for_asset(
            request=request, asset=asset, file_type=type, file_size=size_limit
        )
        # Return the presigned URL
        return Response(
            {
                "upload_data": presigned_url,
                "asset_id": str(asset.id),
                "asset_url": asset.asset_url,
            },
            status=status.HTTP_200_OK,
        )

    @allow_workspace_member
    def patch(self, request, slug, project_id, pk):
        # get the asset id
        asset = FileAsset.objects.get(
            id=pk, workspace__slug=slug, project_id=project_id
        )
        # 有专属接口的附件不走通用入口
        if asset.entity_type in DEDICATED_DELETE_ENTITY_TYPES:
            return Response(
                {"error": "This asset must be updated through its own endpoint."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if asset.entity_type == FileAsset.EntityTypeContext.PROJECT_COVER:
            if (
                PermissionKey.PROJECT_SETTINGS_EDIT.value
                not in resolve_project_grant(request.user, slug, str(project_id)).keys
            ):
                return Response(
                    {"error": "You do not have permission to update project cover."},
                    status=status.HTTP_403_FORBIDDEN,
                )
        elif asset.entity_type in (
            FileAsset.EntityTypeContext.PAGE_DESCRIPTION,
            FileAsset.EntityTypeContext.PAGE_ATTACHMENT,
        ):
            if not _can_access_product_asset(request.user, asset, manage=True):
                from plane.utils.page_errors import PageErrorCode, page_error_response

                return page_error_response(PageErrorCode.ASSET_UPDATE_FORBIDDEN, status.HTTP_403_FORBIDDEN)
        elif not _can_write_project_asset(request.user, slug, project_id, asset.entity_type) and not _can_write_review_inline_asset(
            request.user, slug, project_id, asset.entity_type, asset=asset
        ):
            return Response(
                {"error": "You do not have permission to update this asset."},
                status=status.HTTP_403_FORBIDDEN,
            )
        # get the storage metadata
        asset.is_uploaded = True
        # get the storage metadata
        if not asset.storage_metadata:
            get_asset_object_metadata.delay(asset_id=str(pk))

        # update the attributes
        asset.attributes = request.data.get("attributes", asset.attributes)
        # save the asset
        asset.save(update_fields=["is_uploaded", "attributes"])
        return Response(status=status.HTTP_204_NO_CONTENT)

    @allow_workspace_member
    def delete(self, request, slug, project_id, pk):
        # Get the asset
        asset = FileAsset.objects.get(
            id=pk, workspace__slug=slug, project_id=project_id
        )
        # 有专属删除接口的附件不走通用入口
        if asset.entity_type in DEDICATED_DELETE_ENTITY_TYPES:
            return Response(
                {"error": "This asset must be deleted through its own endpoint."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if asset.entity_type == FileAsset.EntityTypeContext.PROJECT_COVER:
            if (
                PermissionKey.PROJECT_SETTINGS_EDIT.value
                not in resolve_project_grant(request.user, slug, str(project_id)).keys
            ):
                return Response(
                    {"error": "You do not have permission to delete project cover."},
                    status=status.HTTP_403_FORBIDDEN,
                )
        elif asset.entity_type in (
            FileAsset.EntityTypeContext.PAGE_DESCRIPTION,
            FileAsset.EntityTypeContext.PAGE_ATTACHMENT,
        ):
            if not _can_access_product_asset(request.user, asset, manage=True):
                from plane.utils.page_errors import PageErrorCode, page_error_response

                return page_error_response(PageErrorCode.ASSET_DELETE_FORBIDDEN, status.HTTP_403_FORBIDDEN)
        elif not _can_write_project_asset(request.user, slug, project_id, asset.entity_type) and not _can_write_review_inline_asset(
            request.user, slug, project_id, asset.entity_type, asset=asset
        ):
            return Response(
                {"error": "You do not have permission to delete this asset."},
                status=status.HTTP_403_FORBIDDEN,
            )
        # Check deleted assets
        asset.is_deleted = True
        asset.deleted_at = timezone.now()
        # Save the asset
        asset.save(update_fields=["is_deleted", "deleted_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)

    @allow_workspace_member
    def get(self, request, slug, project_id, pk):
        # get the asset id
        asset = FileAsset.objects.select_related("workspace").get(
            workspace__slug=slug, project_id=project_id, pk=pk
        )

        # Check if the asset is uploaded
        if not asset.is_uploaded:
            return Response(
                {"error": "The requested asset could not be found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        if asset.entity_type in (
            FileAsset.EntityTypeContext.PAGE_DESCRIPTION,
            FileAsset.EntityTypeContext.PAGE_ATTACHMENT,
        ):
            if not _can_access_product_asset(request.user, asset, manage=False):
                from plane.utils.page_errors import PageErrorCode, page_error_response

                return page_error_response(PageErrorCode.ASSET_VIEW_FORBIDDEN, status.HTTP_403_FORBIDDEN)
        elif not can_access_project(request.user, asset.workspace, project_id) and not _can_read_review_inline_asset(
            request.user, asset
        ):
            return Response(
                {"error": "You do not have permission to view this asset."},
                status=status.HTTP_403_FORBIDDEN,
            )

        # 大网 / 小网：受限文件只有图片能看（inline 显示），其余 403
        if asset_restricted(request, asset):
            if not is_image_asset(asset):
                return Response(
                    {"error": ZONE_VIEW_DENIED}, status=status.HTTP_403_FORBIDDEN
                )
            disposition = "inline"
        else:
            disposition = "attachment"
        # Get the presigned URL
        storage = S3Storage(request=request)
        # Generate a presigned URL to share an S3 object
        signed_url = storage.generate_presigned_url(
            object_name=asset.storage_key,
            disposition=disposition,
            filename=_resolve_download_filename(request, asset),
        )
        # Redirect to the signed URL
        return HttpResponseRedirect(signed_url)


class ProjectBulkAssetEndpoint(BaseAPIView):
    def save_project_cover(self, asset, project_id):
        project = Project.objects.get(id=project_id)
        project.cover_image_asset_id = asset.id
        project.save()

    @allow_workspace_member
    def post(self, request, slug, project_id, entity_id):
        asset_ids = request.data.get("asset_ids", [])

        # Check if the asset ids are provided
        if not asset_ids:
            return Response(
                {"error": "No asset ids provided."}, status=status.HTTP_400_BAD_REQUEST
            )

        # get the asset id
        assets = FileAsset.objects.filter(id__in=asset_ids, workspace__slug=slug)

        # Get the first asset
        asset = assets.first()

        if not asset:
            return Response(
                {"error": "The requested asset could not be found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        if asset.entity_type not in (
            FileAsset.EntityTypeContext.PROJECT_COVER,
            FileAsset.EntityTypeContext.PAGE_DESCRIPTION,
            FileAsset.EntityTypeContext.PAGE_ATTACHMENT,
        ) and not _can_write_project_asset(request.user, slug, project_id, asset.entity_type) and not _can_write_review_inline_asset(
            request.user, slug, project_id, asset.entity_type, asset=asset
        ):
            return Response(
                {"error": "You do not have permission to bind assets in this project."},
                status=status.HTTP_403_FORBIDDEN,
            )

        # Check if the asset is uploaded
        needs_rebind = False
        if asset.entity_type == FileAsset.EntityTypeContext.PROJECT_COVER:
            if (
                PermissionKey.PROJECT_SETTINGS_EDIT.value
                not in resolve_project_grant(request.user, slug, str(project_id)).keys
            ):
                return Response(
                    {"error": "You do not have permission to update project cover."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            assets.update(project_id=project_id)
            [self.save_project_cover(asset, project_id) for asset in assets]

        if asset.entity_type == FileAsset.EntityTypeContext.ISSUE_DESCRIPTION:
            # For some cases, the bulk api is called after the issue is deleted creating
            # an integrity error
            try:
                assets.update(issue_id=entity_id, project_id=project_id)
            except IntegrityError:
                pass
            needs_rebind = True

        if asset.entity_type == FileAsset.EntityTypeContext.COMMENT_DESCRIPTION:
            # For some cases, the bulk api is called after the comment is deleted
            # creating an integrity error
            try:
                assets.update(comment_id=entity_id)
            except IntegrityError:
                pass
            needs_rebind = True

        if asset.entity_type in (
            FileAsset.EntityTypeContext.PAGE_DESCRIPTION,
            FileAsset.EntityTypeContext.PAGE_ATTACHMENT,
        ):
            from plane.utils.page_errors import PageErrorCode, page_error_response
            from plane.utils.page_tree import get_scoped_page, is_project_id_page_enabled

            if not is_project_id_page_enabled(slug, project_id):
                return page_error_response(PageErrorCode.FEATURE_DISABLED, status.HTTP_403_FORBIDDEN)
            grant = resolve_project_grant(request.user, slug, str(project_id))
            if not grant.is_member or PermissionKey.PROJECT_PAGE_EDIT.value not in grant.keys:
                return page_error_response(PageErrorCode.ASSET_BIND_FORBIDDEN, status.HTTP_403_FORBIDDEN)
            target_page = get_scoped_page(slug, project_id, entity_id)
            if (
                target_page is None
                or target_page.is_folder
                or target_page.is_locked
                or target_page.archived_at is not None
                or (target_page.access == target_page.PRIVATE_ACCESS and target_page.owned_by_id != request.user.id)
            ):
                return page_error_response(PageErrorCode.ASSET_TARGET_UNWRITABLE, status.HTTP_403_FORBIDDEN)
            assets = assets.filter(
                Q(page_id__isnull=True) | Q(page_id=entity_id),
                project_id=project_id,
                created_by=request.user,
                entity_type__in=(
                    FileAsset.EntityTypeContext.PAGE_DESCRIPTION,
                    FileAsset.EntityTypeContext.PAGE_ATTACHMENT,
                ),
            )
            assets.update(page_id=entity_id)
            needs_rebind = True

        if asset.entity_type == FileAsset.EntityTypeContext.DRAFT_ISSUE_DESCRIPTION:
            # For some cases, the bulk api is called after the draft issue is deleted
            # creating an integrity error
            try:
                assets.update(draft_issue_id=entity_id)
            except IntegrityError:
                pass
            needs_rebind = True

        # ReleaseComment 创建完成后回填 release_comment_id；path 在上传时已挂到 release
        # 节点下，这里不需要再 rebind（与 RELEASE_FILE 共享同一存储目录）。
        if asset.entity_type == FileAsset.EntityTypeContext.RELEASE_COMMENT_DESCRIPTION:
            try:
                assets.update(release_comment_id=entity_id)
            except IntegrityError:
                pass

        # CycleComment 创建完成后回填 cycle_comment_id；path 在上传时已挂到 cycle
        # 节点下，这里不需要再 rebind（与 CYCLE_FILE 共享同一存储目录）。
        if asset.entity_type == FileAsset.EntityTypeContext.CYCLE_COMMENT_DESCRIPTION:
            try:
                assets.update(cycle_comment_id=entity_id)
            except IntegrityError:
                pass

        # TestCaseComment 创建完成后回填 test_case_comment_id。
        if asset.entity_type == FileAsset.EntityTypeContext.TEST_CASE_COMMENT_DESCRIPTION:
            try:
                assets.update(test_case_comment_id=entity_id)
            except IntegrityError:
                pass

        # StageReviewComment 创建完成后回填 stage_review_comment_id；path 在上传时已挂到
        # 评审节点下，这里不需要再 rebind。
        if asset.entity_type == FileAsset.EntityTypeContext.STAGE_REVIEW_COMMENT_DESCRIPTION:
            try:
                assets.update(stage_review_comment_id=entity_id)
            except IntegrityError:
                pass

        # RiskComment 创建完成后回填 risk_comment_id；path 在上传时已挂到风险节点下。
        if asset.entity_type == FileAsset.EntityTypeContext.RISK_COMMENT_DESCRIPTION:
            # assets 只按工作区取的：只回填「评论在本项目、图片挂在这条评论所属风险」的那些，
            # 别的项目 / 别的风险的图不能被绑过来（绑上以后删评论会把人家的图一起软删）
            comment = RiskComment.objects.filter(
                id=entity_id, project_id=project_id, workspace__slug=slug
            ).first()
            if comment is not None:
                try:
                    assets.filter(project_id=project_id, risk_id=comment.risk_id).update(
                        risk_comment_id=entity_id
                    )
                except IntegrityError:
                    pass

        if needs_rebind:
            refreshed_assets = list(
                FileAsset.objects.filter(id__in=asset_ids, workspace__slug=slug)
            )
            _rebind_assets_to_final_path(refreshed_assets, request=request)

        return Response(status=status.HTTP_204_NO_CONTENT)


class AssetCheckEndpoint(BaseAPIView):
    """Endpoint to check if an asset exists."""

    @allow_workspace_member
    def get(self, request, slug, asset_id):
        asset = FileAsset.all_objects.select_related(
            "product", "product__workspace", "product__workspace__owner"
        ).filter(
            id=asset_id, workspace__slug=slug, deleted_at__isnull=True
        ).first()
        exists = bool(asset and _can_access_product_asset(request.user, asset))
        return Response({"exists": exists}, status=status.HTTP_200_OK)


class DuplicateAssetEndpoint(BaseAPIView):
    throttle_classes = [AssetRateThrottle]

    def get_entity_id_field(self, entity_type, entity_id):
        # Workspace Logo
        if entity_type == FileAsset.EntityTypeContext.WORKSPACE_LOGO:
            return {"workspace_id": entity_id}

        # Project Cover
        if entity_type == FileAsset.EntityTypeContext.PROJECT_COVER:
            return {"project_id": entity_id}

        # User Avatar and Cover
        if entity_type in [
            FileAsset.EntityTypeContext.USER_AVATAR,
            FileAsset.EntityTypeContext.USER_COVER,
        ]:
            return {"user_id": entity_id}

        # Issue Attachment and Description
        if entity_type in [
            FileAsset.EntityTypeContext.ISSUE_ATTACHMENT,
            FileAsset.EntityTypeContext.ISSUE_DESCRIPTION,
        ]:
            return {"issue_id": entity_id}

        # Page Description
        if entity_type == FileAsset.EntityTypeContext.PAGE_DESCRIPTION:
            return {"page_id": entity_id}

        # Comment Description
        if entity_type == FileAsset.EntityTypeContext.COMMENT_DESCRIPTION:
            return {"comment_id": entity_id}

        if entity_type == FileAsset.EntityTypeContext.CYCLE_COMMENT_DESCRIPTION:
            return {"cycle_id": entity_id}

        if entity_type == FileAsset.EntityTypeContext.RELEASE_COMMENT_DESCRIPTION:
            return {"release_id": entity_id}

        if entity_type == FileAsset.EntityTypeContext.TEST_CASE_COMMENT_DESCRIPTION:
            return {"case_id": entity_id}

        if entity_type == FileAsset.EntityTypeContext.STAGE_REVIEW_COMMENT_DESCRIPTION:
            return {"stage_review_id": entity_id}

        if entity_type == FileAsset.EntityTypeContext.RISK_COMMENT_DESCRIPTION:
            return {"risk_id": entity_id}

        # 测试用例附件/模板用例富文本贴图（entity_id 为空表示不绑 case）
        if entity_type == FileAsset.EntityTypeContext.CASE_ATTACHMENT:
            return {"case_id": entity_id or None}

        if entity_type == FileAsset.EntityTypeContext.PRODUCT_DESCRIPTION:
            return {"product_id": entity_id}

        if entity_type == FileAsset.EntityTypeContext.REQUIREMENT_ATTACHMENT:
            return {"entity_identifier": str(entity_id)}

        return {}

    @allow_workspace_member
    def post(self, request, slug, asset_id):
        project_id = request.data.get("project_id", None)
        entity_id = request.data.get("entity_id", None)
        entity_type = request.data.get("entity_type", None)

        if not entity_type or entity_type not in FileAsset.EntityTypeContext.values:
            return Response(
                {"error": "Invalid entity type or entity id"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        workspace = Workspace.objects.get(slug=slug)
        if project_id:
            # check if project exists in the workspace
            if not Project.objects.filter(id=project_id, workspace=workspace).exists():
                return Response(
                    {"error": "Project not found"}, status=status.HTTP_404_NOT_FOUND
                )

        storage = S3Storage(request=request)
        original_asset = FileAsset.objects.select_related(
            "product", "product__workspace", "product__workspace__owner"
        ).filter(
            id=asset_id,
            workspace=workspace,
            is_uploaded=True,
        ).first()

        if not original_asset:
            return Response(
                {"error": "Asset not found"}, status=status.HTTP_404_NOT_FOUND
            )
        if not _can_access_product_asset(request.user, original_asset):
            return Response(
                {"error": "You do not have permission to copy this asset."},
                status=status.HTTP_403_FORBIDDEN,
            )

        target_product = None
        if entity_type == FileAsset.EntityTypeContext.PRODUCT_DESCRIPTION:
            target_product = _get_product(workspace, entity_id)
            if target_product is not None:
                if not can_manage_product(request.user, target_product):
                    return Response(
                        {"error": "You do not have permission to edit this product."},
                            status=status.HTTP_403_FORBIDDEN,
                        )
            elif _is_cross_workspace_product(workspace, entity_id):
                return Response(
                    {"error": "Product not found."},
                    status=status.HTTP_404_NOT_FOUND,
                )
            elif not (can_create_product(request.user, workspace) or can_create_product_set(request.user, workspace)):
                return Response(
                    {"error": "You do not have permission to create product assets."},
                    status=status.HTTP_403_FORBIDDEN,
                )
        if entity_type == FileAsset.EntityTypeContext.REQUIREMENT_ATTACHMENT:
            if not requirement_asset_owner_exists(workspace, entity_id):
                return Response(
                    {"error": "Requirement owner not found."},
                    status=status.HTTP_404_NOT_FOUND,
                )

        entity_id_fields = self.get_entity_id_field(
            entity_type=entity_type, entity_id=entity_id
        )
        if (
            entity_type == FileAsset.EntityTypeContext.PRODUCT_DESCRIPTION
            and target_product is None
        ):
            entity_id_fields.pop("product_id", None)
        if (
            project_id
            and entity_type != FileAsset.EntityTypeContext.PRODUCT_DESCRIPTION
        ):
            entity_id_fields["project_id"] = project_id

        duplicated_asset = FileAsset.objects.create(
            attributes={
                "name": original_asset.attributes.get("name"),
                "type": original_asset.attributes.get("type"),
                "size": original_asset.attributes.get("size"),
            },
            size=original_asset.size,
            workspace=workspace,
            created_by_id=request.user.id,
            entity_type=entity_type,
            storage_metadata=original_asset.storage_metadata,
            network_zone=original_asset.network_zone,
            **entity_id_fields,
        )
        from plane.utils.asset_upload import build_asset_metadata

        storage.copy_object(
            original_asset.storage_key,
            duplicated_asset.storage_key,
            metadata=build_asset_metadata(duplicated_asset),
            content_type=original_asset.attributes.get("type"),
        )
        # Update the is_uploaded field for all newly created assets
        FileAsset.objects.filter(id=duplicated_asset.id).update(is_uploaded=True)

        return Response(
            {"asset_id": str(duplicated_asset.id)}, status=status.HTTP_200_OK
        )


class WorkspaceAssetDownloadEndpoint(BaseAPIView):
    """Endpoint to generate a download link for an asset with content-disposition=attachment."""

    @allow_workspace_member
    def get(self, request, slug, asset_id):
        try:
            asset = FileAsset.objects.select_related(
                "product", "product__workspace", "product__workspace__owner"
            ).get(
                id=asset_id,
                workspace__slug=slug,
                is_uploaded=True,
            )
        except FileAsset.DoesNotExist:
            return Response(
                {"error": "The requested asset could not be found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        if not _can_access_product_asset(request.user, asset):
            return Response(
                {"error": "You do not have permission to view this asset."},
                status=status.HTTP_403_FORBIDDEN,
            )

        if not can_download_asset(request, asset):
            return Response(
                {"error": ZONE_DOWNLOAD_DENIED}, status=status.HTTP_403_FORBIDDEN
            )

        storage = S3Storage(request=request)
        signed_url = storage.generate_presigned_url(
            object_name=asset.storage_key,
            disposition="attachment",
            filename=_resolve_download_filename(request, asset, uuid.uuid4().hex),
        )

        return HttpResponseRedirect(signed_url)


class ProjectAssetDownloadEndpoint(BaseAPIView):
    """Endpoint to generate a download link for an asset with content-disposition=attachment."""

    @allow_workspace_member
    def get(self, request, slug, project_id, asset_id):
        try:
            asset = FileAsset.objects.select_related("workspace").get(
                id=asset_id,
                workspace__slug=slug,
                project_id=project_id,
                is_uploaded=True,
            )
        except FileAsset.DoesNotExist:
            return Response(
                {"error": "The requested asset could not be found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        if not _can_access_product_asset(request.user, asset, manage=False):
            return Response(
                {"error": "You do not have permission to download this asset."},
                status=status.HTTP_403_FORBIDDEN,
            )

        if not can_download_asset(request, asset):
            return Response(
                {"error": ZONE_DOWNLOAD_DENIED}, status=status.HTTP_403_FORBIDDEN
            )

        storage = S3Storage(request=request)
        signed_url = storage.generate_presigned_url(
            object_name=asset.storage_key,
            disposition="attachment",
            filename=_resolve_download_filename(request, asset, uuid.uuid4().hex),
        )

        return HttpResponseRedirect(signed_url)
