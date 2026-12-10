"""产品模板 → 产品受控一级模块的同步规则（实时跟随）。

模型名仍是 ProductCategory（界面叫「产品模板」），与产品上的字典字段 category「产品类别」无关。

规则（2026-12-03 用户拍板，取代 2026-10-28 起「标准库 / 模板用例库受控」的做法）：
- 产品选一个产品模板（``Product.product_template``；新建必填，存量产品可为空、在编辑时补选，
  设置后不可更改）。产品集同产品。
- 产品的需求模块树：第一层 = 模板的需求一级模块（``RequirementModule.category_module`` 指回
  模板模块）；产品下每个用例库：第一层 = 模板的用例一级模块（``CaseModule.category_module``）。
  之后模板里新增 / 改名 / 排序 / 删除一级模块，所有用该模板的产品同步变化。
- 产品里不能新增、改名、移动、删除受控的第一层，也不能把子模块提成第一层；第一层下面随便建。
  补选模板前就有的、不在模板里的第一层模块保持原样（仍可改名 / 删除），只是不能再新建第一层。
- 补选模板时：模板里有、产品里没有的建出来；产品里已有同名的第一层收编为受控（内容保留）。
- 模板的某份清单（需求 / 用例）还是空的时候，对应的第一层不受控，产品照常自己建（2026-12-04：
  简道云同步会按产品大类建出空模板，不放开的话这些产品一个模块都建不了）。模板以后加了模块，
  产品里同名的被收编、其余保持原样，从那时起不能再新建第一层 —— 同「补选模板前就有的第一层」。
- 删模板模块时，若某个产品在对应一级模块下还有子模块或条目，整体拦截（409），不做部分删除。
- 标准库 / 模板用例库仍可选产品模板（可改），只用于导入配对：产品只能导入同模板的库。

并发：给产品 / 用例库生成根模块与模板的每次写入都先锁模板行（``lock_category``），彼此排队，
免得「建根读模块列表」和「加模块找在用产品」互相看不见对方未提交的数据而漏建根。
加锁顺序统一为 模板行 → 模板模块行 → 产品 / 用例库里的根模块。
"""

import uuid
from collections import defaultdict

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Count
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import APIException

from plane.db.models import (
    CaseModule,
    Product,
    ProductCategory,
    ProductCategoryModule,
    Requirement,
    RequirementLibrary,
    RequirementModule,
    TestCase,
    TestCaseRepository,
)
from plane.db.models.product_category import (
    MODULE_KIND_CASE,
    MODULE_KIND_REQUIREMENT,
)

ROOT_LOCKED_CODE = "REQUIREMENT_MODULE_ROOT_LOCKED"
CASE_ROOT_LOCKED_CODE = "CASE_MODULE_ROOT_LOCKED"
CATEGORY_IN_USE_CODE = "PRODUCT_CATEGORY_IN_USE"
CATEGORY_MODULE_IN_USE_CODE = "PRODUCT_CATEGORY_MODULE_IN_USE"
TEMPLATE_MISMATCH_CODE = "PRODUCT_TEMPLATE_MISMATCH"

# 在用库（导入配对用的标签）的类型，与一级模块清单类型同一组值
LIBRARY_KIND_REQUIREMENT = MODULE_KIND_REQUIREMENT
LIBRARY_KIND_CASE = MODULE_KIND_CASE

_ORDER = ("sort_order", "created_at", "id")


# ---------------------------------------------------------------------------
# 作用域 → 受控时的产品模板
# ---------------------------------------------------------------------------


def _owner_product(owner):
    """需求作用域 owner（产品，或携带 product 的产品需求句柄）→ 产品；标准库与其他返回 None。"""
    if owner is None or isinstance(owner, RequirementLibrary):
        return None
    if isinstance(owner, Product):
        return owner
    product = getattr(owner, "product", None)
    return product if isinstance(product, Product) else None


def requirement_owner_template(owner):
    """需求模块作用域受控时的产品模板，不受控返回 None（标准库永远不受控；模板还没有需求
    一级模块时也不受控）。"""
    product = _owner_product(owner)
    if product is None or not product.product_template_id:
        return None
    if not _template_modules(product.product_template_id, MODULE_KIND_REQUIREMENT).exists():
        return None
    return product.product_template


