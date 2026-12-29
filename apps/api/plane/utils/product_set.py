"""产品集：一行 ``is_set=True`` 的产品（见 ``Product.is_set``）。

产品集自己的需求 / 用例 / 工作项 / 关联项目沿用产品的全部能力，这里只放产品集独有的两件事：
集内产品的加入与移出、列表页的汇总数字。
"""

from django.db.models import Count
from django.utils import timezone

from plane.db.models import (
    Issue,
    IssueProduct,
    Product,
    Requirement,
    RequirementProductScope,
    TestCase,
    TestCaseProductScope,
)
from plane.utils.product import filter_visible_products
from plane.utils.profile_metrics import DEFECT_TYPE_CATEGORY_NAME

#: 「未关闭缺陷」里算已关闭的状态组
CLOSED_STATE_GROUPS = ("completed", "cancelled")


class ProductSetError(Exception):
    """加入 / 移出产品时的业务拒绝。code 给前端分支，detail 是附带数据。"""

    def __init__(self, code, message, status=400, **detail):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.detail = detail

    def payload(self):
        return {"error": self.message, "code": self.code, **self.detail}


def member_products_queryset(product_set, user):
    """集内产品，按当前用户的产品可见范围收窄（看不到的产品当作不存在）。"""
    queryset = Product.objects.filter(workspace_id=product_set.workspace_id, product_set_id=product_set.id)
    return filter_visible_products(queryset, user, product_set.workspace)


def _count_by_product(queryset, field="product_id"):
    return {row[field]: row["count"] for row in queryset.order_by().values(field).annotate(count=Count("id"))}


def product_set_stats(product_sets, user):
    """列表页每个产品集的汇总：集内产品、需求数、用例数、未关闭缺陷数。返回 {产品集 id（字符串）: 数据}。

    集内产品各自也带这三个数字和负责人 / 创建人 / 最后修改人 / 时间：列表把产品挂在产品集下面当子行显示。
    """
    from plane.app.serializers.user import UserLiteSerializer  # 避免 serializers ↔ utils 循环导入

    stats = {
        str(product_set.id): {"products": [], "requirement_count": 0, "case_count": 0, "open_defect_count": 0}
        for product_set in product_sets
    }
    if not product_sets:
        return stats
    set_ids = [product_set.id for product_set in product_sets]
    workspace = product_sets[0].workspace

    members = list(
        filter_visible_products(
            Product.objects.filter(workspace_id=workspace.id, product_set_id__in=set_ids), user, workspace
        )
        .select_related(
            "owner__avatar_asset", "created_by__avatar_asset", "updated_by__avatar_asset", "product_template"
        )
        .order_by("product_set_joined_at", "created_at")
    )
    # 产品集与集内产品一起统计，一类数字一次分组查询
    product_ids = set_ids + [member.id for member in members]
    counts = {
        "requirement_count": _count_by_product(Requirement.objects.filter(product_id__in=product_ids)),
        "case_count": _count_by_product(
            TestCase.objects.filter(repository__product_id__in=product_ids, repository__is_template=False),
            "repository__product_id",
        ),
        "open_defect_count": _count_by_product(
            IssueProduct.objects.filter(
                product_id__in=product_ids,
                issue__in=Issue.issue_objects.filter(
                    type__category__name=DEFECT_TYPE_CATEGORY_NAME,
                    project__archived_at__isnull=True,
                ).exclude(state__group__in=CLOSED_STATE_GROUPS),
            )
        ),
    }

    unique_users = {}
    for member in members:
        for member_user in (member.owner, member.created_by, member.updated_by):
            if member_user is not None:
                unique_users.setdefault(member_user.id, member_user)
    user_details = (
        {str(row["id"]): row for row in UserLiteSerializer(list(unique_users.values()), many=True).data}
        if unique_users
        else {}
    )

    for member in members:
        stats[str(member.product_set_id)]["products"].append(
            {
                "id": member.id,
                "name": member.name,
                "short_name": member.short_name,
                "identifier": member.identifier,
                "code": member.code,
                "owner_detail": user_details.get(str(member.owner_id)) if member.owner_id else None,
                "created_at": member.created_at,
                "created_by_detail": user_details.get(str(member.created_by_id)) if member.created_by_id else None,
                "updated_at": member.updated_at,
                "updated_by_detail": user_details.get(str(member.updated_by_id)) if member.updated_by_id else None,
                # 与 ProductSerializer.product_template_detail 同格式
                "product_template_detail": (
                    {"id": str(member.product_template_id), "name": member.product_template.name}
                    if member.product_template_id
                    else None
                ),
                **{key: by_product.get(member.id, 0) for key, by_product in counts.items()},
            }
        )
    for key, by_product in counts.items():
        for set_id in set_ids:
            stats[str(set_id)][key] = by_product.get(set_id, 0)
    return stats


