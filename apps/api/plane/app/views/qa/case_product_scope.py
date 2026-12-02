"""产品集用例的使用范围（产品集侧）与引用用例「转为自有」（集内产品侧）。

规则全在 utils/case_product_scope.py；这里只做取对象、加锁、鉴权与响应。
- 使用范围：读要能看产品集的用例，改要有编辑用例权限（与改用例本身同一把 key）。
- 转为自有：在本产品上要有新建用例权限；目标用例库必须是本产品自己的库。
加锁顺序与需求那套一致：产品集行 → 范围行，免得和「往产品集加减产品」互相死锁。
"""

from django.db import transaction
from rest_framework import serializers, status
from rest_framework.response import Response

from plane.app.views.base import BaseAPIView
from plane.app.views.qa.case import enqueue_case_asset_copy
from plane.app.views.qa.case_scope import CASE_CREATE, CASE_EDIT, CASE_VIEW
from plane.app.views.qa.product_scope import allow_product_scope
from plane.db.models import Product, TestCase, TestCaseRepository
from plane.utils.case_product_scope import (
    BULK_SCOPE_MODES,
    CaseScopeError,
    bulk_set_case_scope,
    convert_case_to_own,
    next_converted_code,
    referenced_cases,
    scope_overview,
    scope_product_ids_map,
    set_case_scope,
)

NOT_FOUND = "用例不存在。"
#: 批量转为自有一次最多几条（逐条复制、逐条取副编号）
CONVERT_MAX = 200


class CaseScopeWriteSerializer(serializers.Serializer):
    """单条用例的使用范围：整份替换成这批产品。空数组 = 不给任何产品用。"""

    product_ids = serializers.ListField(child=serializers.UUIDField(), allow_empty=True)


class CaseBulkScopeSerializer(serializers.Serializer):
    """批量设置使用范围：add 加上 / remove 去掉 / replace 换成这些产品。"""

    case_ids = serializers.ListField(child=serializers.UUIDField(), allow_empty=False, max_length=2000)
    product_ids = serializers.ListField(child=serializers.UUIDField(), allow_empty=True)
    mode = serializers.ChoiceField(choices=BULK_SCOPE_MODES)


class CaseConvertSerializer(serializers.Serializer):
    """转为自有：要转的引用用例 + 放进本产品的哪个用例库。"""

    case_ids = serializers.ListField(child=serializers.UUIDField(), allow_empty=False, max_length=CONVERT_MAX)
    repository_id = serializers.UUIDField()


def _not_found(message=NOT_FOUND):
    return Response({"error": message}, status=status.HTTP_404_NOT_FOUND)


def _scope_ids(case_ids, product_set, user):
    return {
        str(case_id): [str(product_id) for product_id in product_ids]
        for case_id, product_ids in scope_product_ids_map(case_ids, product_set, user).items()
    }


def _lock_product_set(slug, product_id):
    """锁住产品集行并返回；不是产品集时返回 None。"""
    return (
        Product.objects.select_for_update(of=("self",))
        .filter(id=product_id, workspace__slug=slug, is_set=True)
        .first()
    )


def _set_case(product_set, case_id):
    return (
        TestCase.objects.filter(
            id=case_id, repository__product_id=product_set.id, repository__is_template=False
        )
        .select_related("repository")
        .first()
    )


class CaseScopeAPIView(BaseAPIView):
    """``products/<产品集>/test/case/<case_id>/scope/``：GET 弹窗数据，PUT 整份替换。"""

    @allow_product_scope(*CASE_VIEW)
    def get(self, request, slug, product_id, case_id):
        product_set = Product.objects.filter(id=product_id, workspace__slug=slug, is_set=True).first()
        case = _set_case(product_set, case_id) if product_set else None
        if case is None:
            return _not_found()
        return Response({"products": scope_overview(product_set, case, request.user)}, status=status.HTTP_200_OK)

    @allow_product_scope(*CASE_EDIT)
    def put(self, request, slug, product_id, case_id):
        serializer = CaseScopeWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            # 锁产品集这一行：与「转为自有」取副编号、往集里加减产品互斥
            product_set = _lock_product_set(slug, product_id)
            case = _set_case(product_set, case_id) if product_set else None
            if case is None:
                return _not_found()
            try:
                set_case_scope(product_set, case, serializer.validated_data["product_ids"], request.user)
            except CaseScopeError as exc:
                return Response(exc.payload(), status=exc.status)
        return Response(
            {
                "scope_product_ids": _scope_ids([case.id], product_set, request.user).get(str(case.id), []),
                "products": scope_overview(product_set, case, request.user),
            },
            status=status.HTTP_200_OK,
        )


