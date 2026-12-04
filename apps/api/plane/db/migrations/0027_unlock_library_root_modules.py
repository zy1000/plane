"""2026-12-03：产品模板的受控一级模块从标准库 / 模板用例库挪到产品上。

库里原来受控的第一层模块解除受控（category_module 置空），变成普通模块：模块、子模块与条目
都原样保留，库自己可以随意改。库上的产品模板（product_category）保留，只用于导入配对。

单独一个文件：数据改动与 0026 的结构改动分开，免得同一事务里改数据又加约束触发
pending trigger events。反向不恢复受控关系（无法区分哪些是原来受控的），只是空操作。
"""

from django.db import migrations


def unlock_library_roots(apps, schema_editor):
    RequirementModule = apps.get_model("db", "RequirementModule")
    CaseModule = apps.get_model("db", "CaseModule")
    RequirementModule.objects.filter(
        library__isnull=False, category_module__isnull=False
    ).update(category_module=None)
    CaseModule.objects.filter(
        repository__is_template=True, category_module__isnull=False
    ).update(category_module=None)


class Migration(migrations.Migration):
    dependencies = [
        ("db", "0026_product_template"),
    ]

    operations = [
        migrations.RunPython(unlock_library_roots, migrations.RunPython.noop),
    ]
