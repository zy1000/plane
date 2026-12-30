"""标准库模块（工作区下给需求标准库分组的树）与标准库顺序的端点。

照用例库模块（views/qa/repository_module.py）：树 GET 一次返回树 + 子树累加计数 + 「全部」总数 +
「未归类」数；新建 / 重命名 / 删除 / 拖拽移动 / 批量新建。另有「调整顺序」保存标准库顺序。
读要能看标准库，写要有维护标准库权限（同标准库本身）。
"""

from django.db import IntegrityError, transaction
from django.db.models import Max
from rest_framework import status
from rest_framework.response import Response

from plane.app.permissions import PermissionKey, allow_fine_permission
from plane.app.serializers.requirement_library_module import (
    RequirementLibraryModuleMoveSerializer,
    RequirementLibraryModuleSerializer,
    RequirementLibraryModuleWriteSerializer,
)
from plane.app.views.base import BaseAPIView
from plane.app.views.requirement.library import LIBRARY_READ_KEYS
from plane.db.models import RequirementLibraryModule, Workspace
from plane.utils.module_bulk import bulk_create_response, bulk_delete_module_response
from plane.utils.requirement_library_module import (
    SORT_ORDER_STEP,
    build_library_module_tree_payload,
    reorder_libraries,
)

DUPLICATE_NAME_MESSAGE = "同级模块名称已存在"
NOT_FOUND_MODULE = "标准库模块不存在。"
LIBRARY_MANAGE = PermissionKey.WORKSPACE_REQUIREMENT_LIBRARY_MANAGE


def _workspace(slug):
    return Workspace.objects.filter(slug=slug).first()


def _workspace_not_found():
    return Response({"error": "Workspace not found."}, status=status.HTTP_404_NOT_FOUND)


class RequirementLibraryModuleAPIView(BaseAPIView):
    model = RequirementLibraryModule

    @allow_fine_permission(*LIBRARY_READ_KEYS, level="WORKSPACE")
    def get(self, request, slug):
        workspace = _workspace(slug)
        if workspace is None:
            return _workspace_not_found()
        return Response(build_library_module_tree_payload(workspace.id), status=status.HTTP_200_OK)

    @allow_fine_permission(LIBRARY_MANAGE, level="WORKSPACE")
    def post(self, request, slug):
        workspace = _workspace(slug)
        if workspace is None:
            return _workspace_not_found()
        serializer = RequirementLibraryModuleWriteSerializer(
            data=request.data, context={"workspace_id": workspace.id}
        )
        serializer.is_valid(raise_exception=True)
        extra = {}
        if "sort_order" not in serializer.validated_data:
            # 没指定顺序就排到同级最后：拖动 / 批量新建后同级序号已不是默认值，用默认值会插到中间
            last = (
                RequirementLibraryModule.objects.filter(
                    workspace_id=workspace.id, parent=serializer.validated_data.get("parent")
                ).aggregate(m=Max("sort_order"))["m"]
            )
            extra["sort_order"] = (last or 0) + SORT_ORDER_STEP
        try:
            with transaction.atomic():
                module = serializer.save(workspace=workspace, **extra)
        except IntegrityError:
            return Response({"error": DUPLICATE_NAME_MESSAGE}, status=status.HTTP_400_BAD_REQUEST)
        return Response(RequirementLibraryModuleSerializer(module).data, status=status.HTTP_201_CREATED)


class RequirementLibraryModuleDetailAPIView(BaseAPIView):
    model = RequirementLibraryModule

    @allow_fine_permission(LIBRARY_MANAGE, level="WORKSPACE")
    def patch(self, request, slug, module_id):
        module = RequirementLibraryModule.objects.filter(id=module_id, workspace__slug=slug).first()
        if module is None:
            return Response({"error": NOT_FOUND_MODULE}, status=status.HTTP_404_NOT_FOUND)
        serializer = RequirementLibraryModuleWriteSerializer(
            instance=module, data=request.data, partial=True, context={"workspace_id": module.workspace_id}
        )
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                module = serializer.save()
        except IntegrityError:
            return Response({"error": DUPLICATE_NAME_MESSAGE}, status=status.HTTP_400_BAD_REQUEST)
        return Response(RequirementLibraryModuleSerializer(module).data, status=status.HTTP_200_OK)

    @allow_fine_permission(LIBRARY_MANAGE, level="WORKSPACE")
    def delete(self, request, slug, module_id):
        module = RequirementLibraryModule.objects.filter(id=module_id, workspace__slug=slug).first()
        if module is None:
            return Response({"error": NOT_FOUND_MODULE}, status=status.HTTP_404_NOT_FOUND)
        # 硬删：collector 级联硬删子树（parent CASCADE），挂在上面的标准库走
        # RequirementLibrary.module 的 SET_NULL 回到「未归类」，库和库内条目都不动。
        module.delete(soft=False)
        return Response(status=status.HTTP_204_NO_CONTENT)