def case_repository_template(repository):
    """用例库受控时的产品模板：产品下的用例库跟随所属产品；模板库不受控，模板还没有用例
    一级模块时也不受控。"""
    if repository is None or repository.is_template or not repository.product_id:
        return None
    product = repository.product
    if product is None or not product.product_template_id:
        return None
    if not _template_modules(product.product_template_id, MODULE_KIND_CASE).exists():
        return None
    return product.product_template


def libraries_template_mismatch(product, library_category_id):
    """导入配对：产品没设置产品模板，或库的产品模板与产品不同，返回错误文案；能导返回 None。"""
    if not product.product_template_id:
        return "本产品还没有设置产品大类，设置后才能导入同一产品大类的库。"
    if library_category_id != product.product_template_id:
        return f"只能导入产品大类为「{product.product_template.name}」的库。"
    return None


# ---------------------------------------------------------------------------
# 读：模板列表载荷（模块 + 条目数 + 在用产品 + 在用库）
# ---------------------------------------------------------------------------


def _fold_root_stats(modules, item_rows, owner_field):
    """把模块行与「每个模块的条目数」沿父链归到根：``{root_id: {"children": n, "items": m}}``，
    以及 ``{root_id: (owner_id, category_module_id)}``。
    """
    parent_of = {m["id"]: m["parent_id"] for m in modules}
    root_meta = {
        m["id"]: (m[owner_field], m["category_module_id"])
        for m in modules
        if m["parent_id"] is None
    }

    def root_of(module_id):
        seen = set()
        current = module_id
        while parent_of.get(current) is not None and current not in seen:
            seen.add(current)
            current = parent_of[current]
        return current

    stats = defaultdict(lambda: {"children": 0, "items": 0})
    for m in modules:
        if m["parent_id"] is not None:
            stats[root_of(m["id"])]["children"] += 1
    for row in item_rows:
        if row["module_id"] in parent_of:
            stats[root_of(row["module_id"])]["items"] += row["n"]
    return stats, root_meta


def _product_root_stats(product_ids):
    """产品需求模块：一次取模块、一次按模块聚合需求，内存里沿父链归到根，避免逐模块 COUNT。"""
    modules = list(
        RequirementModule.objects.filter(product_id__in=product_ids).values(
            "id", "parent_id", "product_id", "category_module_id"
        )
    )
    item_rows = (
        Requirement.objects.filter(product_id__in=product_ids, module_id__isnull=False)
        .values("module_id")
        .annotate(n=Count("id"))
    )
    return _fold_root_stats(modules, item_rows, "product_id")


def _case_root_stats(repository_ids):
    """产品下的用例库：同 ``_product_root_stats``，条目是用例。

    用例按「挂在这些库的模块上」统计，不按 TestCase.repository 过滤：update-module
    不校验同库，别的库的用例也可能挂进来，删根时会被级联硬删，必须算进去。
    """
    modules = list(
        CaseModule.objects.filter(repository_id__in=repository_ids).values(
            "id", "parent_id", "repository_id", "category_module_id"
        )
    )
    item_rows = (
        TestCase.objects.filter(module__repository_id__in=repository_ids)
        .values("module_id")
        .annotate(n=Count("id"))
    )
    return _fold_root_stats(modules, item_rows, "repository_id")


def _alive_product_repositories(**filters):
    """产品下（非模板）、所属产品未删除的用例库。"""
    return TestCaseRepository.objects.filter(
        is_template=False, product__deleted_at__isnull=True, **filters
    )


def split_visible_products(rows, user, workspace, key="id"):
    """把带产品 id 的行按当前用户的产品可见范围拆开：返回 ``(可见的行, 看不到的产品数)``。

    模板页的在用产品、删除被拦时列出的产品都只给看得到的；看不到的只报个数，不给名称。
    内部的删除检查仍按全部产品算。
    """
    rows = list(rows)
    product_ids = {str(row[key]) for row in rows}
    if not product_ids:
        return rows, 0
    # 延迟导入：utils.product 依赖权限模块，别让本文件在加载时带上它
    from plane.utils.product import filter_visible_products

    visible_ids = {
        str(product_id)
        for product_id in filter_visible_products(
            Product.objects.filter(id__in=product_ids), user, workspace
        ).values_list("id", flat=True)
    }
    visible = [row for row in rows if str(row[key]) in visible_ids]
    return visible, len(product_ids - visible_ids)


