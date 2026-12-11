"""产品分类（界面叫「产品模板」）：工作区级。产品选它来统一维护需求 / 用例的一级模块，
标准库与模板用例库打上它用于导入配对（2026-12-03 起，见 utils.product_category）。

权限（2026-11-02 起）：读 = 标准库或用例模板任一读权限；写 = 标准库或用例模板任一管理权限
（allow_fine_permission 多个 key 是 OR 语义）。

分类与一级模块的每次写入都会同步到用该模板的产品（需求模块树与产品下各用例库，规则在
utils.product_category）。
模块相关的写接口返回整个分类，前端直接替换，不用自己拼计数。

一级模块分需求 / 用例两份清单：新增、批量添加、排序用请求体里的 ``kind`` 指明哪一份
（缺省需求），改名与删除按模块自己的清单走。
"""

from django.db import IntegrityError, transaction
from rest_framework import status
from rest_framework.response import Response

from plane.app.permissions import PermissionKey, allow_fine_permission, allow_workspace_member
from plane.app.serializers.product_category import (
    ProductCategoryModuleWriteSerializer,
    ProductCategoryWriteSerializer,
)
from plane.app.views.base import BaseAPIView
from plane.app.views.qa.template_permissions import CASE_TEMPLATE_READ_KEYS
from plane.app.views.requirement.library import LIBRARY_READ_KEYS
from plane.db.models import ProductCategory, ProductCategoryModule, Workspace
from plane.db.models.product_category import (
    MODULE_KIND_CHOICES,
    MODULE_KIND_REQUIREMENT,
    SORT_ORDER_STEP,
)
from plane.utils.product_category import (
    CATEGORY_IN_USE_CODE,
    CATEGORY_MODULE_IN_USE_CODE,
    add_category_module,
    build_category_option_payloads,
    build_category_payloads,
    bulk_add_category_modules,
    category_module_blockers,
    delete_category,
    delete_category_module,
    category_usages,
    lock_category,
    lock_category_module_roots,
    rename_category_module,
    reorder_category_modules,
    split_visible_products,
)

# 必须用 * 展开传给 allow_fine_permission：直接传元组会被当成一个 key
READ_KEYS = (
    PermissionKey.WORKSPACE_PRODUCT_TEMPLATE_VIEW,
    PermissionKey.WORKSPACE_PRODUCT_TEMPLATE_MANAGE,
)
MANAGE_KEYS = (PermissionKey.WORKSPACE_PRODUCT_TEMPLATE_MANAGE,)


MODULE_KINDS = {kind for kind, _ in MODULE_KIND_CHOICES}


def _not_found(message):
    return Response({"error": message}, status=status.HTTP_404_NOT_FOUND)


def _module_kind(data):
    """请求体里的清单类型（缺省需求）；不认识的值返回 None。"""
    kind = data.get("kind") or MODULE_KIND_REQUIREMENT
    return kind if kind in MODULE_KINDS else None


def _invalid_kind():
    return Response(
        {"error": "kind must be requirement or case."},
        status=status.HTTP_400_BAD_REQUEST,
    )


def _ordered(queryset, ids):
    """按客户端给的完整 id 列表取行；有任何一个不在范围内返回 None。"""
    if not isinstance(ids, list) or not ids:
        return None
    rows = {str(row.id): row for row in queryset.filter(id__in=ids)}
    ordered = [rows.get(str(item_id)) for item_id in ids]
    if any(row is None for row in ordered):
        return None
    return ordered


class _ProductCategoryMixin:
    def categories(self, slug):
        return ProductCategory.objects.filter(workspace__slug=slug)

    def category_or_none(self, slug, category_id):
        return self.categories(slug).filter(pk=category_id).first()

    def workspace(self):
        return Workspace.objects.filter(slug=self.kwargs.get("slug")).first()

    def payloads(self, categories):
        """模板中心的完整载荷：在用产品只列当前用户看得到的（见 build_category_payloads）。"""
        return build_category_payloads(categories, user=self.request.user, workspace=self.workspace())

    def category_response(self, category, status_code=status.HTTP_200_OK):
        return Response(self.payloads([category])[0], status=status_code)


