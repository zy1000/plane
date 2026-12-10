"""产品集用例的「使用范围」、产品侧的引用与「转为自有」（规则同 requirement_scope.py）。

产品集是一行 is_set=True 的产品，它的用例库、用例就是普通的产品用例。这里只管三件事：

- 使用范围：产品集里一条用例给集内哪些产品用（TestCaseProductScope，一个产品一行，按用例勾选）。
- 引用：集内产品的「测试用例」页并入产品集的用例库（只列有引用用例的库），点进去只看
  使用范围含本产品的用例，整条只读、实时跟随产品集。用例没有「每个产品一份状态」：
  执行结果记在测试计划里。**写路径不认引用**：产品自己的改 / 删 / 移动 / 复制仍只查本产品的库。
- 转为自有：把引用的用例复制进本产品的某个用例库，编号 = 来源编号-副编号
  （MP01-TC-4 → MP01-TC-4-1），同时把本产品从使用范围里拿掉。之后不再跟随产品集；
  自有那条删掉之前不能重新勾回使用范围。

只认「当前」的集内关系：引用行要求用例所在库属于本产品当前所属的产品集，
产品移出产品集时它的使用范围行一并删掉（product_set.remove_product_from_set）。
"""

import uuid

from django.db.models import Count, Max, Q

from plane.db.models import TestCase, TestCaseProductScope, TestCaseRepository
from plane.utils.requirement_scope import set_member_products


class CaseScopeError(Exception):
    """使用范围 / 转为自有的业务拒绝。code 给前端分支，detail 是附带数据。"""

    def __init__(self, code, message, status=400, **detail):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.detail = detail

    def payload(self):
        return {"error": self.message, "code": self.code, **self.detail}


# ---------------------------------------------------------------------------
# 产品侧：引用
# ---------------------------------------------------------------------------


def referenced_case_q(product):
    """本产品引用的产品集用例（TestCase 上的条件）。产品不属于任何产品集时为空集。"""
    if not product.product_set_id:
        return Q(pk__in=[])
    return Q(
        id__in=TestCaseProductScope.objects.filter(product_id=product.id).values("case_id"),
        repository__product_id=product.product_set_id,
        repository__is_template=False,
        repository__deleted_at__isnull=True,
    )


def referenced_cases(product):
    return TestCase.objects.filter(referenced_case_q(product))


def referenced_case_counts(product):
    """{产品集用例库 id: 本产品引用的用例数}，只含至少引用了一条的库。"""
    if not product.product_set_id:
        return {}
    return dict(
        referenced_cases(product)
        .order_by()
        .values("repository_id")
        .annotate(total=Count("id"))
        .values_list("repository_id", "total")
    )


def referenced_repository_ids(product):
    """本产品引用了用例的产品集用例库 id（子查询）。"""
    return referenced_cases(product).order_by().values("repository_id")


def reference_repository(product, repository_id):
    """repository_id 是本产品当前所属产品集的用例库时返回该库，否则 None。

    不要求库里还剩引用：最后一条转为自有之后，库内页的列表 / 计数仍要按引用口径算（得 0），
    而不是退回成整库。用例库列表里出不出现这个库另由 referenced_repository_ids 决定。
    """
    if not product.product_set_id or not repository_id:
        return None
    try:
        repository_id = uuid.UUID(str(repository_id))
    except (ValueError, TypeError, AttributeError):
        return None
    return TestCaseRepository.objects.filter(
        id=repository_id, product_id=product.product_set_id, is_template=False
    ).first()


# ---------------------------------------------------------------------------
# 产品集侧：使用范围
# ---------------------------------------------------------------------------


def scope_product_ids_map(case_ids, product_set, user):
    """{用例 id: [产品 id, ...]}，列表「使用范围」列用。只含 user 看得到的集内产品。"""
    visible_ids = set(set_member_products(product_set, user).values_list("id", flat=True))
    result = {}
    for case_id, product_id in TestCaseProductScope.objects.filter(
        case_id__in=list(case_ids), product_id__in=visible_ids
    ).values_list("case_id", "product_id"):
        result.setdefault(case_id, []).append(product_id)
    return result