def build_category_option_payloads(categories):
    """产品 / 产品集选产品模板、产品页读本产品模板用的精简列表：名称 + 两份一级模块。

    工作区成员都能读，所以不带在用产品、在用库和条目数（那些归模板中心，另有权限）。
    形状与 ``build_category_payloads`` 一致，缺的部分给空值，前端共用一个类型。
    """
    categories = list(categories)
    modules_by_category = defaultdict(list)
    for module in ProductCategoryModule.objects.filter(
        category_id__in=[c.id for c in categories]
    ).order_by(*_ORDER):
        modules_by_category[(module.category_id, module.kind)].append(module)

    def module_payloads(category, kind):
        return [
            {"id": str(m.id), "name": m.name, "kind": m.kind, "sort_order": m.sort_order, "item_count": 0}
            for m in modules_by_category.get((category.id, kind), [])
        ]

    return [
        {
            "id": str(category.id),
            "name": category.name,
            "sort_order": category.sort_order,
            "modules": module_payloads(category, MODULE_KIND_REQUIREMENT),
            "case_modules": module_payloads(category, MODULE_KIND_CASE),
            "products": [],
            "product_total": 0,
            "libraries": [],
            "created_at": category.created_at,
            "updated_at": category.updated_at,
        }
        for category in categories
    ]


def build_category_payloads(categories, *, user, workspace):
    """模板中心的模板列表：每个模板带两份一级模块（``modules`` 需求、``case_modules`` 用例，各含
    在用产品里的条目数：需求数 / 用例数）、在用产品（``products``，只列当前用户看得到的；
    ``product_total`` 是全部个数）与打了这个模板的库（``libraries``：标准库在前、模板用例库
    在后，``kind`` 区分）。"""
    categories = list(categories)
    category_ids = [c.id for c in categories]
    modules_by_category = defaultdict(list)
    for module in ProductCategoryModule.objects.filter(
        category_id__in=category_ids
    ).order_by(*_ORDER):
        modules_by_category[(module.category_id, module.kind)].append(module)

    libraries_by_category = defaultdict(list)
    for library in (
        RequirementLibrary.objects.filter(product_category_id__in=category_ids)
        .select_related("requirement_type")
        .order_by(*_ORDER)
    ):
        libraries_by_category[library.product_category_id].append(library)

    repositories_by_category = defaultdict(list)
    for repository in TestCaseRepository.objects.filter(
        is_template=True, product_category_id__in=category_ids
    ).order_by("created_at", "id"):
        repositories_by_category[repository.product_category_id].append(repository)

    products = list(
        Product.objects.filter(product_template_id__in=category_ids)
        .order_by("name", "id")
        .values("id", "name", "short_name", "identifier", "is_set", "product_template_id")
    )
    visible_products, _ = split_visible_products(products, user, workspace)
    products_by_category = defaultdict(list)
    for product in visible_products:
        products_by_category[product["product_template_id"]].append(product)
    product_total_by_category = defaultdict(int)
    for product in products:
        product_total_by_category[product["product_template_id"]] += 1

    product_ids = [product["id"] for product in products]
    repository_ids = list(
        _alive_product_repositories(product_id__in=product_ids).values_list("id", flat=True)
    )
    items_by_category_module = defaultdict(int)
    for stats, root_meta in (
        _product_root_stats(product_ids),
        _case_root_stats(repository_ids),
    ):
        for root_id, (_, category_module_id) in root_meta.items():
            if category_module_id:
                items_by_category_module[category_module_id] += stats[root_id]["items"]

    def module_payloads(category, kind):
        return [
            {
                "id": str(module.id),
                "name": module.name,
                "kind": module.kind,
                "sort_order": module.sort_order,
                "item_count": items_by_category_module.get(module.id, 0),
            }
            for module in modules_by_category.get((category.id, kind), [])
        ]

    return [
        {
            "id": str(category.id),
            "name": category.name,
            "sort_order": category.sort_order,
            "modules": module_payloads(category, MODULE_KIND_REQUIREMENT),
            "case_modules": module_payloads(category, MODULE_KIND_CASE),
            "products": [
                {
                    "id": str(product["id"]),
                    "name": product["name"],
                    "short_name": product["short_name"],
                    "identifier": product["identifier"],
                    "is_set": product["is_set"],
                }
                for product in products_by_category.get(category.id, [])
            ],
            "product_total": product_total_by_category.get(category.id, 0),
            "libraries": [
                {
                    "id": str(library.id),
                    "name": library.name,
                    "kind": LIBRARY_KIND_REQUIREMENT,
                    "requirement_type_detail": {
                        "id": str(library.requirement_type_id),
                        "name": library.requirement_type.name,
                        "logo_props": library.requirement_type.logo_props or {},
                    },
                }
                for library in libraries_by_category.get(category.id, [])
            ]
            + [
                {
                    "id": str(repository.id),
                    "name": repository.name,
                    "kind": LIBRARY_KIND_CASE,
                    "requirement_type_detail": None,
                }
                for repository in repositories_by_category.get(category.id, [])
            ],
            "created_at": category.created_at,
            "updated_at": category.updated_at,
        }
        for category in categories
    ]


