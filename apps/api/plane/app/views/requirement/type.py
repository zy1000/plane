from django.db import transaction
from django.db.models import Count, IntegerField, OuterRef, Subquery, Value
from django.db.models.functions import Coalesce
from rest_framework import status
from rest_framework.response import Response

from plane.app.serializers.requirement import RequirementConfigurationConflict
from plane.app.serializers.requirement_type import (
    RequirementTypeConfigurationWriteSerializer,
    RequirementTypeSerializer,
)
from plane.app.views.base import BaseAPIView, BaseViewSet
from plane.db.models import (
    Requirement,
    RequirementField,
    RequirementLibrary,
    RequirementType,
    RequirementTypeScope,
    Workspace,
    WorkspaceMember,
)
from plane.utils.requirement import (
    RequirementDataLossError,
    copy_requirement_type_fields,
    count_requirement_field_values,
    resolve_builtin_field_layout,
    serialize_requirement_type_field_tree,
)
from plane.utils.requirement_field_library import annotate_library_bindings

from plane.app.permissions import PermissionKey, has_workspace_permission  # noqa: E402


def is_workspace_member(user, slug):
    """需求类型是工作区级的字段定义源，改它会立刻影响这个工作区所有产品的所有需求。

    这里必须自己校验：视图只继承 IsAuthenticated，queryset 也只按 slug 过滤，
    不校验的话任何已登录用户都能改任意工作区的字段结构。
    """
    if user is None or user.is_anonymous:
        return False
    return WorkspaceMember.objects.filter(
        workspace__slug=slug, member=user, is_active=True
    ).exists()


def _count_subquery(model):
    """独立聚合子查询，避免多张一对多子表同时 LEFT JOIN 产生笛卡尔积。"""
    return Coalesce(
        Subquery(
            model.objects.filter(requirement_type_id=OuterRef("pk"))
            .order_by()
            .values("requirement_type_id")
            .annotate(total=Count("id"))
            .values("total")[:1],
            output_field=IntegerField(),
        ),
        Value(0),
        output_field=IntegerField(),
    )


def _requirement_type_queryset(slug):
    """字段、标准库与需求计数均排除软删除行，并预加载 owner__avatar_asset 避免 file_assets N+1。"""
    return (
        RequirementType.objects.filter(workspace__slug=slug)
        .select_related("workspace", "owner", "owner__avatar_asset")
        .annotate(
            field_count=_count_subquery(RequirementField),
            library_count=_count_subquery(RequirementLibrary),
            requirement_count=_count_subquery(Requirement),
        )
    )


