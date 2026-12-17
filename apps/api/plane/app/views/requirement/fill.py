"""产品需求「从其他产品填充」端点混入。

挂在 `RequirementViewSet` 上，提供三个端点：
- `GET .../requirements/fill/candidates/`：候选来源产品列表及对应需求类型字段结构
- `POST .../requirements/fill/preview/`：两级匹配预览与写序列化器深度校验
- `POST .../requirements/fill/apply/`：按用户勾选的需求 ID 批量落库（复用 `layer.save_batch`）
"""

from django.db import transaction
from rest_framework import status
from rest_framework.response import Response

from plane.app.permissions.keys import PermissionKey
from plane.app.serializers.requirement_fill import (
    RequirementFillApplySerializer,
    RequirementFillPreviewSerializer,
)
from plane.app.views.requirement.mixins import (
    can_view_requirements,
    get_scoped_product,
)
from plane.utils.requirement import RequirementBatchConflict
from plane.utils.requirement_fill import (
    RequirementFillError,
    list_fill_candidates,
    prepare_requirement_fill,
)


class RequirementFillMixin:
    """产品需求的跨产品填充端点。"""

    def _resolve_source_product(self, request, *, target_product, source_product_id):
        if str(source_product_id) == str(target_product.id):
            return None, Response(
                {
                    "error": "来源产品不能与当前产品相同。",
                    "code": "REQUIREMENT_FILL_SAME_PRODUCT",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        source_product = get_scoped_product(
            request.user,
            slug=self.workspace_slug,
            product_id=source_product_id,
        )
        if source_product is None:
            return None, Response(
                {
                    "error": "来源产品不存在或无访问权限。",
                    "code": "REQUIREMENT_FILL_SOURCE_NOT_FOUND",
                },
                status=status.HTTP_404_NOT_FOUND,
            )
        if not can_view_requirements(request.user, source_product):
            return None, Response(
                {
                    "error": "您没有查看该来源产品需求的权限。",
                    "code": "REQUIREMENT_FILL_SOURCE_FORBIDDEN",
                },
                status=status.HTTP_403_FORBIDDEN,
            )
        return source_product, None

    def fill_candidates(self, request, *args, **kwargs):
        owner, error = self._owner_or_error(
            permission_key=PermissionKey.PROJECT_REQUIREMENT_EDIT
        )
        if error is not None:
            return error
        return Response(
            list_fill_candidates(request.user, target_product=owner.product),
            status=status.HTTP_200_OK,
        )

    def preview_fill(self, request, *args, **kwargs):
        owner, error = self._owner_or_error(
            permission_key=PermissionKey.PROJECT_REQUIREMENT_EDIT
        )
        if error is not None:
            return error

        serializer = RequirementFillPreviewSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        config = serializer.validated_data

        source_product, error = self._resolve_source_product(
            request,
            target_product=owner.product,
            source_product_id=config["source_product_id"],
        )
        if error is not None:
            return error

        layer = self.resolve_layer(owner)
        try:
            prepared = prepare_requirement_fill(
                owner=owner,
                layer=layer,
                target_product=owner.product,
                source_product=source_product,
                config=config,
            )
        except RequirementFillError as exc:
            return Response(
                {"error": exc.message, "code": exc.code},
                status=exc.status_code,
            )

        return Response(
            {
                "counts": prepared["counts"],
                "results": prepared["results"],
                "unmatched_source_rows": prepared["unmatched_source_rows"],
            },
            status=status.HTTP_200_OK,
        )

    def apply_fill(self, request, *args, **kwargs):
        serializer = RequirementFillApplySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        config = serializer.validated_data

        with transaction.atomic():
            owner, error = self._owner_or_error(
                for_update=True,
                permission_key=PermissionKey.PROJECT_REQUIREMENT_EDIT,
            )
            if error is not None:
                transaction.set_rollback(True)
                return error

            source_product, error = self._resolve_source_product(
                request,
                target_product=owner.product,
                source_product_id=config["source_product_id"],
            )
            if error is not None:
                transaction.set_rollback(True)
                return error

            layer = self.resolve_layer(owner)
            try:
                prepared = prepare_requirement_fill(
                    owner=owner,
                    layer=layer,
                    target_product=owner.product,
                    source_product=source_product,
                    config=config,
                )
            except RequirementFillError as exc:
                transaction.set_rollback(True)
                return Response(
                    {"error": exc.message, "code": exc.code},
                    status=exc.status_code,
                )

            batch_updates_by_id = prepared["batch_updates_by_id"]
            selected_ids = [str(item) for item in config["selected_requirement_ids"]]
            updates = [
                batch_updates_by_id[req_id]
                for req_id in selected_ids
                if req_id in batch_updates_by_id
            ]
            if not updates:
                transaction.set_rollback(True)
                return Response(
                    {
                        "error": "所选需求当前无可更新的变更，请重新预览后再试。",
                        "code": "REQUIREMENT_FILL_NOTHING_TO_APPLY",
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )

            try:
                _, updated_rows, _ = layer.save_batch(
                    creates=[],
                    updates=updates,
                    deletes=[],
                    actor=request.user,
                )
            except RequirementBatchConflict as exc:
                transaction.set_rollback(True)
                return Response(
                    {
                        "error": "有需求在填充过程中已被修改，请返回重新生成预览后再试。",
                        "code": "REQUIREMENT_BATCH_CONFLICT",
                        "conflicts": exc.conflicts,
                    },
                    status=status.HTTP_409_CONFLICT,
                )

        return Response(
            {
                "updated_count": len(updated_rows),
                "updated_ids": [str(row.id) for row in updated_rows],
            },
            status=status.HTTP_200_OK,
        )