# ---------------------------------------------------------------------------
# 写：模板模块 → 产品 / 用例库的根模块
# ---------------------------------------------------------------------------


def lock_category(category_id):
    """锁住模板行，须在事务里调用。生成根模块与模板的每次写入都先调它。"""
    list(
        ProductCategory.objects.filter(pk=category_id)
        .select_for_update()
        .values_list("id", flat=True)
    )


def _template_modules(category_id, kind):
    return ProductCategoryModule.objects.filter(category_id=category_id, kind=kind).order_by(
        *_ORDER
    )


def _ensure_product_root(product, category_module, actor=None):
    """给一个产品补上某个模板模块对应的根模块（已有就跳过）。

    产品里已有同名、未受控的根模块（补选模板前建的）就收编它：内容保留，改成受控并跟随
    模板的排序。
    """
    if RequirementModule.objects.filter(
        product=product, category_module=category_module
    ).exists():
        return
    existing = RequirementModule.objects.filter(
        product=product,
        parent__isnull=True,
        name=category_module.name,
        category_module__isnull=True,
    ).first()
    if existing is not None:
        existing.category_module = category_module
        existing.sort_order = category_module.sort_order
        existing.save(update_fields=["category_module", "sort_order", "updated_at"])
        return
    RequirementModule.objects.create(
        workspace_id=product.workspace_id,
        product=product,
        parent=None,
        name=category_module.name,
        sort_order=category_module.sort_order,
        category_module=category_module,
        created_by=actor,
    )


def _ensure_repository_root(repository, category_module, actor=None):
    """用例库版的 ``_ensure_product_root``（CaseModule 没有 workspace 列）。"""
    if CaseModule.objects.filter(
        repository=repository, category_module=category_module
    ).exists():
        return
    existing = CaseModule.objects.filter(
        repository=repository,
        parent__isnull=True,
        name=category_module.name,
        category_module__isnull=True,
    ).first()
    if existing is not None:
        existing.category_module = category_module
        existing.sort_order = category_module.sort_order
        existing.save(update_fields=["category_module", "sort_order", "updated_at"])
        return
    CaseModule.objects.create(
        repository=repository,
        parent=None,
        name=category_module.name,
        sort_order=category_module.sort_order,
        category_module=category_module,
        created_by=actor,
    )


def seed_product_root_modules(product, actor=None):
    """产品设置产品模板后（新建或补选）按模板建根模块，须在事务里调用：需求一级模块建进
    产品的需求模块树，用例一级模块建进产品下每个用例库。没有模板时什么也不做。"""
    if not product.product_template_id:
        return
    lock_category(product.product_template_id)
    for category_module in _template_modules(product.product_template_id, MODULE_KIND_REQUIREMENT):
        _ensure_product_root(product, category_module, actor=actor)
    case_modules = list(_template_modules(product.product_template_id, MODULE_KIND_CASE))
    if not case_modules:
        return
    for repository in TestCaseRepository.objects.filter(product=product, is_template=False):
        for category_module in case_modules:
            _ensure_repository_root(repository, category_module, actor=actor)


def seed_repository_root_modules(repository, actor=None):
    """产品下新建用例库时按所属产品的产品模板建用例根模块，须在事务里调用；不受控时什么也不做。"""
    template = case_repository_template(repository)
    if template is None:
        return
    lock_category(template.id)
    for category_module in _template_modules(template.id, MODULE_KIND_CASE):
        _ensure_repository_root(repository, category_module, actor=actor)


