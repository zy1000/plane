"""研发模式下的客户需求模块模板端点（工作区级，实时跟随同步到全部关联项目）。

读权限沿用 ``DEV_MODE_READ_KEYS``（view / manage 任一），写权限使用 ``WORKSPACE_DEV_MODE_MANAGE``。
"""

from django.db import IntegrityError, transaction
from rest_framework import status
from rest_framework.response import Response

from plane.app.permissions import PermissionKey, allow_fine_permission
from plane.app.serializers.dev_mode import (
    DevModeCustomerRequirementModuleMoveSerializer,
    DevModeCustomerRequirementModuleSerializer,
    DevModeCustomerRequirementModuleWriteSerializer,
)
from plane.app.views.base import BaseAPIView
from plane.db.models import DevMode, DevModeCustomerRequirementModule
from plane.utils.customer_requirement import build_dev_mode_module_tree_payload
from plane.utils.dev_mode_customer_module import (
    delete_dev_mode_module_and_sync,
    lock_dev_mode,
    preview_delete_dev_mode_module,
    reconcile_dev_mode_modules_to_projects,
)
from plane.utils.module_bulk import BulkModuleError, bulk_create_module_tree, normalize_bulk_items

from .mode import DEV_MODE_READ_KEYS

DUPLICATE_NAME_MESSAGE = "同级模块名称已存在"
NOT_FOUND_DEV_MODE = "研发模式不存在。"
NOT_FOUND_MODULE = "模块不存在。"
SORT_ORDER_STEP = 65535


def _dev_mode(slug, dev_mode_id):
    return DevMode.objects.filter(id=dev_mode_id, workspace__slug=slug).first()


def _dev_mode_module(slug, dev_mode_id, module_id):
    return DevModeCustomerRequirementModule.objects.filter(
        id=module_id, dev_mode_id=dev_mode_id, dev_mode__workspace__slug=slug
    ).first()


class DevModeCustomerRequirementModuleAPIView(BaseAPIView):
    model = DevModeCustomerRequirementModule

    @allow_fine_permission(*DEV_MODE_READ_KEYS, level="WORKSPACE")
    def get(self, request, slug, dev_mode_id):
        if _dev_mode(slug, dev_mode_id) is None:
            return Response({"error": NOT_FOUND_DEV_MODE}, status=status.HTTP_404_NOT_FOUND)
        return Response(build_dev_mode_module_tree_payload(dev_mode_id), status=status.HTTP_200_OK)

    @allow_fine_permission(PermissionKey.WORKSPACE_DEV_MODE_MANAGE, level="WORKSPACE")
    def post(self, request, slug, dev_mode_id):
        dev_mode = _dev_mode(slug, dev_mode_id)
        if dev_mode is None:
            return Response({"error": NOT_FOUND_DEV_MODE}, status=status.HTTP_404_NOT_FOUND)
        serializer = DevModeCustomerRequirementModuleWriteSerializer(
            data=request.data, context={"dev_mode_id": dev_mode.id}
        )
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                lock_dev_mode(dev_mode.id)
                module = serializer.save(
                    dev_mode=dev_mode,
                    workspace_id=dev_mode.workspace_id,
                    created_by=request.user,
                    updated_by=request.user,
                )
                reconcile_dev_mode_modules_to_projects(dev_mode.id, actor=request.user)
        except IntegrityError:
            return Response({"error": DUPLICATE_NAME_MESSAGE}, status=status.HTTP_400_BAD_REQUEST)
        return Response(
            DevModeCustomerRequirementModuleSerializer(module).data,
            status=status.HTTP_201_CREATED,
        )


class DevModeCustomerRequirementModuleDetailAPIView(BaseAPIView):
    model = DevModeCustomerRequirementModule

    @allow_fine_permission(PermissionKey.WORKSPACE_DEV_MODE_MANAGE, level="WORKSPACE")
    def patch(self, request, slug, dev_mode_id, module_id):
        module = _dev_mode_module(slug, dev_mode_id, module_id)
        if module is None:
            return Response({"error": NOT_FOUND_MODULE}, status=status.HTTP_404_NOT_FOUND)
        serializer = DevModeCustomerRequirementModuleWriteSerializer(
            instance=module,
            data=request.data,
            partial=True,
            context={"dev_mode_id": module.dev_mode_id},
        )
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                lock_dev_mode(module.dev_mode_id)
                module = serializer.save(updated_by=request.user)
                reconcile_dev_mode_modules_to_projects(module.dev_mode_id, actor=request.user)
        except IntegrityError:
            return Response({"error": DUPLICATE_NAME_MESSAGE}, status=status.HTTP_400_BAD_REQUEST)
        return Response(DevModeCustomerRequirementModuleSerializer(module).data, status=status.HTTP_200_OK)

    @allow_fine_permission(PermissionKey.WORKSPACE_DEV_MODE_MANAGE, level="WORKSPACE")
    def delete(self, request, slug, dev_mode_id, module_id):
        module = _dev_mode_module(slug, dev_mode_id, module_id)
        if module is None:
            return Response({"error": NOT_FOUND_MODULE}, status=status.HTTP_404_NOT_FOUND)
        delete_dev_mode_module_and_sync(module)
        return Response(status=status.HTTP_204_NO_CONTENT)