class ProductCategoryOptionsEndpoint(_ProductCategoryMixin, BaseAPIView):
    """产品模板的精简列表（名称 + 两份一级模块）：工作区成员都能读。

    产品 / 产品集的「产品模板」是必填，能建产品的人不一定有模板中心的权限；产品页读本产品的
    模板名称、用例一级模块也走这里。不含在用产品、在用库与条目数。
    """

    @allow_workspace_member
    def get(self, request, slug):
        return Response(build_category_option_payloads(self.categories(slug)), status=status.HTTP_200_OK)


class ProductCategoryEndpoint(_ProductCategoryMixin, BaseAPIView):
    @allow_fine_permission(*READ_KEYS, level="WORKSPACE")
    def get(self, request, slug):
        return Response(
            self.payloads(self.categories(slug)), status=status.HTTP_200_OK
        )

    @allow_fine_permission(*MANAGE_KEYS, level="WORKSPACE")
    def post(self, request, slug):
        workspace = Workspace.objects.filter(slug=slug).first()
        if workspace is None:
            return _not_found("Workspace not found.")
        serializer = ProductCategoryWriteSerializer(
            data=request.data, context={"workspace": workspace}
        )
        serializer.is_valid(raise_exception=True)
        try:
            category = ProductCategory.objects.create(
                workspace=workspace,
                name=serializer.validated_data["name"],
                created_by=request.user,
            )
        except IntegrityError:
            return Response(
                {"name": ["PRODUCT_CATEGORY_NAME_ALREADY_EXISTS"]},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return self.category_response(category, status.HTTP_201_CREATED)


class ProductCategoryReorderEndpoint(_ProductCategoryMixin, BaseAPIView):
    @allow_fine_permission(*MANAGE_KEYS, level="WORKSPACE")
    def post(self, request, slug):
        ordered = _ordered(self.categories(slug), request.data.get("ids"))
        if ordered is None:
            return Response(
                {"error": "ids must list categories of this workspace."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        with transaction.atomic():
            for index, category in enumerate(ordered):
                category.sort_order = (index + 1) * SORT_ORDER_STEP
            ProductCategory.objects.bulk_update(ordered, ["sort_order"])
        return Response(
            self.payloads(self.categories(slug)), status=status.HTTP_200_OK
        )


class ProductCategoryDetailEndpoint(_ProductCategoryMixin, BaseAPIView):
    @allow_fine_permission(*MANAGE_KEYS, level="WORKSPACE")
    def patch(self, request, slug, category_id):
        category = self.category_or_none(slug, category_id)
        if category is None:
            return _not_found("Product category not found.")
        serializer = ProductCategoryWriteSerializer(
            instance=category,
            data=request.data,
            context={"workspace": category.workspace},
        )
        serializer.is_valid(raise_exception=True)
        category.name = serializer.validated_data["name"]
        category.updated_by = request.user
        try:
            category.save(update_fields=["name", "updated_by", "updated_at"])
        except IntegrityError:
            return Response(
                {"name": ["PRODUCT_CATEGORY_NAME_ALREADY_EXISTS"]},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return self.category_response(category)

    @allow_fine_permission(*MANAGE_KEYS, level="WORKSPACE")
    def delete(self, request, slug, category_id):
        category = self.category_or_none(slug, category_id)
        if category is None:
            return _not_found("Product category not found.")
        # 先锁分类行再检查：与建库排队，检查通过后不会再冒出新库
        with transaction.atomic():
            lock_category(category.id)
            products, libraries = category_usages(category)
            if products or libraries:
                # 检查按全部产品算；列出来的只给当前用户看得到的，其余只报个数
                visible, hidden = split_visible_products(products, request.user, self.workspace())
                return Response(
                    {
                        "error": "该产品模板正被产品或库使用，不能删除。",
                        "code": CATEGORY_IN_USE_CODE,
                        "products": visible,
                        "hidden_product_count": hidden,
                        "libraries": libraries,
                    },
                    status=status.HTTP_409_CONFLICT,
                )
            delete_category(category)
        return Response(status=status.HTTP_204_NO_CONTENT)


class ProductCategoryModuleEndpoint(_ProductCategoryMixin, BaseAPIView):
    @allow_fine_permission(*MANAGE_KEYS, level="WORKSPACE")
    def post(self, request, slug, category_id):
        category = self.category_or_none(slug, category_id)
        if category is None:
            return _not_found("Product category not found.")
        serializer = ProductCategoryModuleWriteSerializer(
            data=request.data, context={"category": category}
        )
        serializer.is_valid(raise_exception=True)
        try:
            add_category_module(
                category,
                serializer.validated_data["name"],
                actor=request.user,
                kind=serializer.validated_data["kind"],
            )
        except IntegrityError:
            return Response(
                {"name": ["PRODUCT_CATEGORY_MODULE_NAME_ALREADY_EXISTS"]},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return self.category_response(category, status.HTTP_201_CREATED)


class ProductCategoryModuleBulkEndpoint(_ProductCategoryMixin, BaseAPIView):
    """往一份清单里批量添加一级模块（每行一个）。已有 / 重复 / 超长的跳过并原样告诉前端。"""

    @allow_fine_permission(*MANAGE_KEYS, level="WORKSPACE")
    def post(self, request, slug, category_id):
        category = self.category_or_none(slug, category_id)
        if category is None:
            return _not_found("Product category not found.")
        names = request.data.get("names")
        if not isinstance(names, list) or not names:
            return Response(
                {"error": "names must be a non-empty list."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        kind = _module_kind(request.data)
        if kind is None:
            return _invalid_kind()
        try:
            created, skipped = bulk_add_category_modules(
                category, names, actor=request.user, kind=kind
            )
        except IntegrityError:
            # 并发下别人刚加了同名模块：整批回滚，让用户重试
            return Response(
                {"error": "PRODUCT_CATEGORY_MODULE_NAME_ALREADY_EXISTS"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(
            {
                "category": self.payloads([category])[0],
                "created": created,
                "skipped": skipped,
            },
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


class ProductCategoryModuleReorderEndpoint(_ProductCategoryMixin, BaseAPIView):
    @allow_fine_permission(*MANAGE_KEYS, level="WORKSPACE")
    def post(self, request, slug, category_id):
        category = self.category_or_none(slug, category_id)
        if category is None:
            return _not_found("Product category not found.")
        kind = _module_kind(request.data)
        if kind is None:
            return _invalid_kind()
        # 只在一份清单内排序：混进另一份清单的 id 视为不在范围内
        ordered = _ordered(
            ProductCategoryModule.objects.filter(category=category, kind=kind),
            request.data.get("ids"),
        )
        if ordered is None:
            return Response(
                {"error": "ids must list modules of this category and kind."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        reorder_category_modules(category, ordered, SORT_ORDER_STEP)
        return self.category_response(category)


class ProductCategoryModuleDetailEndpoint(_ProductCategoryMixin, BaseAPIView):
    def module_or_none(self, slug, category_id, module_id):
        return ProductCategoryModule.objects.filter(
            pk=module_id,
            category_id=category_id,
            category__workspace__slug=slug,
        ).select_related("category").first()

    @allow_fine_permission(*MANAGE_KEYS, level="WORKSPACE")
    def patch(self, request, slug, category_id, module_id):
        module = self.module_or_none(slug, category_id, module_id)
        if module is None:
            return _not_found("Product category module not found.")
        serializer = ProductCategoryModuleWriteSerializer(
            instance=module,
            data=request.data,
            context={"category": module.category},
        )
        serializer.is_valid(raise_exception=True)
        try:
            rename_category_module(
                module, serializer.validated_data["name"], actor=request.user
            )
        except IntegrityError:
            return Response(
                {"name": ["PRODUCT_CATEGORY_MODULE_NAME_ALREADY_EXISTS"]},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return self.category_response(module.category)

    @allow_fine_permission(*MANAGE_KEYS, level="WORKSPACE")
    def delete(self, request, slug, category_id, module_id):
        module = self.module_or_none(slug, category_id, module_id)
        if module is None:
            return _not_found("Product category module not found.")
        category = module.category
        # 检查与删除放在同一事务并先锁用例库模块行：删用例模块会级联硬删用例
        with transaction.atomic():
            lock_category_module_roots(module)
            blockers = category_module_blockers(module)
            if blockers:
                # 检查按全部产品算；列出来的只给当前用户看得到的，其余只报个数
                visible, hidden = split_visible_products(blockers, request.user, self.workspace())
                return Response(
                    {
                        "error": "以下产品在该模块下还有内容，先移走或删除后再试。",
                        "code": CATEGORY_MODULE_IN_USE_CODE,
                        "products": visible,
                        "hidden_product_count": hidden,
                    },
                    status=status.HTTP_409_CONFLICT,
                )
            delete_category_module(module)
        return self.category_response(category)