def _converted_pairs(case_ids, product_ids):
    """{(来源用例 id, 产品 id): 自有那条的编号}：这些产品里由这些用例转成的、还没删的用例。"""
    return {
        (origin_id, product_id): code
        for origin_id, product_id, code in TestCase.objects.filter(
            origin_case_id__in=list(case_ids),
            repository__product_id__in=list(product_ids),
            repository__deleted_at__isnull=True,
        ).values_list("origin_case_id", "repository__product_id", "code")
    }


def scope_overview(product_set, case, user):
    """使用范围弹窗的数据：集内每个（user 看得到的）产品勾没勾、是否已转为自有。"""
    members = list(set_member_products(product_set, user))
    in_scope = set(TestCaseProductScope.objects.filter(case_id=case.id).values_list("product_id", flat=True))
    converted = _converted_pairs([case.id], [member.id for member in members])
    return [
        {
            "id": member.id,
            "name": member.name,
            "short_name": member.short_name,
            "identifier": member.identifier,
            "in_scope": member.id in in_scope,
            # 已转为自有的产品不能再勾：要先删掉自有那条
            "converted_code": converted.get((case.id, member.id)),
        }
        for member in members
    ]


def _check_members(product_set, product_ids, actor):
    """product_ids 去重并确认都是 actor 看得到的集内产品；返回 (去重后的列表, 集内产品 id 集合)。"""
    wanted = list(dict.fromkeys(str(product_id) for product_id in product_ids))
    members = {str(member.id) for member in set_member_products(product_set, actor)}
    unknown = [product_id for product_id in wanted if product_id not in members]
    if unknown:
        raise CaseScopeError("SCOPE_PRODUCT_NOT_IN_SET", "使用范围只能选产品集里的产品。", product_ids=unknown)
    return wanted, members


def set_case_scope(product_set, case, product_ids, actor):
    """把用例的使用范围（actor 看得到的那部分）整份换成 product_ids。返回 (新增的产品 id, 移除的产品 id)。

    actor 看不到的产品不在弹窗里，也就不会被传回来：它们的范围行原样保留，不当作「取消勾选」。
    """
    wanted, members = _check_members(product_set, product_ids, actor)
    current = {
        str(product_id)
        for product_id in TestCaseProductScope.objects.filter(case_id=case.id, product_id__in=list(members)).values_list(
            "product_id", flat=True
        )
    }
    added = [product_id for product_id in wanted if product_id not in current]
    removed = [product_id for product_id in current if product_id not in wanted]

    converted = _converted_pairs([case.id], added)
    if converted:
        raise CaseScopeError(
            "SCOPE_PRODUCT_CONVERTED",
            "有产品已把这条用例转为自有，删除自有的那条后才能重新加入使用范围。",
            status=409,
            product_ids=[str(product_id) for _, product_id in converted],
        )

    TestCaseProductScope.objects.bulk_create(
        [
            TestCaseProductScope(
                workspace_id=case.repository.workspace_id,
                case_id=case.id,
                product_id=product_id,
                created_by=actor,
                updated_by=actor,
            )
            for product_id in added
        ]
    )
    if removed:
        TestCaseProductScope.objects.filter(case_id=case.id, product_id__in=removed).delete(soft=False)
    return added, removed


#: 批量设置使用范围的三种方式
BULK_SCOPE_MODES = ("add", "remove", "replace")


