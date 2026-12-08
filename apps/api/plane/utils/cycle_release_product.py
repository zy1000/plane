"""迭代 / 发布 ↔ 产品挂靠的领域规则。

- 迭代关联 1 个或多个产品，真值是 `CycleProduct` 关联行；发布只属于一个产品，
  真值是 `Release.product`。
- 候选池 = 项目已关联（ProductProject）、未删、非产品集的产品。
- 新建必填。存量迭代 / 发布可以没有产品，改别的属性照常保存；一旦有了就不能清空。
- 已关联的产品不重查池：产品事后从项目解绑，存量迭代 / 发布改名不该因此 400。

规则只写在这里，序列化器、产品解绑拦截、活动记录共用，不要在视图里另写。
校验函数返回中文错误文案（没问题返回 None），由调用方按各自接口的报错形状抛出。
"""

import uuid

from django.db import transaction
from django.utils import timezone

from plane.db.models import CycleProduct, Product, ProductProject, Release

CYCLE_PRODUCT_REQUIRED = "迭代至少关联一个产品"
RELEASE_PRODUCT_REQUIRED = "发布必须关联一个产品"
PRODUCT_NOT_BINDABLE = "只能选择项目已关联的产品（不含产品集）"


def bindable_product_ids(project_id):
    """项目的候选产品池（str id 集合）。"""
    return {
        str(product_id)
        for product_id in ProductProject.objects.filter(
            project_id=project_id,
            product__deleted_at__isnull=True,
            product__is_set=False,
        )
        .order_by()
        .values_list("product_id", flat=True)
    }


def canonical_product_id(value):
    """产品 id 统一成小写带连字符的 UUID 字符串；空值返回 None。

    请求里的 id 可能是大写或不带连字符的写法，序列化器会接受；比对新旧值、按 id 取名
    之前都先过这里，免得同一个产品被当成两个。不是合法 UUID 的原样返回，留给校验去拒。
    """
    if value in (None, ""):
        return None
    try:
        return str(uuid.UUID(str(value)))
    except (ValueError, AttributeError, TypeError):
        return str(value)


def normalize_product_ids(raw):
    """去重并保序，统一成规范的 UUID 字符串。"""
    seen, result = set(), []
    for value in raw or []:
        product_id = canonical_product_id(value)
        if product_id is None:
            continue
        if product_id not in seen:
            seen.add(product_id)
            result.append(product_id)
    return result


def current_cycle_product_ids(cycle_id):
    return [
        str(product_id)
        for product_id in CycleProduct.objects.filter(
            cycle_id=cycle_id, product__deleted_at__isnull=True
        ).values_list("product_id", flat=True)
    ]


def cycle_product_error(*, project_id, product_ids, current_ids, creating):
    """`product_ids` 已经过 normalize_product_ids。"""
    if not product_ids:
        return CYCLE_PRODUCT_REQUIRED if creating or current_ids else None
    added = [product_id for product_id in product_ids if product_id not in set(current_ids)]
    if added:
        pool = bindable_product_ids(project_id)
        if any(product_id not in pool for product_id in added):
            return PRODUCT_NOT_BINDABLE
    return None


def set_cycle_products(cycle, product_ids):
    """把迭代的关联行写成 `product_ids`（已校验、已去重），顺序即显示顺序。"""
    with transaction.atomic():
        rows = {str(row.product_id): row for row in CycleProduct.objects.filter(cycle_id=cycle.id)}
        removed = [product_id for product_id in rows if product_id not in product_ids]
        if removed:
            CycleProduct.objects.filter(cycle_id=cycle.id, product_id__in=removed).delete(soft=False)
        for index, product_id in enumerate(product_ids):
            sort_order = float((index + 1) * 1000)
            row = rows.get(product_id)
            if row is None:
                CycleProduct.objects.create(
                    cycle_id=cycle.id,
                    product_id=product_id,
                    sort_order=sort_order,
                    project_id=cycle.project_id,
                    workspace_id=cycle.workspace_id,
                )
            elif row.sort_order != sort_order:
                CycleProduct.objects.filter(pk=row.pk).update(sort_order=sort_order, updated_at=timezone.now())


def release_product_error(*, project_id, product, current_product_id, creating):
    """`product` 是模型实例或 None（清空 / 未填）。"""
    if product is None:
        return RELEASE_PRODUCT_REQUIRED if creating or current_product_id else None
    if str(product.id) == str(current_product_id or ""):
        return None
    if str(product.id) not in bindable_product_ids(project_id):
        return PRODUCT_NOT_BINDABLE
    return None


def project_product_usage(project_id, product_id):
    """本项目还有多少迭代 / 发布挂在这个产品上：(迭代数, 发布数)。解除产品关联前的拦截用。"""
    cycle_count = CycleProduct.objects.filter(
        project_id=project_id, product_id=product_id, cycle__deleted_at__isnull=True
    ).count()
    release_count = Release.objects.filter(project_id=project_id, product_id=product_id).count()
    return cycle_count, release_count


def product_names(product_ids):
    """按传入顺序返回产品名（活动记录用，已删产品也给名字）。"""
    names = {
        str(product_id): name
        for product_id, name in Product.all_objects.filter(id__in=list(product_ids or [])).values_list("id", "name")
    }
    return [names[str(product_id)] for product_id in product_ids or [] if str(product_id) in names]
