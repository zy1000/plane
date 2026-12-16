# 工时类别收拢：需求 / 任务 / 缺陷三个子类别并回「工作项」。
#
# 子类别是按工作项类型的系统标识写死的（史诗 / 特性 / 用户故事 → 需求，任务 → 任务，
# 缺陷 → 缺陷），自建类型一个都对不上，在「选择任务」里选不到。改为工时只按挂靠对象
# 分类（项目 / 工作项 / 测试 / 送样），细分看工作项自身的类型。
#
# - 启用 ISSUE 并改名「工作项」，停用 REQUIREMENT / TASK / BUG（行保留，老代码引用不报错）
# - 历史工时（含已软删的）改挂 ISSUE；唯一约束不含 category，不会冲突
# - 反向：按工作项类型的系统标识重新拆回子类别

from django.db import migrations

SUB_CATEGORY_KEYS = ("REQUIREMENT", "TASK", "BUG")
SYSTEM_KEY_TO_SUB_CATEGORY = {
    "epic": "REQUIREMENT",
    "feature": "REQUIREMENT",
    "story": "REQUIREMENT",
    "task": "TASK",
    "bug": "BUG",
}


def merge_issue_categories(apps, schema_editor):
    TimesheetCategory = apps.get_model("db", "TimesheetCategory")
    TimeSheet = apps.get_model("db", "TimeSheet")

    issue_category, _ = TimesheetCategory.objects.update_or_create(
        key="ISSUE",
        defaults={
            "name": "工作项",
            "description": "挂在工作项上的工时。",
            "sort_order": 20,
            "is_active": True,
            "is_system": True,
        },
    )
    TimeSheet._base_manager.filter(category__key__in=SUB_CATEGORY_KEYS).update(category=issue_category)
    TimesheetCategory.objects.filter(key__in=SUB_CATEGORY_KEYS).update(is_active=False)


def split_issue_categories(apps, schema_editor):
    TimesheetCategory = apps.get_model("db", "TimesheetCategory")
    TimeSheet = apps.get_model("db", "TimeSheet")

    TimesheetCategory.objects.filter(key__in=SUB_CATEGORY_KEYS).update(is_active=True)
    sub_categories = {c.key: c for c in TimesheetCategory.objects.filter(key__in=SUB_CATEGORY_KEYS)}
    for system_key, category_key in SYSTEM_KEY_TO_SUB_CATEGORY.items():
        category = sub_categories.get(category_key)
        if category is None:
            continue
        TimeSheet._base_manager.filter(
            category__key="ISSUE", issue__type__system_key=system_key
        ).update(category=category)
    TimesheetCategory.objects.filter(key="ISSUE").update(name="工作项工时", is_active=False)


class Migration(migrations.Migration):

    dependencies = [
        ("db", "0040_rename_pages_category_to_notes"),
    ]

    operations = [
        migrations.RunPython(merge_issue_categories, split_issue_categories),
    ]