def product_template_preview(product, template):
    """给存量产品补选产品模板前的影响预览（保存前的确认框用）。

    需求：``create`` 模板里有、产品第一层没有的；``adopt`` 产品第一层已有同名、将转为受控的；
    ``keep`` 产品第一层里不在模板中、保持不变的。用例：模板的用例一级模块与产品下用例库数。
    """
    requirement_names = [
        module.name for module in _template_modules(template.id, MODULE_KIND_REQUIREMENT)
    ]
    root_names = list(
        RequirementModule.objects.filter(product=product, parent__isnull=True)
        .order_by(*_ORDER)
        .values_list("name", flat=True)
    )
    existing = set(root_names)
    template_names = set(requirement_names)
    return {
        "requirement": {
            "create": [name for name in requirement_names if name not in existing],
            "adopt": [name for name in requirement_names if name in existing],
            "keep": [name for name in root_names if name not in template_names],
        },
        "case": {
            "modules": [
                module.name for module in _template_modules(template.id, MODULE_KIND_CASE)
            ],
            "repository_count": TestCaseRepository.objects.filter(
                product=product, is_template=False
            ).count(),
        },
    }


def add_category_module(category, name, actor=None, kind=MODULE_KIND_REQUIREMENT):
    """加一个一级模块并同步到在用的产品：需求清单 → 产品需求模块树，用例清单 → 产品下各用例库。"""
    with transaction.atomic():
        lock_category(category.id)
        module = ProductCategoryModule.objects.create(
            workspace_id=category.workspace_id,
            category=category,
            kind=kind,
            name=name,
            created_by=actor,
        )
        if kind == MODULE_KIND_CASE:
            for repository in _alive_product_repositories(
                product__product_template_id=category.id
            ):
                _ensure_repository_root(repository, module, actor=actor)
        else:
            for product in Product.objects.filter(product_template_id=category.id):
                _ensure_product_root(product, module, actor=actor)
    return module


MODULE_NAME_MAX_LENGTH = 30


def bulk_add_category_modules(
    category, raw_names, actor=None, kind=MODULE_KIND_REQUIREMENT
):
    """批量往一份清单里添加一级模块：去空格、去空行，按出现顺序追加。

    跳过的三种：这份清单里已有（exists）、本次输入里重复（duplicate）、超长（too_long）。
    返回 ``(created_names, skipped)``，skipped 是 ``[{"name", "reason"}]``。整批一个事务，
    每个新模块照常同步到所有用该模板的产品。
    """
    existing = set(
        ProductCategoryModule.objects.filter(category=category, kind=kind).values_list(
            "name", flat=True
        )
    )
    seen = set()
    to_create, skipped = [], []
    for raw in raw_names:
        name = str(raw or "").strip()
        if not name:
            continue
        if len(name) > MODULE_NAME_MAX_LENGTH:
            skipped.append({"name": name, "reason": "too_long"})
        elif name in existing:
            skipped.append({"name": name, "reason": "exists"})
        elif name in seen:
            skipped.append({"name": name, "reason": "duplicate"})
        else:
            to_create.append(name)
        seen.add(name)
    with transaction.atomic():
        for name in to_create:
            add_category_module(category, name, actor=actor, kind=kind)
    return to_create, skipped


def rename_category_module(module, name, actor=None):
    with transaction.atomic():
        lock_category(module.category_id)
        module.name = name
        module.updated_by = actor
        module.save(update_fields=["name", "updated_by", "updated_at"])
        RequirementModule.objects.filter(category_module=module).update(
            name=name, updated_at=timezone.now()
        )
        CaseModule.objects.filter(category_module=module).update(
            name=name, updated_at=timezone.now()
        )
    return module


def reorder_category_modules(category, ordered_modules, step):
    with transaction.atomic():
        lock_category(category.id)
        for index, module in enumerate(ordered_modules):
            module.sort_order = (index + 1) * step
        ProductCategoryModule.objects.bulk_update(ordered_modules, ["sort_order"])
        for module in ordered_modules:
            RequirementModule.objects.filter(category_module=module).update(
                sort_order=module.sort_order
            )
            CaseModule.objects.filter(category_module=module).update(
                sort_order=module.sort_order
            )


def _alive_requirement_roots(module):
    return RequirementModule.objects.filter(
        category_module=module, product__deleted_at__isnull=True
    )


def _alive_case_roots(module):
    return CaseModule.objects.filter(
        category_module=module,
        repository__deleted_at__isnull=True,
        repository__product__deleted_at__isnull=True,
    )


