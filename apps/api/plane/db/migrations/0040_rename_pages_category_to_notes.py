# Generated for renaming FilePath PAGES_CATEGORY display name back to 笔记

from django.db import migrations


def rename_pages_category_to_notes(apps, schema_editor):
    FilePath = apps.get_model("db", "FilePath")
    FilePath.objects.filter(entity_type="PAGES_CATEGORY", name__in=["文档", "页面"]).update(name="笔记")


def revert_pages_category_name(apps, schema_editor):
    FilePath = apps.get_model("db", "FilePath")
    FilePath.objects.filter(entity_type="PAGES_CATEGORY", name="笔记").update(name="文档")


class Migration(migrations.Migration):

    dependencies = [
        ("db", "0039_page_entity_relation_release_choice"),
    ]

    operations = [
        migrations.RunPython(
            rename_pages_category_to_notes,
            revert_pages_category_name,
        ),
    ]
