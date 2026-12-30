"""需求模块的端点。

库 / 产品两个作用域共用同一套视图类（URL kwargs 里是 library_id 还是 product_id
决定归属），树 GET 一次返回树 + 子树累加计数 + 作用域总数，不拆 count 端点。
项目侧只读：树来自「已关联需求所涉及模块的祖先闭包」，按产品分组 —— 模块本体
归产品，项目不落任何模块字段。
"""

from collections import defaultdict

from django.db import IntegrityError, transaction
from django.db.models import Q
from rest_framework import status
from rest_framework.response import Response

from plane.app.permissions import (
    PermissionKey,
    allow_fine_permission,
    has_workspace_permission,
)
from plane.app.serializers.requirement_module import (
    RequirementModuleMoveSerializer,
    RequirementModuleSerializer,
    RequirementModuleWriteSerializer,
)
from plane.app.views.base import BaseAPIView
from plane.app.views.requirement.library import can_read_requirement_libraries
from plane.app.views.requirement.library_item import get_scoped_library
from plane.app.permissions.keys import PermissionKey
from plane.app.views.requirement.mixins import (
    can_view_customer_requirements,
    can_view_requirements,
    can_write_customer_requirements,
    can_write_requirements,
    get_scoped_product,
    get_scoped_project,
)
from plane.db.models import (
    Product,
    ProductProject,
    Project,
    Requirement,
    RequirementModule,
)
from plane.utils.dev_mode_customer_module import (
    CUSTOMER_REQUIREMENT_MODULE_LOCKED_CODE,
    check_project_customer_module_lock,
    project_controlling_dev_mode,
)
from plane.utils.product_category import (
    ROOT_LOCKED_CODE,
    requirement_owner_template,
    root_lock_message,
    root_lock_violation,
)
from plane.utils.module_bulk import bulk_create_response, bulk_delete_module_response
from plane.utils.requirement_module import build_module_tree_payload
from plane.utils.requirement_scope import product_rows_queryset, referenced_requirement_ids
from plane.utils.requirement_project import linked_requirement_ids


DUPLICATE_NAME_MESSAGE = "同级模块名称已存在"


def _root_locked_response(owner, **kwargs):
    """产品走产品模板一级锁定；项目客户需求走研发模式多级锁定；标准库不受控。"""
    if isinstance(owner, Project):
        message = check_project_customer_module_lock(owner, **kwargs)
        if message is None:
            return None
        return Response(
            {"error": message, "code": CUSTOMER_REQUIREMENT_MODULE_LOCKED_CODE},
            status=status.HTTP_400_BAD_REQUEST,
        )
    message = root_lock_violation(owner, **kwargs)
    if message is None:
        return None
    return Response(
        {"error": message, "code": ROOT_LOCKED_CODE},
        status=status.HTTP_400_BAD_REQUEST,
    )


