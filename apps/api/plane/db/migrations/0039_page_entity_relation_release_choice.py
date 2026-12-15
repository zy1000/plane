# Generated for adding release entity_type choice to PageEntityRelation

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("db", "0038_page_entity_relation"),
    ]

    operations = [
        migrations.AlterField(
            model_name="pageentityrelation",
            name="entity_type",
            field=models.CharField(
                choices=[
                    ("issue", "工作项"),
                    ("requirement", "研发需求"),
                    ("customer_requirement", "客户需求"),
                    ("cycle", "迭代"),
                    ("release", "发布"),
                ],
                max_length=32,
            ),
        ),
    ]