def member_requirement_counts(product_set, product_ids):
    """「产品」页签两列：各产品引用了几条产品集需求、转为自有了几条（没删的）。"""
    return {
        "referenced": _count_by_product(
            RequirementProductScope.objects.filter(
                product_id__in=product_ids, requirement__product_id=product_set.id
            )
        ),
        "converted": _count_by_product(
            Requirement.objects.filter(product_id__in=product_ids, origin_product_id=product_set.id)
        ),
    }


def member_case_counts(product_set, product_ids):
    """「产品」页签「引用用例」列：各产品引用了几条产品集用例（utils/case_product_scope.py）。"""
    return _count_by_product(
        TestCaseProductScope.objects.filter(
            product_id__in=product_ids,
            case__repository__product_id=product_set.id,
            case__deleted_at__isnull=True,
        )
    )


def add_products_to_set(product_set, product_ids, user):
    """把一批产品加入产品集，返回加入的产品。任何一个不合格整批拒绝，不做部分加入。"""
    product_ids = list(dict.fromkeys(str(product_id) for product_id in product_ids))
    if not product_ids:
        raise ProductSetError("PRODUCT_SET_PRODUCTS_REQUIRED", "请选择要加入的产品。")

    workspace = product_set.workspace
    products = list(
        filter_visible_products(
            Product.objects.filter(workspace_id=workspace.id, id__in=product_ids, is_set=False),
            user,
            workspace,
        ).select_for_update(of=("self",))
    )
    found_ids = {str(product.id) for product in products}
    missing_ids = [product_id for product_id in product_ids if product_id not in found_ids]
    if missing_ids:
        raise ProductSetError(
            "PRODUCT_SET_PRODUCT_NOT_FOUND", "有产品不存在或不可加入产品集。", product_ids=missing_ids
        )

    # 一个产品只能属于一个产品集：已在别的产品集里的，要先在那边移出
    taken = [product for product in products if product.product_set_id and product.product_set_id != product_set.id]
    if taken:
        raise ProductSetError(
            "PRODUCT_ALREADY_IN_SET",
            "有产品已属于其他产品集，一个产品只能属于一个产品集。",
            status=409,
            product_ids=[str(product.id) for product in taken],
        )

    added = [product for product in products if product.product_set_id is None]
    now = timezone.now()
    Product.objects.filter(id__in=[product.id for product in added]).update(
        product_set_id=product_set.id, product_set_joined_at=now, updated_at=now, updated_by=user
    )
    if added:
        _touch_product_set(product_set, user, now)
    return added


def _touch_product_set(product_set, user, now):
    """集内产品增减也算改了产品集：记最后修改人 / 修改时间。用 update 不走 save()，不碰创建人。"""
    Product.objects.filter(id=product_set.id).update(updated_at=now, updated_by=user)


def remove_product_from_set(product_set, product_id, user):
    """把产品移出产品集。产品不在这个集里时返回 False。

    它对产品集需求的引用（使用范围行）一并拿掉；已转为自有的需求是它自己的，不动。
    调用方要包在事务里。
    """
    now = timezone.now()
    updated = Product.objects.filter(
        id=product_id, workspace_id=product_set.workspace_id, product_set_id=product_set.id
    ).update(product_set=None, product_set_joined_at=None, updated_at=now, updated_by=user)
    if updated:
        _touch_product_set(product_set, user, now)
        RequirementProductScope.objects.filter(
            product_id=product_id, requirement__product_id=product_set.id
        ).delete(soft=False)
        # 用例的使用范围同理（utils/case_product_scope.py）
        TestCaseProductScope.objects.filter(
            product_id=product_id, case__repository__product_id=product_set.id
        ).delete(soft=False)
    return bool(updated)