class _RequirementModuleScopeMixin:
    """按 URL kwargs 解析模块归属。

    库走工作区级权限；产品走产品成员权限；项目客户需求走 project.customer_requirement* 权限。
    """

    NOT_FOUND_LIBRARY = "Requirement library not found."
    NOT_FOUND_PRODUCT = "Product not found."
    NOT_FOUND_PROJECT = "Project not found."
    FORBIDDEN = "You do not have permission to maintain requirement modules."

    def resolve_scope(self, *, require_write):
        """返回 (owner, scope_filter, error_response)。

        scope_filter 同时是模块与需求行的归属过滤条件 —— 两张表的外键同名
        （library / product / project）。
        """
        library_id = self.kwargs.get("library_id")
        if library_id:
            library = get_scoped_library(
                slug=self.workspace_slug, library_id=library_id
            )
            if library is None:
                return None, None, Response(
                    {"error": self.NOT_FOUND_LIBRARY},
                    status=status.HTTP_404_NOT_FOUND,
                )
            allowed = (
                has_workspace_permission(
                    self.request.user,
                    self.workspace_slug,
                    PermissionKey.WORKSPACE_REQUIREMENT_LIBRARY_MANAGE,
                )
                if require_write
                else can_read_requirement_libraries(self.request.user, self.workspace_slug)
            )
            if not allowed:
                return None, None, Response(
                    {"error": self.FORBIDDEN},
                    status=status.HTTP_403_FORBIDDEN,
                )
            return library, {"library_id": library.id}, None

        project_id = self.kwargs.get("project_id")
        if project_id:
            project = get_scoped_project(
                self.request.user,
                slug=self.workspace_slug,
                project_id=project_id,
            )
            if project is None:
                return None, None, Response(
                    {"error": self.NOT_FOUND_PROJECT},
                    status=status.HTTP_404_NOT_FOUND,
                )
            if not require_write and not can_view_customer_requirements(
                self.request.user, project
            ):
                return None, None, Response(
                    {"error": "您没有查看客户需求的权限。"},
                    status=status.HTTP_403_FORBIDDEN,
                )
            if require_write and not can_write_customer_requirements(
                self.request.user,
                project,
                PermissionKey.PROJECT_CUSTOMER_REQUIREMENT_MODULE_MANAGE,
            ):
                return None, None, Response(
                    {"error": self.FORBIDDEN},
                    status=status.HTTP_403_FORBIDDEN,
                )
            return project, {"project_id": project.id}, None

        product = get_scoped_product(
            self.request.user,
            slug=self.workspace_slug,
            product_id=self.kwargs.get("product_id"),
        )
        if product is None:
            return None, None, Response(
                {"error": self.NOT_FOUND_PRODUCT},
                status=status.HTTP_404_NOT_FOUND,
            )
        if not require_write and not can_view_requirements(self.request.user, product):
            return None, None, Response(
                {"error": "您没有查看需求的权限。"},
                status=status.HTTP_403_FORBIDDEN,
            )
        if require_write and not can_write_requirements(
            self.request.user, product, PermissionKey.PROJECT_REQUIREMENT_MODULE_MANAGE
        ):
            return None, None, Response(
                {"error": self.FORBIDDEN},
                status=status.HTTP_403_FORBIDDEN,
            )
        return product, {"product_id": product.id}, None