class CaseBulkScopeAPIView(BaseAPIView):
    """``products/<产品集>/test/case/bulk-scope/``：勾选多条用例后批量设置使用范围。"""

    @allow_product_scope(*CASE_EDIT)
    def post(self, request, slug, product_id):
        serializer = CaseBulkScopeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        with transaction.atomic():
            product_set = _lock_product_set(slug, product_id)
            if product_set is None:
                return _not_found("产品集不存在。")
            try:
                result = bulk_set_case_scope(
                    product_set, data["case_ids"], data["product_ids"], data["mode"], request.user
                )
            except CaseScopeError as exc:
                return Response(exc.payload(), status=exc.status)
        return Response(
            {**result, "scope_product_ids": _scope_ids(data["case_ids"], product_set, request.user)},
            status=status.HTTP_200_OK,
        )


class ReferencedCaseConvertAPIView(BaseAPIView):
    """``products/<集内产品>/test/referenced-cases/convert/``

    GET ?case_ids=a,b：确认框里的转换后编号（不加锁，仅供展示）。
    POST {case_ids, repository_id}：逐条转为自有。单条失败不影响其他条，结果里分别带回。
    """

    @allow_product_scope(*CASE_VIEW)
    def get(self, request, slug, product_id):
        product = Product.objects.filter(id=product_id, workspace__slug=slug).first()
        ids = [item for item in str(request.query_params.get("case_ids") or "").split(",") if item.strip()]
        try:
            cases = list(referenced_cases(product).filter(id__in=ids[:CONVERT_MAX]))
        except Exception:
            return Response({"error": "case_ids 无效。"}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"codes": {str(case.id): next_converted_code(case) for case in cases}}, status=status.HTTP_200_OK)

    @allow_product_scope(*CASE_CREATE)
    def post(self, request, slug, product_id):
        serializer = CaseConvertSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        product = Product.objects.filter(id=product_id, workspace__slug=slug).first()
        if product is None or not product.product_set_id:
            return _not_found("本产品不属于任何产品集。")
        target = TestCaseRepository.objects.filter(
            id=data["repository_id"], product_id=product.id, is_template=False
        ).first()
        if target is None:
            return Response(
                {"error": "目标用例库必须是本产品自己的用例库。", "code": "CONVERT_TARGET_INVALID"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        converted, failed, all_pairs = [], [], []
        with transaction.atomic():
            # 产品集行锁住副编号；之后再确认本产品仍在这个集里
            product_set_id = product.product_set_id
            if _lock_product_set(slug, product_set_id) is None:
                return _not_found("产品集不存在。")
            product.refresh_from_db(fields=["product_set"])
            if product.product_set_id != product_set_id:
                return _not_found("本产品已不在产品集里。")
            references = {
                str(case.id): case
                for case in referenced_cases(product)
                .filter(id__in=list(data["case_ids"]))
                .select_related("repository")
            }
            for case_id in dict.fromkeys(str(item) for item in data["case_ids"]):
                case = references.get(case_id)
                if case is None:
                    failed.append({"id": case_id, "error": "这条用例已不在本产品的使用范围里。"})
                    continue
                try:
                    with transaction.atomic():
                        new_case, pairs = convert_case_to_own(product=product, case=case, target_repository=target)
                except Exception:
                    failed.append({"id": case_id, "error": "转为自有失败，请重试。"})
                    continue
                all_pairs += pairs
                converted.append({"id": case_id, "new_id": str(new_case.id), "code": new_case.code})
            if all_pairs:
                # on_commit 保证 worker 读到的是已提交的新用例行
                transaction.on_commit(lambda: enqueue_case_asset_copy(list(all_pairs), str(request.user.id)))
        return Response(
            {"converted": converted, "failed": failed},
            status=status.HTTP_201_CREATED if converted else status.HTTP_200_OK,
        )
