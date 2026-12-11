from django.db.models import Count, Q
from rest_framework import status
from rest_framework.response import Response

from plane.app.permissions import (
    PermissionKey,
    allow_fine_permission,
    allow_workspace_member,
    has_any_project_permission_in_workspace,
    has_workspace_permission,
)
from plane.app.serializers.requirement_library import RequirementLibrarySerializer
from plane.app.views.base import BaseViewSet
from plane.db.models import RequirementLibrary, Workspace

#: 读标准库：查看或维护任一即可（只配了维护的角色不该被读挡住）
LIBRARY_READ_KEYS = (
    PermissionKey.WORKSPACE_REQUIREMENT_LIBRARY_VIEW,
    PermissionKey.WORKSPACE_REQUIREMENT_LIBRARY_MANAGE,
)


def can_read_requirement_libraries(user, slug) -> bool:
    """能进需求标准库（view/manage）或在任意产品/项目持有「需求 · 新建」时可读标准库（用于导入标准需求）。"""
    return has_workspace_permission(user, slug, *LIBRARY_READ_KEYS) or has_any_project_permission_in_workspace(
        user, slug, PermissionKey.PROJECT_REQUIREMENT_CREATE
    )


class RequirementLibraryViewSet(BaseViewSet):
    """需求标准库：工作区级资源，按 workspace.requirement_library.* 鉴权。"""

    model = RequirementLibrary
    serializer_class = RequirementLibrarySerializer
    search_fields = ["name", "identifier"]
    filterset_fields = {
        "requirement_type_id": ["exact"],
        "product_category_id": ["exact"],
        "is_active": ["exact"],
    }

    def get_queryset(self):
        return self.filter_queryset(
            super()
            .get_queryset()
            .filter(workspace__slug=self.workspace_slug)
            .select_related(
                "workspace",
                "requirement_type",
                "product_category",
                "created_by",
                "updated_by",
            )
            .annotate(
                # 条目是软删除，join 不会自动带上 deleted_at 过滤 —— 不加的话
                # 清空过的库会一直显示历史条目数
                item_count=Count(
                    "items",
                    filter=Q(items__deleted_at__isnull=True),
                    distinct=True,
                ),
                field_count=Count(
                    "requirement_type__fields",
                    filter=Q(requirement_type__fields__deleted_at__isnull=True),
                    distinct=True,
                ),
            )
            # 带聚合的查询不会套用 Meta.ordering，「调整顺序」存的顺序要显式排
            .order_by("sort_order", "created_at", "id")
        )

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context["workspace"] = Workspace.objects.filter(
            slug=self.workspace_slug
        ).first()
        return context

    def _get_library(self, pk):
        return self.get_queryset().filter(pk=pk).first()

    @allow_workspace_member
    def list(self, request, slug):
        if not can_read_requirement_libraries(request.user, slug):
            return Response({"error": "您没有查看需求标准库的权限。"}, status=status.HTTP_403_FORBIDDEN)
        serializer = self.get_serializer(self.get_queryset(), many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @allow_workspace_member
    def retrieve(self, request, slug, pk):
        if not can_read_requirement_libraries(request.user, slug):
            return Response({"error": "您没有查看需求标准库的权限。"}, status=status.HTTP_403_FORBIDDEN)
        library = self._get_library(pk)
        if library is None:
            return Response(
                {"error": "Requirement library not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        return Response(self.get_serializer(library).data, status=status.HTTP_200_OK)

    @allow_fine_permission(PermissionKey.WORKSPACE_REQUIREMENT_LIBRARY_MANAGE, level="WORKSPACE")
    def create(self, request, slug):
        workspace = self.get_serializer_context().get("workspace")
        if workspace is None:
            return Response(
                {"error": "Workspace not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        library = serializer.save(workspace=workspace)
        return Response(
            self.get_serializer(library).data,
            status=status.HTTP_201_CREATED,
        )

    def _update(self, request, pk, partial):
        library = self._get_library(pk)
        if library is None:
            return Response(
                {"error": "Requirement library not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        serializer = self.get_serializer(
            library,
            data=request.data,
            partial=partial,
        )
        serializer.is_valid(raise_exception=True)
        library = serializer.save()
        return Response(self.get_serializer(library).data, status=status.HTTP_200_OK)

    @allow_fine_permission(PermissionKey.WORKSPACE_REQUIREMENT_LIBRARY_MANAGE, level="WORKSPACE")
    def update(self, request, slug, pk):
        return self._update(request, pk, partial=False)

    @allow_fine_permission(PermissionKey.WORKSPACE_REQUIREMENT_LIBRARY_MANAGE, level="WORKSPACE")
    def partial_update(self, request, slug, pk):
        return self._update(request, pk, partial=True)

    @allow_fine_permission(PermissionKey.WORKSPACE_REQUIREMENT_LIBRARY_MANAGE, level="WORKSPACE")
    def destroy(self, request, slug, pk):
        library = self._get_library(pk)
        if library is None:
            return Response(
                {"error": "Requirement library not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        # 库内条目随库级联软删（soft_delete_related_objects）。条目永不审批、
        # 没有版本与基线，导入到产品的需求只留裸 UUID 溯源，删库对它们没有副作用，
        # 所以不要求先清空 —— 误删由前端确认弹窗兜底，与 Product 的口径一致
        library.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