class RequirementTypeViewSet(BaseViewSet):
    """需求类型：工作区级的字段定义源，工作区成员即可维护。"""

    model = RequirementType
    serializer_class = RequirementTypeSerializer
    search_fields = ["name"]
    filterset_fields = {"is_active": ["exact"]}

    def get_queryset(self):
        return self.filter_queryset(_requirement_type_queryset(self.workspace_slug))

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context["workspace"] = Workspace.objects.filter(
            slug=self.workspace_slug
        ).first()
        return context

    def _get_requirement_type(self, pk):
        return _requirement_type_queryset(self.workspace_slug).filter(pk=pk).first()

    def list(self, request, slug):
        queryset = self.get_queryset()
        raw_scope = (request.query_params.get("scope") or "").strip().lower()
        # 不传 scope 时默认返回研发需求类型，防止未显式筛选的旧调用方串入客户需求类型；
        # 显式传 scope=all 可一次拉回两类（供模板中心同时统计计数）
        if not raw_scope:
            queryset = queryset.filter(scope=RequirementTypeScope.DEV)
        elif raw_scope in (RequirementTypeScope.DEV, RequirementTypeScope.CUSTOMER):
            queryset = queryset.filter(scope=raw_scope)
        elif raw_scope != "all":
            return Response(
                {"error": "Invalid scope parameter."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        serializer = self.get_serializer(queryset, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)

    def retrieve(self, request, slug, pk):
        requirement_type = self._get_requirement_type(pk)
        if requirement_type is None:
            return Response(
                {"error": "Requirement type not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        return Response(
            self.get_serializer(requirement_type).data,
            status=status.HTTP_200_OK,
        )

    def _forbidden(self):
        return Response(
            {"error": "You do not have permission to maintain requirement types."},
            status=status.HTTP_403_FORBIDDEN,
        )

    def create(self, request, slug):
        if not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_REQUIREMENT_TYPE_MANAGE):
            return self._forbidden()
        workspace = self.get_serializer_context().get("workspace")
        if workspace is None:
            return Response(
                {"error": "Workspace not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        requirement_type = serializer.save(workspace=workspace)
        return Response(
            self.get_serializer(requirement_type).data,
            status=status.HTTP_201_CREATED,
        )

    def _update(self, request, pk, partial):
        if not has_workspace_permission(request.user, self.workspace_slug, PermissionKey.WORKSPACE_REQUIREMENT_TYPE_MANAGE):
            return self._forbidden()
        requirement_type = self._get_requirement_type(pk)
        if requirement_type is None:
            return Response(
                {"error": "Requirement type not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        serializer = self.get_serializer(
            requirement_type,
            data=request.data,
            partial=partial,
        )
        serializer.is_valid(raise_exception=True)
        requirement_type = serializer.save()
        return Response(
            self.get_serializer(requirement_type).data,
            status=status.HTTP_200_OK,
        )

    def update(self, request, slug, pk):
        return self._update(request, pk, partial=False)

    def partial_update(self, request, slug, pk):
        return self._update(request, pk, partial=True)

    def destroy(self, request, slug, pk):
        if not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_REQUIREMENT_TYPE_MANAGE):
            return self._forbidden()
        requirement_type = self._get_requirement_type(pk)
        if requirement_type is None:
            return Response(
                {"error": "Requirement type not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        # 字段实时引用需求类型，类型被引用时删掉会让引用方失去字段定义。
        #
        # 这个判断是**唯一的实际保护**，不是防御性检查：软删除不会触发外键的
        # PROTECT，而 soft_delete_related_objects 把 PROTECT 当 CASCADE 处理，
        # 所以真删下去会把引用它的需求行一起软删掉。
        if (
            RequirementLibrary.objects.filter(requirement_type=requirement_type).exists()
            or Requirement.objects.filter(
                requirement_type=requirement_type
            ).exists()
        ):
            return Response(
                {
                    "error": "This requirement type is still in use.",
                    "code": "REQUIREMENT_TYPE_IN_USE",
                },
                status=status.HTTP_409_CONFLICT,
            )

        requirement_type.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    def copy(self, request, slug, pk):
        """复制成一个新类型：说明、图标、字段结构照搬来源，名称（与可选的图标）由请求给。"""
        if not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_REQUIREMENT_TYPE_MANAGE):
            return self._forbidden()
        try:
            with transaction.atomic():
                # 锁住来源行再读：保存字段配置（RequirementTypeConfigurationWriteSerializer.save）
                # 拿的是同一把锁，读到的说明、内置字段布局和字段才是同一个版本 —— 布局在类型
                # 行上、字段在另一张表，不锁的话两次读之间插进一次保存，副本就是旧布局配新字段。
                # of=("self",)：过滤条件 join 了工作区，不该把工作区行一起锁住。
                source = (
                    RequirementType.objects.select_for_update(of=("self",))
                    .filter(workspace__slug=slug, pk=pk)
                    .first()
                )
                if source is None:
                    return Response(
                        {"error": "Requirement type not found."},
                        status=status.HTTP_404_NOT_FOUND,
                    )
                serializer = self.get_serializer(
                    data={
                        "scope": source.scope,
                        "description": source.description,
                        "logo_props": source.logo_props,
                        **{
                            key: request.data[key]
                            for key in ("name", "logo_props")
                            if key in request.data
                        },
                    }
                )
                serializer.is_valid(raise_exception=True)
                requirement_type = serializer.save(workspace_id=source.workspace_id)
                copy_requirement_type_fields(
                    source, requirement_type, actor=request.user
                )
        except ValueError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(
            self.get_serializer(self._get_requirement_type(requirement_type.id)).data,
            status=status.HTTP_201_CREATED,
        )


class RequirementTypeConfigurationAPIView(BaseAPIView):
    """需求类型的字段结构读写入口。"""

    def _get_requirement_type(self, slug, pk):
        return _requirement_type_queryset(slug).filter(id=pk).first()

    def _response_payload(self, requirement_type, created_field_ids=None):
        return {
            "requirement_type": RequirementTypeSerializer(
                requirement_type,
                context={
                    "request": self.request,
                    "workspace": requirement_type.workspace,
                },
            ).data,
            # 带上每个字段绑定的通用字段 id：配置页据此把绑定字段渲染成只读
            "fields": annotate_library_bindings(
                requirement_type,
                serialize_requirement_type_field_tree(requirement_type),
            ),
            "builtin_fields": resolve_builtin_field_layout(requirement_type),
            "created_field_ids": created_field_ids or {},
            "field_value_counts": count_requirement_field_values(requirement_type),
        }

    def get(self, request, slug, pk):
        requirement_type = self._get_requirement_type(slug, pk)
        if requirement_type is None:
            return Response(
                {"error": "Requirement type not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        return Response(
            self._response_payload(requirement_type),
            status=status.HTTP_200_OK,
        )

    def put(self, request, slug, pk):
        if not has_workspace_permission(request.user, slug, PermissionKey.WORKSPACE_REQUIREMENT_TYPE_MANAGE):
            return Response(
                {"error": "You do not have permission to maintain requirement types."},
                status=status.HTTP_403_FORBIDDEN,
            )
        requirement_type = self._get_requirement_type(slug, pk)
        if requirement_type is None:
            return Response(
                {"error": "Requirement type not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        serializer = RequirementTypeConfigurationWriteSerializer(
            data=request.data,
            context={
                "request": request,
                "workspace": requirement_type.workspace,
                "requirement_type": requirement_type,
            },
        )
        serializer.is_valid(raise_exception=True)
        try:
            requirement_type, created_field_ids = serializer.save()
        except RequirementConfigurationConflict:
            return Response(
                {
                    "error": "The requirement type was updated by another request.",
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
            return Response(
                {"error": str(exc)},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(
            self._response_payload(requirement_type, created_field_ids),
            status=status.HTTP_200_OK,
        )
