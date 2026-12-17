"""客户需求模块（项目下给客户需求分组的树）的端点。

照用例库模块（views/qa/repository_module.py）：树 GET 一次返回树 + 子树累加计数 + 「全部」总数 +
「未归类」数；新建 / 重命名 / 删除 / 拖拽移动 / 批量新建。读要能看需求，写要有需求模块管理权限。
"""

from django.db import IntegrityError, transaction
from rest_framework import status
from rest_framework.response import Response

from plane.app.permissions import PermissionKey, allow_fine_permission
from plane.app.serializers.customer_requirement import (
    CustomerRequirementModuleMoveSerializer,
    CustomerRequirementModuleSerializer,
    CustomerRequirementModuleWriteSerializer,
)
from plane.app.views.base import BaseAPIView
from plane.db.models import CustomerRequirementModule, Project
from plane.utils.customer_requirement import build_module_tree_payload
from plane.utils.dev_mode_customer_module import (
    CUSTOMER_REQUIREMENT_MODULE_LOCKED_CODE,
    check_project_customer_module_lock,
)
from plane.utils.module_bulk import bulk_create_response

DUPLICATE_NAME_MESSAGE = "同级模块名称已存在"
NOT_FOUND_MODULE = "模块不存在。"
NOT_FOUND_PROJECT = "项目不存在。"
#: 同级重排后的序号步长，与 CustomerRequirementModule.sort_order 默认值一致
SORT_ORDER_STEP = 65535


def _project(slug, project_id):
    return Project.objects.select_related("dev_mode").filter(id=project_id, workspace__slug=slug).first()


def _lock_error_response(message):
    return Response(
        {"error": message, "code": CUSTOMER_REQUIREMENT_MODULE_LOCKED_CODE},
        status=status.HTTP_400_BAD_REQUEST,
    )


class CustomerRequirementModuleAPIView(BaseAPIView):
    model = CustomerRequirementModule

    @allow_fine_permission(PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_VIEW)
    def get(self, request, slug, project_id):
        if _project(slug, project_id) is None:
            return Response({"error": NOT_FOUND_PROJECT}, status=status.HTTP_404_NOT_FOUND)
        return Response(build_module_tree_payload(project_id), status=status.HTTP_200_OK)

    @allow_fine_permission(PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_MODULE_MANAGE)
    def post(self, request, slug, project_id):
        project = _project(slug, project_id)
        if project is None:
            return Response({"error": NOT_FOUND_PROJECT}, status=status.HTTP_404_NOT_FOUND)
        lock_msg = check_project_customer_module_lock(project, data=request.data)
        if lock_msg:
            return _lock_error_response(lock_msg)
        serializer = CustomerRequirementModuleWriteSerializer(data=request.data, context={"project_id": project.id})
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                module = serializer.save(project=project)
        except IntegrityError:
            return Response({"error": DUPLICATE_NAME_MESSAGE}, status=status.HTTP_400_BAD_REQUEST)
        return Response(CustomerRequirementModuleSerializer(module).data, status=status.HTTP_201_CREATED)