class DevModeCustomerRequirementModuleDeletePreviewAPIView(BaseAPIView):
    """删除前影响统计：返回连带删除的模板子模块数、受影响项目列表与将移至「未归类」的客户需求数。"""

    model = DevModeCustomerRequirementModule

    @allow_fine_permission(*DEV_MODE_READ_KEYS, level="WORKSPACE")
    def get(self, request, slug, dev_mode_id, module_id):
        module = _dev_mode_module(slug, dev_mode_id, module_id)
        if module is None:
            return Response({"error": NOT_FOUND_MODULE}, status=status.HTTP_404_NOT_FOUND)
        return Response(preview_delete_dev_mode_module(module), status=status.HTTP_200_OK)


class DevModeCustomerRequirementModuleMoveAPIView(BaseAPIView):
    """拖拽移动研发模式客户需求模块：改上级并整组重排目标同级的 sort_order，同时实时同步到全部关联项目。"""

    model = DevModeCustomerRequirementModule

    @allow_fine_permission(PermissionKey.WORKSPACE_DEV_MODE_MANAGE, level="WORKSPACE")
    def post(self, request, slug, dev_mode_id):
        if _dev_mode(slug, dev_mode_id) is None:
            return Response({"error": NOT_FOUND_DEV_MODE}, status=status.HTTP_404_NOT_FOUND)
        serializer = DevModeCustomerRequirementModuleMoveSerializer(
            data=request.data, context={"dev_mode_id": dev_mode_id}
        )
        serializer.is_valid(raise_exception=True)
        module = serializer.validated_data["module"]
        target_parent = serializer.validated_data["target_parent"]
        anchor = serializer.validated_data["anchor"]
        placement = serializer.validated_data["placement"]

        try:
            with transaction.atomic():
                lock_dev_mode(dev_mode_id)
                siblings = list(
                    DevModeCustomerRequirementModule.objects.filter(
                        parent=target_parent, dev_mode_id=dev_mode_id
                    )
                    .exclude(id=module.id)
                    .order_by("sort_order", "created_at", "id")
                )
                if anchor is None:
                    index = len(siblings)
                else:
                    index = next(i for i, sibling in enumerate(siblings) if sibling.id == anchor.id)
                    if placement == "after":
                        index += 1
                siblings.insert(index, module)

                module.parent = target_parent
                for i, sibling in enumerate(siblings):
                    sibling.sort_order = (i + 1) * SORT_ORDER_STEP

                DevModeCustomerRequirementModule.objects.bulk_update(siblings, ["parent", "sort_order"])
                reconcile_dev_mode_modules_to_projects(dev_mode_id, actor=request.user)
        except IntegrityError:
            return Response({"error": "目标位置已存在同名模块"}, status=status.HTTP_400_BAD_REQUEST)
        module.refresh_from_db()
        return Response(DevModeCustomerRequirementModuleSerializer(module).data, status=status.HTTP_200_OK)


class DevModeCustomerRequirementModuleBulkAPIView(BaseAPIView):
    """批量新建（缩进树），同级重名跳过，并一次性同步到全部关联项目。"""

    model = DevModeCustomerRequirementModule

    @allow_fine_permission(PermissionKey.WORKSPACE_DEV_MODE_MANAGE, level="WORKSPACE")
    def post(self, request, slug, dev_mode_id):
        dev_mode = _dev_mode(slug, dev_mode_id)
        if dev_mode is None:
            return Response({"error": NOT_FOUND_DEV_MODE}, status=status.HTTP_404_NOT_FOUND)
        scope = {"dev_mode_id": dev_mode.id}
        parent = None
        parent_id = request.data.get("parent")
        if parent_id:
            parent = DevModeCustomerRequirementModule.objects.filter(id=parent_id, **scope).first()
            if parent is None:
                return Response({"error": "上级模块不存在。"}, status=status.HTTP_400_BAD_REQUEST)
        try:
            items = normalize_bulk_items(request.data.get("items"))
        except BulkModuleError as error:
            return Response({"error": str(error)}, status=status.HTTP_400_BAD_REQUEST)

        try:
            with transaction.atomic():
                lock_dev_mode(dev_mode.id)
                result = bulk_create_module_tree(
                    model=DevModeCustomerRequirementModule,
                    scope=scope,
                    parent=parent,
                    items=items,
                    extra={
                        "workspace_id": dev_mode.workspace_id,
                        "created_by": request.user,
                        "updated_by": request.user,
                    },
                )
                reconcile_dev_mode_modules_to_projects(dev_mode.id, actor=request.user)
        except IntegrityError:
            return Response({"error": DUPLICATE_NAME_MESSAGE}, status=status.HTTP_400_BAD_REQUEST)
        return Response(result, status=status.HTTP_201_CREATED)
