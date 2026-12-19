"""产品需求「从其他产品导入/复制」端点混入。

挂在 `RequirementViewSet` 上，提供两个端点：
- `GET .../requirements/copy/candidates/`：候选来源产品/产品集列表及各需求类型计数（校验新建权限）
- `POST .../requirements/copy/`：将选中来源需求原子批量复制到当前产品（锁目标产品行）
"""

from django.db import transaction
from rest_framework import status
from rest_framework.response import Response

from plane.app.permissions.keys import PermissionKey
from plane.app.serializers.requirement_copy import RequirementCopySerializer
from plane.app.views.requirement.mixins import (
    can_view_requirements,
    get_scoped_product,
)
from plane.utils.requirement_copy import (
    RequirementCopyError,
    copy_requirements_from_products,
)
from plane.utils.requirement_fill import list_fill_candidates


class RequirementCopyMixin:
    """产品需求的跨产品复制/导入端点。"""

    def _resolve_copy_source_product(self, request, *, target_product, source_product_id):
        if str(source_product_id) == str(target_product.id):
            return None, Response(
                {
                    "error": "来源产品不能与当前产品相同。",
                    "code": "REQUIREMENT_COPY_SAME_PRODUCT",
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
                    "code": "REQUIREMENT_COPY_SOURCE_NOT_FOUND",
                },
                status=status.HTTP_404_NOT_FOUND,
            )
        if not can_view_requirements(request.user, source_product):
            return None, Response(
                {
                    "error": "您没有查看该来源产品需求的权限。",
                    "code": "REQUIREMENT_COPY_SOURCE_FORBIDDEN",
                },
                status=status.HTTP_403_FORBIDDEN,
            )
        return source_product, None

    def copy_candidates(self, request, *args, **kwargs):
        owner, error = self._owner_or_error(
            permission_key=PermissionKey.PROJECT_REQUIREMENT_CREATE
        )
        if error is not None:
            return error
        return Response(
            list_fill_candidates(request.user, target_product=owner.product),
            status=status.HTTP_200_OK,
        )

    def apply_copy(self, request, *args, **kwargs):
        serializer = RequirementCopySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        payload = serializer.validated_data

        with transaction.atomic():
            owner, error = self._owner_or_error(
                for_update=True,
                permission_key=PermissionKey.PROJECT_REQUIREMENT_CREATE,
            )
            if error is not None:
                transaction.set_rollback(True)
                return error

            source_batches = []
            for entry in payload["sources"]:
                source_product, error = self._resolve_copy_source_product(
                    request,
                    target_product=owner.product,
                    source_product_id=entry["source_product_id"],
                )
                if error is not None:
                    transaction.set_rollback(True)
                    return error
                source_batches.append((source_product, entry["requirement_ids"]))

            try:
                created_rows = copy_requirements_from_products(
                    scope=owner,
                    target_product=owner.product,
                    source_batches=source_batches,
                    placement_mode=payload["placement_mode"],
                    target_module_id=payload.get("target_module_id"),
                    assignee_mode=payload["assignee_mode"],
                    assignee_id=payload.get("assignee_id"),
                    actor=request.user,
                )
            except RequirementCopyError as exc:
                transaction.set_rollback(True)
                return Response(
                    {"error": exc.message, "code": exc.code},
                    status=exc.status_code,
                )

        return Response(
            {
                "created_count": len(created_rows),
                "requirement_ids": [str(row.id) for row in created_rows],
            },
            status=status.HTTP_201_CREATED,
        )