def bulk_set_case_scope(product_set, case_ids, product_ids, mode, actor):
    """批量设置一批产品集用例的使用范围。返回 {"updated": 改动了的用例数, "skipped": [...]}。

    - add：给这批用例都加上这些产品；
    - remove：从这批用例里去掉这些产品；
    - replace：这批用例的使用范围都换成这些产品。
    某个产品已把某条用例转为自有时，这一对跳过（不报错），在 skipped 里带回，其余照常生效。
    """
    wanted, members = _check_members(product_set, product_ids, actor)
    cases = list(
        TestCase.objects.filter(
            repository__product_id=product_set.id, repository__is_template=False, id__in=list(case_ids)
        ).select_related("repository")
    )
    if len(cases) != len({str(case_id) for case_id in case_ids}):
        raise CaseScopeError("SCOPE_CASE_NOT_FOUND", "有用例不在这个产品集里。")

    ids = [case.id for case in cases]
    current = {}
    for case_id, product_id in TestCaseProductScope.objects.filter(
        case_id__in=ids, product_id__in=list(members)
    ).values_list("case_id", "product_id"):
        current.setdefault(case_id, set()).add(str(product_id))
    converted = {(case_id, str(product_id)) for case_id, product_id in _converted_pairs(ids, wanted)}

    creates, deletes, skipped, updated = [], [], [], 0
    for case in cases:
        have = current.get(case.id, set())
        if mode == "add":
            target = have | set(wanted)
        elif mode == "remove":
            target = have - set(wanted)
        else:
            target = set(wanted)
        added = target - have
        for product_id in sorted(added):
            if (case.id, product_id) in converted:
                skipped.append({"case_id": str(case.id), "product_id": product_id})
                added = added - {product_id}
        removed = have - target
        if added or removed:
            updated += 1
        creates += [
            TestCaseProductScope(
                workspace_id=case.repository.workspace_id,
                case_id=case.id,
                product_id=product_id,
                created_by=actor,
                updated_by=actor,
            )
            for product_id in added
        ]
        deletes += [(case.id, product_id) for product_id in removed]

    TestCaseProductScope.objects.bulk_create(creates, batch_size=500)
    if deletes:
        condition = Q()
        for case_id, product_id in deletes:
            condition |= Q(case_id=case_id, product_id=product_id)
        TestCaseProductScope.objects.filter(condition).delete(soft=False)
    return {"updated": updated, "skipped": skipped}


# ---------------------------------------------------------------------------
# 转为自有
# ---------------------------------------------------------------------------


def _next_sub_sequence(case):
    """这条来源用例下的下一个副编号。并发靠调用方已锁住产品集那一行。"""
    current = TestCase.all_objects.filter(origin_case_id=case.id).aggregate(value=Max("sub_sequence_id"))["value"]
    return (current or 0) + 1


def next_converted_code(case):
    """这条用例再转一次会拿到的编号（MP01-TC-4-1），给确认框预览用。不加锁，仅供展示。"""
    return f"{case.code}-{_next_sub_sequence(case)}"


def convert_case_to_own(*, product, case, target_repository):
    """把本产品引用的一条产品集用例复制进本产品的 target_repository。返回 (新用例, [(源 id, 新 id)])。

    调用方负责：事务、锁产品集行（取副编号）、确认这条确实是本产品的引用、目标库属于本产品、权限，
    以及事务提交后按返回的 pairs 派发附件复制（enqueue_case_asset_copy）。
    复制语义同「复制到用例库」：内容、标签（按名称在目标库取或建）、关联工作项、维护人，
    模块按名称路径在目标库取或建；不带评审 / 执行 / 版本 / 活动流。
    """
    # views 里的复制工具是纯函数，这里延迟导入，免得 utils 在加载时依赖 views
    from plane.app.views.qa.case import (
        build_source_module_path_resolver,
        build_target_module_resolver,
        copy_cases_to_module,
    )
    from plane.utils.product_category import CaseModuleRootLocked

    module_path = build_source_module_path_resolver({case.repository_id})(case.module_id)
    try:
        target_module = build_target_module_resolver(target_repository.id)(module_path) if module_path else None
    except CaseModuleRootLocked:
        # 目标库第一层受产品模板控制、又没有同名模块：放到库根，不因为模块挡住转换
        target_module = None

    pairs = []
    copy_cases_to_module([case], target_module, target_repository.id, pairs, keep_assignee=True)
    _, new_id = pairs[0]
    sub_sequence_id = _next_sub_sequence(case)
    TestCase.objects.filter(id=new_id).update(
        code=f"{case.code}-{sub_sequence_id}", origin_case_id=case.id, sub_sequence_id=sub_sequence_id
    )
    TestCaseProductScope.objects.filter(case_id=case.id, product_id=product.id).delete(soft=False)
    return TestCase.objects.get(id=new_id), pairs