class CustomerRequirementModuleDetailAPIView(BaseAPIView):
    model = CustomerRequirementModule

    def _module(self, slug, project_id, module_id):
        return (
            CustomerRequirementModule.objects.select_related("project__dev_mode")
            .filter(id=module_id, project_id=project_id, workspace__slug=slug)
            .first()
        )

    @allow_fine_permission(PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_MODULE_MANAGE)
    def patch(self, request, slug, project_id, module_id):
        module = self._module(slug, project_id, module_id)
        if module is None:
            return Response({"error": NOT_FOUND_MODULE}, status=status.HTTP_404_NOT_FOUND)
        lock_msg = check_project_customer_module_lock(module.project, module=module, data=request.data)
        if lock_msg:
            return _lock_error_response(lock_msg)
        serializer = CustomerRequirementModuleWriteSerializer(
            instance=module, data=request.data, partial=True, context={"project_id": module.project_id}
        )
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                module = serializer.save()
        except IntegrityError:
            return Response({"error": DUPLICATE_NAME_MESSAGE}, status=status.HTTP_400_BAD_REQUEST)
        return Response(CustomerRequirementModuleSerializer(module).data, status=status.HTTP_200_OK)

    @allow_fine_permission(PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_MODULE_MANAGE)
    def delete(self, request, slug, project_id, module_id):
        module = self._module(slug, project_id, module_id)
        if module is None:
            return Response({"error": NOT_FOUND_MODULE}, status=status.HTTP_404_NOT_FOUND)
        lock_msg = check_project_customer_module_lock(module.project, module=module, deleting=True)
        if lock_msg:
            return _lock_error_response(lock_msg)
        # 硬删：子模块跟着级联删（parent CASCADE），挂在上面的客户需求走 module 的 SET_NULL 回到「未归类」
        module.delete(soft=False)
        return Response(status=status.HTTP_204_NO_CONTENT)


class CustomerRequirementModuleMoveAPIView(BaseAPIView):
    """拖拽移动模块：只改模块的 parent 与同级 sort_order，挂在上面的客户需求不变。

    同级 sort_order 基本都是默认值，前端没法取中点排序，由这里把目标同级整组重编号。
    """

    model = CustomerRequirementModule

    @allow_fine_permission(PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_MODULE_MANAGE)
    def post(self, request, slug, project_id):
        project = _project(slug, project_id)
        if project is None:
            return Response({"error": NOT_FOUND_PROJECT}, status=status.HTTP_404_NOT_FOUND)
        serializer = CustomerRequirementModuleMoveSerializer(data=request.data, context={"project_id": project_id})
        serializer.is_valid(raise_exception=True)
        module = serializer.validated_data["module"]
        target_parent = serializer.validated_data["target_parent"]
        anchor = serializer.validated_data["anchor"]
        placement = serializer.validated_data["placement"]

        lock_msg = check_project_customer_module_lock(
            project,
            module=module,
            data={
                "parent": target_parent.id if target_parent else None,
                "sort_order": -1,
            },
        )
        if lock_msg:
            return _lock_error_response(lock_msg)
        if target_parent is None:
            root_lock_msg = check_project_customer_module_lock(project, data={"parent": None})
            if root_lock_msg:
                return _lock_error_response(root_lock_msg)

        siblings = list(
            CustomerRequirementModule.objects.filter(parent=target_parent, project_id=project_id)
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

        try:
            with transaction.atomic():
                CustomerRequirementModule.objects.bulk_update(siblings, ["parent", "sort_order"])
        except IntegrityError:
            return Response({"error": "目标位置已存在同名模块"}, status=status.HTTP_400_BAD_REQUEST)
        module.refresh_from_db()
        return Response(CustomerRequirementModuleSerializer(module).data, status=status.HTTP_200_OK)


class CustomerRequirementModuleBulkAPIView(BaseAPIView):
    """批量新建（缩进树），同级重名跳过。"""

    model = CustomerRequirementModule

    @allow_fine_permission(PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_MODULE_MANAGE)
    def post(self, request, slug, project_id):
        project = _project(slug, project_id)
        if project is None:
            return Response({"error": NOT_FOUND_PROJECT}, status=status.HTTP_404_NOT_FOUND)
        parent_id = request.data.get("parent")
        lock_msg = check_project_customer_module_lock(project, data={"parent": parent_id})
        if lock_msg:
            return _lock_error_response(lock_msg)
        scope = {"project_id": project_id}
        parent = None
        if parent_id:
            parent = CustomerRequirementModule.objects.filter(id=parent_id, **scope).first()
            if parent is None:
                return Response({"error": "上级模块不存在。"}, status=status.HTTP_400_BAD_REQUEST)
        return bulk_create_response(
            model=CustomerRequirementModule, scope=scope, parent=parent, raw_items=request.data.get("items")
        )