class RequirementModuleAPIView(_RequirementModuleScopeMixin, BaseAPIView):
    model = RequirementModule

    def get(self, request, slug, **kwargs):
        owner, scope_filter, error = self.resolve_scope(require_write=False)
        if error is not None:
            return error
        if isinstance(owner, Project):
            payload = build_module_tree_payload(
                scope_filter=scope_filter,
                total_queryset=Requirement.objects.filter(**scope_filter),
            )
            dev_mode = project_controlling_dev_mode(owner)
            payload["locked_by_dev_mode_name"] = (
                dev_mode.name if dev_mode is not None else None
            )
            return Response(payload, status=status.HTTP_200_OK)
        product_set_id = getattr(owner, "product_set_id", None)
        if not product_set_id:
            return Response(
                build_module_tree_payload(
                    scope_filter=scope_filter,
                    total_queryset=Requirement.objects.filter(**scope_filter),
                ),
                status=status.HTTP_200_OK,
            )

        # 产品属于某个产品集：列表里并着从产品集引用的需求（utils/requirement_scope.py），
        # 「全部 / 未归类」的计数跟着算上它们；它们所在的产品集模块单独成一组。
        payload = build_module_tree_payload(
            scope_filter=scope_filter, total_queryset=product_rows_queryset(owner)
        )
        referenced = build_module_tree_payload(
            scope_filter={"product_id": product_set_id},
            total_queryset=Requirement.objects.filter(id__in=referenced_requirement_ids(owner.id)),
            requirement_q=Q(requirements__id__in=referenced_requirement_ids(owner.id)),
            hide_empty=True,
        )
        product_set = owner.product_set
        payload["referenced"] = {
            "product_set": {"id": str(product_set.id), "name": product_set.name, "identifier": product_set.identifier},
            "modules": referenced["modules"],
            "total": referenced["total"],
        }
        return Response(payload, status=status.HTTP_200_OK)

    def post(self, request, slug, **kwargs):
        owner, scope_filter, error = self.resolve_scope(require_write=True)
        if error is not None:
            return error
        locked = _root_locked_response(owner, data=request.data)
        if locked is not None:
            return locked
        serializer = RequirementModuleWriteSerializer(
            data=request.data, context={"scope_filter": scope_filter}
        )
        serializer.is_valid(raise_exception=True)
        try:
            module = serializer.save(
                **scope_filter,
                workspace_id=owner.workspace_id,
                created_by=request.user,
            )
        except IntegrityError:
            return Response(
                {"error": DUPLICATE_NAME_MESSAGE},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(
            RequirementModuleSerializer(module).data,
            status=status.HTTP_201_CREATED,
        )


class RequirementModuleBulkAPIView(_RequirementModuleScopeMixin, BaseAPIView):
    """批量新建：在 parent（空 = 一级）下按缩进树建一批模块，规则见 utils.module_bulk。"""

    model = RequirementModule

    def post(self, request, slug, **kwargs):
        owner, scope_filter, error = self.resolve_scope(require_write=True)
        if error is not None:
            return error
        parent_id = request.data.get("parent") or None
        locked = _root_locked_response(owner, data={"parent": parent_id})
        if locked is not None:
            return locked
        parent = None
        if parent_id:
            parent = RequirementModule.objects.filter(id=parent_id, **scope_filter).first()
            if parent is None:
                return Response({"error": "上级模块不存在。"}, status=status.HTTP_400_BAD_REQUEST)
        return bulk_create_response(
            model=RequirementModule,
            scope=scope_filter,
            parent=parent,
            raw_items=request.data.get("items"),
            extra={"workspace_id": owner.workspace_id},
        )


class RequirementModuleBulkDeleteAPIView(_RequirementModuleScopeMixin, BaseAPIView):
    """批量硬删模块：请求体 ``{"module_ids": [...]}``，级联硬删子树，关联需求经 SET_NULL 回未归类。"""

    model = RequirementModule

    def post(self, request, slug, **kwargs):
        owner, scope_filter, error = self.resolve_scope(require_write=True)
        if error is not None:
            return error
        return bulk_delete_module_response(
            model=RequirementModule,
            scope=scope_filter,
            raw_ids=request.data.get("module_ids"),
            lock_check=lambda module: _root_locked_response(
                owner, module=module, deleting=True
            ),
        )


class RequirementModuleDetailAPIView(_RequirementModuleScopeMixin, BaseAPIView):
    model = RequirementModule

    NOT_FOUND_MODULE = "Requirement module not found."

    def _module_or_none(self, scope_filter, module_id):
        return RequirementModule.objects.filter(id=module_id, **scope_filter).first()

    def patch(self, request, slug, module_id, **kwargs):
        owner, scope_filter, error = self.resolve_scope(require_write=True)
        if error is not None:
            return error
        module = self._module_or_none(scope_filter, module_id)
        if module is None:
            return Response(
                {"error": self.NOT_FOUND_MODULE}, status=status.HTTP_404_NOT_FOUND
            )
        locked = _root_locked_response(owner, module=module, data=request.data)
        if locked is not None:
            return locked
        serializer = RequirementModuleWriteSerializer(
            instance=module,
            data=request.data,
            partial=True,
            context={"scope_filter": scope_filter},
        )
        serializer.is_valid(raise_exception=True)
        try:
            module = serializer.save(updated_by=request.user)
        except IntegrityError:
            return Response(
                {"error": DUPLICATE_NAME_MESSAGE},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(
            RequirementModuleSerializer(module).data, status=status.HTTP_200_OK
        )

    def delete(self, request, slug, module_id, **kwargs):
        owner, scope_filter, error = self.resolve_scope(require_write=True)
        if error is not None:
            return error
        module = self._module_or_none(scope_filter, module_id)
        if module is None:
            return Response(
                {"error": self.NOT_FOUND_MODULE}, status=status.HTTP_404_NOT_FOUND
            )
        locked = _root_locked_response(owner, module=module, deleting=True)
        if locked is not None:
            return locked
        # 硬删：collector 级联硬删子树（parent CASCADE），挂靠的需求走
        # Requirement.module 的 SET_NULL 回到「全部」，不会被带走。
        module.delete(soft=False)
        return Response(status=status.HTTP_204_NO_CONTENT)


#: 同级重排后的序号步长，与 RequirementModule.sort_order 默认值一致
SORT_ORDER_STEP = 65535


class RequirementModuleMoveAPIView(_RequirementModuleScopeMixin, BaseAPIView):
    """拖拽移动模块：只改模块的 parent 与同级 sort_order，挂靠的需求不变。

    存量同级 sort_order 基本都是默认值，前端没法取中点排序，所以由这里把目标
    同级整组重编号（顺序口径与树接口一致：sort_order, created_at, id）。
    """

    model = RequirementModule

    def post(self, request, slug, **kwargs):
        owner, scope_filter, error = self.resolve_scope(require_write=True)
        if error is not None:
            return error
        serializer = RequirementModuleMoveSerializer(
            data=request.data, context={"scope_filter": scope_filter}
        )
        serializer.is_valid(raise_exception=True)
        module = serializer.validated_data["module"]
        target_parent = serializer.validated_data["target_parent"]
        anchor = serializer.validated_data["anchor"]
        placement = serializer.validated_data["placement"]

        # 项目客户需求：受研发模式管控的模块不能移动，也不能把子模块挪到第一层
        if isinstance(owner, Project):
            lock_msg = check_project_customer_module_lock(
                owner,
                module=module,
                data={"parent": target_parent.id if target_parent else None, "sort_order": -1},
            )
            if lock_msg:
                return Response(
                    {"error": lock_msg, "code": CUSTOMER_REQUIREMENT_MODULE_LOCKED_CODE},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        # 设置了产品模板的产品：受控的一级模块不能挪，普通模块也不能挪到第一层
        # （否则整组重编号会改写受控根的顺序）
        if requirement_owner_template(owner) is not None and (
            module.category_module_id or target_parent is None
        ):
            return Response(
                {"error": root_lock_message(owner), "code": ROOT_LOCKED_CODE},
                status=status.HTTP_400_BAD_REQUEST,
            )

        siblings = list(
            RequirementModule.objects.filter(parent=target_parent, **scope_filter)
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
                RequirementModule.objects.bulk_update(siblings, ["parent", "sort_order"])
        except IntegrityError:
            return Response(
                {"error": "目标位置已存在同名模块"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        module.refresh_from_db()
        return Response(
            RequirementModuleSerializer(module).data, status=status.HTTP_200_OK
        )


class ProjectProductRequirementModuleTreeAPIView(BaseAPIView):
    """项目作用域下某个关联产品的**全量**模块树，给工作项的「产品模块」选择器供数。

    与上面的剪枝树不同：工作项可以挂到还没有任何需求的模块上，所以要整棵树。
    走项目权限而不是 can_view_product —— 项目成员未必是产品成员。权限键与
    ProjectProductViewSet.list 一致，避免「能选产品拉不到模块」的裂缝。
    """

    @allow_fine_permission(
        PermissionKey.PROJECT_REQUIREMENT_VIEW,
        PermissionKey.PROJECT_PRODUCT_MANAGE,
    )
    def get(self, request, slug, project_id, product_id):
        if not (
            ProductProject.objects.filter(
                workspace__slug=slug,
                project_id=project_id,
                product_id=product_id,
                product__deleted_at__isnull=True,
            ).exists()
        ):
            return Response(
                {"error": "Product is not linked to this project."},
                status=status.HTTP_404_NOT_FOUND,
            )
        payload = build_module_tree_payload(
            scope_filter={"product_id": product_id},
            total_queryset=Requirement.objects.filter(product_id=product_id),
        )
        return Response(payload, status=status.HTTP_200_OK)


class ProjectRequirementModuleTreeAPIView(BaseAPIView):
    """项目需求页左侧的只读模块树。

    只含「已关联需求所涉及模块」的祖先闭包 —— 子树计数为 0 的分支整个剪掉；
    计数只算本项目已关联的行（含子模块累加），与列表 ?module_id= 的过滤口径
    一致。按产品分组返回，单产品时由前端拍平。
    """

    @allow_fine_permission(PermissionKey.PROJECT_REQUIREMENT_VIEW)
    def get(self, request, slug, project_id):
        linked = list(
            Requirement.objects.filter(
                workspace__slug=slug,
                id__in=linked_requirement_ids(project_id),
            ).values("product_id", "module_id")
        )

        total_by_product = defaultdict(int)
        direct_counts = defaultdict(int)
        for row in linked:
            total_by_product[row["product_id"]] += 1
            if row["module_id"]:
                direct_counts[row["module_id"]] += 1

        product_ids = [pid for pid in total_by_product if pid]
        modules = list(
            RequirementModule.objects.filter(product_id__in=product_ids).order_by(
                "sort_order", "created_at", "id"
            )
        )
        children_map = defaultdict(list)
        for module in modules:
            if module.parent_id:
                children_map[module.parent_id].append(module)

        memo = {}

        def subtree_count(module):
            if module.id in memo:
                return memo[module.id]
            total = direct_counts.get(module.id, 0)
            for child in children_map.get(module.id, []):
                total += subtree_count(child)
            memo[module.id] = total
            return total

        def node_payload(module):
            return {
                "id": str(module.id),
                "name": module.name,
                "parent": str(module.parent_id) if module.parent_id else None,
                "sort_order": module.sort_order,
                "count": subtree_count(module),
                "children": [
                    node_payload(child)
                    for child in children_map.get(module.id, [])
                    if subtree_count(child) > 0
                ],
            }

        products_by_id = {
            product.id: product
            for product in Product.objects.filter(id__in=product_ids)
        }
        groups = []
        for product_id_key, total in total_by_product.items():
            product = products_by_id.get(product_id_key)
            if product is None:
                continue
            groups.append(
                {
                    "product_id": str(product.id),
                    "product_name": product.name,
                    "product_short_name": product.short_name,
                    "product_identifier": product.identifier,
                    "total": total,
                    "modules": [
                        node_payload(module)
                        for module in modules
                        if module.product_id == product.id
                        and module.parent_id is None
                        and subtree_count(module) > 0
                    ],
                }
            )
        groups.sort(key=lambda group: group["product_identifier"] or "")
        return Response(
            {"products": groups, "total": len(linked)},
            status=status.HTTP_200_OK,
        )


class ProjectProductRequirementModuleBulkTreeAPIView(BaseAPIView):
    """项目作用域下全部关联产品的全量需求模块树（批量接口），供工作项「产品模块」候选池一次预热。

    权限与 ProjectProductRequirementModuleTreeAPIView 完全一致，避免前端按关联产品数 N 路扇出请求。
    """

    @allow_fine_permission(
        PermissionKey.PROJECT_REQUIREMENT_VIEW,
        PermissionKey.PROJECT_PRODUCT_MANAGE,
    )
    def get(self, request, slug, project_id):
        product_ids = list(
            ProductProject.objects.filter(
                workspace__slug=slug,
                project_id=project_id,
                product__deleted_at__isnull=True,
            ).values_list("product_id", flat=True)
        )
        if not product_ids:
            return Response({"modules_by_product": {}}, status=status.HTTP_200_OK)

        rows = list(
            RequirementModule.objects.filter(product_id__in=product_ids)
            .order_by("sort_order", "created_at", "id")
            .values("id", "name", "parent_id", "product_id", "sort_order", "category_module_id")
        )
        mods_by_product = defaultdict(list)
        children_by_parent = defaultdict(list)
        for row in rows:
            mods_by_product[row["product_id"]].append(row)
            if row["parent_id"] is not None:
                children_by_parent[row["parent_id"]].append(row)

        def node_payload(row):
            return {
                "id": str(row["id"]),
                "name": row["name"],
                "parent": str(row["parent_id"]) if row["parent_id"] else None,
                "sort_order": row["sort_order"],
                "locked": bool(row["category_module_id"]),
                "children": [node_payload(child) for child in children_by_parent.get(row["id"], ())],
            }

        modules_by_product = {
            str(pid): [
                node_payload(row) for row in mods_by_product.get(pid, ()) if row["parent_id"] is None
            ]
            for pid in product_ids
        }
        return Response({"modules_by_product": modules_by_product}, status=status.HTTP_200_OK)