def category_module_blockers(module):
    """删模板模块前的检查：对应根模块下还有子模块或条目的产品（需求在前、用例库在后）。

    每项 ``{id: 产品 id, name: 产品名, kind, repository_name, child_count, item_count}``，
    ``kind`` 为 requirement（产品需求模块树）或 case（产品下的某个用例库）。
    """
    blockers = []
    roots = list(_alive_requirement_roots(module).select_related("product"))
    if roots:
        stats, _ = _product_root_stats([root.product_id for root in roots])
        for root in sorted(roots, key=lambda r: r.product.name):
            stat = stats.get(root.id, {"children": 0, "items": 0})
            if stat["children"] or stat["items"]:
                blockers.append(
                    {
                        "id": str(root.product_id),
                        "name": root.product.name,
                        "short_name": root.product.short_name,
                        "kind": MODULE_KIND_REQUIREMENT,
                        "repository_name": None,
                        "child_count": stat["children"],
                        "item_count": stat["items"],
                    }
                )
    case_roots = list(
        _alive_case_roots(module)
        .select_related("repository__product")
        .order_by("repository__product__name", "repository__created_at", "repository_id")
    )
    if case_roots:
        stats, _ = _case_root_stats([root.repository_id for root in case_roots])
        for root in case_roots:
            stat = stats.get(root.id, {"children": 0, "items": 0})
            if stat["children"] or stat["items"]:
                blockers.append(
                    {
                        "id": str(root.repository.product_id),
                        "name": root.repository.product.name,
                        "short_name": root.repository.product.short_name,
                        "kind": MODULE_KIND_CASE,
                        "repository_name": root.repository.name,
                        "child_count": stat["children"],
                        "item_count": stat["items"],
                    }
                )
    return blockers


def lock_category_module_roots(module):
    """删模板模块前加锁，须在事务里调用：依次锁模板行、模板模块行、各用例库里对应的
    受控根（与建根 / 加模块 / 排序 / 改名同一加锁顺序，避免互锁）。

    删用例模块会级联硬删用例；根被锁住后，「检查有没有内容 → 删除」之间别人往根下
    挂用例或建子模块，外键检查要等本事务结束（根已删则失败），不会被悄悄删掉。根下
    已有子模块的情况由 blockers 直接拦下。
    """
    lock_category(module.category_id)
    list(
        ProductCategoryModule.objects.filter(pk=module.pk)
        .select_for_update()
        .values_list("id", flat=True)
    )
    list(
        CaseModule.objects.filter(category_module=module)
        .select_for_update()
        .values_list("id", flat=True)
    )


def delete_category_module(module):
    """调用方先确认 category_module_blockers 为空。活产品里的空根模块一起硬删；已删除产品里
    残留的根不动，由外键 SET_NULL 解除受控（它们没经过内容检查，硬删可能连带删掉用例）。"""
    with transaction.atomic():
        for root in _alive_requirement_roots(module):
            root.delete(soft=False)
        for root in _alive_case_roots(module):
            root.delete(soft=False)
        module.delete()


def category_usages(category):
    """删模板前的检查：正在用它的产品与打了它的库。返回 ``(products, libraries)``。"""
    products = [
        {"id": str(product.id), "name": product.name, "short_name": product.short_name, "is_set": product.is_set}
        for product in Product.objects.filter(product_template=category).order_by("name", "id")
    ]
    libraries = [
        {"id": str(library.id), "name": library.name, "kind": LIBRARY_KIND_REQUIREMENT}
        for library in RequirementLibrary.objects.filter(product_category=category).order_by(
            *_ORDER
        )
    ] + [
        {"id": str(repository.id), "name": repository.name, "kind": LIBRARY_KIND_CASE}
        for repository in TestCaseRepository.objects.filter(
            is_template=True, product_category=category
        ).order_by("created_at", "id")
    ]
    return products, libraries


def delete_category(category):
    """调用方先确认没有活产品、活库在用。已软删的产品 / 库解除引用后再硬删（RESTRICT 会算上它们）。"""
    with transaction.atomic():
        Product.all_objects.filter(product_template=category).update(product_template=None)
        RequirementLibrary.all_objects.filter(product_category=category).update(
            product_category=None
        )
        TestCaseRepository.all_objects.filter(product_category=category).update(
            product_category=None
        )
        category.delete()


# ---------------------------------------------------------------------------
# 产品需求侧拦截
# ---------------------------------------------------------------------------


def _lock_message(template):
    return f"一级模块由产品大类「{template.name}」统一维护，不能新增、改名、移动或删除。"


