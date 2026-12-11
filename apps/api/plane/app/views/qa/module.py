from collections import defaultdict

from django.core.exceptions import ValidationError
from django.db.models import Count, Q
from rest_framework import status
from rest_framework.response import Response
from django.shortcuts import get_object_or_404
from django.db import IntegrityError, transaction

from plane.app.permissions import allow_workspace_member
from plane.app.serializers.qa import (
    CaseModuleCreateUpdateSerializer,
    CaseModuleListSerializer,
    CaseModuleMoveSerializer,
)
from plane.app.views import BaseAPIView
from plane.app.views.qa.case_scope import (
    CASE_MODULE_MANAGE,
    CASE_VIEW,
    TEMPLATE_MANAGE,
    TEMPLATE_READ,
    as_id_list,
    case_scope_error,
)
from plane.db.models import CaseModule, Product, TestCase
from plane.utils.case_product_scope import reference_repository, referenced_cases
from plane.utils.product_category import (
    CaseModuleRootLocked,
    case_repository_template,
    case_root_lock_message,
    case_root_lock_violation,
)


def _reference_product(request, slug):
    """请求里的 reference_product_id（集内产品）；没传或不是集内产品时返回 None。权限由 case_scope_error 管。"""
    ids = as_id_list(request.query_params.get('reference_product_id'))
    if not ids:
        return None
    try:
        return Product.objects.filter(id=ids[0], workspace__slug=slug, product_set__isnull=False).first()
    except (ValueError, ValidationError):
        return None


class CaseModuleCountAPIView(BaseAPIView):
    model = CaseModule
    queryset = CaseModule.objects.all()
    filterset_fields = {
        'name': ['exact', 'icontains', 'in'],
        'repository_id': ['exact'],
    }

    def get_queryset(self):
        # 锁定在 URL slug 对应的工作区内
        return CaseModule.objects.filter(repository__workspace__slug=self.workspace_slug)

    def get(self, request, slug):
        error = case_scope_error(
            request,
            slug,
            keys=CASE_VIEW,
            template_keys=TEMPLATE_READ,
            repository_ids=as_id_list(request.query_params.get('repository_id')),
            # 只回计数、不含用例内容：引用库凭集内产品权限可读（计数下面按使用范围过滤）
            allow_reference_repository=True,
        )
        if error is not None:
            return error
        # 集内产品看产品集的用例库（引用）：只数使用范围含本产品的用例（utils/case_product_scope.py）
        case_filter = Q(cases__deleted_at__isnull=True)
        repository_cases = TestCase.objects.filter(
            repository_id=request.query_params['repository_id'],
            repository__workspace__slug=slug,
        )
        reference_product = _reference_product(request, slug)
        if reference_product is not None and reference_repository(
            reference_product, request.query_params['repository_id']
        ):
            referenced_ids = referenced_cases(reference_product).values('id')
            case_filter &= Q(cases__id__in=referenced_ids)
            repository_cases = repository_cases.filter(id__in=referenced_ids)
        modules = self.filter_queryset(self.get_queryset()).annotate(
            case_count=Count('cases', filter=case_filter)).values('id', 'parent_id', 'case_count')

        # 每个模块的直属用例数，以及父子关系，用于把子模块的用例数累加到父模块上，
        # 与用例列表按模块过滤（递归包含子模块）的口径保持一致。
        direct_counts = {}
        children_map = defaultdict(list)
        for module in modules:
            mid = str(module['id'])
            direct_counts[mid] = int(module['case_count'] or 0)
            pid = str(module['parent_id']) if module['parent_id'] else None
            if pid:
                children_map[pid].append(mid)

        memo = {}

        def subtree_count(mid):
            if mid in memo:
                return memo[mid]
            total = direct_counts.get(mid, 0)
            for child in children_map.get(mid, []):
                total += subtree_count(child)
            memo[mid] = total
            return total

        # none：没挂模块的用例数（模块树「未归类」节点），total = 各一级模块之和 + none
        result = dict(
            total=repository_cases.count(),
            none=repository_cases.filter(module__isnull=True).count(),
        )
        for mid in direct_counts:
            result[mid] = subtree_count(mid)

        return Response(data=result)


class CaseModuleDetailAPIView(BaseAPIView):
    model = CaseModule
    queryset = CaseModule.objects.all()
    serializer_class = CaseModuleCreateUpdateSerializer

    def patch(self, request, slug, module_id):
        # 源模块要能改；body 改挂到别的库 / 父模块时，目标也要能改
        error = case_scope_error(
            request,
            slug,
            keys=CASE_MODULE_MANAGE,
            template_keys=TEMPLATE_MANAGE,
            module_ids=[module_id] + as_id_list(request.data.get("parent")),
            repository_ids=as_id_list(request.data.get("repository")),
        )
        if error is not None:
            return error
        module = get_object_or_404(
            self.queryset,
            id=module_id,
            deleted_at__isnull=True,
            repository__workspace__slug=slug,
        )
        locked = case_root_lock_violation(module.repository, module=module, data=request.data)
        if locked:
            raise CaseModuleRootLocked(locked)
        serializer = self.serializer_class(instance=module, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        try:
            serializer.save()
        except IntegrityError:
            return Response({"error": "同级模块名称已存在"}, status=status.HTTP_400_BAD_REQUEST)

        module.refresh_from_db()
        return Response(CaseModuleListSerializer(instance=module).data, status=status.HTTP_200_OK)


#: 同级重排后的序号步长，与 CaseModule.sort_order 默认值一致
SORT_ORDER_STEP = 65535


class CaseModuleMoveAPIView(BaseAPIView):
    """库内移动模块（拖拽 / 「移动到」弹窗共用）：只改模块的 parent 与同级 sort_order，用例挂载不变。

    存量同级 sort_order 大多相同，前端无法靠取中点排序，所以由这里整组重编号。
    """

    def post(self, request, slug):
        # 被移动的模块和目标父模块都要能改
        error = case_scope_error(
            request,
            slug,
            keys=CASE_MODULE_MANAGE,
            template_keys=TEMPLATE_MANAGE,
            module_ids=as_id_list(request.data.get("module_id"))
            + as_id_list(request.data.get("target_parent_id")),
        )
        if error is not None:
            return error
        serializer = CaseModuleMoveSerializer(data=request.data, context={"slug": slug})
        serializer.is_valid(raise_exception=True)
        module = serializer.validated_data["module"]
        target_parent = serializer.validated_data["target_parent"]
        anchor = serializer.validated_data["anchor"]
        placement = serializer.validated_data["placement"]

        # 产品模板受控的第一层不能移，也不能把模块移到第一层（否则整组重编号会改写受控根的顺序）
        repository = module.repository
        if case_repository_template(repository) is not None and (
            module.category_module_id or target_parent is None
        ):
            raise CaseModuleRootLocked(case_root_lock_message(repository))

        siblings = list(
            CaseModule.objects.filter(
                repository_id=module.repository_id,
                parent=target_parent,
                deleted_at__isnull=True,
            )
            .exclude(id=module.id)
            .order_by("sort_order", "-created_at")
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
                CaseModule.objects.bulk_update(siblings, ["parent", "sort_order"])
        except IntegrityError:
            return Response({"error": "目标位置已存在同名模块"}, status=status.HTTP_400_BAD_REQUEST)

        module.refresh_from_db()
        return Response(CaseModuleListSerializer(instance=module).data, status=status.HTTP_200_OK)
