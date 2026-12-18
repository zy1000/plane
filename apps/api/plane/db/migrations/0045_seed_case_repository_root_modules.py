"""2026-12-17：产品模板的用例一级模块改为作用于产品的用例库模块树（CaseRepositoryModule）。

为存量已绑定产品模板的活产品补齐 / 收编用例库一级模块（同名未受控根模块收编为受控，缺失的新建）。
与 0044 的结构变更拆成两个文件，避免同一事务内更新表数据又变更约束触发 pending trigger events。
"""

from collections import defaultdict

from django.db import migrations
from django.utils import timezone


def seed_case_repository_roots(apps, schema_editor):
    Product = apps.get_model("db", "Product")
    ProductCategoryModule = apps.get_model("db", "ProductCategoryModule")
    CaseRepositoryModule = apps.get_model("db", "CaseRepositoryModule")

    # SoftDeletionManager 未启用 use_in_migrations，RunPython 内须显式过滤 deleted_at__isnull=True
    case_modules = list(
        ProductCategoryModule.objects.filter(
            kind="case",
            deleted_at__isnull=True,
            category__deleted_at__isnull=True,
        ).order_by("sort_order", "created_at", "id")
    )
    if not case_modules:
        return

    modules_by_category = defaultdict(list)
    for cm in case_modules:
        modules_by_category[cm.category_id].append(cm)

    products = list(
        Product.objects.filter(
            product_template_id__in=list(modules_by_category.keys()),
            deleted_at__isnull=True,
        ).values("id", "workspace_id", "product_template_id")
    )
    if not products:
        return

    product_ids = [p["id"] for p in products]
    existing_roots = list(
        CaseRepositoryModule.objects.filter(
            product_id__in=product_ids,
            parent__isnull=True,
            deleted_at__isnull=True,
        ).order_by("sort_order", "created_at", "id")
    )

    bound_keys = {
        (root.product_id, root.category_module_id)
        for root in existing_roots
        if root.category_module_id is not None
    }
    unbound_by_key = {}
    for root in existing_roots:
        if root.category_module_id is None:
            unbound_by_key.setdefault((root.product_id, root.name), root)

    now = timezone.now()
    to_adopt = []
    to_create = []
    for p in products:
        pid = p["id"]
        for cm in modules_by_category.get(p["product_template_id"], []):
            if (pid, cm.id) in bound_keys:
                continue
            existing = unbound_by_key.pop((pid, cm.name), None)
            if existing is not None:
                existing.category_module_id = cm.id
                existing.sort_order = cm.sort_order
                existing.updated_at = now
                to_adopt.append(existing)
            else:
                to_create.append(
                    CaseRepositoryModule(
                        workspace_id=p["workspace_id"],
                        product_id=pid,
                        parent_id=None,
                        name=cm.name,
                        sort_order=cm.sort_order,
                        category_module_id=cm.id,
                    )
                )

    if to_adopt:
        CaseRepositoryModule.objects.bulk_update(
            to_adopt, ["category_module", "sort_order", "updated_at"], batch_size=1000
        )
    if to_create:
        CaseRepositoryModule.objects.bulk_create(to_create, batch_size=1000)


class Migration(migrations.Migration):

    dependencies = [
        ("db", "0044_case_repository_module_category_module"),
    ]

    operations = [
        migrations.RunPython(seed_case_repository_roots, migrations.RunPython.noop),
    ]