def _root_violation(template, *, module=None, data=None, deleting=False):
    """对模块的写操作是否碰到受控的第一层。

    - 新建：parent 为空（建第一层）→ 违规
    - 改：受控模块的 name / parent / sort_order 有实际变化 → 违规；
      普通模块从下层提到第一层 → 违规（补选模板前就在第一层的普通模块不受影响）
    - 删：受控模块 → 违规
    """
    if template is None:
        return False
    data = data or {}
    if module is None:
        return not data.get("parent")
    locked = bool(module.category_module_id)
    if deleting:
        return locked
    if locked:
        if "name" in data and str(data.get("name") or "").strip() != module.name:
            return True
        if "parent" in data and data.get("parent"):
            return True
        if "sort_order" in data:
            try:
                return float(data.get("sort_order")) != float(module.sort_order)
            except (TypeError, ValueError):
                return True
        return False
    return "parent" in data and not data.get("parent") and module.parent_id is not None


def root_lock_message(owner):
    return _lock_message(requirement_owner_template(owner))


def root_lock_violation(owner, *, module=None, data=None, deleting=False):
    """产品需求模块的写操作是否碰到受控的第一层。返回错误文案或 None；标准库永远放行。"""
    template = requirement_owner_template(owner)
    if _root_violation(template, module=module, data=data, deleting=deleting):
        return _lock_message(template)
    return None


def locked_root_names(owner):
    """受控产品：第一层模块名集合（Excel 导入校验用，含补选模板前就有的第一层）；不受控返回 None。"""
    if requirement_owner_template(owner) is None:
        return None
    return set(
        RequirementModule.objects.filter(
            product=_owner_product(owner), parent__isnull=True
        ).values_list("name", flat=True)
    )


# ---------------------------------------------------------------------------
# 产品下用例库侧拦截（规则同产品需求，另加「改 repository」）
# ---------------------------------------------------------------------------


class CaseModuleRootLocked(APIException):
    """产品下用例库的受控第一层被碰到：400 ``{"error", "code"}``。

    直接 raise（不放进 serializer 的 validate，那样会被 DRF 包成列表）；穿出
    ``transaction.atomic()`` 时整单回滚。``str(e)`` 是文案，供 Excel 逐行失败使用。
    """

    status_code = status.HTTP_400_BAD_REQUEST

    def __init__(self, message):
        self.message = message
        super().__init__({"error": message, "code": CASE_ROOT_LOCKED_CODE})

    def __str__(self):
        return self.message


def case_root_lock_message(repository):
    return _lock_message(case_repository_template(repository))


def case_root_missing_message(repository, name, *, column=None):
    prefix = f"「{column}」" if column else ""
    template = case_repository_template(repository)
    return (
        f"{prefix}第一层「{name}」不是用例库「{repository.name}」已有的一级模块"
        f"（一级模块由产品大类「{template.name}」统一维护）。"
    )


def _same_id(left, right):
    try:
        return uuid.UUID(str(left)) == uuid.UUID(str(right))
    except (TypeError, ValueError, AttributeError):
        return str(left or "") == str(right or "")


def case_root_lock_violation(repository, *, module=None, data=None, deleting=False):
    """用例库对模块的写操作是否碰到受控第一层。返回错误文案或 None。

    判定同 ``_root_violation``，另加：改 ``repository`` 时源库或目标库任一受控就拒，
    免得把模块挪进 / 挪出受控库。
    """
    data = data or {}
    if (
        module is not None
        and "repository" in data
        and not _same_id(data.get("repository"), module.repository_id)
    ):
        target = None
        if data.get("repository"):
            try:
                target = (
                    TestCaseRepository.objects.select_related("product__product_template")
                    .filter(pk=data.get("repository"))
                    .first()
                )
            except (TypeError, ValueError, DjangoValidationError):
                target = None
        for repo in (repository, target):
            if case_repository_template(repo) is not None:
                return case_root_lock_message(repo)
    template = case_repository_template(repository)
    if _root_violation(template, module=module, data=data, deleting=deleting):
        return _lock_message(template)
    return None


def case_locked_root_names(repository):
    """受控用例库：第一层名称集合（导入 / 复制校验用，含补选模板前就有的第一层）；不受控返回 None。"""
    if case_repository_template(repository) is None:
        return None
    return set(
        CaseModule.objects.filter(repository=repository, parent__isnull=True).values_list(
            "name", flat=True
        )
    )