class RequirementLibraryModuleMoveAPIView(BaseAPIView):
    """拖拽移动模块：只改模块的 parent 与同级 sort_order，挂在上面的标准库不变。

    同级 sort_order 基本都是默认值，前端没法取中点排序，由这里把目标同级整组重编号
    （顺序口径与树接口一致：sort_order, created_at, id）。
    """

    model = RequirementLibraryModule

    @allow_fine_permission(LIBRARY_MANAGE, level="WORKSPACE")
    def post(self, request, slug):
        workspace = _workspace(slug)
        if workspace is None:
            return _workspace_not_found()
        serializer = RequirementLibraryModuleMoveSerializer(data=request.data, context={"workspace_id": workspace.id})
        serializer.is_valid(raise_exception=True)
        module = serializer.validated_data["module"]
        target_parent = serializer.validated_data["target_parent"]
        anchor = serializer.validated_data["anchor"]
        placement = serializer.validated_data["placement"]

        siblings = list(
            RequirementLibraryModule.objects.filter(parent=target_parent, workspace_id=workspace.id)
            .exclude(id=module.id)
            .order_by("sort_order", "created_at", "id")
        )
        if anchor is None:
            index = len(siblings)
        else:
            index = next(i for i, s in enumerate(siblings) if s.id == anchor.id)
            if placement == "after":
                index += 1
        siblings.insert(index, module)

        module.parent = target_parent
        for i, sibling in enumerate(siblings):
            sibling.sort_order = (i + 1) * SORT_ORDER_STEP

        try:
            with transaction.atomic():
                RequirementLibraryModule.objects.bulk_update(siblings, ["parent", "sort_order"])
        except IntegrityError:
            return Response({"error": "目标位置已存在同名模块"}, status=status.HTTP_400_BAD_REQUEST)
        module.refresh_from_db()
        return Response(RequirementLibraryModuleSerializer(module).data, status=status.HTTP_200_OK)


class RequirementLibraryModuleBulkAPIView(BaseAPIView):
    """批量新建（缩进树）：请求体 ``{"parent": <id|null>, "items": [{"name", "children"}]}``。"""

    model = RequirementLibraryModule

    @allow_fine_permission(LIBRARY_MANAGE, level="WORKSPACE")
    def post(self, request, slug):
        workspace = _workspace(slug)
        if workspace is None:
            return _workspace_not_found()
        scope = {"workspace_id": workspace.id}
        parent = None
        parent_id = request.data.get("parent")
        if parent_id:
            parent = RequirementLibraryModule.objects.filter(id=parent_id, **scope).first()
            if parent is None:
                return Response({"error": "上级模块不存在。"}, status=status.HTTP_400_BAD_REQUEST)
        return bulk_create_response(
            model=RequirementLibraryModule,
            scope=scope,
            parent=parent,
            raw_items=request.data.get("items"),
        )


class RequirementLibraryModuleBulkDeleteAPIView(BaseAPIView):
    """批量硬删标准库分组模块：请求体 ``{"module_ids": [...]}``，关联标准库经 SET_NULL 回未归类。"""

    model = RequirementLibraryModule

    @allow_fine_permission(LIBRARY_MANAGE, level="WORKSPACE")
    def post(self, request, slug):
        workspace = _workspace(slug)
        if workspace is None:
            return _workspace_not_found()
        return bulk_delete_module_response(
            model=RequirementLibraryModule,
            scope={"workspace_id": workspace.id},
            raw_ids=request.data.get("module_ids"),
        )


class RequirementLibraryReorderAPIView(BaseAPIView):
    """保存标准库顺序：``{"library_ids": [...]}`` 为新顺序（全部库，或某个模块下的那几个）。"""

    @allow_fine_permission(LIBRARY_MANAGE, level="WORKSPACE")
    def post(self, request, slug):
        workspace = _workspace(slug)
        if workspace is None:
            return _workspace_not_found()
        library_ids = request.data.get("library_ids")
        if not isinstance(library_ids, list) or not library_ids:
            return Response({"error": "请提供标准库顺序。"}, status=status.HTTP_400_BAD_REQUEST)
        if not reorder_libraries(workspace.id, library_ids):
            return Response(
                {"error": "标准库列表已变化，请刷新后重试。"}, status=status.HTTP_400_BAD_REQUEST
            )
        return Response(status=status.HTTP_204_NO_CONTENT)
